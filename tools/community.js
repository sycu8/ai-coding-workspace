import schema from '../schema.sql?raw'
const initialized = new WeakMap()
async function prepare(env) {
  if (!initialized.has(env.DB))
    initialized.set(
      env.DB,
      env.DB.batch(
        schema
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((q) => env.DB.prepare(q)),
      ).catch((err) => {
        initialized.delete(env.DB)
        throw err
      }),
    )
  await initialized.get(env.DB)
}
import app, { Agent as BaseAgent, Runner } from '../dist/worker.js'

export { Runner }
function bind(env, ctx) {
  return { ...env, AGENT: ctx.exports.Agent, RUNNER: ctx.exports.Runner }
}
export class Agent extends BaseAgent {
  constructor(ctx, env) {
    super(ctx, bind(env, ctx))
  }
}
function ready(env) {
  return (
    env.DEMO === 'no' &&
    ['HOST', 'ISSUER', 'AUD', 'OWNER', 'ACCOUNT', 'GATEWAY', 'VAULT'].every((k) => env[k])
  )
}
export default {
  async fetch(req, env, ctx) {
    if (!ready(env)) return new Response('Configuration incomplete', { status: 503 })
    if (new URL(req.url).hostname !== env.HOST || !req.headers.has('Cf-Access-Jwt-Assertion'))
      return new Response('Forbidden', { status: 403 })
    return app.fetch(req, { ...bind(env, ctx), INITIALIZE: () => prepare(env) })
  },
  async scheduled(event, env, ctx) {
    if (ready(env)) {
      await prepare(env)
      await app.scheduled(event, bind(env, ctx))
    }
  },
}
