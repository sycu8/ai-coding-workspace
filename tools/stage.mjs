import fs from 'node:fs'
import assert from 'node:assert/strict'
const { CF_ACCOUNT_ID, CF_API_TOKEN, DB_ID, ACCESS_ISSUER, ACCESS_AUD, ACCESS_OWNER } = process.env
const host = process.env.STAGING_HOST
const name = 'orange-code-stage'
for (let v of [host, CF_ACCOUNT_ID, CF_API_TOKEN, DB_ID, ACCESS_ISSUER, ACCESS_AUD, ACCESS_OWNER])
  assert(v, 'Missing staging configuration')
const api = async (path, method = 'GET', body) => {
  const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + CF_ACCOUNT_ID + path, {
    method,
    body,
    headers: {
      Authorization: 'Bearer ' + CF_API_TOKEN,
      ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
    },
  })
  const data = await r.json()
  if (!r.ok || !data.success) throw Error('Cloudflare ' + r.status + ' ' + JSON.stringify(data.errors))
  return data.result
}
let path = '/workers/scripts/' + name
const settings = await api(path + '/settings')
const sub = await api(path + '/subdomain')
assert(!sub.enabled && !sub.previews_enabled)
const domain = (await api('/workers/domains')).find((d) => d.hostname === host)
assert(domain?.service === name)
const app = (await api('/access/apps?per_page=100')).find((x) => x.domain === host)
assert(app?.aud === ACCESS_AUD)
const gateway = await api('/ai-gateway/gateways/' + name)
assert(gateway.byok_only && gateway.authentication)
assert(settings.bindings.some((b) => b.type === 'd1' && b.name === 'DB' && b.id === DB_ID))
const vars = {
  ...(process.env.CF_ZONE_ID ? { ZONE_ID: process.env.CF_ZONE_ID } : {}),
  ACCOUNT: CF_ACCOUNT_ID,
  HOST: host,
  ISSUER: ACCESS_ISSUER,
  AUD: ACCESS_AUD,
  OWNER: ACCESS_OWNER,
  GATEWAY: name,
}
const bindings = [
  { type: 'vectorize', name: 'MEMORY', index_name: 'orange-code-stage-memory' },
  { type: 'ai', name: 'AI' },
  { name: 'DB', type: 'd1', id: DB_ID },
  ...['Runner', 'Agent'].map((class_name) => ({
    name: class_name.toUpperCase(),
    class_name,
    type: 'durable_object_namespace',
  })),
  ...Object.entries(vars).map(([name, text]) => ({ name, text, type: 'plain_text' })),
]
const form = new FormData()
form.append(
  'metadata',
  new Blob(
    [
      JSON.stringify({
        main_module: 'worker.js',
        compatibility_date: '2026-12-10',
        containers: [{ class_name: 'Runner' }],
        bindings,
        keep_bindings: ['secret_text'],
      }),
    ],
    { type: 'application/json' },
  ),
)
form.append(
  'worker.js',
  new Blob([fs.readFileSync('dist/worker.js')], { type: 'application/javascript+module' }),
  'worker.js',
)
assert(settings.bindings.some((b) => b.name === 'VAULT' && b.type === 'secret_text'))
await api(
  '/d1/database/' + DB_ID + '/query',
  'POST',
  JSON.stringify({ sql: fs.readFileSync('schema.sql', 'utf8') }),
)
const result = await api(path, 'PUT', form)
console.log('Staging updated', result.deployment_id)
const existing = (await api(path + '/schedules')).schedules.map(({ cron }) => ({ cron }))
if (!existing.some((x) => x.cron === '*/15 * * * *'))
  await api(path + '/schedules', 'PUT', JSON.stringify([...existing, { cron: '*/15 * * * *' }]))
