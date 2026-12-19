import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
import { fleet, inventory } from '../src/fleet.ts'
const bundle = await build({
  entryPoints: ['src/studio.ts'],
  platform: 'node',
  bundle: true,
  format: 'esm',
  write: false,
})
const { analyze, indexProject, recall, vectorStatus } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
)
test('Vision validates local frames, excludes external URLs and meters voice separately', async () => {
  const calls = [],
    usage = []
  const env = {
    AI: {
      run: async (m, b, opts) => {
        assert.equal(opts.gateway.collectLog, false)
        calls.push(m)
        if (m.includes('whisper')) return { text: 'test' }
        assert.equal(b.messages[1].content[1].type, 'image_url')
        return { response: 'ok' }
      },
    },
  }
  const meter = (m) => usage.push(m)
  const input = { task: 'summary', kind: 'flow', image: 'data:image/jpeg;base64,/9j/AAAA' }
  await assert.rejects(analyze(env, { ...input, image: 'https://example.com/' }, meter))
  await assert.rejects(analyze(env, { ...input, audio: 'bad' }, meter))
  assert.equal(calls.length, 0)
  const wav = Buffer.alloc(32044)
  wav.write('RIFF')
  wav.write('WAVEfmt ', 8)
  wav.write('data', 36)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24)
  wav.writeUInt16LE(16, 34)
  wav.writeUInt32LE(32000, 40)
  const result = await analyze(env, { ...input, audio: wav.toString('base64') }, meter)
  assert.equal(result.transcript, 'test')
  assert.deepEqual(usage, ['whisper', 'gemma'])
  const voice = await analyze(env, { kind: 'speech', audio: wav.toString('base64') }, meter)
  assert.equal(voice.answer, 'test')
  assert.deepEqual(usage.slice(2), ['whisper'])
  await assert.rejects(analyze(env, { kind: 'speech' }, meter))
  await analyze(env, { ...input, kind: 'ocr' }, meter)
  assert.equal(usage.at(-1), 'gemma')
})
test('D1 snapshot, namespace and commit prevent cross-project retrieval; deletion and secret guard', async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response('ok')}}",
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    for (const id of ['1', '2'])
      await db
        .prepare("INSERT INTO projects(id,repo,branch,private,archived) VALUES(?,?,'main',1,0)")
        .bind(id, 'sycu8/p' + id)
        .run()
    let vectors = [],
      calls = 0
    const env = {
      DB: db,
      AI: {
        run: async (m, b) => {
          calls++
          return { data: b.text.map(() => Array(1024).fill(0.1)) }
        },
      },
      MEMORY: {
        upsert: async (rows) => vectors.push(...rows),
        query: async (q, o) => {
          assert.equal(o.namespace, 'p1')
          return { matches: vectors }
        },
        deleteByIds: async (ids) => (vectors = vectors.filter((x) => !ids.includes(x.id))),
      },
    }
    const meter = () => {},
      sha = 'a'.repeat(40)
    for (const id of ['1', '2'])
      await indexProject(
        env,
        { id, repo: 'sycu8/p' + id, sha, files: { 'index.ts': 'only ' + id } },
        meter,
      )
    assert.equal((await vectorStatus(env, '1')).count, 1)
    assert.equal(vectors[1].namespace, 'p2')
    const b = { project: '1', task: 'help', sha, files: {}, memory: { history: [] } }
    await recall(env, { ...b, sha: 'b'.repeat(40) }, meter)
    assert.equal(calls, 2)
    await recall(env, b, meter)
    assert.deepEqual(b.memory.related, [['index.ts', 'only 1']])
    await assert.rejects(
      indexProject(
        env,
        { id: '1', repo: 'sycu8/p1', sha, files: { 'a.js': 'ghp_' + 'a'.repeat(30) } },
        meter,
      ),
    )
    await indexProject(env, { id: '1', clear: true }, meter)
    assert.equal(vectors.length, 1)
    assert.equal((await vectorStatus(env, '1')).count, 0)
  } finally {
    await mf.dispose()
  }
})
test('Workers and Pages rollback require matching active version, successful target and exact approval', async () => {
  const orig = global.fetch
  const env = { ACCOUNT: 'test', DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) } }
  const from = 'a'.repeat(32),
    to = 'b'.repeat(32)
  try {
    for (const kind of ['worker', 'pages']) {
      let active = from,
        writes = 0
      global.fetch = async (url, req) => {
        let result
        if (req.method === 'POST') {
          writes++
          if (kind === 'worker') assert.equal(JSON.parse(req.body).versions[0].version_id, to)
          else assert.ok(url.endsWith(to + '/rollback'))
          active = to
          result = {}
        } else if (!url.includes('/deployments')) result = { canonical_deployment: { id: active } }
        else if (kind === 'worker')
          result = {
            deployments: [active, to].map((id) => ({ versions: [{ percentage: 100, version_id: id }] })),
          }
        else
          result = [active, to].map((id) => ({
            id,
            latest_stage: { status: 'success' },
            environment: 'production',
          }))
        return Response.json({ success: true, result })
      }
      const b = { op: 'rollback', kind, name: 'demo', from, to, confirm: 'ROLLBACK demo bbbbbbbb' }
      await assert.rejects(fleet(env, 'key', { ...b, confirm: 'no' }))
      await assert.rejects(fleet(env, 'key', { ...b, from: to }))
      assert.equal(writes, 0)
      assert.equal((await fleet(env, 'key', b)).verified, true)
      assert.equal(writes, 1)
    }
  } finally {
    global.fetch = orig
  }
})
test('Fleet paginates Pages independently, normalizes tokens and isolates permission failures', async () => {
  const orig = global.fetch
  const account = 'c'.repeat(32),
    env = { ACCOUNT: 'a'.repeat(32) }
  try {
    let denied = false
    global.fetch = async (url, req) => {
      assert.equal(req.headers.Authorization, 'Bearer demo')
      assert.ok(url.includes('/accounts/' + account + '/'))
      if (url.endsWith('/workers/scripts'))
        return Response.json({ success: true, result: [{ id: 'sample' }] })
      assert.match(url, /per_page=10&page=[12]$/)
      if (denied)
        return Response.json({ errors: [{ code: 10000, message: 'do not echo demo' }] }, { status: 403 })
      return Response.json({
        success: true,
        result: [{ name: 'page' + url.at(-1) }],
        result_info: { total_pages: 2 },
      })
    }
    const list = () => fleet(env, 'Bearer demo', { op: 'list', account })
    const result = await list()
    assert.equal(result.readOnly, true)
    assert.deepEqual(
      result.items.map((x) => x.name),
      ['page1', 'page2', 'sample'],
    )
    denied = true
    const partial = await list()
    assert.equal(partial.items.length, 1)
    assert.match(partial.errors[0], /Pages Read.*403/)
    assert.doesNotMatch(partial.errors[0], /demo/)
    await assert.rejects(fleet(env, 'demo', { op: 'rollback', account }), /read-only/)
    await assert.rejects(fleet(env, 'demo', { op: 'list', account: '../invalid' }), /account ID/)
  } finally {
    global.fetch = orig
  }
})

