import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
import { curate, enrich, knowledge, timeline, updateKnowledge, upsert } from '../src/projects.ts'
import { guides, globalContext } from '../src/global.ts'
import { build } from 'esbuild'
const bundle = await build({
  entryPoints: ['src/intelligence.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { cacheKey } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)

async function setup(t) {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response('ok')}}",
    d1Databases: ['DB'],
  })
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
  for (const id of ['1', '2', '11'])
    await db
      .prepare(upsert)
      .bind(id, 'sycu8/demo' + id, 'main', +(id === '11'), 0)
      .run()
  await db.prepare("INSERT INTO settings VALUES('test','opaque plain text')").run()
  return db
}
const request = (project = '1') => ({
  project,
  repo: 'sycu8/demo' + project,
  mode: 'ask',
  task: 'Review the workspace storage policy.',
  sha: 'a'.repeat(40),
  model: 'auto',
  history: '',
  files: {},
  cache: true,
})
const save = async (db, text, auto = true, kind = 'Decision') =>
  updateKnowledge(
    db,
    { project: '1', op: 'save', kind, version: (await knowledge(db, '1')).version, text },
    auto,
  )
test('Clef consolidates only related automatic entries and the timeline restores all evidence', async (t) => {
  const db = await setup(t)
  await save(db, 'Keep this workspace storage goal private.', false, 'Goal')
  await save(db, 'The workspace storage service launched.', true, 'Milestone')
  await save(db, 'Use KV for workspace storage.')
  const prev = await save(db, 'Keep workspace storage inside the region.')
  const next = 'Replace KV with D1 for workspace storage.'
  const ok = await curate(
    db,
    request(),
    next,
    async () => 'decision',
    async (text, items) => {
      assert.equal(text, next)
      assert.equal(items.length, 2)
      return items.map((x) => (x.includes('KV') ? 'superseded' : 'separate'))
    },
  )
  assert.equal(ok, true)
  const record = await knowledge(db, '1')
  assert.equal(record.entries.length, 4)
  assert.ok(record.entries.some((x) => x.kind === 'Goal'))
  assert.ok(record.entries.some((x) => x.kind === 'Milestone'))
  assert.ok(!record.entries.some((x) => x.text.startsWith('Use KV')))
  assert.match((await timeline(db, { project: '1' }))[0].action, /consolidated/)
  const restored = await updateKnowledge(db, {
    project: '1',
    op: 'restore',
    version: record.version,
    target: prev.version,
  })
  assert.deepEqual(restored.entries, prev.entries)
  assert.equal(
    await curate(
      db,
      request(),
      next,
      async () => 'decision',
      async () => ['keep_old', 'separate'],
    ),
    false,
  )
  assert.equal(
    await curate(db, request(), 'USE KV FOR WORKSPACE STORAGE!', async () => 'decision'),
    false,
  )
})
test('Stale Clef decisions cannot supersede a concurrent manual edit', async (t) => {
  const db = await setup(t)
  await save(db, 'Use KV for workspace storage.')
  assert.equal(
    await curate(
      db,
      request(),
      'Use D1 for workspace storage.',
      async () => 'decision',
      async () => {
        await save(db, 'Manual decision during review.', false)
        return ['merge']
      },
    ),
    false,
  )
  assert.equal((await knowledge(db, '1')).entries.length, 2)
})
const note = 'Prefer idempotent writes when retrying queue consumers.'
const share = { op: 'share', project: '1', version: '', text: note, reviewed: true }
test('Global guidance needs explicit review and recipient opt-in, cache isolation and revocation', async (t) => {
  const db = await setup(t)
  await save(db, 'A private unrelated note only used in the first project.', false)
  const read = async () => {
    const b = request('2')
    await enrich(db, b)
    return b
  }
  const initial = await read()
  const lib = await guides(db, share)
  const id = lib.items[0].id
  assert.equal((await read()).memory.notes, '')
  const enabled = await guides(db, { op: 'use', project: '2', id, enabled: true, version: lib.version })
  assert.equal(enabled.items[0].enabled, true)
  const b = await read()
  assert.ok(b.memory.notes.includes(note))
  assert.doesNotMatch(b.memory.notes, /private unrelated|demo1/)
  assert.notEqual((await cacheKey(b)).id, (await cacheKey(initial)).id)
  assert.equal(await globalContext(db, '11'), '')
  await assert.rejects(guides(db, { op: 'revoke', project: '2', id, version: enabled.version }))
  await assert.rejects(guides(db, { op: 'revoke', project: '1', id, version: lib.version }), /changed/)
  await db.prepare("UPDATE projects SET private=1 WHERE id='1'").run()
  assert.equal((await read()).memory.notes, '')
  assert.deepEqual((await guides(db, { op: 'list', project: '2' })).items, [])
  await db.prepare("UPDATE projects SET private=0 WHERE id='1'").run()
  await guides(db, { op: 'revoke', project: '1', id, version: enabled.version })
  assert.equal((await read()).memory.notes, '')
})
test('Global notes exclude private sources, accidental exports, secrets and stale concurrent publications', async (t) => {
  const db = await setup(t)
  for (const invalid of [
    { project: '11' },
    { reviewed: false },
    { text: 'Access token = xyz123' },
    { text: 'Contact me@example.org' },
    { text: 'See https://internal.example' },
    { text: 'a'.repeat(321) },
  ])
    await assert.rejects(guides(db, { ...share, ...invalid }))
  const race = await Promise.allSettled([
    guides(db, share),
    guides(db, { ...share, text: 'Validate incoming records before processing.' }),
  ])
  assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1)
  assert.equal((await guides(db, { project: '1', op: 'list' })).items.length, 1)
})
