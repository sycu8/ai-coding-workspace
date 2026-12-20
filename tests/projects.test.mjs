import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
import {
  timeline,
  expireJobs,
  agentWindow,
  curate,
  knowledge,
  updateKnowledge,
  upsert,
  events,
  enrich,
  remember,
  chooseFiles,
  sync,
} from '../src/projects.ts'
const result = await build({
  stdin: {
    contents:
      readFileSync('src/index.ts', 'utf8').replace(
        "import { DurableObject } from 'cloudflare:workers'",
        'class DurableObject {}',
      ) + '\nexport {team,vault,generate,planBrowserFlow}',
    loader: 'ts',
    resolveDir: process.cwd() + '/src',
  },
  platform: 'node',
  bundle: true,
  format: 'esm',
  write: false,
})
const { team, vault, generate, planBrowserFlow } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
)
test('D1 project memory isolation, rename, file selection, team handoff in both directions', async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response('ok')}}",
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    for (let i of ['1', '2'])
      await db
        .prepare(upsert)
        .bind(i, 'sycu8/repo' + i, 'main', 0, 0)
        .run()
    const a = {
      project: '1',
      repo: 'sycu8/repo1',
      sha: 'a'.repeat(40),
      task: 'change title',
      history: '',
      mode: 'edit',
      model: 'auto',
      focus: 'page.js',
      files: { 'page.js': 'old' },
    }
    await remember(db, a, 'private first project', 'manual', 'eid')
    await db.prepare("UPDATE projects SET notes='design decision' WHERE id='1'").run()
    const b = { ...a, project: '2', repo: 'sycu8/repo2' }
    await enrich(db, b)
    assert.equal(b.memory.history.length, 0)
    assert.equal(b.memory.notes, '')
    await assert.rejects(enrich(db, { ...a, project: '2' }))
    await enrich(db, a)
    assert.equal(a.memory.history.length, 1)
    assert.equal(a.memory.notes, 'design decision')
    const orig = global.fetch
    try {
      global.fetch = async (url) =>
        Response.json([
          {
            id: 1,
            owner: { id: 74501360 },
            full_name: 'sycu8/renamed',
            default_branch: 'dev',
            private: false,
            archived: false,
          },
        ])
      await sync(db, '')
    } finally {
      global.fetch = orig
    }
    assert.equal((await events(db, '1')).length, 1)
    assert.equal(
      (await db.prepare("SELECT notes FROM projects WHERE id='1'").first()).notes,
      'design decision',
    )
    assert.deepEqual(chooseFiles(['x.ts', 'src/hello.ts'], 'change hello.ts', ['x.ts']), [
      'src/hello.ts',
    ])
    const env = { DB: db, HOST: 'local', VAULT: Buffer.alloc(32, 4).toString('base64') }
    for (const [m, p] of [
      ['astra', 'sk-'],
      ['grok', 'xai-'],
    ])
      await vault(env, m, p + 'z'.repeat(30))
    for (const model of ['auto', 'pair'])
      for (const bad of ['openai', 'grok', null]) {
        const calls = []
        env.AI = {
          run: async (m, q) =>
            m.includes('clef')
              ? { answers: { level: 'hard' } }
              : { response: JSON.stringify({ ok: true, note: 'review OK' }) },
          gateway: () => ({
            run: async ({ provider, query }) => {
              assert.equal(query.model, provider === 'openai' ? 'gpt-6.3-astra' : 'grok-4.7')
              calls.push(provider)
              if (provider === bad) return new Response('', { status: bad === 'grok' ? 402 : 429 })
              const messages = query.input || query.messages
              const plan = messages[0].content.startsWith('Architect')
              if (!plan) assert.equal(JSON.parse(messages[1].content).plan, 'the plan')
              return Response.json({
                output_text: plan
                  ? 'the plan'
                  : JSON.stringify({
                      summary: 'done',
                      edits: [{ path: 'page.js', before: 'old', after: 'new' }],
                    }),
              })
            },
          }),
        }
        const stages = []
        const r = await team(env, { ...a, model }, async (s) => {
          stages.push(s)
        })
        assert.deepEqual(stages, [
          'Choosing approach',
          'plan',
          'Read page.js',
          'Editing · grok',
          ...(bad === 'grok' ? ['Switching to astra'] : []),
          'Prepared changes · page.js',
          'No test configured',
          ...(model === 'auto' ? ['Checking changes · Clef 2'] : []),
          'review',
          'Review passed',
        ])
        assert.deepEqual(
          calls,
          bad === 'openai'
            ? ['openai', 'grok', 'grok']
            : bad === 'grok'
              ? ['openai', 'grok', 'openai']
              : ['openai', 'grok'],
        )
        assert.equal(r.updated['page.js'], 'new')
        assert.equal(r.test, null)
        assert.equal(r.approved, true)
      }
  } finally {
    await mf.dispose()
  }
})
import { listProjects, month, overview, enqueue, checkBudget } from '../src/monitor.ts'
test('Vietnam billing month and independent budget stops', async () => {
  assert.equal(month(Date.parse('2026-12-31T17:00:00Z')), Date.parse('2026-12-31T17:00:00Z'))
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response('ok')}}",
    d1Databases: ['DB'],
  })
  const orig = global.fetch
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    const app = (
      await import(
        'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
      )
    ).default
    let list = [
      {
        id: 1,
        owner: { id: 74501360 },
        full_name: 'sycu8/test',
        default_branch: 'main',
        archived: false,
        private: false,
        pushed_at: '2026-12-11',
      },
    ]
    global.fetch = async (url) => {
      assert.match(url, /users\/sycu8\/repos/)
      return Response.json(list)
    }
    const tick = () => app.scheduled({ cron: '*/15 * * * *' }, { DB: db })
    await tick()
    const mode = (id) =>
      db
        .prepare('SELECT value FROM settings WHERE key=?')
        .bind('cacheMode:' + id)
        .first('value')
    assert.equal(await mode(1), 'semantic')
    await db.prepare("UPDATE settings SET value='off' WHERE key='cacheMode:1'").run()
    await db
      .prepare(
        "INSERT INTO projects(id,repo,branch,private,archived) VALUES('2','sycu8/two','main',0,0)",
      )
      .run()
    list.push({ ...list[0], id: 2, full_name: 'sycu8/two' })
    list[0].pushed_at = '2026-12-14'
    await tick()
    assert.equal(await mode(1), 'off')
    assert.equal(await mode(2), null)
    assert.equal(
      (await db.prepare("SELECT pushed FROM repo_sync WHERE id='1'").first()).pushed,
      '2026-12-14',
    )
    const task = (i) => ({ project: i, scope: 'project:' + i })
    await Promise.all([enqueue(db, 'a', task('1')), enqueue(db, 'b', task('2'))])
    await enqueue(db, 'c', task('1'))
    await db.prepare("INSERT INTO project_budget VALUES('1',0.05)").run()
    await db
      .prepare("INSERT INTO project_usage VALUES('1',?,'astra','edit',100,40,300,590,0.05)")
      .bind(Date.now())
      .run()
    await assert.rejects(checkBudget(db, '1'), /budget/)
    await checkBudget(db, '2')
    const view = await overview(db)
    assert.equal(view.sync.count, 2)
    assert.equal(view.rows[0].job, 'queued')
    assert.equal(view.rows[0].spent, 0.05)
    assert.equal(view.rows[0].i, 100)
    assert.equal(view.rows[1].n, 0)
    assert.equal(view.rows[1].job, 'queued')
    assert.equal((await listProjects(db)).find((x) => x.id === '1').budget, 'stop')
    await db
      .prepare("UPDATE jobs SET state='running',result=? WHERE id='a'")
      .bind(JSON.stringify({ stage: 'plan' }))
      .run()
    await db.prepare("UPDATE project_budget SET usd=0.0625 WHERE id='1'").run()
    assert.equal(await checkBudget(db, '1'), false)
    await db.prepare("UPDATE project_budget SET usd=0.06 WHERE id='1'").run()
    assert.equal(await checkBudget(db, '1'), true)
    const live = (await listProjects(db)).find((x) => x.id === '1')
    assert.equal(live.stage, 'plan')
    assert.equal(live.budget, 'save')
    let calls = 0
    const reply = await team(
      {
        DB: db,
        AI: {
          run: async (model, q) => {
            calls++
            assert.match(model, /gemma/)
            assert.equal(q.max_completion_tokens, 1024)
            const input = JSON.parse(q.messages[1].content)
            assert.equal(input.files['a.js'].length, 3600)
            assert.equal(input.history.length, 700)
            assert.equal(input.projectMemory.history.length, 1)
            return { response: 'ok', usage: { input_tokens: 10, output_tokens: 1 } }
          },
        },
      },
      {
        project: '1',
        mode: 'ask',
        task: 'describe',
        model: 'auto',
        history: 'a'.repeat(2000),
        files: { 'a.js': 'b'.repeat(5000) },
        focus: 'a.js',
        memory: { history: [1, 2, 3] },
      },
      async () => {},
    )
    assert.equal(calls, 1)
    assert.match(reply.route, /Savings/)
  } finally {
    global.fetch = orig
    await mf.dispose()
  }
})
test('Auto attempts at most one repair and reviews the combined change', async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response('ok')}}",
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    let attempts = 0
    const env = {
      DB: db,
      AI: {
        run: async (model, body) => {
          if (model.includes('clef')) return { answers: { level: 'hard' } }
          const prompt = body.messages[0].content
          if (prompt.startsWith('Architect')) return { response: 'plan' }
          if (prompt.startsWith('Review')) return { response: '{"ok":true,"note":"ok"}' }
          const n = attempts++
          return {
            response: JSON.stringify({
              summary: 'change',
              edits: [{ path: 'src.js', before: n ? 'bad' : 'old', after: n ? 'good' : 'bad' }],
            }),
          }
        },
      },
      RUNNER: {
        newUniqueId: () => 1,
        get: () => ({
          command: async (files) => ({
            exit: files['src.js'] === 'good' ? 0 : 1,
            stdout: 'one test failed',
          }),
        }),
      },
    }
    const stages = []
    const r = await team(
      env,
      {
        task: 'fix',
        mode: 'edit',
        model: 'auto',
        history: '',
        test: 'node --test',
        files: { 'src.js': 'old' },
        focus: 'src.js',
      },
      async (s) => stages.push(s),
    )
    assert.deepEqual(stages, [
      'Choosing approach',
      'plan',
      'Read src.js',
      'Editing · glm',
      'Prepared changes · src.js',
      'Running tests',
      'Tests failed',
      'Checking changes · Clef 2',
      'repair',
      'Read src.js',
      'Editing · glm',
      'Prepared changes · src.js',
      'Running tests',
      'Tests passed',
      'Rechecking changes · Clef 2',
      'review',
      'Review passed',
    ])
    assert.equal(r.updated['src.js'], 'good')
    assert.equal(r.test.exit, 0)
    assert.equal(attempts, 2)
    assert.ok(r.approved)
  } finally {
    await mf.dispose()
  }
})
test('Workers Smart uses separate planning, editing and review models and stays on Workers AI', async () => {
  const calls = []
  const env = {
    DB: {
      prepare: () => ({
        all: async () => ({ results: [{ key: 'key-grok' }, { key: 'key-astra' }] }),
        bind: () => ({ run: async () => {} }),
      }),
      batch: async () => {},
    },
    GATEWAY: 'example-gateway',
    AI: {
      run: async (model, query, options) => {
        assert.equal(options.gateway.id, 'example-gateway')
        calls.push(model)
        const response = [
          'Make the label shorter.',
          JSON.stringify({
            summary: 'Label updated',
            edits: [{ path: 'index.html', before: 'Continue now', after: 'Continue' }],
          }),
          JSON.stringify({ ok: true, note: 'Reviewed' }),
        ][calls.length - 1]
        return { response, usage: { prompt_tokens: 100, completion_tokens: 25 } }
      },
    },
  }
  const b = {
    model: 'workers',
    mode: 'edit',
    files: { 'index.html': '<html>Continue now</html>' },
    task: 'shorten label',
    focus: 'index.html',
    history: '',
  }
  const result = await team(env, b, async () => {})
  assert.deepEqual(
    calls.map((x) => x.split('/')[1]),
    ['google', 'zai-org', 'google'],
  )
  assert.equal(result.updated['index.html'], '<html>Continue</html>')
  assert.equal(result.approved, true)
})

