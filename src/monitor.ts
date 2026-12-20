import { agentWindow } from './projects.ts'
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
  if (row && row.spent >= row.usd) throw Error('Monthly project budget reached. Check Performance.')
  return !!row && row.spent * 5 - row.usd * 4 > 5e-11
}
export async function overview(db: D1Database) {
  const rows = await db
    .prepare(
      `SELECT p.id,p.repo,COALESCE(b.usd,0) usd,COUNT(u.created) n,COUNT(u.cost) priced,SUM(u.input) i,SUM(u.output) o,SUM(u.cost) spent,ROUND(AVG(u.first)) first,ROUND(AVG(u.elapsed)) elapsed,
 (SELECT state FROM jobs WHERE scope='project:'||p.id AND created>? ORDER BY state='running' DESC,created DESC,rowid DESC LIMIT 1) job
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
      `INSERT INTO jobs(id,created,state,scope,request,model)
    SELECT ?,?,'queued',?,?,? WHERE
    (SELECT COUNT(*) FROM jobs WHERE state IN ('queued','running','stopping') AND created>?) < 24
    AND (? IS NULL OR NOT EXISTS (
      SELECT 1 FROM jobs WHERE scope=? AND state IN ('queued','running','stopping','done')
      AND created>? AND COALESCE(json_extract(request,'$.parentId'),json_extract(result,'$.parentId'))=?
    ))`,
    )
    .bind(
      id,
      now,
      scope,
      JSON.stringify(b),
      b.model ?? null,
      now - 86400000,
      b.parentId ?? null,
      scope,
      now - agentWindow,
      b.parentId ?? null,
    )
    .run()
  if (!r.meta.changes)
    throw Error(
      b.parentId
        ? 'Continuation already started or queue full. Check Agent tasks.'
        : 'Queue full. Wait for an agent to finish.',
    )
}

// A coordinator occupies one slot while routing and summarizing. During
// specialist work its reservation becomes the current wave size.
const freeSlots = `MIN(
  CASE WHEN COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key='queue:cooldown'),0)>?1 THEN 2 ELSE 10 END
   - COALESCE((SELECT SUM(COALESCE(json_extract(result,'$.slots'),1)) FROM jobs
       WHERE state IN ('running','stopping') AND id<>?2),0),
  CASE WHEN EXISTS(SELECT 1 FROM project_budget b WHERE 'project:'||b.id=j.scope AND b.usd>0
       AND (SELECT COALESCE(SUM(cost),0) FROM project_usage u WHERE u.id=b.id AND u.created>=?3)>=0.8*b.usd)
       THEN 2 ELSE 10 END
   - COALESCE((SELECT SUM(COALESCE(json_extract(peer.result,'$.slots'),1)) FROM jobs peer
       WHERE peer.scope=j.scope AND peer.state IN ('running','stopping') AND peer.id<>?2),0)
)`

export async function throttle(db: D1Database) {
  await db
    .prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('queue:cooldown',?)")
    .bind(String(Date.now() + 60000))
    .run()
}

export async function reserve(db: D1Database, id: string, requested: number, stage: string) {
  const row = await db
    .prepare(
      `UPDATE jobs AS j SET result=json_set(COALESCE(result,'{}'),'$.stage',?4,'$.slots',MAX(1,MIN(?5,${freeSlots})))
 WHERE id=?2 AND state='running' RETURNING json_extract(result,'$.slots') slots`,
    )
    .bind(Date.now(), id, month(), stage, requested)
    .first<{ slots: number }>()
  if (!row) throw Error('Stopped.')
  return row.slots
}

// A single D1 statement arbitrates competing alarms. Readers use snapshots.
// Within a project only the oldest edit can run, even if alarms arrive out of order.
export async function claimJob(db: D1Database, id: string) {
  return db
    .prepare(
      `UPDATE jobs AS j SET state='running'
    WHERE j.id=?2 AND j.state='queued' AND j.created>?1-86400000
    AND ${freeSlots}>0
    AND (json_extract(j.request,'$.mode')='ask' OR NOT EXISTS (
      SELECT 1 FROM jobs k WHERE k.scope=j.scope AND k.id<>j.id
      AND k.state IN ('queued','running','stopping') AND COALESCE(json_extract(k.request,'$.mode'),'edit')<>'ask'
      AND (k.state IN ('running','stopping') OR k.rowid<j.rowid)
    )) RETURNING request`,
    )
    .bind(Date.now(), id, month())
    .first<{ request: string }>()
}

export function historyStart(now = Date.now()) {
  const d = new Date(now + 25200000)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 11, 1) - 25200000
}
export async function listProjects(db: D1Database) {
  return (
    await db
      .prepare(
        `SELECT p.id,p.repo,p.branch,p.private,p.archived,p.updated,s.pushed,j.state job,(SELECT value FROM settings WHERE key='cacheMode:'||p.id) cacheMode,
 CASE WHEN j.state='running' THEN json_extract(j.result,'$.stage') END stage,
 CASE WHEN b.usd>0 AND u.spent>=b.usd THEN 'stop' WHEN b.usd>0 AND ROUND(u.spent*5-b.usd*4,10)>0 THEN 'save' END budget
 FROM projects p LEFT JOIN repo_sync s ON s.id=p.id
 LEFT JOIN jobs j ON j.id=(SELECT id FROM jobs WHERE scope='project:'||p.id AND created>? ORDER BY state='running' DESC,created DESC,rowid DESC LIMIT 1)
 LEFT JOIN project_budget b ON b.id=p.id
 LEFT JOIN (SELECT id,SUM(cost) spent FROM project_usage WHERE created>=? GROUP BY id) u ON u.id=p.id
 ORDER BY CASE WHEN j.state IN ('running','queued') THEN 0 ELSE 1 END,p.updated DESC,p.repo`,
      )
      .bind(Date.now() - 86400000, month())
      .all()
  ).results
}
