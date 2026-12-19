// Namespaced JSON rows in the existing settings store. Exclude non-JSON vault values.
type Group = 'ocplan' | 'ocalert' | 'occheck' | 'ocrate' | 'occache'
export function select(group: Group, fields: string) {
  return (
    '(SELECT ' +
    fields
      .split(' ')
      .map((k) => "json_extract(value,'$." + k + "') AS " + k)
      .join(',') +
    " FROM settings WHERE key GLOB '" +
    group +
    ":*' AND json_valid(value))"
  )
}
export const plans = select('ocplan', 'id project due period body state last job reviewed')
export const alerts = select('ocalert', 'id created project kind note')
export const checks = select('occheck', 'host status ms updated')
export const ratings = select('ocrate', 'job rating model created')
export const answers = select(
  'occache',
  'id project sha fingerprint created task answer vector sourceInput sourceOutput sourceModel sourceUSD',
)
export function put(db: D1Database, group: Group, id: string, row: object) {
  return db
    .prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)')
    .bind(group + ':' + id, JSON.stringify(row))
    .run()
}
export function expire(db: D1Database, group: Group, before: number) {
  return db
    .prepare(
      "DELETE FROM settings WHERE key GLOB ? AND CASE WHEN json_valid(value) THEN json_extract(value,'$.created')<? END",
    )
    .bind(group + ':*', before)
}
