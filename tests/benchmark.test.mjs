import { build } from 'esbuild'
import test from 'node:test'
import assert from 'node:assert/strict'
const b = await build({ entryPoints: ['src/benchmark.ts'], format: 'esm', bundle: true, write: false })
const { measure, prompt } = await import(
  'data:text/javascript;base64,' + Buffer.from(b.outputFiles[0].text).toString('base64')
)
test('same prompt, 512 limit, streaming usage, no fallback or key disclosure', async () => {
  const calls = []
  const gw = {
    run: async (d) => {
      calls.push(d)
      const open = d.provider === 'openai'
      const events = open
        ? [
            { type: 'response.output_text.delta', delta: 'a' },
            {
              type: 'response.completed',
              response: {
                usage: {
                  input_tokens: 50,
                  output_tokens: 100,
                  output_tokens_details: { reasoning_tokens: 20 },
                },
              },
            },
          ]
        : [
            { choices: [{ delta: { content: 'a' }, finish_reason: 'stop' }] },
            { usage: { prompt_tokens: 50, completion_tokens: 80, cost_in_usd_ticks: 5000000 } },
          ]
      return new Response(
        events.map((d) => 'data: ' + JSON.stringify(d) + '\n\n').join('') + 'data: [DONE]\n\n',
      )
    },
  }
  const both = await Promise.all(['astra', 'grok'].map((m) => measure(m, gw, 'fake-token', 'test')))
  assert.equal(calls.length, 2)
  assert.equal(calls[0].query.input, prompt)
  assert.equal(calls[1].query.messages[0].content, prompt)
  assert.equal(calls[0].query.max_output_tokens, 512)
  assert.equal(calls[1].query.max_tokens, 512)
  assert.equal(calls[1].provider, 'grok')
  assert.equal(calls[1].endpoint, 'v1/chat/completions')
  assert.ok(both.every((r) => r.complete && r.visible === 80))
  assert.equal(both[0].cost, 0.0044)
  assert.equal(both[1].cost, 0.0005)
  const failed = await measure(
    'astra',
    { run: async () => new Response('fake-token', { status: 401 }) },
    'fake-token',
    'test',
  )
  assert.equal(failed.status, 401)
  assert.ok(!JSON.stringify(failed).includes('fake-token'))
})

const { runSuite, coldStart } = await import(
  'data:text/javascript;base64,' + Buffer.from(b.outputFiles[0].text).toString('base64')
)
test('Workers stream parser captures answer, usage and output limits for both models', async () => {
  for (const m of ['glm', 'gemma']) {
    const ai = {
      async run(model, q, options) {
        assert.equal(q.max_completion_tokens, 512)
        assert.equal(q.messages[0].content, 'test')
        assert.equal(options.gateway.skipCache, true)
        return new Response(
          'data: {"response":"84"}\n\ndata: {"usage":{"prompt_tokens":10,"completion_tokens":1}}\n\ndata: [DONE]\n\n',
        ).body
      },
    }
    const r = await measure(m, null, '', 'test', 'test', ai, '84')
    assert.ok(r.correct && r.complete && r.cost > 0)
    assert.equal(r.output, 1)
  }
})
test('Suite claims once, pairs identical tasks and halts before the next over-budget round', async () => {
  const { Miniflare } = await import('miniflare')
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response()}}',
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    await db.prepare('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)').run()
    const calls = []
    const call = async (m, q) => {
      calls.push([m, q])
      return {
        complete: true,
        correct: true,
        elapsed: 100,
        first: 10,
        cost: m === 'glm' ? 0.001 : 0.002,
      }
    }
    await runSuite(db, call)
    assert.equal(calls.length, 0)
    await db.prepare("INSERT INTO settings VALUES('bench19','armed')").run()
    await Promise.all([runSuite(db, call), runSuite(db, call)])
    assert.equal(calls.length, 12)
    for (const m of ['grok', 'gemma', 'glm'])
      assert.deepEqual(
        calls.filter((x) => x[0] === m).map((x) => x[1]),
        calls.filter((x) => x[0] === 'astra').map((x) => x[1]),
      )
    const read = async () => JSON.parse(await db.prepare('SELECT value FROM settings').first('value'))
    const s = await read()
    assert.ok(s.finished && s.reserved <= 2)
    assert.equal(coldStart(s.rows, ['gemma', 'glm'], 'gemma'), 'glm')
    s.rows.find((r) => r.provider === 'glm').correct = false
    assert.equal(coldStart(s.rows, ['gemma', 'glm'], 'gemma'), 'gemma')
    await db.prepare("UPDATE settings SET value='armed'").run()
    await runSuite(db, async () => ({ cost: 0.4 }))
    assert.equal((await read()).rows.length, 4)
  } finally {
    await mf.dispose()
  }
})
