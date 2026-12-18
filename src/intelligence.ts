import { comparisonRates } from './core'
import { ratings, answers, put } from './records'
import { secretPattern } from './projects'
import { month, historyStart } from './monitor'
export function compress(s: string) {
  const seen = new Set<string>()
  return s
    .split('\n')
    .reverse()
    .filter((l) => {
      if (l.length < 80) return true
      if (seen.has(l)) return false
      seen.add(l)
      return true
    })
    .reverse()
    .join('\n')
    .replace(/\n{4,}/g, '\n\n')
}
export async function selectModel(db: D1Database, keys: string[], fallback: string) {
  if (keys.length < 2) return fallback
  const rows = await db
    .prepare(
      `SELECT model,COUNT(*) n,AVG(elapsed) ms,AVG(cost) price,(SELECT AVG(rating) FROM ${ratings} WHERE model=u.model AND created>=?) quality FROM project_usage u WHERE created>=? AND mode IN ('plan','ask','edit') AND cost IS NOT NULL GROUP BY model HAVING COUNT(*)>=3`,
    )
    .bind(month(), month())
    .all<any>()
  const all = rows.results.filter((r) => keys.includes(r.model))
  if (all.length < 2) return fallback
  const score = (r: any) => r.ms / 1000 + 100 * r.price + (5 - (r.quality ?? 3)) * 2
  return all.sort((a, b) => score(a) - score(b))[0].model
}

// These windows overlap. Never combine their totals.
function generationCosts(db: D1Database, table: 'telemetry' | 'project_usage', since: number) {
  return db
    .prepare(
      `WITH calls AS (
    SELECT model,input,output,cost,
      CASE WHEN cost>=0 AND input>=0 AND output>=0 AND input+output>0 THEN 1 ELSE 0 END valid
    FROM ${table} WHERE created>=? AND model IN ('glm','granite','gemma')
      AND mode IN ('ask','plan','edit','review')
  ) SELECT model, SUM(valid) n, COUNT(*)-SUM(valid) skipped,
    SUM(CASE WHEN valid THEN input ELSE 0 END) i,
    SUM(CASE WHEN valid THEN output ELSE 0 END) o,
    SUM(CASE WHEN valid THEN cost ELSE 0 END) spent
    FROM calls GROUP BY model ORDER BY model`,
    )
    .bind(since)
}

