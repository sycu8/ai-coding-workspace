import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { routingInput, interpret, candidates, guidance } from '../src/auto.ts'

const src = await build({
  stdin: {
    contents:
      'export * from "./src/repo-index"; export * from "./src/studio";export * from "./src/projects"',
    resolveDir: process.cwd(),
  },
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
})
const { indexStatus, advance, recall, upsert } = await import(
  'data:text/javascript;base64,' + Buffer.from(src.outputFiles[0].text).toString('base64')
)
test('Auto gives Clef the current goal, context and allowed strategies without granting write authority', () => {
  const b = {
    task: 'continue',
    history: 'original goal',
    mode: 'ask',
    project: '1',
    memory: { notes: 'build a cart', related: [['cart.ts', 'prices']] },
    files: { 'cart.ts': 'omitted code' },
  }
  const q = routingInput(b, ['astra'], false)
  assert.equal(q.model, 'clef-2')
  assert.match(q.state, /original goal/)
  assert.match(q.state, /build a cart/)
  assert.doesNotMatch(q.state, /omitted code/)
  assert.ok(!q.questions.editor && !q.questions.primary.criteria.grok)
  assert.ok(!q.questions.method.criteria.focused)
  const d = interpret(b, {
    answers: {
      level: { choice: 'hard' },
      method: { choice: 'synthesize' },
      primary: { choice: 'astra' },
    },
  })
  assert.match(guidance(d.method), /Synthesize/)
  assert.equal(candidates(b, d, ['astra', 'grok'], false).chosen, 'astra')
  assert.equal(candidates(b, d, ['grok'], false).fallback, 'grok')
  assert.ok(!candidates(b, d, ['astra'], true).allowed.includes('astra'))
  assert.equal(interpret(b, { answers: { level: 'simple', method: 'focused' } }).method, 'investigate')
  assert.equal(interpret(b, null).level, 'unknown')
})
test('Auto selects the planner and editor independently and ignores unavailable or blocked models', () => {
  const b = { mode: 'edit', task: 'fix', files: {} }
  const d = interpret(b, {
    answers: { level: 'hard', method: 'focused', primary: 'astra', editor: 'grok' },
  })
  assert.equal(d.method, 'planned')
  assert.equal(candidates({ ...b, mode: 'plan' }, d, ['astra', 'grok'], false).chosen, 'astra')
  assert.equal(candidates(b, d, ['astra', 'grok'], false).chosen, 'grok')
  assert.deepEqual(candidates({ ...b, blocked: ['grok'] }, d, ['grok'], false).allowed, ['glm', 'gemma'])
  assert.equal(interpret(b, { answers: { level: 'simple', method: 'focused' } }).method, 'focused')
  assert.equal(interpret(b, null).method, 'planned')
  assert.throws(() => routingInput({ ...b, history: 'sk-' + 'a'.repeat(25) }, [], false), /Sensitive/)
})
test('Automatic indexing rotates active repos, filters secrets and reuses blobs across revisions with isolated retrieval', async () => {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ['DB'],
    r2Buckets: ['REPOSITORIES'],
  })
  const orig = global.fetch
  try {
    const db = await mf.getD1Database('DB'),
      bucket = await mf.getR2Bucket('REPOSITORIES')
    for (const line of readFileSync('schema.sql', 'utf8').trim().split('\n'))
      await db.prepare(line).run()
    const now = Date.now()
    for (const id of ['1', '2', '3']) {
      await db
        .prepare(upsert)
        .bind(id, 'sycu8/p' + id, 'main', +(id === '1'), +(id === '3'))
        .run()
      await db.prepare('INSERT INTO repo_sync VALUES(?,?,?)').bind(id, 'first', now).run()
    }
    const vectors = new Map(),
      inputs = [],
      reads = []
    const env = {
      DB: db,
      REPOSITORIES: bucket,
      MEMORY: {
        upsert: async (rows) => {
          for (const r of rows) vectors.set(r.id, r)
        },
        deleteByIds: async (ids) => ids.forEach((id) => vectors.delete(id)),
        query: async () => ({ matches: [...vectors.values()] }), // intentionally mix project results
      },
      AI: { run: async () => ({ data: [Array(1024).fill(1)] }) },
    }
    let sha = 'e'.repeat(40),
      version = 0,
      fail = true
    const contents = [
      'export const price=1',
      'api_key="unacceptableVALUE"',
      'export const amount=2',
      'other project',
      'const total=3',
    ]
    const oid = (n) => String(n).repeat(40)
    global.fetch = async (url, opt) => {
      assert.equal(opt.headers.Authorization, 'Bearer saved')
      const id = url.includes('/p1') ? '1' : url.includes('/p2') ? '2' : '3'
      assert.notEqual(id, '3')
      if (url.endsWith('/p' + id)) return Response.json({ id: +id, default_branch: 'main' })
      if (url.includes('/commits/')) return Response.json({ sha })
      if (url.includes('/git/trees/'))
        return Response.json({
          tree: (id === '2'
            ? [['other.ts', 3]]
            : [
                ['src/price.ts', 0],
                ['.env', 0],
                ['src/config.js', 1],
                ['src/data.ts', version ? 4 : 2],
                ['src/link.ts', 0],
                ['node_modules/index.js', 0],
              ]
          ).map(([path, i]) => ({
            path,
            sha: oid(i),
            type: 'blob',
            mode: path.includes('link') ? '120000' : '100644',
            size: contents[i].length,
          })),
        })
      const blob = url.split('/').at(-1)
      assert.match(blob, /^[0-9]{40}$/)
      reads.push(blob)
      return Response.json({
        sha: blob,
        encoding: 'base64',
        content: btoa(contents[+blob[0]]),
        size: 20,
      })
    }
    const run = (offset, token = 'saved') =>
      advance(
        env,
        token,
        async (id, text) => {
          if (fail) {
            fail = false
            throw Error('embedding failed')
          }
          inputs.push(...text)
          return text.map(() => Array(1024).fill(1))
        },
        now + offset,
      )
    assert.equal(await run(0, ''), false)
    await run(1)
    assert.equal((await indexStatus(env, '1')).status, 'Retry pending')
    await run(2)
    assert.equal((await indexStatus(env, '2')).count, 1)
    await run(910000)
    const state = await indexStatus(env, '1')
    assert.equal(state.status, 'Indexed')
    assert.equal(state.count, 2)
    assert.equal(state.skipped, 1)
    assert.equal(state.total, 3)
    assert.equal((await indexStatus(env, '3')).status, 'Queued')
    assert.doesNotMatch(inputs.join(' '), /unacceptable/)
    assert.equal(await run(920000), false)
    assert.equal(vectors.size, 3)
    assert.equal((await bucket.list({ prefix: 'repositories/1/' })).objects.length, 3)
    const query = async (rev, files = {}) => {
      const b = {
        project: '1',
        repo: 'sycu8/p1',
        sha: rev,
        task: 'prices',
        files,
        memory: { history: [] },
      }
      await recall(env, b, async () => {})
      return b.memory.related || []
    }
    assert.deepEqual(await query('f'.repeat(40)), [])
    assert.deepEqual(await query(sha), [
      ['src/price.ts', contents[0]],
      ['src/data.ts', contents[2]],
    ])
    assert.deepEqual(await query(sha, { 'src/price.ts': 'unsaved' }), [['src/data.ts', contents[2]]])
    const job = {
      mode: 'edit',
      model: 'auto',
      project: '1',
      repo: 'sycu8/p1',
      sha,
      task: 'fix prices',
      files: { 'src/data.ts': 'edited' },
      memory: { history: [] },
    }
    const opened = {}
    await recall(env, job, async () => {}, opened)
    assert.deepEqual(opened, { 'src/price.ts': contents[0] })
    assert.equal(job.files['src/data.ts'], 'edited')
    assert.equal(job.sourcePaths[0], 'src/price.ts')
    version++
    sha = 'a'.repeat(40)
    await db.prepare("UPDATE repo_sync SET pushed='changed' WHERE id='1'").run()
    reads.length = 0
    await run(930000)
    await run(940000)
    assert.deepEqual(reads, [oid(4)])
    assert.equal(vectors.size, 3)
    assert.deepEqual(await query('e'.repeat(40)), [])
    assert.deepEqual(await query(sha), [
      ['src/price.ts', contents[0]],
      ['src/data.ts', contents[4]],
    ])
    await db.prepare("UPDATE projects SET archived=1 WHERE id='1'").run()
    assert.deepEqual(await query(sha), [])
  } finally {
    global.fetch = orig
    await mf.dispose()
  }
})
test('The deployed Durable Object can wake, read its binding and index a pinned GitHub source without an open tab', async () => {
  const script = readFileSync('dist/worker.js', 'utf8')
    .replace(
      'async alarm(){',
      `async alarm(){
 this.env.MEMORY={upsert:async rows=>{if(rows[0].namespace!=='r41')throw Error('namespace')}}
 this.env.AI={run:async(m,q)=>({data:q.text.map(()=>Array(1024).fill(0.1))})}
 `,
    )
    .replace(
      /(\w+) as default};\s*$/,
      (_, name) =>
        name +
        ' as app};export default {async fetch(req,env){await env.AGENT.get(env.AGENT.idFromName("auto-repository-index")).wakeIndex();return new Response("ok")}}',
    )
  const sha = 'a'.repeat(40),
    blob = 'b'.repeat(40)
  const mf = new Miniflare({
    modules: true,
    script,
    compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    r2Buckets: ['REPOSITORIES'],
    durableObjects: { AGENT: 'Agent' },
    bindings: { MEMORY: true, GITHUB_TOKEN: 'mock', GATEWAY: 'example' },
    outboundService: async (r) => {
      if (r.url.endsWith('/p41')) return Response.json({ id: 41, default_branch: 'main' })
      if (r.url.includes('/commits/')) return Response.json({ sha })
      if (r.url.includes('/git/trees/'))
        return Response.json({
          tree: [{ type: 'blob', mode: '100644', path: 'src/app.ts', sha: blob, size: 9 }],
        })
      return Response.json({ sha: blob, encoding: 'base64', size: 9, content: btoa('const x=1') })
    },
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const line of readFileSync('schema.sql', 'utf8').trim().split('\n'))
      await db.prepare(line).run()
    await db.prepare(upsert).bind('41', 'sycu8/p41', 'main', 1, 0).run()
    await db.prepare('INSERT INTO repo_sync VALUES(?,?,?)').bind('41', 'latest', Date.now()).run()
    assert.equal((await mf.dispatchFetch('https://example.com')).status, 200)
    let progress
    for (let n = 0; n < 60; n++) {
      await new Promise((r) => setTimeout(r, 80))
      progress = await db.prepare("SELECT value FROM settings WHERE key='repoIndex:41'").first('value')
      if (progress) break
    }
    assert.ok(progress)
    assert.equal(JSON.parse(progress).status, 'Indexed', progress)
    assert.equal(JSON.parse(progress).count, 1)
  } finally {
    await mf.dispose()
  }
})
