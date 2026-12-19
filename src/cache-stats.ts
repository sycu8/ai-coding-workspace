// Numeric counters only. A calendar day starts at midnight in Vietnam.
export const day = (time = Date.now()) => Math.floor((time + 25200000) / 86400000)
export const countTokens = (n: unknown): number | null =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null
export type SourceTokens = {
  sourceModel?: string
  sourceUSD?: number | null
  sourceInput?: number | null
  sourceOutput?: number | null
}
export function sourceTokens(u: any): SourceTokens {
  return {
    sourceInput: countTokens(u?.input_tokens ?? u?.prompt_tokens),
    sourceOutput: countTokens(u?.output_tokens ?? u?.completion_tokens),
  }
}
const fields = [
  'exact',
  'semantic',
  'miss',
  'input',
  'output',
  'unmetered',
  'embeddings',
  'unknownEmbeddings',
]
const increment = fields
  .map(
    (k) =>
      "'$." +
      k +
      "',json_extract(settings.value,'$." +
      k +
      "')+json_extract(excluded.value,'$." +
      k +
      "')",
  )
  .join(',')
export async function recordLookup(
  db: D1Database,
  project: string,
  outcome: 'exact' | 'semantic' | 'miss',
  source?: SourceTokens,
  embedding?: number | null,
  when = Date.now(),
) {
  const input = countTokens(source?.sourceInput),
    output = countTokens(source?.sourceOutput)
  const hit = outcome !== 'miss',
    known = hit && input !== null && output !== null
  const date = day(when)
  const row = {
    project,
    date,
    exact: +(outcome === 'exact'),
    semantic: +(outcome === 'semantic'),
    miss: +!hit,
    input: known ? input : 0,
    output: known ? output : 0,
    unmetered: +(hit && !known),
    embeddings: countTokens(embedding) ?? 0,
    unknownEmbeddings: +(embedding === null),
  }
  const model = source?.sourceModel,
    cost = source?.sourceUSD
  // Use fixed identifiers for JSON paths and integer 1e-10 USD units.
  let extra = ''
  if (
    known &&
    model &&
    ['astra', 'grok', 'gemma', 'glm', 'granite'].includes(model) &&
    typeof cost === 'number' &&
    cost >= 0 &&
    Number.isSafeInteger(Math.round(cost * 1e10))
  ) {
    const values = { [model + 'Ticks']: Math.round(cost * 1e10), [model + 'Hits']: 1 }
    Object.assign(row, values)
    for (const k of Object.keys(values))
      extra += `,'$.${k}',COALESCE(json_extract(settings.value,'$.${k}'),0)+json_extract(excluded.value,'$.${k}')`
  }
  await db
    .prepare(
      `INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=json_set(settings.value,${increment}${extra})`,
    )
    .bind('cacheStats:' + date + ':' + project, JSON.stringify(row))
    .run()
}
export function statsQuery(db: D1Database) {
  return db
    .prepare(
      `SELECT p.repo,s.value FROM settings s JOIN projects p ON p.id=json_extract(s.value,'$.project')
 WHERE s.key GLOB 'cacheStats:*' AND json_extract(s.value,'$.date') BETWEEN ? AND ? ORDER BY p.repo`,
    )
    .bind(day() - 29, day())
}