test('Account discovery requires selection before saving and supports scoped tokens', async () => {
  const orig = global.fetch,
    env = { ACCOUNT: 'a'.repeat(32) },
    token = 't'.repeat(40)
  let writes = 0,
    requests = 0,
    restricted = false,
    deny = false
  try {
    global.fetch = async (url) => {
      if (url.includes('/accounts?')) {
        if (restricted) return new Response('', { status: 403 })
        const page = Number(url.split('page=').at(-1))
        return Response.json({
          success: true,
          result: [{ id: String(page).repeat(32), name: 'Test' }],
          result_info: { total_pages: 2 },
        })
      }
      requests++
      if (deny) return new Response('', { status: 403 })
      return Response.json({ success: true, result: [] })
    }
    const list = (account) =>
      inventory(env, token, { op: 'list', save: true, account }, async () => {
        writes++
      })
    const choices = await list()
    assert.equal(choices.accounts.length, 2)
    assert.equal(requests, 0)
    assert.equal(writes, 0)
    assert.ok((await list(choices.accounts[1].id)).readOnly)
    assert.equal(writes, 1)
    restricted = true
    assert.match((await list()).notice, /workspace account/)
    assert.equal(writes, 2)
    deny = true
    assert.equal((await list()).saved, false)
    assert.equal(writes, 2)
  } finally {
    global.fetch = orig
  }
})
