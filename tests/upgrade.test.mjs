import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { chain, retry, preflight } from '../src/routing.ts'
import { build } from 'esbuild'
const bundle = await build({
  define: { SITE_CODE: JSON.stringify(readFileSync('dist/site.js', 'utf8')) },
  entryPoints: ['src/build.ts'],
  bundle: true,
  format: 'esm',
  write: false,
})
const { publish, siteModule } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
)
test('switch only on quota, once per configured model', async () => {
  assert.deepEqual(chain('grok', ['astra', 'grok']), ['grok', 'astra', 'gemma'])
  assert.deepEqual(chain('gemma', []), ['gemma'])
  let calls = []
  assert.equal(
    await retry(chain('astra', ['astra', 'grok']), async (m) => {
      calls.push(m)
      if (m === 'astra') throw { status: 429 }
      return m
    }),
    'grok',
  )
  assert.deepEqual(calls, ['astra', 'grok'])
  await assert.rejects(
    retry(['astra', 'gemma'], async (m) => {
      throw Error(m)
    }),
    /astra/,
  )
  await assert.rejects(
    retry(['astra', 'gemma'], async () => {
      throw { status: 402 }
    }),
    /quota/i,
  )
})
test('early quota in SSE switches, response already started is preserved', async () => {
  const err = 'data: {"error":{"code":"insufficient_quota"}}\n\n'
  const text = 'data: {"choices":[{"delta":{"content":"Chào"}}]}\n\n'
  const stream = await retry(['astra', 'grok'], (m) =>
    preflight(new Response(m === 'astra' ? err : text + err).body),
  )
  assert.equal(await new Response(stream).text(), text + err)
})
let registry
const env = {
  DB: {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              return registry
            },
            async run() {
              registry = sql.startsWith('UPDATE') ? args[0] : args[1]
              return { meta: { changes: 1 } }
            },
          }
        },
      }
    },
  },
  ZONE_ID: 'a'.repeat(32),
  ACCOUNT: 'account',
  ISSUER: 'https://demo.cloudflareaccess.com',
  OWNER: 'owner@example.org',
}
const input = {
  slug: 'demo',
  html: '<p>hello</p>',
  resources: ['db', 'files', 'state', 'kv'],
  confirm: 'DEPLOY demo.orangecloud.vn',
}
test('protected deployment rejects stale consent, reserved hosts and secrets', async () => {
  for (const slug of ['www', 'code-preview', 'bad.name', 'foo-', '-bar'])
    await assert.rejects(
      publish(env, 'test', { ...input, slug, confirm: 'DEPLOY ' + slug + '.orangecloud.vn' }),
    )
  await assert.rejects(publish(env, 'test', { ...input, confirm: 'PUBLIC demo' }))
  assert.throws(() => siteModule('sk-' + 'x'.repeat(40)))
})
test('provision private app with optional services, prevent collisions and fail closed', async () => {
  const original = global.fetch,
    host = 'demo.orangecloud.vn'
  let version = 'a'.repeat(32),
    site,
    fail = '',
    calls = [],
    bindings
  try {
    global.fetch = async (url, opts) => {
      const path = new URL(url).pathname.replace(/^.*\/accounts\/account/, '')
      const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body
      calls.push(opts.method + ' ' + path)
      let result = []
      if (path.endsWith('/deployments')) {
        if (opts.method === 'POST') version = body.versions[0].version_id
        result = { deployments: [{ versions: [{ version_id: version, percentage: 100 }] }] }
      } else if (path === '/workers/domains' && opts.method === 'GET' && site) result = [site]
      else if (path.endsWith('dns_records')) result = fail === 'dns' ? [{ name: host }] : []
      else if (path === '/access/apps' && opts.method === 'POST') {
        assert.equal(body.policies[0].include[0].email.email, env.OWNER)
        result = { id: 'app', domain: body.domain, aud: 'aud' }
      } else if (path.endsWith('/policies'))
        result =
          fail === 'policy' ? [] : [{ decision: 'allow', include: [{ email: { email: env.OWNER } }] }]
      else if (path === '/d1/database') result = { uuid: 'd1' }
      else if (path === '/storage/kv/namespaces') result = { id: 'kv' }
      else if (path === '/r2/buckets') result = body
      else if (path.endsWith('/subdomain')) {
        assert.deepEqual(body, { enabled: false, previews_enabled: false })
        result = fail === 'preview' ? { enabled: true } : body
      } else if (path.startsWith('/workers/scripts/')) {
        const code = await body.get('site.js').text()
        assert.ok(code.includes(input.html) && !code.includes('test-token'))
        const meta = JSON.parse(await body.get('metadata').text())
        bindings = meta.bindings.map((b) => b.name)
        if (!site) assert.equal(bindings.includes('STATE'), !!meta.migrations)
        else version = 'b'.repeat(32)
      } else if (path === '/workers/domains' && opts.method === 'PUT') {
        assert.equal(body.hostname, host)
        result = body
      }
      return Response.json({ success: true, result })
    }
    for (const resources of [input.resources, []]) {
      const out = await publish(env, 'test-token', { ...input, resources })
      assert.equal(out.url, 'https://' + host)
      assert.ok(calls.at(-1).endsWith('/deployments'))
      assert.equal(bindings.length, 6 + resources.length)
    }
    await publish(env, 'test-token', {
      ...input,
      visibility: 'public',
      confirm: 'PUBLIC ' + host,
      tables: { notes: { title: 'text' } },
    })
    const info = JSON.parse(registry)
    assert.equal(info.visibility, 'public')
    site = { hostname: host, service: info.name }
    const update = {
      ...input,
      visibility: 'public',
      operation: 'update',
      confirm: 'UPDATE ' + host,
      from: info.version,
    }
    await assert.rejects(publish(env, 'test-token', { ...update, from: 'stale' }))
    const changed = await publish(env, 'test-token', update)
    assert.equal(changed.version, 'b'.repeat(32))
    const reverted = await publish(env, 'test-token', {
      ...update,
      from: changed.version,
      operation: 'rollback',
      confirm: 'ROLLBACK ' + host,
      target: info.version,
    })
    assert.equal(reverted.version, info.version)
    site = null
    for (fail of ['dns', 'policy', 'preview']) {
      calls = []
      await assert.rejects(publish(env, 'test-token', input))
      assert.ok(!calls.includes('PUT /workers/domains'))
      if (fail === 'dns') assert.equal(calls.length, 2)
    }
  } finally {
    global.fetch = original
  }
})