export async function finance(db: D1Database) {
  const now = new Date(Date.now() + 25200000),
    days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate()
  const [usage, models, tasks, daily, monthly, history] = await db.batch([
    db
      .prepare(
        'SELECT COUNT(*) n,COUNT(cost) priced,SUM(cost) spent,SUM(input) i,SUM(output) o FROM project_usage WHERE created>=?',
      )
      .bind(month()),
    db
      .prepare(
        `SELECT model,COUNT(*) n,SUM(cost) spent,ROUND(AVG(elapsed)) ms,(SELECT ROUND(AVG(rating),1) FROM ${ratings} WHERE model=u.model AND created>=?) quality FROM project_usage u WHERE created>=? GROUP BY model`,
      )
      .bind(month(), month()),
    db
      .prepare(
        `SELECT j.id,p.repo,j.model,j.cost,j.state,j.created,e.rating FROM jobs j JOIN projects p ON j.scope='project:'||p.id LEFT JOIN ${ratings} e ON e.job=j.id WHERE j.created>? ORDER BY j.created DESC LIMIT 40`,
      )
      .bind(Date.now() - 86400000),
    generationCosts(db, 'telemetry', Date.now() - 86400000),
    generationCosts(db, 'project_usage', month()),
    db
      .prepare(
        `WITH records AS (
      SELECT p.repo, strftime('%Y-%m-%d',u.created/1000,'unixepoch','+7 hours') day,
      u.cost,u.input,u.output,CASE WHEN u.model IN ('glm','gemma','granite')
        AND u.mode IN ('ask','edit','review','plan') AND u.cost>=0
        AND u.input>=0 AND u.output>=0 AND u.input+u.output>0 THEN 1 ELSE 0 END ok
      FROM project_usage u JOIN projects p ON u.id=p.id WHERE u.created>=?
    ) SELECT repo,day,COUNT(*) n,COUNT(cost) priced,SUM(cost) total,
       SUM(CASE WHEN ok THEN input ELSE 0 END) i,
       SUM(CASE WHEN ok THEN output ELSE 0 END) o,
       SUM(CASE WHEN ok THEN cost ELSE 0 END) workers
       FROM records GROUP BY repo,day ORDER BY day DESC,repo`,
      )
      .bind(historyStart()),
  ])
  const stats: any = usage.results[0]
  return {
    stats,
    history: history.results,
    savings: { daily: daily.results, monthly: monthly.results, rates: comparisonRates },
    models: models.results,
    tasks: tasks.results,
    forecast: stats.spent == null ? null : (stats.spent * days) / now.getUTCDate(),
  }
}
async function digest(s: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))),
    (n) => n.toString(16).padStart(2, '0'),
  ).join('')
}
export async function cacheKey(b: any) {
  if (
    !b.project ||
    !b.sha ||
    b.mode !== 'ask' ||
    b.history ||
    !b.cache ||
    !b.memory ||
    !['auto', 'workers'].includes(b.model)
  )
    return
  const fingerprint = await digest(JSON.stringify([b.project, b.sha, b.focus, b.files, b.memory.notes]))
  return { fingerprint, id: await digest(JSON.stringify([fingerprint, b.model, b.task.trim()])) }
}
export async function cached(db: D1Database, b: any) {
  const key = await cacheKey(b)
  if (!key) return
  const row = await db
    .prepare(`SELECT answer FROM ${answers} WHERE id=? AND created>?`)
    .bind(key.id, Date.now() - 3600000)
    .first<{ answer: string }>()
  if (row)
    return new Response(
      JSON.stringify({ t: row.answer }) +
        '\n' +
        JSON.stringify({ done: true, model: 'cache', route: 'Cache · 0 new tokens' }) +
        '\n',
      { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } },
    )
}
export async function saveAnswer(db: D1Database, b: any, answer: string) {
  const key = await cacheKey(b)
  if (!key || !answer || answer.length >= 16000 || secretPattern.test(answer + b.task)) return
  await put(db, 'occache', key.id, {
    ...key,
    project: b.project,
    sha: b.sha,
    created: Date.now(),
    task: b.task,
    answer,
  })
}
export async function similar(
  e: { DB: D1Database; AI: Ai; GATEWAY: string },
  b: any,
  track: (usage: any, start: number) => Promise<void>,
) {
  const key = await cacheKey({ ...b, mode: 'ask', model: 'auto', history: '', cache: true })
  if (!key) return []
  const rows = (
    await e.DB.prepare(
      `SELECT task,answer FROM ${answers} WHERE project=? AND sha=? AND fingerprint=? AND created>? ORDER BY created DESC LIMIT 12`,
    )
      .bind(b.project, b.sha, key.fingerprint, Date.now() - 3600000)
      .all<{ task: string; answer: string }>()
  ).results
  if (!rows.length) return []
  const start = Date.now(),
    text = [b.task, ...rows.map((x) => x.task)].map((t) => t.slice(0, 1200))
  const result: any = await e.AI.run(
    '@cf/baai/bge-m3',
    { text },
    { gateway: { id: e.GATEWAY, collectLog: false, skipCache: true } },
  )
  await track(result.usage ?? { estimate: Math.ceil(text.join('').length / 3) }, start)
  const [q, ...vectors]: number[][] = result.data
  const dot = (a: number[], b: number[]) => a.reduce((sum, n, i) => sum + n * b[i], 0)
  return rows
    .map((r, i) => ({
      ...r,
      score: dot(q, vectors[i]) / Math.sqrt(dot(q, q) * dot(vectors[i], vectors[i])),
    }))
    .filter((r) => r.score >= 0.8)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
}