test('Long-term entries are scoped to the stable repository ID and protected against stale writes', async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response('ok')}}",
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    for (let i of ['1', '2'])
      await db
        .prepare(upsert)
        .bind(i, 'sycu8/repo' + i, 'main', 0, 0)
        .run()

    let record = await knowledge(db, '1')
    const save = (text, extra = {}) =>
      updateKnowledge(db, {
        project: '1',
        version: record.version,
        op: 'save',
        kind: 'Decision',
        text,
        ...extra,
      })
    record = await save('Prefer D1', { pinned: true })
    const first = record.entries[0].id
    await assert.rejects(save('Overwrite', { version: '' }), /changed/)
    await assert.rejects(save('sk-' + 'a'.repeat(24)), /credentials/)
    record = await save('Store session records', { kind: 'Architecture' })
    record = await save('Launch billing', { kind: 'Milestone' })
    record = await save('Always lint', { pinned: true })
    record = await save('Another pin', { pinned: true })
    assert.deepEqual((await knowledge(db, '2')).entries, [])
    await db.prepare(upsert).bind('1', 'sycu8/renamed', 'main', 0, 0).run()
    const b = { project: '1', repo: 'sycu8/renamed', task: 'review session', history: '' }
    await enrich(db, b)
    assert.match(b.memory.notes, /D1/)
    assert.match(b.memory.notes, /session/)
    assert.match(b.memory.notes, /billing/)
    record = await save('Prefer SQL', { id: first, pinned: true })
    assert.equal(record.entries.length, 5)
    record = await save('', { op: 'delete', id: first })
    assert.equal((await knowledge(db, '1')).entries.length, 4)
    const race = await Promise.allSettled([save('left'), save('right')])
    assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1)
  } finally {
    await mf.dispose()
  }
})

