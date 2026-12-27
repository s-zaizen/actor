import { Hono } from 'hono'
import { connections } from '../connections.ts'
import { release } from '../scheduler.ts'
import { HARNESSES, openrouterKey, saveSecrets } from '../../core/credentials.ts'
import type { Harness } from '../../core/credentials.ts'
import { said } from '../../core/i18n.ts'
import { listed, parts, providers, routed } from '../../core/openrouter.ts'

/** The credentials actor works with: what it is signed in to, and saving each. No secret is ever sent back. */
export const routes = new Hono()

routes.get('/api/connections', async c => c.json(await connections(c.req.query('fresh') === '1')))

routes.post('/api/connections/claude', async c => {
  const { token = '' } = (await c.req.json()) as { token?: string }
  // An API key in the OAuth variable fails later and far from here, so it is refused now.
  if (token.trim() && !/^sk-ant-oat[\w-]+$/.test(token.trim())) {
    return c.json(
      {
        error: {
          ja: '`claude setup-token` が出力する、sk-ant-oat で始まるトークンを貼ってください。',
          en: 'Paste the token that `claude setup-token` prints; it starts with sk-ant-oat.',
        },
      },
      400,
    )
  }
  saveSecrets({ claudeToken: token })
  // Tasks that waited because the account refused calls try again with what was saved.
  release('claude')
  return c.json(await connections(true))
})

routes.post('/api/connections/github', async c => {
  const { token = '' } = (await c.req.json()) as { token?: string }
  if (/\s/.test(token.trim())) return c.json({ error: { ja: 'トークンに空白が入っています。', en: 'The token has a space in it.' } }, 400)
  saveSecrets({ githubToken: token })
  return c.json(await connections(true))
})

routes.post('/api/connections/git', async c => {
  const { name = '', email = '' } = (await c.req.json()) as { name?: string; email?: string }
  if (Boolean(name.trim()) !== Boolean(email.trim()))
    return c.json({ error: { ja: '名前とメールアドレスは両方入れてください。', en: 'Enter both the name and the email address.' } }, 400)
  saveSecrets({ gitName: name, gitEmail: email })
  return c.json(await connections(true))
})

/** The agent of a place as it is saved: Claude Code or Codex by its name, and pi as no entry, which is what none means. */
const harnessField = (harness: Harness) => (harness === 'pi' ? '' : harness)

const NO_HARNESS = { ja: 'ハーネスは pi か Claude Code か Codex です。', en: 'The harness is pi, Claude Code or Codex.' }

/** Codex asks a model only through the Responses API, which the operator's own model, asked through Anthropic's Messages, does not have. */
const NO_CODEX_HERE = {
  ja: 'Codex は Responses API でしかモデルに頼めないので、ローカルモデル（Anthropic の Messages）には使えません。',
  en: "Codex asks a model only through the Responses API, so it cannot run the local model, which is asked through Anthropic's Messages.",
}

/**
 * The operator's own model: the address of an API that speaks Anthropic's Messages, and the model's name there.
 * Both empty takes it away, and the choice of its agent with it. `harness` alone changes the agent its stages
 * run on.
 */
routes.post('/api/connections/local', async c => {
  const { url, model, harness } = (await c.req.json()) as { url?: string; model?: string; harness?: Harness }
  if (harness !== undefined && !HARNESSES.includes(harness)) return c.json({ error: NO_HARNESS }, 400)
  if (harness === 'codex') return c.json({ error: NO_CODEX_HERE }, 400)
  if (url !== undefined || model !== undefined) {
    const address = (url ?? '').trim().replace(/\/+$/, '').replace(/\/v1$/, '')
    const name = (model ?? '').trim()
    if (Boolean(address) !== Boolean(name))
      return c.json({ error: { ja: 'アドレスとモデル名は両方入れてください。', en: 'Enter both the address and the model name.' } }, 400)
    if (address && !/^https?:\/\/[^\s/]+(\/\S*)?$/.test(address))
      return c.json({ error: { ja: 'アドレスは http:// か https:// で始めてください。', en: 'The address starts with http:// or https://.' } }, 400)
    if (/\s/.test(name)) return c.json({ error: { ja: 'モデル名に空白は使えません。', en: 'A model name cannot have spaces.' } }, 400)
    saveSecrets({ localUrl: address, localModel: name, ...(address ? {} : { localHarness: '' }) })
    release('own')
  }
  if (harness !== undefined) saveSecrets({ localHarness: harnessField(harness) })
  return c.json(await connections(true))
})

/**
 * OpenRouter: its key, the models to offer from it, or the agent its stages run on. The models are OpenRouter's
 * names for them with a space or a comma between two; a name may end in `@` and OpenRouter's slug for the one
 * provider that is to serve the model. An empty key takes all three away. A model has to be one OpenRouter has, and one that calls tools, at that provider
 * where one is named.
 */
routes.post('/api/connections/openrouter', async c => {
  const { key, models, harness } = (await c.req.json()) as { key?: string; models?: string; harness?: Harness }
  if (harness !== undefined && !HARNESSES.includes(harness)) return c.json({ error: NO_HARNESS }, 400)
  if (key !== undefined) {
    if (/\s/.test(key.trim())) return c.json({ error: { ja: 'API キーに空白が入っています。', en: 'The key has a space in it.' } }, 400)
    saveSecrets(key.trim() ? { openrouterKey: key } : { openrouterKey: '', openrouterModels: '', openrouterHarness: '' })
    release('openrouter')
  }
  if (harness !== undefined) {
    if (!openrouterKey()) return c.json({ error: { ja: '先に OpenRouter の API キーを保存してください。', en: 'Save a key for OpenRouter first.' } }, 400)
    saveSecrets({ openrouterHarness: harnessField(harness) })
  }
  if (models !== undefined) {
    if (!openrouterKey()) return c.json({ error: { ja: '先に OpenRouter の API キーを保存してください。', en: 'Save a key for OpenRouter first.' } }, 400)
    const names = [
      ...new Set(
        models
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(name => routed(name) ?? name),
      ),
    ]
    try {
      for (const name of names) {
        if (!(await listed(name)).tools)
          return c.json(
            {
              error: {
                ja: `${name} はツールを呼べないので、ワークフローを任せられません。`,
                en: `${name} does not call tools, so no workflow can be run on it.`,
              },
            },
            400,
          )
      }
    } catch (error) {
      return c.json({ error: said(error) }, 400)
    }
    saveSecrets({ openrouterModels: names.join(' ') })
  }
  return c.json(await connections(true))
})

/** The providers OpenRouter lists for one of its models, for choosing the one a model is offered with. */
routes.get('/api/connections/openrouter/providers', async c => {
  const model = c.req.query('model')?.trim() ?? ''
  try {
    return c.json({ providers: await providers(parts(routed(model) ?? model).id) })
  } catch (error) {
    return c.json({ error: said(error) }, 400)
  }
})
