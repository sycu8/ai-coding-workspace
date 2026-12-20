import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { measureUI, previewGate, touchesUI, widths } from '../src/preview.ts'
import { parseFlow } from '../src/flow.ts'
import { retrieve } from '../web/repository.js'

const ok = widths.map((width) => ({ width, issues: [], count: 0, configured: false }))
const bad = ok.map((r) => (r.width === 320 ? { ...r, issues: ['horizontal overflow'] } : r))
const step = async () => {}
const b = { files: { 'index.html': '<button>demo</button>', 'main.css': 'initial' } }
const edit = () => ({ updated: { 'main.css': 'broken' }, summary: 'first edit' })
const fix = {
  updated: { 'main.css': 'fixed' },
  edits: [{ path: 'main.css', before: 'broken', after: 'fixed' }],
}

test('Open only local HTML assets from the selected revision and preserve unsaved edits', async () => {
  const state = {
    repo: 'org/demo',
    sha: 'a'.repeat(40),
    paths: ['index.html', 'main.css', 'app.js', 'external.js'],
    files: { 'main.css': 'local' },
    focus: 'main.css',
  }
  const files = {
    'index.html':
      '<link href="./main.css" rel="stylesheet"><script src="app.js?v=3"></script><script src="https://example.org/external.js"></script>',
    'app.js': 'demo()',
  }
  const selected = await retrieve(
    state,
    'Fix main.css',
    '',
    [],
    async (path, repo, sha) => {
      assert.equal(sha, state.sha)
      assert.ok(Object.hasOwn(files, path))
      return files[path]
    },
    true,
  )
  assert.deepEqual(selected.files, { ...files, 'main.css': 'local' })
  assert.ok(!touchesUI({}, { 'api.ts': 'export const n=1' }))
  assert.ok(touchesUI({}, { 'web/app.js': 'display()' }))
})
test('Preview measures exactly four widths and rejects arbitrary browser output', async () => {
  const sizes = []
  const browser = {
    quickAction: async (action, options) => {
      assert.equal(action, 'scrape')
      assert.deepEqual(options.rejectRequestPattern, ['.*'])
      assert.match(options.html, /sandbox="allow-scripts"/)
      sizes.push(options.viewport.width)
      return Response.json({
        success: true,
        result: [
          { results: [{ text: JSON.stringify({ count: 0, flags: sizes.length === 1 ? [1] : [] }) }] },
        ],
      })
    },
  }
  assert.deepEqual(await measureUI(browser, '<button>hello</button>'), bad)
  assert.deepEqual(sizes, [320, 390, 820, 1440])
  for (const text of ['["do something"]', '[9]', 'false', '{}', 'bad'])
    await assert.rejects(
      measureUI(
        { quickAction: async () => Response.json({ success: true, result: [{ results: [{ text }] }] }) },
        'sample',
      ),
    )
})
test('One repair must pass the complete browser check before changing the proposed patch', async () => {
  const stages = [],
    snapshots = []
  const result = edit()
  assert.equal(
    await previewGate(
      b,
      result,
      async (files) => {
        snapshots.push(files['main.css'])
        return snapshots.length === 1 ? bad : ok
      },
      async (s) => stages.push(s),
      async (files, report) => {
        assert.equal(files['main.css'], 'broken')
        assert.match(report, /320 px · horizontal overflow/)
        return fix
      },
    ),
    true,
  )
  assert.deepEqual(snapshots, ['broken', 'fixed'])
  assert.equal(result.updated['main.css'], 'fixed')
  assert.equal(result.previewRepaired, true)
  assert.equal(stages.at(-1), 'Browser Preview passed')
})
test('Unverified layouts, failed repairs, extra files and incomplete responses block drafts', async () => {
  for (const render of [
    async () => bad,
    async () => ok.slice(1),
    async () => {
      throw Error('offline')
    },
  ]) {
    const result = edit()
    let calls = 0
    assert.equal(
      await previewGate(b, result, render, step, async () => {
        calls++
        return fix
      }),
      false,
    )
    assert.equal(result.approved, false)
    assert.equal(result.updated['main.css'], 'broken')
    assert.ok(calls <= 1)
  }
  const result = edit()
  assert.equal(
    await previewGate(
      b,
      result,
      async () => bad,
      step,
      async () => ({ ...fix, updated: { 'other.css': 'new' } }),
    ),
    false,
  )
  assert.deepEqual(result.updated, edit().updated)
  assert.equal(
    await previewGate({ ...b, repair: false }, edit(), async () => bad, step, assert.fail),
    false,
  )
  assert.equal(
    await previewGate({ files: {} }, { updated: { 'api.ts': 'text' } }, assert.fail, assert.fail),
    true,
  )
})
test('Workers HTMLRewriter inlines local scripts and CSS, rejects missing dependencies and remote scripts', async (t) => {
  const source = await build({
    stdin: {
      contents: `import {documentFor} from './src/preview.ts'
 export default {async fetch(req){
   try{const files=await req.json();return new Response(await documentFor(files,{'main.css':'sample'},async()=>''))}
   catch(e){return new Response(e.message,{status:400})}
 }}`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: 'esm',
  })
  const mf = new Miniflare({
    modules: true,
    script: source.outputFiles[0].text,
    compatibilityDate: '2026-07-01',
  })
  t.after(() => mf.dispose())
  const render = (files) =>
    mf.dispatchFetch('https://example.org', { method: 'POST', body: JSON.stringify(files) })
  const files = {
    'index.html': '<link rel="stylesheet" href="main.css"><script src="./app.js"></script>',
    'main.css': 'button{color:blue}',
    'app.js': 'demo()',
  }
  const page = await render(files)
  const text = await page.text()
  assert.equal(page.status, 200, text)
  assert.match(text, /<style>button\{color:blue\}<\/style>/)
  assert.match(text, /<script>demo\(\)<\/script>/)
  for (const html of [
    '<script src="https://example.org/demo.js"></script>',
    '<link rel="stylesheet" href="missing.css">',
    '<p>Unlinked styles</p>',
  ])
    assert.equal((await render({ ...files, 'index.html': html })).status, 400)
})

test('Browser flow accepts only bounded ID actions and a final assertion', () => {
  assert.deepEqual(parseFlow(''), [])
  assert.deepEqual(parseFlow('fill #query\r\nvisible #result-1'), [
    { action: 'fill', id: 'query' },
    { action: 'visible', id: 'result-1' },
  ])
  for (const bad of [
    null,
    [],
    'click #x',
    'visible #x',
    'navigate https://example.org\nvisible #x',
    'fill #x password\nhidden #x',
    'click #x\nvisible #x,body',
    'click #x\nvisible #x<script>',
    'click #x\n'.repeat(8) + 'hidden #x',
    'click #sk-' + 'x'.repeat(26) + '\nvisible #y',
  ])
    assert.throws(() => parseFlow(bad))
})
test('Failed assertions block a draft and only trusted action names reach the timeline', async () => {
  const flow = parseFlow('click #demo\nvisible #done')
  const render = (data) =>
    measureUI(
      {
        quickAction: async () =>
          Response.json({ success: true, result: [{ results: [{ text: JSON.stringify(data) }] }] }),
      },
      '<button>demo</button>',
      flow,
    )
  for (const data of [
    { flags: [], count: 0 },
    { flags: [5], count: 2 },
    { flags: [8], count: 2 },
    { flags: [5], count: '1' },
    { flags: [4, 4], count: 2 },
    { flags: [7], count: 2 },
  ])
    await assert.rejects(render(data))
  const result = edit()
  assert.equal(await previewGate(b, result, () => render({ flags: [5], count: 1 }), step), false)
  assert.equal(result.approved, false)
  assert.match(result.summary, /320 px · flow step 2 failed · visible/)
  assert.doesNotMatch(result.summary, /demo|#done/)
})
