import { Hono } from 'hono'
import { existsSync, readFileSync } from 'node:fs'
import { streamSSE } from 'hono/streaming'
import { MAX_BYTES, MAX_FILES, addAttachments, cleanPath, copyAttachments, removeAttachments, saveAttachment } from '../attachments.ts'
import { comparison, originalOf } from '../comparison.ts'
import { createGoal, createTask, eventsAfter, getDiff, getEvent, getGoal, getTask, listTasks, newId, updateTask } from '../db.ts'
import { loadFactory } from '../definition.ts'
import { estimate } from '../flows.ts'
import { closeGoal, goalInFull, goalsForPage, resumeGoal, runTitle, stopGoal } from '../goals.ts'
import { forPage } from '../record.ts'
import { shotFile } from './agents.ts'
import { bus, set } from '../events.ts'
import { endPreview, previewOf } from '../preview.ts'
import { currentDiff, discard, preview, proceed, progressOf, publish, say, start, stop } from '../scheduler.ts'
import { ask } from '../questions.ts'
import { EFFORTS, repositoryOf, stagesOf } from '../../core/factory.ts'
import type { Effort } from '../../core/factory.ts'
import { attachmentsOf } from '../../core/attachments.ts'
import type { Attachment } from '../../core/attachments.ts'
import type { Localized } from '../../core/i18n.ts'
import type { Task, TaskEvent } from '../../core/task.ts'

/** Tasks: starting one, its record and changes, and what the operator does with it. */
export const routes = new Hono()

routes.get('/api/tasks', c => c.json(listTasks()))

/** A model and an effort of a task's own, in place of the definition's, as a request names them; or what is wrong with them. */
function chosen(body: { model?: string; effort?: string }): { model: string | null; effort: string | null } | { error: Localized } {
  const model = body.model?.trim() || null
  const effort = body.effort?.trim() || null
  if (model && /\s/.test(model)) return { error: { ja: 'モデル名に空白は使えません。', en: 'A model name cannot have spaces.' } }
  if (effort && !EFFORTS.includes(effort as Effort))
    return { error: { ja: `effort は ${EFFORTS.join('、')} のどれかです。`, en: `effort is one of ${EFFORTS.join(', ')}.` } }
  return { model, effort }
}

