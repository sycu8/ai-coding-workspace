import { project, secretPattern } from './projects'

function field(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || secretPattern.test(value))
    throw Error('Invalid report field.')
  return value.trim()
}
function date(value: unknown) {
  const time = Date.parse(field(value, 40))
  if (!Number.isFinite(time)) throw Error('Invalid report date.')
  return new Date(time).toISOString()
}
// Explicit allowlist. Never retain the submitted files, extracted text or private question.
function snapshot(r: any) {
  if (
    !['standard', 'deep'].includes(r?.level) ||
    !Array.isArray(r.sources) ||
    r.sources.length > 20 ||
    !Array.isArray(r.findings) ||
    r.findings.length > 2
  )
    throw Error('Invalid report.')
  const sources = r.sources.map((s: any) => {
    const url = new URL(field(s?.url, 2048))
    if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid source URL.')
    return { title: field(s.title, 160), url: url.href }
  })
  const findings = r.findings.map((f: any) => {
    if (
      !Array.isArray(f?.references) ||
      f.references.length > 20 ||
      f.references.some((n: any) => !Number.isInteger(n) || n < 1 || n > sources.length)
    )
      throw Error('Invalid source reference.')
    return {
      references: f.references,
      role: field(f.role, 120),
      summary: field(f.summary, 5000),
      checkedAt: date(f.checkedAt),
    }
  })
  return {
    title: field(r.title, 220),
    level: r.level,
    created: date(r.created),
    reason: field(r.reason, 300),
    answer: field(r.answer, 32000),
    sources,
    findings,
  }
}
function searchable(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
}
export async function library(db: D1Database, b: any) {
  const scope = b.project ? (await project(db, b.project)).id : 'workspace'
  const prefix = 'research:' + encodeURIComponent(scope) + ':'
  if (b.op === 'list') {
    const rows = await db
      .prepare(
        `SELECT json_extract(value,'$.id') id,json_extract(value,'$.title') title,json_extract(value,'$.level') level,json_extract(value,'$.created') created FROM settings WHERE key GLOB ? AND json_valid(value) AND instr(json_extract(value,'$.search'),?)>0 ORDER BY json_extract(value,'$.saved') DESC,key LIMIT 31 OFFSET ?`,
      )
      .bind(
        prefix + '*',
        searchable(String(b.search || '').slice(0, 220)),
        Number.isSafeInteger(b.offset) && b.offset >= 0 ? b.offset : 0,
      )
      .all()
    return { items: rows.results.slice(0, 30), more: rows.results.length > 30 }
  }
  if (b.op === 'save') {
    const id = crypto.randomUUID()
    const report = snapshot(b.report)
    const value = { ...report, search: searchable(report.title), id, saved: Date.now() }
    await db
      .prepare('INSERT INTO settings(key,value) VALUES(?,?)')
      .bind(prefix + id, JSON.stringify(value))
      .run()
    return { id }
  }
  if (typeof b.id !== 'string' || !/^[a-f0-9-]{36}$/.test(b.id)) throw Error('Invalid report ID.')
  const key = prefix + b.id
  if (b.op === 'delete') {
    const res = await db.prepare('DELETE FROM settings WHERE key=?').bind(key).run()
    return { deleted: res.meta.changes === 1 }
  }
  if (b.op !== 'get') throw Error('Invalid library action.')
  const value = await db
    .prepare('SELECT value FROM settings WHERE key=?')
    .bind(key)
    .first<string>('value')
  if (!value) throw Error('Report not found in this project.')
  return JSON.parse(value)
}
