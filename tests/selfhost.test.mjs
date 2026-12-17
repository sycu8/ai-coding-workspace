import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { oauth } from '../src/oauth.ts'
import { localRoute } from '../src/economy.ts'
import { price } from '../src/core.ts'
test('Workers AI task routing and per-call list prices', () => {
  assert.equal(localRoute('edit', 'make a plan', false), 'glm')
  assert.equal(localRoute('ask', 'plan a migration', true), 'gemma')
  assert.equal(localRoute('ask', 'hello', false), 'granite')
  assert.equal(localRoute('ask', 'fix the bug', false), 'glm')
  for (const [model, value] of [
    ['glm', 0.001405],
    ['gemma', 0.0016],
    ['granite', 0.000394],
  ])
    assert.ok(Math.abs(price(model, { prompt_tokens: 10000, completion_tokens: 2000 }) - value) < 1e-10)
})
test('OAuth is origin bound, PKCE protected, single-use and owner-only', async (t) => {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync('schema.sql', 'utf8'))
  const DB = {
    prepare(sql) {
      return {
        bind(...params) {
          const stm = db.prepare(sql)
          return { run: () => stm.run(...params), first: () => stm.get(...params) }
        },
      }
    },
  }
  const env = {
    DB,
    OWNER: 'owner@example.org',
    HOST: 'code.example.org',
    GITHUB_CLIENT_ID: 'example',
    GITHUB_CLIENT_SECRET: 'test',
  }
  const origin = 'https://' + env.HOST
  const start = async (site = origin) =>
    oauth(
      new Request(origin + '/api/oauth/start', {
        method: 'POST',
        headers: { origin: site, 'x-orange': '1' },
      }),
      env,
      () => assert.fail(),
    )
  assert.equal((await start('https://other.example.org')).status, 403)
  let saved = 0,
    exchanges = 0,
    id = 74501360,
    scope = 'read:user',
    expected = ''
  const orig = global.fetch
  t.after(() => {
    global.fetch = orig
    db.close()
  })
  global.fetch = async (url, opts) => {
    if (url.endsWith('/user')) return Response.json({ id, login: 'sycu8' })
    assert.equal(opts.body.get('code_verifier'), expected)
    exchanges++
    return Response.json({ scope, access_token: 'gho_' + 'x'.repeat(32) })
  }
  for (const scenario of ['wrong owner', 'too broad', 'expired', 'valid']) {
    id = scenario === 'wrong owner' ? 1 : 74501360
    scope = scenario === 'too broad' ? 'repo' : 'read:user'
    const r = await start(),
      cookie = r.headers.get('set-cookie').split(';')[0],
      url = new URL((await r.json()).url)
    assert.equal(url.searchParams.get('scope'), 'read:user')
    assert.match(r.headers.get('set-cookie'), /HttpOnly/)
    expected = cookie.split('=')[1]
    const state = url.searchParams.get('state')
    const cb = (s, c) =>
      oauth(
        new Request(origin + '/api/oauth/callback?code=test&state=' + s, { headers: { cookie: c } }),
        env,
        async () => {
          saved++
        },
      )
    if (scenario === 'expired') db.exec("UPDATE settings SET value=json_set(value,'$.exp',0)")
    assert.equal((await cb('x'.repeat(43), cookie)).status, 403)
    assert.equal((await cb(state, '__Host-orange-state=' + 'a'.repeat(43))).status, 403)
    assert.equal((await cb(state, cookie)).status, scenario === 'valid' ? 303 : 403)
    assert.equal((await cb(state, cookie)).status, 403)
  }
  assert.equal(saved, 1)
  assert.equal(exchanges, 3)
})