routes.post('/api/tasks', async c => {
  // With files the request comes as a form: `files`, and `paths` (JSON) saying where each goes.
  const form = c.req.header('content-type')?.startsWith('multipart/form-data')
  if (form && Number(c.req.header('content-length') ?? 0) > MAX_BYTES) {
    return c.json({ error: { ja: `添付は合わせて ${MAX_BYTES / 2 ** 20} MB までです。`, en: `Attachments may be ${MAX_BYTES / 2 ** 20} MB in all.` } }, 413)
  }
  const fields = form ? await c.req.parseBody({ all: true }) : undefined
  const body = (
    fields
      ? { prompt: fields.prompt, repo: fields.repo, hold: fields.hold, model: fields.model, effort: fields.effort, gates: fields.gates, goal: fields.goal }
      : await c.req.json()
  ) as {
    title?: string
    prompt?: string
    repo?: string
    hold?: string
    model?: string
    effort?: string
    gates?: string
    /** `new`: the request is a goal, and this its first task. A goal's ID: the task is one more part of that goal. */
    goal?: string
  }
  const files = fields ? [fields.files].flat().filter(entry => entry instanceof File) : []
  if (files.length > MAX_FILES)
    return c.json({ error: { ja: `添付は ${MAX_FILES} ファイルまでです。`, en: `At most ${MAX_FILES} files can be attached.` } }, 400)
  const prompt = body.prompt?.trim() ?? ''
  // Without a title, the first line of the request names the task.
  const title = (body.title?.trim() || prompt.split('\n')[0]).slice(0, 100).trim()
  if (!title) return c.json({ error: 'A task needs a request.' }, 400)
  if (!body.repo || !repositoryOf(loadFactory(), body.repo)) {
    return c.json({ error: 'Choose a repository from factory.yaml.' }, 400)
  }
  const id = newId()
  // Waiting after the last stage is the review itself.
  const stages = stagesOf(loadFactory(), body.repo)
  if (body.hold && !stages.slice(0, -1).some(stage => stage.id === body.hold)) {
    return c.json(
      {
        error: {
          ja: `「${body.hold}」の後では止められません。最後より前のワークフローを選んでください。`,
          en: `The task cannot wait after "${body.hold}". Choose a workflow before the last.`,
        },
      },
      400,
    )
  }
  const choice = chosen(body)
  if ('error' in choice) return c.json(choice, 400)
  // Whether its stages judge their gates, where the task is not to go as the definition says.
  const gates = body.gates?.trim() || null
  if (gates && gates !== 'on' && gates !== 'off') return c.json({ error: { ja: 'gates は on か off です。', en: 'gates is on or off.' } }, 400)
  // A goal's tasks change the repository the goal is about, and no other.
  const part = body.goal?.trim() || null
  const whole = part && part !== 'new' ? getGoal(part) : undefined
  if (part && part !== 'new' && whole?.repo !== body.repo) {
    return c.json(
      whole
        ? { error: { ja: `この目標は ${whole.repo} のものです。`, en: `This goal is about ${whole.repo}.` } }
        : { error: { ja: 'その目標はありません。', en: 'No such goal.' } },
      whole ? 400 : 404,
    )
  }
  // The files are kept before the task is: one that cannot be kept (a name the disk does not take, paths that are
  // no list) must not leave a task behind that waits without ever having been started.
  const attachments = new Map<string, Attachment>()
  if (files.length) {
    try {
      const paths = JSON.parse(String(fields?.paths ?? '[]')) as unknown
      if (!Array.isArray(paths)) throw new Error('`paths` is a list')
      for (const [index, file] of files.entries()) {
        const path = cleanPath(typeof paths[index] === 'string' ? paths[index] : file.name)
        if (path) attachments.set(path, saveAttachment(id, path, new Uint8Array(await file.arrayBuffer())))
      }
    } catch (cause) {
      removeAttachments(id)
      const why = cause instanceof Error ? cause.message : String(cause)
      return c.json({ error: { ja: `添付を保存できませんでした: ${why}`, en: `The attached files could not be kept: ${why}` } }, 400)
    }
  }
  // A new goal keeps the request whole, and the model and effort chosen with it for the tasks it will have. What
  // is started is its own first run, which settles what it is measured by and asks for its first tasks; that run
  // and the tasks do not wait on the way.
  const goal = part === 'new' ? createGoal({ id: `g${id.slice(1)}`, title, prompt, repo: body.repo, ...choice }) : undefined
  let task = goal
    ? createTask({ id, title: runTitle(title, 1), prompt, repo: body.repo, hold: null, ...choice, gates: 'off', goal: goal.id, role: 'factory' })
    : createTask({ id, title, prompt, repo: body.repo, hold: body.hold || null, ...choice, gates, goal: part })
  if (attachments.size) task = updateTask(id, { attachments: JSON.stringify([...attachments.values()]) })
  start(id)
  return c.json(task, 201)
})

/** The goals, newest first, each with how it stands. Which tasks are parts of one, each task says itself. */
routes.get('/api/goals', c => c.json(goalsForPage()))

/** One goal with all of its runs and tasks in one place: its conditions round by round, what each task took, what the factory did. */
routes.get('/api/goals/:id', c => {
  const goal = goalInFull(c.req.param('id'))
  return goal ? c.json(goal) : c.json({ error: { ja: 'その目標はありません。', en: 'No such goal.' } }, 404)
})

/** Stop a goal, let a stopped one go on, or end a stopped one as it is. */
const goalAction = (statuses: string[], act: (id: string) => Promise<void>) => async (c: import('hono').Context) => {
  const goal = getGoal(c.req.param('id')!)
  if (!goal) return c.json({ error: { ja: 'その目標はありません。', en: 'No such goal.' } }, 404)
  if (!statuses.includes(goal.status)) return c.json({ error: `Not possible while the goal is ${goal.status}.` }, 409)
  await act(goal.id)
  return c.json({ ok: true })
}

