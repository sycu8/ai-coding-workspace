import { coldStart, suiteKey } from './benchmark'
import { statsQuery, day, sourceTokens, type SourceTokens } from './cache-stats'
import { price, comparisonRates } from './core'
import { ratings, answers, put } from './records'
import { secretPattern } from './projects'
import { month, historyStart } from './monitor'
export { compress } from './compact'
export async function selectModel(
  db: D1Database,
  keys: string[],
  fallback: string,
  mode = 'ask',
  hard = false,
) {
  if (keys.length < 2) return fallback
  const since = Math.max(month(), Date.now() - 7 * 86400000)
  const rows = await db
    .prepare(
      `SELECT model,COUNT(*) n,AVG(elapsed) ms,AVG(first) ttft,AVG(cost) price,
    (SELECT AVG(rating) FROM ${ratings} WHERE model=u.model AND created>=?) quality
    FROM project_usage u WHERE created>=? AND mode=? AND cost>=0 AND elapsed>0 AND output>0
    GROUP BY model HAVING COUNT(*)>=3`,
    )
    .bind(since, since, mode)
    .all<any>()
  const all = rows.results.filter((r) => keys.includes(r.model))
  if (all.length < 2 || !all.some((r) => r.model === fallback)) {
    if (mode !== 'ask') return fallback
    const suite = await db
      .prepare('SELECT value FROM settings WHERE key=? AND json_valid(value)')
      .bind(suiteKey)
      .first<string>('value')
    const sample = suite && JSON.parse(suite)
    return sample?.finished && sample.started >= since
      ? coldStart(sample.rows, keys, fallback)
      : fallback
  }
  const latency = (r: any) => (mode === 'ask' && r.ttft != null ? 0.6 * r.ttft + 0.4 * r.ms : r.ms)
  const slowest = Math.max(...all.map(latency), 1),
    highest = Math.max(...all.map((r) => r.price), 1e-9)
  const score = (r: any) =>
    ((hard ? 0.25 : 0.5) * r.price) / highest +
    (0.3 * latency(r)) / slowest +
    ((hard ? 0.45 : 0.2) * (5 - (r.quality ?? 3))) / 4
  return all.sort(
    (a, b) => score(a) - score(b) || (a.model === fallback ? -1 : b.model === fallback ? 1 : 0),
  )[0].model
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
  const [usage, models, tasks, daily, monthly, history, lookups] = await db.batch([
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
    statsQuery(db),
  ])
  const stats: any = usage.results[0]
  return {
    stats,
    cacheStats: {
      today: day(),
      rows: lookups.results.map((r: any) => ({ ...JSON.parse(r.value), repo: r.repo })),
    },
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
const ttl = 3600000
export async function cacheKey(b: any) {
  if (
    !b.project ||
    !b.sha ||
    b.mode !== 'ask' ||
    b.attachments ||
    b.cache !== true ||
    !b.memory ||
    !['auto', 'workers', 'glm', 'gemma', 'granite', 'astra', 'grok'].includes(b.model) ||
    !b.task?.trim() ||
    secretPattern.test(JSON.stringify([b.task, b.history, b.files, b.memory.notes, b.memory.history]))
  )
    return
  const fingerprint = await digest(
    JSON.stringify([
      'v5',
      b.sourcePaths,
      b.history || '',
      b.project,
      b.repo,
      b.sha,
      b.model,
      b.focus,
      b.files,
      b.workspaceDigest,
      b.memory.notes,
      b.cacheHistory ?? b.memory.history,
      b.indexVersion,
      b.compact !== false,
    ]),
  )
  return { fingerprint, id: await digest(JSON.stringify([fingerprint, b.task.trim()])) }
}
function replay(answer: string, route: string) {
  return new Response(
    JSON.stringify({ t: answer }) + '\n' + JSON.stringify({ done: true, model: 'cache', route }) + '\n',
    { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } },
  )
}
export async function cached(db: D1Database, b: any, onHit?: (source: SourceTokens) => void) {
  const key = await cacheKey(b)
  if (!key) return
  const row = await db
    .prepare(
      `SELECT answer,sourceInput,sourceOutput,sourceModel,sourceUSD FROM ${answers} WHERE id=? AND created>?`,
    )
    .bind(key.id, Date.now() - ttl)
    .first<{ answer: string } & SourceTokens>()
  if (row) onHit?.(row)
  if (row) return replay(row.answer, 'Exact cache · 0 new tokens')
}
export async function saveAnswer(
  db: D1Database,
  b: any,
  answer: string,
  usage?: unknown,
  model?: string,
) {
  const key = await cacheKey(b)
  if (!key || !answer?.trim() || answer.length >= 16000 || secretPattern.test(answer)) return
  await put(db, 'occache', key.id, {
    ...key,
    project: b.project,
    sha: b.sha,
    created: Date.now(),
    task: b.task,
    answer,
    vector: b.queryVector,
    ...sourceTokens(usage),
    sourceModel: model,
    sourceUSD: model ? price(model, usage) : null,
  })
}

// Preserve ordered subject words, identifiers, values and operators. Only relax
// conventional phrasing for explanations. Other questions remain manual matches.
export function intent(task: string) {
  const q = task.trim().normalize('NFC')
  if (
    q.length > 600 ||
    /[\r\n]|\b(now|latest|today|currently|yesterday|not|never|without|except|only|no|don't|disable|enable|before|after)\b|không|hiện tại|hôm nay|mới nhất|ngoại trừ/i.test(
      q,
    )
  )
    return
  const how = q.match(/^how does (.+) work\??$/i)
  if (how && how[1].length >= 4) return 'en:' + how[1]
  const subject = q
    .replace(
      /^(?:please\s+)?(?:(?:could|can|would) you (?:please )?)?(?:explain|describe|clarify)(?: to me)?\s+/i,
      '',
    )
    .replace(/^(?:hãy |vui lòng )?(?:giải thích|mô tả)(?: giúp (?:mình|tôi))?\s+/i, '')
  if (subject === q || subject.length < 4) return
  const lang = /giải thích|mô tả/i.test(q.slice(0, q.length - subject.length)) ? 'vi' : 'en'
  return lang + ':' + subject.replace(/[?]$/, '').trim()
}
type Env = { DB: D1Database; AI: Ai; GATEWAY: string }
type Meter = (usage: any, start: number) => Promise<void>
type Row = SourceTokens & { id: string; task: string; answer: string; vector: string | null }
function validVector(v: any): v is number[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.length <= 1024 &&
    v.every(Number.isFinite) &&
    v.some((x) => x !== 0)
  )
}
export async function similar(e: Env, b: any, track: Meter, auto = false) {
  const key = await cacheKey(
    auto ? b : { ...b, mode: 'ask', model: b.model || 'auto', history: '', cache: true },
  )
  if (auto && b.history) return []
  const signature = intent(b.task)
  if (!key || (auto && !signature) || b.task.length > 1200) return []
  const rows = (
    await e.DB.prepare(
      `SELECT id,task,answer,vector,sourceInput,sourceOutput,sourceModel,sourceUSD FROM ${answers} WHERE project=? AND sha=? AND fingerprint=? AND created>? ORDER BY created DESC LIMIT 12`,
    )
      .bind(b.project, b.sha, key.fingerprint, Date.now() - ttl)
      .all<Row>()
  ).results.filter((r) => r.task.length <= 1200 && (!auto || intent(r.task) === signature))
  if (!rows.length) return []
  const vectors = rows.map((r) => (r.vector ? JSON.parse(r.vector) : null))
  const text = [b.task, ...rows.filter((_, i) => !validVector(vectors[i])).map((r) => r.task)]
  const start = Date.now()
  const result: any = await e.AI.run(
    '@cf/baai/bge-m3',
    { text },
    { gateway: { id: e.GATEWAY, collectLog: false, skipCache: true } },
  )
  await track(result.usage ?? { estimate: Math.ceil(text.join('').length / 3) }, start)
  if (
    !Array.isArray(result.data) ||
    result.data.length !== text.length ||
    !result.data.every(validVector)
  )
    return []
  const [q, ...fresh]: number[][] = result.data
  if (auto) b.queryVector = q
  const updates: D1PreparedStatement[] = []
  const dot = (a: number[], v: number[]) => a.reduce((n, x, i) => n + x * v[i], 0)
  const matches = rows
    .map((r, i) => {
      let v = vectors[i]
      if (!validVector(v)) {
        v = fresh.shift()!
        updates.push(
          e.DB.prepare(
            "UPDATE settings SET value=json_set(value,'$.vector',json(?)) WHERE key=? AND json_extract(value,'$.fingerprint')=?",
          ).bind(JSON.stringify(v), 'occache:' + r.id, key.fingerprint),
        )
      }
      const score = v.length === q.length ? dot(q, v) / Math.sqrt(dot(q, q) * dot(v, v)) : 0
      return {
        sourceModel: r.sourceModel,
        sourceUSD: r.sourceUSD,
        sourceInput: r.sourceInput,
        sourceOutput: r.sourceOutput,
        task: r.task,
        answer: r.answer,
        score: Math.min(1, score),
      }
    })
    .filter((r) => Number.isFinite(r.score) && r.score >= (auto ? 0.96 : 0.8))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
  if (updates.length) await e.DB.batch(updates)
  return matches
}
export async function semantic(e: Env, b: any, track: Meter, onHit?: (source: SourceTokens) => void) {
  if (!b.semantic || !b.cache || !intent(b.task)) return
  const [match] = await similar(e, b, track, true)
  if (match) onHit?.(match)
  if (match)
    return replay(
      match.answer,
      'Semantic cache · ' + (100 * match.score).toFixed(1) + '% · embedding only',
    )
}
