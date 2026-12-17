import test from 'node:test'
import assert from 'node:assert/strict'
import { Miniflare } from 'miniflare'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { readFileSync } from 'node:fs'
test('child worker checks JWT and isolates four storage adapters', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const key = { ...(await exportJWK(publicKey)), kid: 'kid' }
  const HOST = 'demo.orangecloud.vn',
    ISSUER = 'https://demo.cloudflareaccess.com',
    OWNER = 'owner@example.org',
    AUD = 'child'
  const mf = new Miniflare({
    modules: true,
    script: 'const SITE_HTML="Demo";' + readFileSync('dist/site.js', 'utf8'),
    compatibilityDate: '2026-07-01',
    bindings: { HOST, ISSUER, OWNER, AUD, TABLES: JSON.stringify({ notes: { title: 'text' } }) },
    d1Databases: ['DB'],
    r2Buckets: ['FILES'],
    kvNamespaces: ['KV'],
    durableObjects: { STATE: { className: 'AppState', useSQLite: true } },
    outboundService: async () => Response.json({ keys: [key] }),
  })
  try {
    const db = await mf.getD1Database('DB')
    await db.prepare('CREATE TABLE records(k TEXT PRIMARY KEY,v TEXT NOT NULL)').run()
    const origin = 'https://' + HOST
    const jwt = await new SignJWT({ email: OWNER })
      .setProtectedHeader({ alg: 'RS256', kid: 'kid' })
      .setIssuer(ISSUER)
      .setAudience(AUD)
      .setExpirationTime('1m')
      .sign(privateKey)
    const headers = { 'Cf-Access-Jwt-Assertion': jwt, 'content-type': 'application/json', origin }
    assert.equal((await mf.dispatchFetch(origin)).status, 403)
    assert.equal((await mf.dispatchFetch('https://demo.workers.dev', { headers })).status, 403)
    assert.equal(await (await mf.dispatchFetch(origin, { headers })).text(), 'Demo')
    await db.prepare('CREATE TABLE app_notes(id TEXT PRIMARY KEY,title TEXT NOT NULL)').run()
    const url = origin + '/api/data/notes'
    const add = (body) => mf.dispatchFetch(url, { headers, method: 'POST', body: JSON.stringify(body) })
    assert.equal((await add({ title: 42 })).status, 400)
    assert.equal((await add({ title: 'demo' })).status, 201)
    assert.equal((await (await mf.dispatchFetch(url, { headers })).json())[0].title, 'demo')
    for (const name of ['db', 'files', 'kv', 'state']) {
      const url = origin + '/api/store/' + name + '/test'
      const payload = { method: 'PUT', body: JSON.stringify({ name }), headers }
      assert.equal(
        (
          await mf.dispatchFetch(url, {
            ...payload,
            headers: { ...headers, origin: 'https://other.example' },
          })
        ).status,
        403,
      )
      assert.equal((await mf.dispatchFetch(url, payload)).status, 200)
      assert.deepEqual(await (await mf.dispatchFetch(url, { headers })).json(), { name })
    }
  } finally {
    await mf.dispose()
  }
})
test('public page does not make D1 or storage public', async () => {
  const mf = new Miniflare({
    modules: true,
    script: 'const SITE_HTML="Demo";' + readFileSync('dist/site.js', 'utf8'),
    compatibilityDate: '2026-07-01',
    bindings: { HOST: 'demo.orangecloud.vn', VISIBILITY: 'public' },
    durableObjects: { STATE: { className: 'AppState', useSQLite: true } },
  })
  try {
    const origin = 'https://demo.orangecloud.vn'
    assert.equal((await mf.dispatchFetch(origin)).status, 200)
    for (const path of ['/api/data/notes', '/api/store/db/secret'])
      assert.equal((await mf.dispatchFetch(origin + path)).status, 403)
  } finally {
    await mf.dispose()
  }
})
