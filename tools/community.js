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
    return app.fetch(req, bind(env, ctx))
  },
  async scheduled(event, env, ctx) {
    if (ready(env)) await app.scheduled(event, bind(env, ctx))
  },
}