test('Clef selects safe excerpts, preserves manual knowledge and hands off the latest prompt', async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response('ok')}}",
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    await db.prepare(upsert).bind('7', 'sycu8/example', 'main', 0, 0).run()
    const b = {
      project: '7',
      repo: 'sycu8/example',
      sha: 'a'.repeat(40),
      task: 'Support mobile screens first.',
      mode: 'ask',
      history: '',
      cache: true,
    }
    const answer = 'Use D1 for the project records.'
    assert.equal(await curate(db, b, answer, async () => 'skip'), false)
    assert.equal(await curate(db, b, answer, async () => 'anything'), false)
    assert.equal(await curate(db, b, 'sk-' + 'a'.repeat(30), async () => 'goal'), false)
    assert.equal(
      await curate(db, b, answer, async (state) => {
        assert.equal(JSON.parse(state).candidates.decision, answer)
        return 'decision'
      }),
      true,
    )
    assert.equal(await curate(db, b, answer, async () => 'decision'), false)
    await remember(db, b, answer, '[cache] model', 'ex1')
    const next = { ...b, task: 'Continue' }
    await enrich(db, next)
    assert.ok(next.memory.notes.includes(answer))
    assert.equal(next.memory.history[0][1], b.task)
    assert.equal((await knowledge(db, '7')).entries[0].auto, true)
    const job = { scope: 'project:7', mode: 'edit', parentId: 'ex1' }
    const race = await Promise.allSettled(['a', 'b'].map((id) => enqueue(db, id, job)))
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1)
    await db.prepare("UPDATE jobs SET state='done',result=request,request=NULL").run()
    await assert.rejects(enqueue(db, 'third', job), /Continuation already/)
  } finally {
    await mf.dispose()
  }
})

