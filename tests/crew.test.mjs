import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
const bundle = await build({ entryPoints: ['src/crew.ts'], bundle: true, write: false, format: 'esm' })
const { publishCrew, finishCrew, combine } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const sha = 'a'.repeat(40)
const b = {
  repo: 'sycu8/demo',
  project: '1',
  base: 'main',
  sha,
  files: { 'a.ts': 'old', 'test.ts': 'test α' },
  test: 'node test.ts',
  createDraft: true,
}
const patches = [
  { role: 'implementation', changes: { 'a.ts': 'new' } },
  { role: 'tests', changes: { 'test.ts': 'tested' } },
]
function mock(t, move = false) {
  const writes = []
  let reads = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname.slice('/repos/sycu8/demo'.length)
    if (options.method === 'POST') {
      const payload = JSON.parse(options.body)
      writes.push({ path, payload })
      return Response.json(
        path === '/pulls'
          ? { html_url: 'https://github.com/sycu8/demo/pull/5' }
          : { sha: String(writes.length) },
      )
    }
    if (!path) return Response.json({ id: 1, default_branch: 'main' })
    if (path === '/commits/main')
      return Response.json({ sha: move && ++reads > 1 ? 'b'.repeat(40) : sha })
    if (path === '/git/commits/' + sha) return Response.json({ tree: { sha: 'tree' } })
    assert.equal(path, '/git/trees/tree')
    return Response.json({
      tree: Object.entries(b.files).map(([path, text]) => ({
        path,
        type: 'blob',
        mode: '100644',
        sha: createHash('sha1')
          .update('blob ' + Buffer.byteLength(text) + '\0' + text)
          .digest('hex'),
      })),
    })
  })
  return writes
}
test('Combined tests precede two independent refs and a single multi-parent draft', async (t) => {
  const writes = mock(t)
  const result = { patches }
  await finishCrew(
    b,
    result,
    async (files) => {
      assert.equal(writes.length, 0)
      assert.deepEqual(files, { 'a.ts': 'new', 'test.ts': 'tested' })
      return 0
    },
    (p) => publishCrew(b, p, 'mock', async () => {}),
  )
  const refs = writes.filter((x) => x.path === '/git/refs')
  assert.equal(refs.length, 3)
  assert.ok(refs.every((x) => x.payload.ref.startsWith('refs/heads/orange-code/team-')))
  const commits = writes.filter((x) => x.path === '/git/commits')
  assert.deepEqual(
    commits[2].payload.parents,
    refs.slice(0, 2).map((x) => x.payload.sha),
  )
  const prs = writes.filter((x) => x.path === '/pulls')
  assert.equal(prs.length, 1)
  assert.equal(prs[0].payload.base, 'main')
  assert.equal(prs[0].payload.draft, true)
  assert.equal(prs[0].payload.head, result.pr.head.name)
  assert.equal(
    writes.some((x) => x.path.includes('merge')),
    false,
  )
})
test('No publication for failed checks, incomplete work, unconfirmed runs or file collisions', async () => {
  const publish = async () => assert.fail('Unexpected publication')
  await assert.rejects(
    finishCrew(b, { patches }, async () => 1, publish),
    /failed/,
  )
  await assert.rejects(
    finishCrew({ ...b, createDraft: false }, { patches }, async () => 0, publish),
    /Confirm/,
  )
  await finishCrew(b, { patches, partial: true }, async () => 0, publish)
  assert.throws(() => combine(b.files, [...patches, patches[0]]), /Conflicting/)
  assert.throws(() => combine(b.files, [{ role: 'tests', changes: { 'secret.key': 'x' } }]))
})
test('Stale base, local changes and cancellation block writes', async (t) => {
  const writes = mock(t, true)
  await assert.rejects(
    publishCrew(b, patches, 'mock', async () => {}),
    /Base changed/,
  )
  assert.equal(writes.length, 0)
})
test('Snapshot mismatch and cancellation prevent branch creation', async (t) => {
  const writes = mock(t)
  await assert.rejects(
    publishCrew({ ...b, files: { ...b.files, 'a.ts': 'dirty' } }, patches, 'mock', async () => {}),
    /differ/,
  )
  await assert.rejects(
    publishCrew(b, patches, 'mock', async () => {
      throw Error('Stopped.')
    }),
    /Stopped/,
  )
  assert.equal(writes.length, 0)
})
