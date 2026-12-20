import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { readFileSync } from 'node:fs'
import { localLink } from '../src/pages.ts'
import { failure, regressionMemory } from '../src/regression.ts'
import { composeScenario, inventory, scenarioInput } from '../src/scenarios.ts'
import { upsert } from '../src/projects.ts'

test('Local route resolution keeps URL fragments, discards queries and ignores external targets', () => {
  assert.deepEqual(localLink('docs/start.html', '../guide.html?demo=1#how%20to'), {
    candidates: ['guide.html'],
    anchor: 'how to',
    explicit: true,
  })
  assert.deepEqual(localLink('docs/start.html', './').candidates, ['docs/index.html'])
  assert.deepEqual(localLink('index.html', '/guide').candidates, ['guide.html', 'guide/index.html'])
  for (const href of [
    '//example.org/file.html',
    'https://example.org/',
    'mailto:test@example.org',
    'javascript:run()',
    '#/spa',
    '/bad%',
    '/private.key',
    '/a/../.env/test.html',
  ])
    assert.equal(localLink('index.html', href), undefined)
})

test('Project history expires, caps, merges and isolates observed categories from other repositories', async (t) => {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response()}}',
    d1Databases: ['DB'],
  })
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  await db.prepare('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)').run()
  const scope = { project: '1', repo: 'org/one' }
  const now = Date.now()
  const history = regressionMemory(db, scope, () => now)
  const one = failure(
    'index.html',
    [{ width: 390, issues: ['flow step 2 failed · private sample'] }],
    [2, 2],
    false,
    now,
  )
  const two = failure(
    'index.html',
    [{ width: 820, issues: ['script error', 'horizontal overflow'] }],
    [0],
    true,
    now,
  )
  await Promise.all([history.save(one), history.save(two)])
  const [saved] = await history.list()
  assert.equal(saved.issues.length, 4)
  assert.deepEqual(saved.widths.sort(), [390, 820])
  assert.doesNotMatch(JSON.stringify(saved), /private sample/)
  assert.deepEqual(await regressionMemory(db, { ...scope, project: '2' }).list(), [])
  assert.deepEqual(await regressionMemory(db, { ...scope, repo: 'org/two' }).list(), [])
  assert.deepEqual(await regressionMemory(db, scope, () => now + 91 * 86400000).list(), [])
  for (let n = 0; n < 13; n++) await history.save({ ...one, page: 'page' + n + '.html' })
  assert.equal((await history.list()).length, 12)
  assert.equal((await history.list())[0].page, 'page12.html')
  assert.equal(failure('index.html', [], [], false), undefined)
  await assert.rejects(history.save({ ...one, kinds: [999] }))
  const available = inventory([0, -1, 0, -1, -1])
  assert.deepEqual(JSON.parse(scenarioInput(available, '', one.kinds).state).regression, ['panel'])
  assert.equal(composeScenario(available, { scenario: 'skip' }, '', one.kinds).steps[0].target.kind, 2)
})