routes.post('/api/goals/:id/stop', goalAction(['active', 'waiting'], stopGoal))

routes.post('/api/goals/:id/resume', goalAction(['stopped'], resumeGoal))

routes.post('/api/goals/:id/close', goalAction(['stopped'], closeGoal))

/** What a task of a repository would cost and take, with the model and effort it would be started with, by what its stages took before. */
routes.get('/api/estimate', c => {
  const factory = loadFactory()
  const repo = c.req.query('repo') ?? ''
  if (!repositoryOf(factory, repo)) return c.json({ error: 'Choose a repository from factory.yaml.' }, 400)
  const choice = chosen({ model: c.req.query('model'), effort: c.req.query('effort') })
  if ('error' in choice) return c.json(choice, 400)
  return c.json(estimate(factory, repo, choice))
})

routes.get('/api/tasks/:id', c => {
  const task = getTask(c.req.param('id'))
  return task ? c.json(task) : c.json({ error: 'No such task.' }, 404)
})

/**
 * Run a task's request again from the commit it started from, under another model or effort, to compare the
 * runs. The repeat is a task of its own that names the one it repeats; a repeat of a repeat repeats the same
 * original, so the runs of one request stay one comparison.
 */
routes.post('/api/tasks/:id/repeat', async c => {
  const asked = getTask(c.req.param('id'))
  if (!asked) return c.json({ error: 'No such task.' }, 404)
  const original = originalOf(asked)
  if (!original.base_sha) {
    return c.json(
      {
        error: {
          ja: 'このタスクはまだクローンまで進んでいないので、同じコミットからやり直せません。',
          en: 'This task has not got as far as its clone, so there is no commit to repeat it from.',
        },
      },
      409,
    )
  }
  if (!loadFactory().repositories[original.repo])
    return c.json(
      { error: { ja: `定義にリポジトリ ${original.repo} がもうありません。`, en: `The definition no longer has the repository ${original.repo}.` } },
      409,
    )
  const choice = chosen((await c.req.json().catch(() => ({}))) as { model?: string; effort?: string })
  if ('error' in choice) return c.json(choice, 400)
  const id = newId()
  const files = attachmentsOf(original).length > 0
  if (files && !copyAttachments(original, id)) {
    return c.json(
      {
        error: {
          ja: 'このタスクの添付ファイルはもう残っていないので、同じ依頼をやり直せません。添付はタスクが完了または破棄されると消えます。',
          en: 'The files attached to this task are gone, so its request cannot be run again as it was. Attachments are removed when their task is done or discarded.',
        },
      },
      409,
    )
  }
  // It runs through to the review, whatever the original waited at: the runs are compared whole.
  let task = createTask({
    id,
    title: original.title,
    prompt: original.prompt,
    repo: original.repo,
    hold: null,
    ...choice,
    // Its gates are judged as the original's were, so that the runs compare.
    gates: original.gates,
    repeats: original.id,
    start_sha: original.base_sha,
  })
  if (files) task = updateTask(id, { attachments: original.attachments })
  start(id)
  return c.json(task, 201)
})

/** The task's request as it went each time it was run: the original and its repeats, with what each cost and came to. */
routes.get('/api/tasks/:id/comparison', c => {
  const task = getTask(c.req.param('id'))
  return task ? c.json(comparison(task)) : c.json({ error: 'No such task.' }, 404)
})

/** The changes so far: the reviewed snapshot once there is one, the live checkout before that. */
routes.get('/api/tasks/:id/diff', async c => {
  const task = getTask(c.req.param('id'))
  if (!task) return c.json({ error: 'No such task.' }, 404)
  const live = task.status === 'preparing' || task.status === 'running' || task.status === 'failed'
  const diff = live ? await currentDiff(task).catch(() => null) : null
  return c.json({ diff: diff ?? getDiff(task.id), live })
})

