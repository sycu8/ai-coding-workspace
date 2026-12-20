import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
import { enqueue, claimJob, historyStart } from '../src/monitor.ts'
import { assignment } from '../web/operations.js'

test('Specialists share one brief without publishing and fall back to Workers AI', () => {
  const roles = assignment('Improve launch', 'team', ['astra', 'grok'])
  assert.deepEqual(
    roles.map((x) => x.model),
    ['astra', 'grok', 'workers'],
  )
  assert.ok(roles.every((x) => x.mode === 'ask' && !x.publish && x.task.endsWith('Improve launch')))
  assert.ok(assignment('Fix', 'team', []).every((x) => x.model === 'workers'))
  assert.deepEqual(
    assignment('A\nB', 'pair', []).map((x) => x.mode),
    ['edit', 'edit'],
  )
  assert.throws(() => assignment('A\nB', 'team', []))
  assert.throws(() => assignment('a\n'.repeat(11), 'read', []))
  assert.equal(historyStart(Date.parse('2026-12-31T17:00:00Z')), Date.parse('2026-01-31T17:00:00Z'))
})
test('Concurrent D1 claims serialize edits, allow parallel reads and enforce both limits', async () => {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    const add = (id, scope = 'x', mode = 'edit') => enqueue(db, id, { scope, mode, project: scope })
    const claim = (id) => claimJob(db, id)
    await add('a')
    await add('b')
    await add('c', 'y')
    await add('d', 'x', 'ask')
    await add('e', 'z')
    assert.equal(await claim('b'), null)
    const race = await Promise.all(['a', 'a', 'd', 'c'].map(claim))
    assert.equal(race.filter(Boolean).length, 3)
    for (let i = 0; i < 7; i++) {
      await add('p' + i, 'x', 'ask')
      assert.ok(await claim('p' + i))
    }
    assert.equal(await claim('e'), null)
    await db.prepare("UPDATE jobs SET state='done' WHERE id='d'").run()
    assert.equal(await claim('b'), null)
    assert.ok(await claim('e'))
    await db.prepare("UPDATE jobs SET state='stopping',request=NULL WHERE id='a'").run()
    assert.equal(await claim('b'), null)
    await db.prepare("UPDATE jobs SET state='cancelled',request=NULL WHERE id='a'").run()
    assert.equal(await claim('a'), null)
    assert.ok(await claim('b'))
    for (let i = 0; i < 14; i++) await add('q' + i)
    await assert.rejects(add('overflow'), /Queue full/)
  } finally {
    await mf.dispose()
  }
})

test('Queued Auto infers read and edit tasks separately, with no draft permission', () => {
  const tasks = assignment('Explain the sidebar\nSửa giao diện', 'auto', ['grok'])
  assert.deepEqual(
    tasks.map((t) => [t.model, t.mode]),
    [
      ['auto', 'ask'],
      ['auto', 'edit'],
    ],
  )
  assert.ok(tasks.every((t) => !t.publish && !t.createDraft))
})