test('Worker checks linked pages at the pinned commit, remembers failures and blocks broken drafts', async (t) => {
  const code =
    readFileSync('src/index.ts', 'utf8').replace('export default {', 'const originalWorker = {') +
    `
  export default {async fetch(req,env){
    const {files,updated,fail,offline,autonomous}=await req.json()
    const calls=[],steps=[],decisions=[]
    const b={repo:'sycu8/demo',project:'11',sha:'a'.repeat(40),files,task:'Fix menu',autonomous}
    const edit={updated,summary:''}
    const e={DB:env.DB, GITHUB_TOKEN:'demo',BROWSER:{async quickAction(_,o){
      const discovery=o.html.includes('JSON.stringify(true?list')
      const second=o.html.includes('SECOND')
      const page=second?'second':o.html.includes('THIRD')?'third':'first'
      const width=o.viewport.width
      calls.push([page,discovery?0:width])
      const failed=fail&&second&&width===390
      const data=discovery?(second?[-1,-1,0,-1,-1]:[-1,-1,-1,-1,-1]):
        {flags:failed?[5]:[],count:second?(failed?1:4):0}
      return Response.json({success:true,result:[{results:[{text:JSON.stringify(data)}]}]})
    }},AI:{async run(_,q){decisions.push(JSON.parse(q.state));return {answers:{scenario:offline?'skip':'panel'},usage:{input_tokens:30}}}}}
    const ok=await browserCheck(e,b,edit,async stage=>steps.push(stage),false)
    return Response.json({ok,edit,calls,steps,decisions})
  }}`
  const bundle = await build({
    stdin: { contents: code, loader: 'ts', resolveDir: process.cwd() + '/src' },
    bundle: true,
    write: false,
    external: ['cloudflare:workers'],
    format: 'esm',
  })
  const githubCalls = []
  const linked = {
    'docs/second.html':
      '<p id="ok">SECOND</p><a href="../third.html">Next</a><a href="../index.html">Home</a>',
    'third.html': '<p>THIRD</p><a href="fourth.html">More</a>',
    'fourth.html': '<p>Not rendered</p>',
  }
  const tree = Object.keys(linked).map((path, i) => ({
    path,
    type: 'blob',
    mode: '100644',
    size: 100,
    sha: String(i + 1).repeat(40),
  }))
  const mf = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    outboundService: async (req) => {
      const url = new URL(req.url)
      const path = url.pathname.slice('/repos/sycu8/demo'.length)
      githubCalls.push(req.url)
      if (url.host !== 'api.github.com') return new Response('Never fetch a page URL', { status: 403 })
      if (!path) return Response.json({ id: 11 })
      if (path === '/git/trees/' + 'a'.repeat(40)) return Response.json({ tree, truncated: false })
      const item = tree.find((f) => path === '/git/blobs/' + f.sha)
      if (item)
        return Response.json({
          sha: item.sha,
          encoding: 'base64',
          size: item.size,
          content: Buffer.from(linked[item.path]).toString('base64'),
        })
      return new Response('unexpected', { status: 400 })
    },
  })
  t.after(() => mf.dispose())
  const DB = await mf.getD1Database('DB')
  for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await DB.prepare(sql).run()
  await DB.prepare(upsert).bind('11', 'sycu8/demo', 'main', 1, 0).run()
  const check = async (html, params = {}) =>
    (
      await mf.dispatchFetch('https://example.org', {
        method: 'POST',
        body: JSON.stringify({
          files: { 'index.html': 'old' },
          updated: { 'index.html': html },
          ...params,
        }),
      })
    ).json()
  const entry =
    '<a href="docs/second.html?x=1#ok">Start</a><a href="https://external.invalid/">Other</a>'
  const first = await check(entry, { fail: true })
  assert.equal(first.ok, false, JSON.stringify(first))
  assert.match(first.edit.summary, /docs\/second.html · 390 px · flow step 2/)
  assert.deepEqual(
    first.calls,
    ['first', 'second', 'third'].flatMap((p) => [0, 320, 390, 820, 1440].map((w) => [p, w])),
  )
  assert.equal(githubCalls.length, 4)
  assert.ok(githubCalls.every((url) => url.startsWith('https://api.github.com/repos/sycu8/demo')))
  const next = await check(entry, { offline: true })
  assert.equal(next.ok, true, JSON.stringify(next))
  assert.deepEqual(next.decisions[0].regression, ['panel'])
  assert.ok(next.steps.some((s) => s.includes('UI regression · docs/second.html')))
  const revisit = await check('<p>Independent edit</p>', { offline: true })
  assert.equal(revisit.ok, true)
  assert.ok(revisit.calls.some(([name]) => name === 'second'))
  assert.deepEqual(revisit.decisions[0].regression, ['panel'])
  const bad = await check(entry.replace('#ok', '#missing') + '<a href="lost.html">Lost</a>')
  assert.equal(bad.ok, false)
  assert.match(bad.edit.summary, /missing anchor at link 1/)
  assert.match(bad.edit.summary, /missing page at link 3/)
  const before = githubCalls.length
  const scoped = await check(entry, { autonomous: 'policy' })
  assert.equal(scoped.ok, true)
  assert.equal(githubCalls.length, before)
  assert.ok(scoped.steps.some((s) => s.includes('2 unverified')))
  const multiple = await check('', {
    updated: { 'index.html': '<p>Start</p>', 'next.html': '<p>Next</p>' },
  })
  assert.equal(multiple.ok, true)
  assert.equal(multiple.edit.preview.length, 8)
  const cap = await check('', {
    updated: Object.fromEntries([1, 2, 3, 4].map((i) => [i + '.html', 'test'])),
  })
  assert.equal(cap.ok, false)
})