/** A picture a stage of the task took, as the report names it. */
routes.get('/api/tasks/:id/shots/:name', c => {
  const file = shotFile(c.req.param('id'), c.req.param('name'))
  if (!file || !existsSync(file)) return c.json({ error: 'No such picture.' }, 404)
  const type = file.endsWith('.png') ? 'image/png' : file.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
  return c.body(readFileSync(file), 200, { 'content-type': type, 'cache-control': 'private, max-age=3600' })
})

/** One event whole, as Claude Code wrote it: the record's stream cuts long tool input and output. */
routes.get('/api/tasks/:id/events/:seq', c => {
  const event = getEvent(c.req.param('id'), Number(c.req.param('seq')))
  return event ? c.json(event) : c.json({ error: 'No such event.' }, 404)
})

/** The whole record as one file to keep or hand on: the task on the first line, then every event as it was stored, one per line. */
routes.get('/api/tasks/:id/export', c => {
  const task = getTask(c.req.param('id'))
  if (!task) return c.json({ error: 'No such task.' }, 404)
  const lines = [{ task }, ...eventsAfter(task.id, 0)].map(line => JSON.stringify(line))
  return c.body(`${lines.join('\n')}\n`, 200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'content-disposition': `attachment; filename="actor-${task.id}.jsonl"`,
    'cache-control': 'no-store',
  })
})

/** The task's events from `after` on as the page draws them (`record.ts`), then live ones, and the task itself whenever it changes. */
routes.get('/api/tasks/:id/events', c => {
  const id = c.req.param('id')
  if (!getTask(id)) return c.json({ error: 'No such task.' }, 404)
  const after = Number(c.req.query('after') ?? c.req.header('Last-Event-ID') ?? 0)
  return streamSSE(c, async stream => {
    let last = after
    const send = (event: TaskEvent) => {
      if (event.seq <= last) return
      last = event.seq
      const drawn = forPage(event)
      if (drawn) void stream.writeSSE({ id: String(event.seq), event: 'event', data: JSON.stringify(drawn) })
    }
    const sendTask = (task: Task) => {
      if (task.id === id) void stream.writeSSE({ event: 'task', data: JSON.stringify(task) })
    }
    // What the task is doing right now. Not kept: a page that opens later gets the latest only.
    const sendProgress = (progress: { taskId: string; text: string }) => {
      if (progress.taskId === id) void stream.writeSSE({ event: 'progress', data: JSON.stringify(progress.text) })
    }
    // The task's preview as it stands. Starting another task's changes this one's too, so every change is said to all.
    const sendPreview = () => {
      const task = getTask(id)
      if (task) void stream.writeSSE({ event: 'preview', data: JSON.stringify(previewOf(task)) })
    }
    // Subscribe first, then replay: an event stored in between arrives twice and `send` drops the copy.
    bus.on(id, send)
    bus.on('task', sendTask)
    bus.on('progress', sendProgress)
    bus.on('preview', sendPreview)
    for (const event of eventsAfter(id, after)) send(event)
    sendProgress({ taskId: id, text: progressOf(id) })
    sendPreview()
    await new Promise<void>(resolve => stream.onAbort(resolve))
    bus.off(id, send)
    bus.off('task', sendTask)
    bus.off('progress', sendProgress)
    bus.off('preview', sendPreview)
  })
})

const action = (statuses: Task['status'][], run: (task: Task, body: Record<string, string>) => void | Promise<void>) => async (c: import('hono').Context) => {
  const task = getTask(c.req.param('id')!)
  if (!task) return c.json({ error: 'No such task.' }, 404)
  if (!statuses.includes(task.status)) return c.json({ error: `Not possible while the task is ${task.status}.` }, 409)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, string>
  void run(task, body)
  return c.json({ ok: true })
}

// Held after a stage, approving lets the task go on; at the end of the line it publishes.
const approve = action(['review'], task => (task.stage ? proceed(task.id) : publish(task.id)))