test('D1 timeline keeps the baseline, rejects stale restores, isolates projects and prunes revisions', async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response('ok')}}",
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    for (const id of ['1', '11'])
      await db
        .prepare(upsert)
        .bind(id, 'sycu8/example' + id, 'main', 0, 0)
        .run()
    const input = {
      project: '1',
      op: 'save',
      kind: 'Decision',
      text: 'Confirmed project purpose',
      version: '',
    }
    const first = await updateKnowledge(db, input, true)
    const second = await updateKnowledge(db, {
      ...input,
      op: 'delete',
      id: first.entries[0].id,
      version: first.version,
    })
    const rows = await timeline(db, input)
    assert.deepEqual(
      rows.map((x) => x.action),
      ['Removed', 'Clef 2 saved', 'Starting point'],
    )
    assert.deepEqual((await timeline(db, { project: '1', target: 'initial' })).entries, [])
    assert.deepEqual(
      (await timeline(db, { project: '1', target: first.version })).entries,
      first.entries,
    )
    assert.deepEqual(await timeline(db, { project: '11' }), [])
    await assert.rejects(timeline(db, { project: '11', target: first.version }), /unavailable/)
    const restore = { project: '1', op: 'restore', target: first.version, version: second.version }
    const third = await updateKnowledge(db, restore)
    assert.notEqual(third.version, first.version)
    assert.deepEqual(third.entries, first.entries)
    await assert.rejects(updateKnowledge(db, restore), /changed/)
    assert.equal((await timeline(db, input)).length, 4)
    let current = third
    for (let n = 0; n < 29; n++)
      current = await updateKnowledge(db, {
        ...input,
        version: current.version,
        id: first.entries[0].id,
        text: 'Manual ' + n,
      })
    const capped = await timeline(db, input)
    assert.equal(capped.length, 30)
    assert.equal(capped[0].version, current.version)
    await assert.rejects(timeline(db, { project: '1', target: first.version }), /unavailable/)
    // Preserve completed edits only. Outstanding requests still expire after a day.
    const now = Date.now()
    for (const [id, age, state, edit] of [
      ['valid', agentWindow - 1, 'done', true],
      ['old', agentWindow + 1, 'done', true],
      ['ask', 2 * 86400000, 'done', false],
      ['busy', 2 * 86400000, 'running', true],
    ]) {
      await db
        .prepare("INSERT INTO jobs(id,created,scope,state,result) VALUES(?,?,'project:1',?,?)")
        .bind(id, now - age, state, JSON.stringify({ agentEdit: edit }))
        .run()
    }
    await expireJobs(db, now).run()
    assert.deepEqual((await db.prepare('SELECT id FROM jobs').all()).results, [{ id: 'valid' }])
  } finally {
    await mf.dispose()
  }
})

