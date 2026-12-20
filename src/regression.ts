import { valid } from './core.ts'
import { secretPattern } from './projects.ts'
import { controlSelectors } from './scenarios.ts'

const retention = 90 * 86400000
const limit = 12
const categories = ['layout', 'script', 'interaction', 'link'] as const
type Category = (typeof categories)[number]
export type History = { page: string; at: number; issues: Category[]; widths: number[]; kinds: number[] }
type Scope = { project: string; repo: string }
function safePage(p: string) {
  return valid(p) && /\.html?$/i.test(p) && !secretPattern.test(p)
}
function unique<T>(values: T[]) {
  return [...new Set(values)]
}
function validRecord(r: any, now: number): r is History {
  return (
    r &&
    safePage(r.page) &&
    Number.isSafeInteger(r.at) &&
    r.at <= now &&
    r.at > now - retention &&
    Array.isArray(r.issues) &&
    r.issues.length <= 4 &&
    r.issues.every((v: any) => categories.includes(v)) &&
    Array.isArray(r.widths) &&
    r.widths.length <= 4 &&
    r.widths.every((v: number) => [320, 390, 820, 1440].includes(v)) &&
    Array.isArray(r.kinds) &&
    r.kinds.length <= 2 &&
    r.kinds.every((v: number) => Number.isInteger(v) && v >= 0 && v < controlSelectors.length)
  )
}

export function failure(
  page: string,
  findings: { width: number; issues: string[] }[],
  kinds: number[],
  brokenLinks: boolean,
  at = Date.now(),
): History | undefined {
  const issues: Category[] = brokenLinks ? ['link'] : []
  const widths: number[] = []
  for (const finding of findings) {
    if (finding.issues.length) widths.push(finding.width)
    for (const item of finding.issues)
      issues.push(
        item === 'script error'
          ? 'script'
          : /^(flow |toggle |search )/.test(item)
            ? 'interaction'
            : 'layout',
      )
  }
  if (!issues.length || !safePage(page)) return
  return { page, at, issues: unique(issues), widths: unique(widths), kinds: unique(kinds).slice(0, 2) }
}

// Keep bounded evidence, never DOM content, user input, error text or complete URLs.
export function regressionMemory(db: D1Database, scope: Scope, clock = Date.now) {
  const key = 'uiFailures:' + scope.project
  async function read() {
    const raw = await db
      .prepare('SELECT value FROM settings WHERE key=?')
      .bind(key)
      .first<string>('value')
    const saved = JSON.parse(raw || '{}')
    const records: History[] =
      saved.repo === scope.repo && Array.isArray(saved.records)
        ? saved.records.filter((r: unknown) => validRecord(r, clock())).slice(0, limit)
        : []
    return { raw, records }
  }
  return {
    async list() {
      return (await read()).records
    },
    async save(entry: History) {
      if (!validRecord(entry, clock())) throw Error('Invalid UI history.')
      for (let i = 0; i < 3; i++) {
        const { raw, records } = await read()
        const previous = records.find((r) => r.page === entry.page)
        const next = previous
          ? {
              ...entry,
              at: Math.max(entry.at, previous.at),
              issues: unique([...entry.issues, ...previous.issues]),
              widths: unique([...entry.widths, ...previous.widths]),
              kinds: unique([...entry.kinds, ...previous.kinds]).slice(0, 2),
            }
          : entry
        const value = JSON.stringify({
          repo: scope.repo,
          records: [next, ...records.filter((r) => r.page !== entry.page)].slice(0, limit),
        })
        const updated = await (
          raw == null
            ? db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').bind(key, value)
            : db.prepare('UPDATE settings SET value=? WHERE key=? AND value=?').bind(value, key, raw)
        ).run()
        if (updated.meta.changes) return
      }
      throw Error('Concurrent UI history update.')
    },
  }
}