routes.post('/api/tasks/:id/approve', c => {
  const task = getTask(c.req.param('id'))
  // A repeat is there to be compared: it never becomes a pull request.
  if (task?.repeats && task.status === 'review' && !task.stage) {
    return c.json(
      {
        error: {
          ja: 'やり直しのタスクは比較のためのもので、PR にはなりません。見終えたら破棄してください。',
          en: 'A repeat is there to be compared and does not become a pull request. Discard it when you have seen it.',
        },
      },
      409,
    )
  }
  // A goal's own run changes nothing, and the factory takes its report by itself: one that waits could not be read.
  if (task?.role && task.status === 'review') {
    return c.json(
      {
        error: {
          ja: 'ファクトリーの実行は承認するものではありません。報告を読み取れなかったときは、直すところを書いて差し戻してください。',
          en: "A factory's own run is not something to approve. Where its report could not be read, send it back with what to change.",
        },
      },
      409,
    )
  }
  return approve(c)
})

// Words, and files with them: as JSON, or with files as a form of `text`, `files` and `paths` (JSON) saying where each goes.
routes.post('/api/tasks/:id/message', async c => {
  const task = getTask(c.req.param('id'))
  if (!task) return c.json({ error: 'No such task.' }, 404)
  if (!['review', 'running', 'preparing'].includes(task.status)) return c.json({ error: `Not possible while the task is ${task.status}.` }, 409)
  const form = c.req.header('content-type')?.startsWith('multipart/form-data')
  if (form && Number(c.req.header('content-length') ?? 0) > MAX_BYTES) {
    return c.json({ error: { ja: `添付は合わせて ${MAX_BYTES / 2 ** 20} MB までです。`, en: `Attachments may be ${MAX_BYTES / 2 ** 20} MB in all.` } }, 413)
  }
  const fields = form ? await c.req.parseBody({ all: true }) : undefined
  const text = String((fields ? fields.text : ((await c.req.json().catch(() => ({}))) as { text?: string }).text) ?? '').trim()
  const files = fields ? [fields.files].flat().filter(entry => entry instanceof File) : []
  if (files.length > MAX_FILES)
    return c.json({ error: { ja: `添付は ${MAX_FILES} ファイルまでです。`, en: `At most ${MAX_FILES} files can be attached.` } }, 400)
  if (!text && !files.length) return c.json({ ok: true })
  const added = await addAttachments(task, files, JSON.parse(String(fields?.paths ?? '[]')) as string[])
  if (added.length) set(task.id, { attachments: JSON.stringify([...attachmentsOf(task), ...added]) })
  say(task.id, text, added)
  return c.json({ ok: true })
})

// Asked while it waits, the task is answered from its record and goes on waiting; nothing is sent back.
routes.post(
  '/api/tasks/:id/ask',
  action(['review'], (task, body) => {
    if (body.text?.trim()) return ask(task.id, body.text.trim())
  }),
)

// The task's application, started on its node for the operator to open in a browser while the task waits for review.
routes.get('/api/tasks/:id/preview', c => {
  const task = getTask(c.req.param('id'))
  return task ? c.json(previewOf(task)) : c.json({ error: 'No such task.' }, 404)
})

routes.post('/api/tasks/:id/preview', c => {
  const task = getTask(c.req.param('id'))
  if (task && previewOf(task).port === null)
    return c.json({ error: { ja: 'このサーバーでは、プレビューは使えません。', en: 'This server has no previews.' } }, 409)
  return action(['review'], held => preview(held.id))(c)
})

routes.post('/api/tasks/:id/preview/stop', c => {
  const task = getTask(c.req.param('id'))
  if (!task) return c.json({ error: 'No such task.' }, 404)
  void endPreview(task.id)
  return c.json({ ok: true })
})

routes.post(
  '/api/tasks/:id/retry',
  action(['failed'], task => start(task.id)),
)

routes.post(
  '/api/tasks/:id/stop',
  action(['queued', 'preparing', 'running'], task => stop(task.id)),
)

routes.post(
  '/api/tasks/:id/discard',
  action(['queued', 'preparing', 'running', 'review', 'failed'], task => discard(task.id)),
)