test('A focused Auto edit uses Clef for routing and validation, skips planning and retains independent review', async () => {
  const calls = []
  const env = {
    DB: { prepare: () => ({ all: async () => ({ results: [] }) }), batch: async () => {} },
    AI: {
      run: async (m, q) => {
        calls.push(m)
        if (m.includes('clef'))
          return {
            answers: {
              level: { choice: 'simple' },
              method: { choice: 'focused' },
              editor: { choice: 'glm' },
            },
          }
        if (m.includes('gemma')) {
          assert.match(q.messages[0].content, /^Review/)
          return { response: '{"ok":true,"note":"ok"}' }
        }
        assert.match(m, /glm/)
        return {
          response: JSON.stringify({
            summary: 'Edited',
            edits: [{ path: 'file.ts', before: 'left', after: 'right' }],
          }),
        }
      },
    },
  }
  const result = await team(
    env,
    {
      task: 'Fix alignment',
      model: 'auto',
      mode: 'edit',
      history: '',
      focus: 'file.ts',
      files: { 'file.ts': 'left' },
    },
    async () => {},
  )
  assert.equal(result.updated['file.ts'], 'right')
  assert.equal(result.approved, true)
  assert.deepEqual(
    calls.map((m) => (m.includes('clef') ? 'clef' : m.includes('glm') ? 'glm' : 'gemma')),
    ['clef', 'glm', 'clef', 'gemma'],
  )
  assert.match(result.route, /Clef 2 · focused/)
})

