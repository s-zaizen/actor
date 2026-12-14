import assert from "node:assert/strict"
import { afterEach, describe, it } from "node:test"

import { setLanguage } from "../src/i18n.ts"
import { api, attachmentsOf, stagesOf } from "../src/lib/api.ts"
import type { FactoryConfig, Stage } from "../src/lib/types.ts"

const realFetch = globalThis.fetch

afterEach(() => {
  Object.assign(globalThis, { fetch: realFetch })
  Reflect.deleteProperty(globalThis, "window")
})

interface Sent {
  path: string
  method?: string
  headers?: HeadersInit
  body?: BodyInit | null
}

/** Answer every request with `status` and `body` (as JSON, or a text as it is), and keep what the page sent. */
function serve(status: number, body?: unknown): Sent[] {
  const sent: Sent[] = []
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ path: String(input), method: init?.method, headers: init?.headers, body: init?.body })
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status })
  }
  Object.assign(globalThis, { fetch })
  return sent
}

/** How many times the app was told the server is locked. Node has no window to tell, so one stands in until the test ends. */
function locks(): () => number {
  const window = new EventTarget()
  let count = 0
  window.addEventListener("actor:locked", () => count++)
  Object.assign(globalThis, { window })
  return () => count
}

describe("api", () => {
  it("asks with GET when it has nothing to send, and gives back what the server answered", async () => {
    const sent = serve(200, [{ id: "t1", title: "Fix the total" }])
    assert.deepEqual(await api.tasks(), [{ id: "t1", title: "Fix the total" }])
    assert.deepEqual(sent, [{ path: "/api/tasks", method: "GET", headers: undefined, body: undefined }])
  })

  it("sends what it has to say as JSON in a POST", async () => {
    const sent = serve(200, { ok: true })
    assert.deepEqual(await api.rejectImprovement("i1", "Too broad"), { ok: true })
    assert.deepEqual(sent, [
      { path: "/api/improvements/i1/reject", method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "Too broad" }) },
    ])
  })

  it("posts an action on a task, also one with nothing to add", async () => {
    const sent = serve(200, { ok: true })
    await api.act("t1", "approve")
    await api.act("t1", "message", { text: "Also the docs" })
    assert.deepEqual(
      sent.map(request => [request.method, request.path, request.body]),
      [
        ["POST", "/api/tasks/t1/approve", "{}"],
        ["POST", "/api/tasks/t1/message", JSON.stringify({ text: "Also the docs" })],
      ],
    )
  })

  it("puts a name in the path as one part of it, whatever the name holds", async () => {
    const sent = serve(200, { ok: true })
    await api.saveRecipe("owner/app", { services: [] })
    await api.setEnv("my app", "BASE_URL", "http://localhost:3000")
    assert.deepEqual(
      sent.map(request => request.path),
      ["/api/recipes/owner%2Fapp", "/api/repositories/my%20app/env"],
    )
    assert.deepEqual(JSON.parse(String(sent[1].body)), { name: "BASE_URL", value: "http://localhost:3000" })
  })

  it("asks the server to look again only when told to", async () => {
    const sent = serve(200, {})
    await api.connections()
    await api.connections(true)
    await api.nodes(true)
    assert.deepEqual(
      sent.map(request => request.path),
      ["/api/connections", "/api/connections?fresh=1", "/api/nodes?fresh=1"],
    )
  })

  it("asks for the journal from a level and before an entry, leaving out what is not given", async () => {
    const sent = serve(200, { entries: [] })
    await api.journal()
    await api.journal("error")
    await api.journal("warn", 120)
    assert.deepEqual(
      sent.map(request => request.path),
      ["/api/journal?", "/api/journal?level=error", "/api/journal?level=warn&before=120"],
    )
  })

  it("asks for figures over the span it is given: the last day unless told, the last week for the factory's own", async () => {
    const sent = serve(200, {})
    await api.llm()
    await api.telemetry()
    await api.factoryAnalytics()
    await api.llm("14d")
    assert.deepEqual(
      sent.map(request => request.path),
      ["/api/llm?range=24h", "/api/telemetry?range=24h", "/api/factory-analytics?range=7d", "/api/llm?range=14d"],
    )
  })
})

