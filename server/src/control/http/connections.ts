import { Hono } from 'hono'
import { connections } from '../connections.ts'
import { saveSecrets } from '../../core/credentials.ts'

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

/** The operator's own model: the address of an API that speaks Anthropic's Messages, and the model's name there. Both empty takes it away. */
routes.post('/api/connections/local', async c => {
  const { url = '', model = '' } = (await c.req.json()) as { url?: string; model?: string }
  const address = url.trim().replace(/\/+$/, '').replace(/\/v1$/, '')
  if (Boolean(address) !== Boolean(model.trim()))
    return c.json({ error: { ja: 'アドレスとモデル名は両方入れてください。', en: 'Enter both the address and the model name.' } }, 400)
  if (address && !/^https?:\/\/[^\s/]+(\/\S*)?$/.test(address))
    return c.json({ error: { ja: 'アドレスは http:// か https:// で始めてください。', en: 'The address starts with http:// or https://.' } }, 400)
  if (/\s/.test(model.trim())) return c.json({ error: { ja: 'モデル名に空白は使えません。', en: 'A model name cannot have spaces.' } }, 400)
  saveSecrets({ localUrl: address, localModel: model })
  return c.json(await connections(true))
})
