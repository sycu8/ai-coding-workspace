import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
const src = await build({
  stdin: {
    contents: [
      'studio',
      'projects',
      'crew',
      'orchestrator',
      'monitor',
      'automation',
      'records',
      'intelligence',
      'connect',
      'github',
    ]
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
    const follow = { ...b, model: 'astra', history: 'same conversation' }
    await lib.saveAnswer(db, follow, 'follow-up')
    assert.match(await (await lib.cached(db, follow)).text(), /follow-up/)
    for (const change of [
      { history: 'other' },
      { model: 'grok' },
      { attachments: [] },
      { workspaceDigest: 'changed' },
    ])
      assert.equal(await lib.cached(db, { ...follow, ...change }), undefined)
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
    assert.equal(await lib.selectModel(db, ['astra', 'grok'], 'astra', 'edit', true), 'astra')
    assert.equal(await lib.selectModel(db, ['astra'], 'astra', 'ask', true), 'astra')
    await db
      .prepare("UPDATE project_usage SET cost=CASE WHEN model='astra' THEN 0.00001 ELSE 1 END")
      .run()
    assert.equal(await lib.selectModel(db, ['astra', 'grok'], 'grok', 'ask', false), 'astra')
    assert.equal(await lib.selectModel(db, ['astra', 'grok'], 'astra', 'ask', true), 'grok')
    await db.prepare('UPDATE project_usage SET cost=0.001').run()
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

async function startGroup(db) {
  const brief = {
    project: '1',
    scope: 'project:1',
    repo: 'sycu8/demo',
    mode: 'ask',
    task: 'Review the project',
    files: { 'index.ts': 'const x=1' },
    focus: 'index.ts',
  }
  await lib.enqueue(db, 'group', brief)
  assert.ok(await lib.claimJob(db, 'group'))
  return brief
}
const allRoles = async (questions) => ({
  answers: Object.fromEntries(Object.keys(questions).map((k) => [k, 0.95])),
  cost: 0.001,
})
test('Clef selects ten concurrent specialists, reserves all slots and synthesizes once', () =>
  run(async (db) => {
    const brief = await startGroup(db)
    await db.prepare("INSERT INTO settings VALUES('key-astra','mock'),('key-grok','mock')").run()
    await lib.enqueue(db, 'next', brief)
    let active = 0,
      peak = 0,
      merges = 0
    const models = []
    const result = await lib.orchestrate(db, 'group', brief, allRoles, async (input) => {
      assert.equal(input.mode, 'ask')
      assert.equal(input.publish, undefined)
      if (input.plan) {
        assert.equal(JSON.parse(input.plan).length, 10)
        assert.equal(active, 0)
        merges++
        return { model: 'gemma', summary: 'Combined', cost: 0.01 }
      }
      models.push(input.model)
      peak = Math.max(peak, ++active)
      assert.equal(await lib.claimJob(db, 'next'), null)
      active--
      return { summary: input.task, model: input.model, cost: 0.001 }
    })
    assert.equal(peak, 10)
    assert.equal(merges, 1)
    assert.equal(result.summary, 'Combined')
    assert.ok(Math.abs(result.cost - 0.021) < 1e-8)
    assert.ok(models.includes('astra') && models.includes('grok') && models.includes('workers'))
    assert.ok(await lib.claimJob(db, 'next'))
  }))
test('Budget and provider cooldown narrow reservations then restore capacity', () =>
  run(async (db) => {
    const brief = await startGroup(db)
    await db.prepare("INSERT INTO project_budget VALUES('1',1)").run()
    await db
      .prepare("INSERT INTO project_usage VALUES('1',?,'glm','edit',10,10,0,0,0.8)")
      .bind(Date.now())
      .run()
    assert.equal(await lib.reserve(db, 'group', 10, 'budget'), 2)
    await db.prepare('DELETE FROM project_usage').run()
    await lib.throttle(db)
    assert.equal(await lib.reserve(db, 'group', 10, 'rate'), 2)
    await db.prepare("UPDATE settings SET value='0' WHERE key='queue:cooldown'").run()
    assert.equal(await lib.reserve(db, 'group', 10, 'restored'), 10)
    await db
      .prepare("INSERT INTO project_usage VALUES('1',?,'glm','edit',10,10,0,0,1)")
      .bind(Date.now())
      .run()
    await assert.rejects(
      lib.orchestrate(db, 'group', brief, allRoles, async () => {
        throw Error('unexpected')
      }),
      /budget/,
    )
  }))
test('Invalid decisions stay local, failed specialists are marked, cancellation prevents synthesis', () =>
  run(async (db) => {
    const brief = await startGroup(db)
    const single = await lib.orchestrate(
      db,
      'group',
      brief,
      async () => ({ answers: {} }),
      async (input) => {
        assert.equal(input.model, 'workers')
        return { summary: 'Local', model: 'glm', cost: 0 }
      },
    )
    assert.equal(single.specialists.length, 1)
    let index = 0
    const partial = await lib.orchestrate(db, 'group', brief, allRoles, async (input) => {
      if (!index++ || input.plan) throw Error('unavailable')
      return { summary: 'Finding', model: 'glm', cost: 0 }
    })
    assert.match(partial.summary, /Partial results/)
    assert.equal(partial.specialists.filter((x) => x.model === 'unavailable').length, 1)
    let calls = 0
    await assert.rejects(
      lib.orchestrate(
        db,
        'group',
        brief,
        async (schema) => {
          await db.prepare("UPDATE jobs SET state='stopping' WHERE id='group'").run()
          return allRoles(schema)
        },
        async () => {
          calls++
        },
      ),
      /Stopped/,
    )
    assert.equal(calls, 0)
  }))

test('One project and commit scoped D1 and Vectorize retrieval feeds all specialists', () =>
  run(async (db) => {
    const brief = {
      ...(await startGroup(db)),
      sha,
      model: 'crew',
      mode: 'edit',
      files: { 'index.ts': 'source', 'index.test.ts': 'tests' },
    }
    await lib.remember(db, { ...brief, sha: 'b'.repeat(40) }, 'stale', 'Workers AI', 'different')
    await lib.remember(db, brief, 'correct', 'Workers AI', 'matching')
    let vectors = [],
      queries = 0
    const e = {
      DB: db,
      AI: { run: async (m, b) => ({ data: b.text.map(() => Array(1024).fill(0.1)) }) },
      MEMORY: {
        upsert: async (rows) => (vectors = rows),
        query: async (q, opts) => {
          assert.equal(opts.namespace, 'p1')
          queries++
          return { matches: vectors }
        },
      },
    }
    await lib.indexProject(
      e,
      { id: '1', repo: brief.repo, sha, files: { 'other.ts': 'extra context' } },
      async () => {},
    )
    await lib.enrich(db, brief)
    await lib.recall(e, brief, async () => {})
    const result = await lib.orchestrate(
      db,
      'group',
      brief,
      async () => ({ answers: { implementation: 1, tests: 1 }, cost: 0 }),
      async (input) => {
        assert.doesNotMatch(JSON.stringify(input.memory), /stale/)
        assert.match(JSON.stringify(input.memory), /correct/)
        assert.match(JSON.stringify(input.memory), /extra context/)
        if (input.mode === 'ask') return { model: 'glm', summary: 'Overview', cost: 0 }
        const paths = Object.keys(input.files)
        assert.equal(paths.length, 1)
        const live = JSON.parse(
          await db.prepare("SELECT result FROM jobs WHERE id='group'").first('result'),
        )
        assert.equal(live.agents.length, 2)
        assert.equal(live.slots, 2)
        return {
          model: 'glm',
          summary: 'Change',
          cost: 0.01,
          usage: { prompt_tokens: 14, completion_tokens: 4 },
          updated: { [paths[0]]: 'new' },
        }
      },
    )
    assert.equal(queries, 1)
    assert.deepEqual(result.updated, { 'index.ts': 'new', 'index.test.ts': 'new' })
    assert.equal(
      result.agents.every((a) => a.state === 'done' && a.input === 14 && a.output === 4),
      true,
    )
    assert.equal(result.shared.history, 1)
    assert.equal(result.shared.vectors, 2)
    assert.equal(result.patches.length, 2)
  }))
test('Team memory bounds retained vectors, rejects secrets and isolates commits without manual indexing', () =>
  run(async (db) => {
    let vectors = [],
      embeds = 0
    const env = {
      DB: db,
      AI: {
        run: async () => {
          embeds++
          return { data: [Array(1024).fill(0.2)] }
        },
      },
      MEMORY: {
        upsert: async (rows) => vectors.push(...rows),
        deleteByIds: async (ids) => (vectors = vectors.filter((v) => !ids.includes(v.id))),
        query: async () => ({ matches: vectors }),
      },
    }
    const brief = {
      project: '1',
      repo: 'sycu8/demo',
      task: 'Review',
      sha,
      files: {},
      memory: { history: [] },
    }
    const meter = async () => {}
    for (let i = 0; i < 9; i++)
      assert.equal(await lib.saveTeamMemory(env, brief, 'Result ' + i, meter), true)
    assert.equal(vectors.length, 8)
    assert.equal(await lib.saveTeamMemory(env, brief, 'Result 8', meter), true)
    assert.equal(await lib.saveTeamMemory(env, brief, 'sk-' + 'a'.repeat(40), meter), false)
    await lib.recall(env, { ...brief, sha: 'b'.repeat(40) }, meter)
    assert.equal(embeds, 9)
    await lib.recall(env, brief, meter)
    assert.equal(brief.memory.related.length, 2)
    assert.equal(embeds, 10)
    await lib.indexProject(env, { id: '1', clear: true }, meter)
    assert.equal(vectors.length, 0)
  }))

test('Semantic cache reuses embeddings, guards meaning and respects context and expiry', () =>
  run(async (db) => {
    const b = {
      task: 'Explain getOrderTotal in orders.ts v2',
      project: '1',
      repo: 'sycu8/demo',
      sha,
      mode: 'ask',
      model: 'workers',
      history: '',
      cache: true,
      semantic: true,
      memory: { notes: 'source', history: [] },
      files: { 'orders.ts': 'code' },
      workspaceDigest: 'first',
      indexVersion: 9,
    }
    await lib.saveAnswer(db, b, 'Cached answer')
    const batches = []
    const env = {
      DB: db,
      AI: {
        run: async (model, { text }) => {
          assert.equal(model, '@cf/baai/bge-m3')
          batches.push(text.length)
          return { data: text.map(() => [1, 0]) }
        },
      },
    }
    let tracked = 0
    const hit = async (patch) =>
      lib.semantic(env, { ...b, ...patch }, async () => {
        tracked++
      })
    const task = 'Please describe getOrderTotal in orders.ts v2?'
    assert.match(await (await hit({ task })).text(), /Semantic cache/)
    assert.match(await (await hit({ task })).text(), /Cached answer/)
    assert.deepEqual(batches, [2, 1])
    assert.equal(tracked, 2)
    for (const change of [
      { task: 'Explain getOrderTotal in orders.ts v3' },
      { task: 'Explain getOrderTotal in users.ts v2' },
      { task: 'Do not explain getOrderTotal in orders.ts v2' },
      { task: 'Explain getOrderTotal in orders.ts v2 without tests' },
      { mode: 'edit' },
      { compact: false },
      { cache: false },
      { semantic: false },
      { model: 'auto' },
      { history: 'follow up' },
      { workspaceDigest: 'other' },
      { indexVersion: 11 },
      { sha: 'b'.repeat(40) },
      { project: '2' },
      { memory: { notes: 'source', history: [['changed']] } },
    ]) {
      assert.equal(await hit({ task, ...change }), undefined)
    }
    assert.equal(tracked, 2)
    env.AI.run = async () => ({ data: [[0, 1]] })
    assert.equal(await hit({ task }), undefined)
    env.AI.run = async () => ({ data: [[0, 0]] })
    assert.equal(await hit({ task }), undefined)
    await db
      .prepare("UPDATE settings SET value=json_set(value,'$.created',0) WHERE key LIKE 'occache:%'")
      .run()
    assert.equal(await lib.cached(db, b), undefined)
    assert.equal(await hit({ task }), undefined)
  }))
test('Cache does not retain credentials or incomplete oversized answers', () =>
  run(async (db) => {
    const b = {
      task: 'Explain settings',
      mode: 'ask',
      model: 'workers',
      cache: true,
      project: '1',
      sha,
      memory: { notes: '' },
      files: {},
    }
    const secret = 'sk-' + 'a'.repeat(35)
    for (const [change, answer] of [
      [{}, secret],
      [{}, 'x'.repeat(16000)],
      [{ task: secret }, 'ok'],
      [{ files: { 'a.js': secret } }, 'ok'],
    ])
      await lib.saveAnswer(db, { ...b, ...change }, answer)
    assert.equal(
      (await db.prepare("SELECT COUNT(*) n FROM settings WHERE key LIKE 'occache:%'").first()).n,
      0,
    )
  }))