describe("an answer that is an error", () => {
  it("becomes an error that says the server's message in the language in use", async () => {
    serve(404, { error: { ja: "そのタスクはありません。", en: "No such task." } })
    setLanguage("ja")
    await assert.rejects(api.task("gone"), { message: "そのタスクはありません。" })
    setLanguage("en")
    await assert.rejects(api.task("gone"), { message: "No such task." })
  })

  it("keeps a message the server wrote in one language as it is", async () => {
    serve(404, { error: "No such task." })
    setLanguage("ja")
    await assert.rejects(api.task("gone"), { message: "No such task." })
  })

  it("says the HTTP status when the answer has no message", async () => {
    serve(502, "<html>Bad gateway</html>")
    await assert.rejects(api.tasks(), { message: "HTTP 502" })
    serve(500, { ok: false })
    await assert.rejects(api.tasks(), { message: "HTTP 500" })
  })

  it("tells the app to ask for the access token when the server wants it", async () => {
    const locked = locks()
    serve(401, { error: { ja: "アクセストークンを入れてください。", en: "Enter the access token." } })
    setLanguage("en")
    await assert.rejects(api.tasks(), { message: "Enter the access token." })
    assert.equal(locked(), 1)
  })

  it("does not ask for the token again when it is the token itself that was refused", async () => {
    const locked = locks()
    serve(401, { error: { ja: "トークンが違います。", en: "The token is wrong." } })
    setLanguage("en")
    await assert.rejects(api.login("not-the-token"), { message: "The token is wrong." })
    assert.equal(locked(), 0)
  })
})

describe("api.create", () => {
  it("sends a request without files as JSON, leaving out the choices not made", async () => {
    const sent = serve(200, { id: "t1" })
    assert.deepEqual(await api.create({ prompt: "Fix the total", repo: "app" }), { id: "t1" })
    await api.create({ prompt: "Fix the total", repo: "app", hold: "plan", files: [] })
    assert.deepEqual(
      sent.map(request => [request.method, request.path, JSON.parse(String(request.body))]),
      [
        ["POST", "/api/tasks", { prompt: "Fix the total", repo: "app" }],
        ["POST", "/api/tasks", { prompt: "Fix the total", repo: "app", hold: "plan" }],
      ],
    )
  })

  it("sends files as a form, each with the path it keeps under the attachments folder", async () => {
    const sent = serve(200, { id: "t2" })
    const files = [
      { file: new File(["png"], "shot.png", { type: "image/png" }), path: "design/shot.png" },
      { file: new File(["# Notes"], "notes.md"), path: "notes.md" },
    ]
    assert.deepEqual(await api.create({ prompt: "Match the design", repo: "app", model: "opus", files }), { id: "t2" })
    const [{ path, method, headers, body: form }] = sent
    assert.deepEqual([method, path], ["POST", "/api/tasks"])
    // The browser writes the form's content type itself, with the boundary between the parts.
    assert.equal(headers, undefined)
    assert.ok(form instanceof FormData)
    assert.deepEqual([...form.keys()], ["prompt", "repo", "model", "paths", "files", "files"])
    assert.equal(form.get("prompt"), "Match the design")
    assert.equal(form.get("model"), "opus")
    assert.deepEqual(JSON.parse(String(form.get("paths"))), ["design/shot.png", "notes.md"])
    assert.deepEqual(
      form.getAll("files").map(file => (file as File).name),
      ["shot.png", "notes.md"],
    )
  })

  it("fails with the server's message, and asks for the token, as the other calls do", async () => {
    const locked = locks()
    serve(401, { error: { ja: "アクセストークンを入れてください。", en: "Enter the access token." } })
    setLanguage("ja")
    const files = [{ file: new File(["x"], "a.txt"), path: "a.txt" }]
    await assert.rejects(api.create({ prompt: "Fix it", repo: "app", files }), { message: "アクセストークンを入れてください。" })
    assert.equal(locked(), 1)
  })
})

describe("stagesOf", () => {
  const stage = (id: string): Stage => ({ id, title: id, prompt: "" })
  const config = {
    stages: [stage("plan"), stage("implement")],
    repositories: [{ name: "docs", stages: [stage("write")], ownStages: true }],
  } as FactoryConfig

  it("gives the stages a repository's tasks go through: its own, else the factory's, and none before the definition has come", () => {
    assert.deepEqual(
      stagesOf(config, "docs").map(({ id }) => id),
      ["write"],
    )
    assert.deepEqual(
      stagesOf(config, "removed").map(({ id }) => id),
      ["plan", "implement"],
    )
    assert.deepEqual(stagesOf(undefined, "docs"), [])
  })
})

describe("attachmentsOf", () => {
  it("reads the files handed over with a request, and none when there were none", () => {
    assert.deepEqual(attachmentsOf({ attachments: JSON.stringify([{ path: "design/shot.png", size: 2048 }]) }), [{ path: "design/shot.png", size: 2048 }])
    assert.deepEqual(attachmentsOf({ attachments: null }), [])
  })
})
