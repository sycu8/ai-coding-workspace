import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
import { routingInput, interpret } from '../src/auto.ts'
import { parallelEdit } from '../src/parallel.ts'
import { enqueue, claimJob, throttle } from '../src/monitor.ts'

const base = {
  model: 'auto',
  project: '31',
  repo: 'org/demo',
  sha: 'c'.repeat(40),
  scope: 'project:31',
  mode: 'edit',
  task: 'Edit independent handlers',
  history: '',
  test: 'test.sh',
  publish: { repo: 'org/demo' },
  files: Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['feature' + i + '.ts', 'initial'])),
}
const answers = {
  level: 'hard',
  method: 'parallel',
  ...Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => ['file' + i, { choice: 'implementation' }]),
  ),
}
const tasks = interpret(base, { answers }).tasks
test('Auto needs multiple independent file assignments on one revision', () => {
  assert.equal(tasks.length, 10)
  assert.equal(
    Object.keys(routingInput(base, [], false).questions).filter((k) => k.startsWith('file')).length,
    10,
  )
  assert.equal(routingInput(base, [], true).questions.file0, undefined)
  for (const b of [
    { ...base, model: 'workers' },
    { ...base, mode: 'ask' },
    { ...base, sha: '' },
  ])
    assert.equal(interpret(b, { answers }).tasks, undefined)
  for (const input of [
    { ...answers, level: 'simple' },
    { ...answers, method: 'planned' },
    {
      level: 'hard',
      method: 'parallel',
      file0: 'data',
      file1: 'skip',
      file2: { choice: 'interface', confidence: 0.1 },
    },
  ])
    assert.equal(interpret(base, { answers: input }).tasks, undefined)
})
async function dbFor(t) {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ['DB'],
  })
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
  await enqueue(db, 'job', base)
  await claimJob(db, 'job')
  return db
}
const patch = (path) => ({
  model: 'glm',
  cost: 1,
  summary: 'done',
  updated: { [path]: 'fixed' },
  edits: [{ path, before: 'initial', after: 'fixed' }],
})
test('Ten isolated Auto edits share one reservation, combine in order and respect cooldown', async (t) => {
  const db = await dbFor(t)
  for (const cap of [10, 2]) {
    if (cap === 2) await throttle(db)
    let active = 0,
      peak = 0
    const result = await parallelEdit(
      db,
      'job',
      base,
      tasks,
      async (b) => {
        assert.deepEqual(Object.keys(b.files), [b.focus])
        assert.ok(!b.publish && !b.test && !b.createDraft)
        peak = Math.max(peak, ++active)
        await new Promise((r) => setTimeout(r, 15))
        active--
        return patch(b.focus)
      },
      async () => {},
    )
    assert.equal(peak, cap)
    assert.equal(result.cost, 10)
    assert.deepEqual(
      Object.keys(result.updated),
      tasks.map((t) => t.path),
    )
    assert.equal(
      await db.prepare("SELECT json_extract(result,'$.slots') n FROM jobs WHERE id='job'").first('n'),
      1,
    )
  }
})
test('A wrong file or a stopped job prevents the combined patch', async (t) => {
  const db = await dbFor(t)
  await assert.rejects(
    parallelEdit(
      db,
      'job',
      base,
      tasks,
      async () => patch('feature0.ts'),
      async () => {},
    ),
    /No partial/,
  )
  await db.prepare("UPDATE jobs SET state='stopping'").run()
  await assert.rejects(
    parallelEdit(db, 'job', base, tasks, assert.fail, async () => {}),
    /Stopped/,
  )
})
