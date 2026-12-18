import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
const src = await build({
  stdin: {
    contents: ['automation', 'records', 'intelligence', 'connect', 'github']
      .map((x) => 'export * from "./src/' + x + '"')
      .join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
})
const lib = await import(
  'data:text/javascript;base64,' + Buffer.from(src.outputFiles[0].text).toString('base64')
)
async function run(fn) {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ['DB'],
  })
  const orig = global.fetch
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    await db
      .prepare(
        "INSERT INTO projects(id,repo,branch,private,archived) VALUES('1','sycu8/demo','main',0,0)",
      )
      .run()
    await db.prepare("INSERT INTO settings VALUES('key-github','not-json')").run()
    await fn(db)
  } finally {
    global.fetch = orig
    await mf.dispose()
  }
}
const sha = 'a'.repeat(40)
test('Cache isolation, no reuse after changes, model scoring and FinOps', () =>
  run(async (db) => {
    const b = {
      task: 'read me',
      mode: 'ask',
      model: 'auto',
      cache: true,
      project: '1',
      sha,
      files: { 'a.js': 'code' },
      memory: { notes: 'abc' },
    }
    await lib.saveAnswer(db, b, 'answer')
    assert.match(await (await lib.cached(db, b)).text(), /answer/)
    for (const change of [
      { history: 'next' },
      { sha: 'new' },
      { project: '2' },
      { files: {} },
      { memory: { notes: 'new' } },
      { mode: 'edit' },
    ])
      assert.equal(await lib.cached(db, { ...b, ...change }), undefined)
    const env = {
      DB: db,
      AI: {
        run: async () => ({
          data: [
            [1, 0],
            [1, 0],
          ],
        }),
      },
    }
    assert.equal((await lib.similar(env, { ...b, task: 'another' }, async () => {}))[0].answer, 'answer')
    for (const model of ['astra', 'grok'])
      for (let i = 0; i < 3; i++)
        await db
          .prepare("INSERT INTO project_usage VALUES('1',?,?,'ask',1,1,5,?,0.001)")
          .bind(Date.now(), model, model === 'astra' ? 5000 : 500)
          .run()
    assert.equal(await lib.selectModel(db, ['astra', 'grok'], 'astra'), 'grok')
    const d = await lib.finance(db)
    assert.equal(d.models.length, 2)
    assert.equal(d.stats.n, 6)
    assert.ok(d.forecast >= d.stats.spent)
  }))
test('Concurrent cron claims one review, never publishes, skips unchanged SHA', () =>
  run(async (db) => {
    await lib.plan(db, {
      project: '1',
      due: Date.now() - 500,
      period: 86400000,
      watch: true,
      task: 'review',
      paths: ['a.js'],
    })
    global.fetch = async (url) =>
      Response.json(
        url.includes('/contents/')
          ? { type: 'file', encoding: 'base64', content: btoa('demo'), size: 4 }
          : url.includes('/trees/')
            ? { tree: [] }
            : url.includes('/commits/')
              ? { sha }
              : { default_branch: 'main', id: 1 },
      )
    let calls = 0
    const tick = () =>
      lib.tick(
        db,
        '',
        async (b) => {
          assert.equal(b.mode, 'ask')
          assert.equal(b.publish, undefined)
          calls++
          return 'jobid'
        },
        async () => {},
      )
    await Promise.all([tick(), tick()])
    const row = await db.prepare('SELECT * FROM ' + lib.plans).first()
    assert.equal(calls, 1)
    assert.equal(row.job, 'jobid')
    assert.equal(row.last, sha)
    await db
      .prepare(
        "UPDATE settings SET value=json_set(value,'$.due',?,'$.reviewed',json_extract(value,'$.last')) WHERE key GLOB 'ocplan:*'",
      )
      .bind(Date.now() - 1)
      .run()
    await tick()
    assert.equal(calls, 1)
    await lib.plan(db, { project: '1', remove: row.id })
    assert.equal(await db.prepare('SELECT * FROM ' + lib.plans).first(), null)
  }))
test('Push allowlist, read-only MCP and alert history', () =>
  run(async (db) => {
    await assert.rejects(lib.pushSetup(db, { endpoint: 'https://example.com/demo' }))
    assert.ok((await lib.pushSetup(db, {})).pub.length > 50)
    await lib.alert(db, 'code-preview.orangecloud.vn', async () => undefined, '1', 'Done', 'demo')
    assert.equal((await db.prepare('SELECT * FROM ' + lib.alerts).first()).project, '1')
    const rpc = (name) =>
      lib.mcp(db, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: { id: '1' } },
      })
    assert.equal((await rpc('deploy')).error.code, -32602)
    assert.match((await rpc('project_summary')).result.content[0].text, /sycu8/)
  }))
test('PR rejects moved commits, missing approval, failed checks and drafts', async () => {
  const orig = global.fetch
  let writes = 0,
    draft = false,
    conclusion = 'failure'
  global.fetch = async (url, opts) => {
    if (opts.method === 'POST') {
      writes++
      assert.equal(JSON.parse(opts.body).commit_id, sha)
      return Response.json({})
    }
    return Response.json(
      url.includes('/check-runs')
        ? { check_runs: [{ conclusion }], total_count: 1 }
        : url.includes('/pulls/')
          ? { head: { sha }, state: 'open', draft }
          : { id: 1 },
    )
  }
  try {
    const b = { repo: 'sycu8/demo', projectId: '1', number: 1, sha, confirm: 'APPROVE 1 aaaaaaaa' }
    const approve = (change = {}) => lib.github({ ...b, ...change }, 'key', 'approve')
    await assert.rejects(approve())
    conclusion = 'success'
    draft = true
    await assert.rejects(approve())
    draft = false
    await assert.rejects(approve({ sha: 'b'.repeat(40) }))
    await assert.rejects(approve({ confirm: '' }))
    assert.equal(writes, 0)
    await approve()
    assert.equal(writes, 1)
  } finally {
    global.fetch = orig
  }
})

test('Savings keep workspace and project windows separate and skip media and incomplete usage', () =>
  run(async (db) => {
    assert.deepEqual((await lib.finance(db)).savings.daily, [])
    const now = Date.now()
    for (const [time, model, mode, input, output, cost] of [
      [now, 'glm', 'edit', 1000, 500, 0.0002605],
      [now, 'glm', 'ask', 100, null, 0.01],
      [now, 'glm', 'plan', 10, 50, null],
      [now, 'glm', 'review', 0, 0, 0],
      [now, 'gemma', 'media', 100, 20, 1],
      [now, 'astra', 'ask', 100, 20, 1],
      [now - 86400001, 'granite', 'ask', 2, 3, 0.0001],
    ])
      await db
        .prepare("INSERT INTO telemetry VALUES(?,?,?,'auto',?,?,1,2,?)")
        .bind(time, model, mode, input, output, cost)
        .run()
    await db
      .prepare(
        "INSERT INTO project_usage VALUES('1',?,'gemma','review',500,100,1,2,0.00008),('1',0,'glm','edit',1,1,1,2,1)",
      )
      .bind(now)
      .run()
    const { daily, monthly, rates } = (await lib.finance(db)).savings
    assert.deepEqual(daily, [{ model: 'glm', n: 1, skipped: 3, i: 1000, o: 500, spent: 0.0002605 }])
    assert.deepEqual(monthly, [{ model: 'gemma', n: 1, skipped: 0, i: 500, o: 100, spent: 0.00008 }])
    assert.deepEqual(rates, { grok: [2, 6], astra: [8, 40] })
  }))
