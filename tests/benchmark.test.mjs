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
