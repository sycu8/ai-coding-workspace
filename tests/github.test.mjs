import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
const bundle = await build({ entryPoints: ['src/github.ts'], bundle: true, write: false, format: 'esm' })
const { github } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
test('creates one draft on a new branch, never updates the base ref', async (t) => {
  let paths = []
  const sha = 'e'.repeat(40)
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname.slice('/repos/sycu8/example'.length)
    paths.push(path)
    const data = options.body && JSON.parse(options.body)
    if (path === '/git/refs') assert.match(data.ref, /^refs\/heads\/orange-code\//)
    if (path === '/pulls') {
      assert.equal(data.draft, true)
      assert.equal(data.base, 'main')
    }
    return Response.json(
      {
        '': { default_branch: 'main' },
        '/commits/main': { sha },
        ['/git/commits/' + sha]: { tree: { sha } },
        '/git/trees': { sha },
        '/git/commits': { sha },
        '/git/refs': {},
        '/pulls': { html_url: 'https://github.com/sycu8/example/pull/1' },
      }[path],
    )
  })
  const body = { sha, base: 'main', repo: 'sycu8/example', changes: { 'page.html': 'hello' } }
  await assert.rejects(github(body, '', 'pr'))
  await assert.rejects(github({ ...body, repo: 'other/example' }, 'test', 'pr'))
  await assert.rejects(
    github({ ...body, changes: { '.github/workflows/push.yml': 'no' } }, 'test', 'pr'),
  )
  assert.deepEqual(paths, [])
  await assert.rejects(github({ ...body, sha: 'f'.repeat(40) }, 'test', 'pr'))
  assert.deepEqual(paths, ['', '/commits/main'])
  paths = []
  const result = await github(body, 'test', 'pr')
  assert.equal(result.url, 'https://github.com/sycu8/example/pull/1')
  assert.deepEqual(paths, [
    '',
    '/commits/main',
    '/git/commits/' + sha,
    '/git/trees',
    '/git/commits',
    '/git/refs',
    '/pulls',
  ])
})