import { outputBudget, simpleLocal } from '../src/economy.ts'
import { Stages } from '../src/events.ts'
import { progress } from '../web/events.js'
test('Output adapts to intent, savings and explicit detail. Uncertain classifications defer to Clef.', () => {
  assert.equal(outputBudget('ask', 'short answer', false), 512)
  assert.equal(outputBudget('ask', 'giải thích chi tiết', false), 8192)
  assert.equal(outputBudget('ask', 'detailed example', true), 1024)
  assert.equal(outputBudget('ask', 'plan changes', false), 3072)
  assert.equal(outputBudget('edit', 'short', false), 4096)
  assert.ok(simpleLocal('What is HTTP?', '', 'ask'))
  assert.ok(!simpleLocal('What is the security impact?', '', 'ask'))
  assert.ok(!simpleLocal('hello', 'prior', 'ask'))
  assert.ok(!simpleLocal('hello', '', 'edit'))
})
test('Agent stream handles events, completion and subscriber disconnect', async () => {
  const feed = new Stages()
  const original = global.fetch
  try {
    global.fetch = async () => feed.open()
    const stream = progress('test', new AbortController().signal)
    const first = stream.next()
    feed.send('edit')
    assert.equal((await first).value, 'edit')
    feed.send('review')
    feed.send()
    assert.equal((await stream.next()).value, 'review')
    assert.equal((await stream.next()).done, true)
    const other = feed.open()
    await other.body.cancel()
    feed.send('repair')
  } finally {
    global.fetch = original
  }
})
