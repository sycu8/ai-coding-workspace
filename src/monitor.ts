export function month(now = Date.now()) {
  const vn = new Date(now + 7 * 3600000)
  return Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), 1) - 7 * 3600000
}
export async function checkBudget(db: D1Database, id?: string) {
  if (!id) return false
  const row = await db
    .prepare(
      'SELECT b.usd,COALESCE(SUM(u.cost),0) spent FROM project_budget b LEFT JOIN project_usage u ON u.id=b.id AND u.created>=? WHERE b.id=? AND b.usd>0 GROUP BY b.id',
    )
    .bind(month(), id)
    .first<{ usd: number; spent: number }>()
  if (row && row.spent >= row.usd) throw Error('Đã đạt ngân sách tháng của project. Xem Hiệu năng.')
  return !!row && row.spent * 5 - row.usd * 4 > 5e-11
}
export async function overview(db: D1Database) {
  const rows = await db
    .prepare(
      `SELECT p.id,p.repo,COALESCE(b.usd,0) usd,COUNT(u.created) n,COUNT(u.cost) priced,SUM(u.input) i,SUM(u.output) o,SUM(u.cost) spent,ROUND(AVG(u.first)) first,ROUND(AVG(u.elapsed)) elapsed,
 (SELECT state FROM jobs WHERE scope='project:'||p.id AND created>? ORDER BY created DESC LIMIT 1) job
 FROM projects p LEFT JOIN project_budget b ON b.id=p.id LEFT JOIN project_usage u ON u.id=p.id AND u.created>=?
 GROUP BY p.id ORDER BY spent DESC,p.repo`,
    )
    .bind(Date.now() - 86400000, month())
    .all()
  const status = await db
    .prepare("SELECT value FROM settings WHERE key='sync-status'")
    .first<string>('value')
  return { rows: rows.results, sync: status ? JSON.parse(status) : null }
}
export async function enqueue(db: D1Database, id: string, b: any) {
  const scope = String(b.scope).slice(0, 130)
  const now = Date.now()
  const r = await db
    .prepare(
      `INSERT INTO jobs(id,created,state,scope,request) SELECT ?,?,'queued',?,? WHERE ?=0 OR NOT EXISTS(SELECT 1 FROM jobs WHERE scope=? AND state IN ('queued','running') AND created>?)`,
    )
    .bind(id, now, scope, JSON.stringify(b), b.project ? 1 : 0, scope, now - 86400000)
    .run()
  if (!r.meta.changes) throw Error('Project này đang có Agent chạy. Có thể chuyển sang project khác.')
}
export async function listProjects(db: D1Database) {
  return (
    await db
      .prepare(
        `SELECT p.id,p.repo,p.branch,p.private,p.archived,p.updated,s.pushed,j.state job,
 CASE WHEN j.state='running' THEN json_extract(j.result,'$.stage') END stage,
 CASE WHEN b.usd>0 AND u.spent>=b.usd THEN 'stop' WHEN b.usd>0 AND ROUND(u.spent*5-b.usd*4,10)>0 THEN 'save' END budget
 FROM projects p LEFT JOIN repo_sync s ON s.id=p.id
 LEFT JOIN jobs j ON j.id=(SELECT id FROM jobs WHERE scope='project:'||p.id AND created>? ORDER BY created DESC LIMIT 1)
 LEFT JOIN project_budget b ON b.id=p.id
 LEFT JOIN (SELECT id,SUM(cost) spent FROM project_usage WHERE created>=? GROUP BY id) u ON u.id=p.id
 ORDER BY CASE WHEN j.state IN ('running','queued') THEN 0 ELSE 1 END,p.updated DESC,p.repo`,
      )
      .bind(Date.now() - 86400000, month())
      .all()
  ).results
}
