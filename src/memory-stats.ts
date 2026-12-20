import { knowledge, project } from './projects.ts'
import { day } from './cache-stats.ts'

// Only aggregate counters are persisted. Input compression and answer replay are separate.
export async function usageSample(db: D1Database, id: string, before: number, after: number) {
  const today = day(),
    key = 'memUsage:' + today + ':' + id
  const row = JSON.stringify({
    project: id,
    date: today,
    calls: 1,
    chars: after,
    removed: Math.max(0, before - after),
  })
  await db
    .prepare(
      `INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=json_set(settings.value,
 '$.calls',json_extract(settings.value,'$.calls')+1,
 '$.chars',json_extract(settings.value,'$.chars')+json_extract(excluded.value,'$.chars'),
 '$.removed',json_extract(settings.value,'$.removed')+json_extract(excluded.value,'$.removed'))`,
    )
    .bind(key, row)
    .run()
}
export async function intelligence(db: D1Database, b: any) {
  const p = await project(db, b.project)
  const days = Number(b.days ?? 7)
  if (![1, 7, 30].includes(days)) throw Error('Choose 1, 7 or 30 days.')
  const record = await knowledge(db, p.id)
  const key = 'memVotes:' + p.id
  const active = record.entries.filter((x) => x.auto)
  if (b.rating !== undefined) {
    const entry = active.find((x) => x.id === b.id)
    if (!entry || b.version !== record.version || !['useful', 'incorrect'].includes(b.rating))
      throw Error('Refresh memory to rate this entry.')
    const value = JSON.stringify({ [entry.id]: b.rating })
    const write = await db
      .prepare(
        `INSERT INTO settings SELECT ?,? WHERE EXISTS(SELECT 1 FROM settings WHERE key=? AND json_extract(value,'$.version')=?)
  ON CONFLICT(key) DO UPDATE SET value=json_patch(COALESCE((SELECT json_group_object(key,value) FROM json_each(settings.value) WHERE key IN (SELECT value FROM json_each(?))),'{}'),excluded.value)`,
      )
      .bind(key, value, 'knowledge:' + p.id, record.version, JSON.stringify(active.map((x) => x.id)))
      .run()
    if (!write.meta.changes) throw Error('Memory changed. Refresh first.')
  }
  const start = day() - days + 1
  const rows = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT COUNT(*) calls,COUNT(cost) priced,COUNT(input) metered,COALESCE(SUM(input),0) tokens,COALESCE(SUM(cost),0) usd
 FROM project_usage WHERE id=? AND mode='memory' AND model='clef' AND created>=?`,
      )
      .bind(p.id, start * 86400000 - 25200000),
    db.prepare('SELECT value FROM settings WHERE key=?').bind(key),
    db
      .prepare(
        `SELECT value FROM settings WHERE key IN (SELECT 'memUsage:'||value||':'||? FROM json_each(?))`,
      )
      .bind(p.id, JSON.stringify(Array.from({ length: days }, (_, i) => start + i))),
    db
      .prepare(
        `SELECT value FROM settings WHERE key IN (SELECT 'cacheStats:'||value||':'||? FROM json_each(?))`,
      )
      .bind(p.id, JSON.stringify(Array.from({ length: days }, (_, i) => start + i))),
  ])
  const votes = JSON.parse(String(rows[1].results[0]?.value || '{}'))
  const automatic = active.map((x) => ({ id: x.id, text: x.text, rating: votes[x.id] || null }))
  const total = (index: number, names: string[]) =>
    rows[index].results.reduce((n, r) => {
      const v = JSON.parse(String(r.value))
      return n + names.reduce((a, k) => a + (v[k] || 0), 0)
    }, 0)
  return {
    days,
    clef: rows[0].results[0],
    version: record.version,
    automatic,
    entries: record.entries.length,
    useful: automatic.filter((x) => x.rating === 'useful').length,
    rated: automatic.filter((x) => x.rating).length,
    calls: total(2, ['calls']),
    saved: Math.round(total(2, ['removed']) / 4),
    input: Math.round(total(2, ['chars']) / 4),
    reused: total(3, ['input', 'output']),
    unknown: total(3, ['unmetered']),
  }
}