test('Auto assembles capped streams, evaluates once per draft and only replaces on a passing revision', async () => {
  const captured = [],
    emitted = [],
    checks = []
  const env = {
    DB: { prepare: () => ({ all: async () => ({ results: [] }) }), batch: async () => {} },
    AI: {
      run: async (m, q) => {
        if (q.questions?.decision) {
          const { output } = JSON.parse(q.state)
          checks.push(output)
          return { answers: { decision: { choice: checks.length === 1 ? 'revise' : 'pass' } } }
        }
        if (q.questions) return { answers: { level: 'simple', method: 'direct', primary: 'glm' } }
        captured.push(q.messages)
        const [text, reason] = [
          ['Detailed prompt: create the UI', 'length'],
          ['create the UI with rounded corners.', 'stop'],
          ['Revised prompt with all details.', 'stop'],
        ][captured.length - 1]
        const chunk = {
          choices: [{ delta: { content: text }, finish_reason: reason }],
          usage: { prompt_tokens: 4, completion_tokens: 6 },
        }
        return new Response('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n').body
      },
    },
  }
  const r = await generate(
    env,
    { mode: 'ask', model: 'auto', task: 'Write a detailed prompt', history: '', files: {} },
    true,
  )
  for (const line of (await r.text()).trim().split('\n')) emitted.push(JSON.parse(line))
  assert.equal(captured.length, 3)
  assert.match(captured[1][2].content, /create the UI$/)
  assert.equal(checks[0], 'Detailed prompt: create the UI with rounded corners.')
  assert.equal(
    emitted
      .filter((x) => x.t)
      .map((x) => x.t)
      .join(''),
    checks[0],
  )
  assert.equal(emitted.find((x) => x.replace).replace, checks[1])
  assert.ok(emitted.at(-1).done)
  assert.equal(emitted.at(-1).usage.output_tokens, 18)
  assert.equal(emitted.filter((x) => x.done).length, 1)
})
test('Auto revises a rejected patch once and keeps failed rechecks out of draft publication', async () => {
  const checks = [],
    attempts = []
  const env = {
    DB: { prepare: () => ({ all: async () => ({ results: [] }) }), batch: async () => {} },
    AI: {
      run: async (m, q) => {
        if (q.questions?.decision) {
          checks.push(q.state)
          return { answers: { decision: 'revise' } }
        }
        if (q.questions) return { answers: { level: 'simple', method: 'focused', editor: 'glm' } }
        if (q.messages[0].content.startsWith('Review')) return { response: '{"ok":true}' }
        const before = JSON.parse(q.messages[1].content).files['x.ts']
        attempts.push(before)
        return {
          response: JSON.stringify({
            summary: 'patched',
            edits: [{ path: 'x.ts', before, after: before + '!' }],
          }),
        }
      },
    },
  }
  const result = await team(
    env,
    { mode: 'edit', model: 'auto', task: 'Fix x.ts', history: '', files: { 'x.ts': 'initial' } },
    async () => {},
  )
  assert.deepEqual(attempts, ['initial', 'initial!'])
  assert.equal(checks.length, 2)
  assert.equal(result.approved, false)
})

test('Auto combines two independent edits, repairs a narrow layout and reruns tests before review', async (t) => {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ['DB'],
  })
  t.after(() => mf.dispose())
  const DB = await mf.getD1Database('DB')
  for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await DB.prepare(sql).run()
  await DB.prepare(upsert).bind('11', 'sycu8/demo', 'main', 1, 0).run()
  await DB.prepare(
    "INSERT INTO jobs(id,created,state,scope) VALUES('parallel',?,'running','project:11')",
  )
    .bind(Date.now())
    .run()
  await DB.prepare('INSERT INTO settings(key,value) VALUES(?,?)')
    .bind('agentPrefs:11', JSON.stringify({ repo: 'sycu8/demo', flow: 'click #demo\nvisible #result' }))
    .run()
  const steps = [],
    tests = [],
    sizes = []
  const input = {
    mode: 'edit',
    model: 'auto',
    project: '11',
    repo: 'sycu8/demo',
    sha: 'a'.repeat(40),
    history: '',
    task: 'Fix label and width',
    test: 'node test.mjs',
    files: {
      'index.html': '<script type="module" src="app.js"></script><button>old</button>',
      'main.css': 'button{width:500px}',
      'app.js': 'import "./main.css"',
    },
  }
  const env = {
    DB,
    AI: {
      run: async (model, q) => {
        if (q.questions?.decision) return { answers: { decision: 'pass' } }
        if (q.questions)
          return {
            answers: {
              level: 'hard',
              method: 'parallel',
              primary: 'glm',
              editor: 'glm',
              file0: 'interface',
              file1: 'interface',
              file2: 'skip',
            },
          }
        const data = JSON.parse(q.messages[1].content)
        if (q.messages[0].content.startsWith('Architect'))
          return { response: 'Update label and style independently.' }
        if (q.messages[0].content.startsWith('Review')) {
          assert.match(data.patch, /100%/)
          return { response: '{"ok":true}' }
        }
        const repair = data.plan.includes('Repair only')
        if (repair) assert.match(data.plan, /click #demo, visible #result/)
        if (!repair) assert.equal(Object.keys(data.files).length, 1)
        const change = repair
          ? ['main.css', '800px', '100%']
          : data.focus === 'main.css'
            ? ['main.css', '500px', '800px']
            : ['index.html', 'old', 'new']
        const [path, before, after] = change
        return { response: JSON.stringify({ summary: 'done', edits: [{ path, before, after }] }) }
      },
    },
    RUNNER: {
      newUniqueId: () => 1,
      get: () => ({
        command: async (files, cmd, tool) => {
          assert.match(files['index.html'], /new/)
          if (tool === 'vite')
            return { exit: 0, html: '<style>' + files['main.css'] + '</style><button>new</button>' }
          tests.push(files['main.css'])
          return { exit: 0, stdout: 'ok' }
        },
      }),
    },
    BROWSER: {
      quickAction: async (_, options) => {
        sizes.push(options.viewport.width)
        const overflow = options.viewport.width === 320 && options.html.includes('800px')
        return Response.json({
          success: true,
          result: [{ results: [{ text: JSON.stringify({ flags: overflow ? [1] : [], count: 2 }) }] }],
        })
      },
    },
  }
  const result = await team(env, input, async (s) => steps.push(s), 'parallel')
  assert.equal(result.agents.length, 2)
  assert.equal(result.approved, true, JSON.stringify(steps))
  assert.deepEqual(tests, ['button{width:800px}', 'button{width:100%}'])
  assert.deepEqual(sizes, [320, 390, 820, 1440, 320, 390, 820, 1440])
  assert.ok(steps.indexOf('Retesting repaired UI') < steps.indexOf('review'))
  assert.ok(steps.includes('index.html · Browser flow · steps passed by width · 2 / 2 / 2 / 2'))
  assert.equal(result.previewRepaired, true)
  assert.equal(result.updated['main.css'], 'button{width:100%}')
})

