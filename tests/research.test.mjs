import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readDocuments } from '../web/research.js'
const bundle = await build({
  entryPoints: ['src/research.ts'],
  platform: 'node',
  bundle: true,
  format: 'esm',
  write: false,
})
const { research } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
)
const base = {
  mode: 'standard',
  topic: 'public news',
  question: 'private question',
  documents: [{ name: 'private.pdf', text: 'private data' }],
}
const evidence = (host = 'example.com') => ({
  summary: 'finding',
  checkedAt: new Date().toISOString(),
  sources: [{ url: 'https://' + host, title: 'Evidence' }],
})
function mock(answer = 'yes') {
  const calls = [],
    meters = [],
    queries = []
  const env = {
    AI: {
      async run(model, input) {
        calls.push(input)
        if (input.questions) return { answers: { web: { choice: answer } } }
        return { response: 'report' }
      },
    },
  }
  const run = (b, search = async () => evidence()) =>
    research(
      env,
      b,
      async (q) => {
        queries.push(q)
        return search(q)
      },
      async (model) => meters.push(model),
    )
  return { calls, meters, queries, run }
}
test('Auto isolates private content, uses at most one lookup and respects off', async () => {
  for (const choice of ['yes', 'no', 'unknown']) {
    const { calls, meters, queries, run } = mock(choice)
    await run(base)
    assert.equal(calls[0].state, base.topic)
    assert.equal(queries.length, choice === 'yes' ? 1 : 0)
    assert.doesNotMatch(JSON.stringify(queries), /private/)
    assert.match(JSON.stringify(calls[1]), /private data/)
    assert.deepEqual(meters, ['clef', 'gemma'])
  }
  for (const b of [
    { ...base, topic: '' },
    { ...base, mode: 'off' },
  ]) {
    const x = mock()
    await x.run(b)
    assert.equal(x.queries.length, 0)
    assert.deepEqual(x.meters, ['gemma'])
  }
})
test('Deep research runs concurrently, reports coverage and deduplicates sources', async () => {
  const x = mock()
  let active = 0,
    peak = 0
  const deep = { ...base, mode: 'deep' }
  const report = await x.run(deep, async () => {
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setTimeout(resolve, 10))
    active--
    return evidence()
  })
  assert.equal(peak, 2)
  assert.equal(report.sources.length, 1)
  assert.deepEqual(
    report.findings.map((f) => f.references),
    [[1], [1]],
  )
  assert.match(report.reason, /Single source/)
  assert.doesNotMatch(JSON.stringify(x.queries), /private/)
  const partial = await x.run(deep, async (q) => {
    if (q.startsWith('Primary')) throw Error('down')
    return evidence()
  })
  assert.match(partial.reason, /Partial/)
  await assert.rejects(
    x.run(deep, async () => {
      throw Error('offline')
    }),
    /offline/,
  )
})
test('Reject invalid batches and secrets before any model call', async () => {
  const x = mock()
  for (const bad of [
    { mode: 'deep', topic: '' },
    { documents: Array(6).fill(base.documents[0]) },
    { documents: [{ name: 'a', text: 'x'.repeat(16001) }] },
    { question: 'sk-' + 's'.repeat(30) },
  ])
    await assert.rejects(x.run({ ...base, ...bad }))
  assert.equal(x.calls.length + x.queries.length, 0)
  await assert.rejects(readDocuments([{ name: 'file.exe', size: 1 }]))
  await assert.rejects(readDocuments([{ name: 'file.pdf', size: 8000001 }]))
})
