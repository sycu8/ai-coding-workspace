import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
import { day, sourceTokens, recordLookup, statsQuery } from '../src/cache-stats.ts'
test('Vietnam midnight, concurrent lookups, unmetered hits and 30-day window', async () => {
  const midnight = Date.parse('2026-12-19T17:00:00Z')
  assert.equal(day(midnight), 1 + day(midnight - 1))
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ['DB'],
  })
  try {
    const db = await mf.getD1Database('DB')
    for (const sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    await db
      .prepare(
        "INSERT INTO projects(id,repo,branch,private,archived) VALUES('1','owner/test','main',0,0)",
      )
      .run()
    await db.prepare("INSERT INTO settings VALUES('other','not json')").run()
    await Promise.all(
      Array.from({ length: 10 }, () =>
        recordLookup(db, '1', 'exact', sourceTokens({ input_tokens: 3, output_tokens: 7 })),
      ),
    )
    await recordLookup(db, '1', 'semantic', sourceTokens({ estimate: 45, output_tokens: -1 }), null)
    await recordLookup(db, '1', 'miss', undefined, 5, Date.now() - 30 * 86400000)
    const rows = (await statsQuery(db).all()).results
    assert.equal(rows.length, 1)
    assert.deepEqual(JSON.parse(rows[0].value), {
      date: day(),
      project: '1',
      exact: 10,
      semantic: 1,
      miss: 0,
      input: 30,
      output: 70,
      unmetered: 1,
      embeddings: 0,
      unknownEmbeddings: 1,
    })
  } finally {
    await mf.dispose()
  }
})