test('Project plans honor owner overrides, savings mode, failed selection and Clef usage', async (t) => {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ['DB'],
  })
  t.after(() => mf.dispose())
  const DB = await mf.getD1Database('DB')
  for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await DB.prepare(sql).run()
  await DB.prepare(upsert).bind('11', 'sycu8/demo', 'main', 1, 0).run()
  const b = { project: '11', repo: 'sycu8/demo', task: 'Sửa menu điều hướng' }
  const events = [],
    calls = []
  const env = {
    DB,
    GATEWAY: 'demo',
    BROWSER: {
      quickAction: async (_, opts) => {
        assert.equal(opts.viewport.width, 390)
        assert.deepEqual(opts.rejectRequestPattern, ['.*'])
        calls.push('browser')
        return Response.json({ success: true, result: [{ results: [{ text: '[-1,-1,0,-1,-1]' }] }] })
      },
    },
    AI: {
      run: async (model, q, options) => {
        calls.push('clef')
        assert.match(model, /clef-2/)
        assert.equal(options.gateway.collectLog, false)
        assert.deepEqual(JSON.parse(q.state), { available: ['panel'], focus: ['panel'] })
        return { answers: { scenario: 'panel' }, usage: { input_tokens: 200 } }
      },
    },
  }
  const plan = () => planBrowserFlow(env, b, '<p>Private</p>', async (s) => events.push(s))
  assert.equal((await plan()).steps.length, 4)
  assert.match(events.at(-1), /Clef 2/)
  assert.deepEqual(calls, ['browser', 'clef'])
  assert.equal(
    (await DB.prepare("SELECT input FROM project_usage WHERE id='11' AND model='clef'").first()).input,
    200,
  )
  env.AI.run = async () => {
    throw Error('offline')
  }
  assert.equal(await plan(), undefined)
  assert.match(events.at(-1), /basic checks/)
  await DB.prepare("INSERT INTO project_budget(id,usd) VALUES('11',0.00005)").run()
  calls.length = 0
  assert.equal(await plan(), undefined)
  await DB.prepare("INSERT INTO settings(key,value) VALUES('agentPrefs:11',?)")
    .bind(JSON.stringify({ repo: b.repo, flow: 'click #btn\nvisible #result' }))
    .run()
  assert.equal((await plan()).steps[0].id, 'btn')
  assert.deepEqual(calls, [])
})
