import { owner, ownsRepo } from './identity.ts'
export type Project = {
  id: string
  repo: string
  branch: string
  private: number
  archived: number
  notes: string
  updated: number
  cacheMode?: string
}
export const upsert = `INSERT INTO projects(id,repo,branch,private,archived) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET repo=excluded.repo,branch=excluded.branch,private=excluded.private,archived=excluded.archived`
export const secretPattern =
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-|xai-)[a-zA-Z0-9_-]{20,}/
export async function project(db: D1Database, id: string) {
  const p = await db
    .prepare(
      `SELECT p.*, (SELECT value FROM settings WHERE key='cacheMode:'||p.id) cacheMode FROM projects p WHERE p.id=?`,
    )
    .bind(id)
    .first<Project>()
  if (!p) throw Error('Project not found.')
  return p
}
export async function sync(db: D1Database, token: string) {
  const read = async (path: string) => {
    const r = await fetch('https://api.github.com/' + path, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'Orange-Code',
        Accept: 'application/vnd.github+json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
    })
    if (!r.ok)
      throw Error(
        'GitHub ' +
          r.status +
          (r.headers.get('x-ratelimit-remaining') === '0'
            ? ' · Rate limit reached'
            : ' · Check repository permissions.'),
      )
    return r.json<any>()
  }
  if (token && (await read('user')).login?.toLowerCase() !== owner.login)
    throw Error('Token must belong to ' + owner.login + '.')
  const seen = new Set<string>()
  for (let page = 1; page <= 50; page++) {
    const list = await read(
      (token ? 'user/repos?affiliation=owner' : 'users/' + owner.login + '/repos?type=owner') +
        '&sort=full_name&per_page=100&page=' +
        page,
    )
    const rows = list.filter(
      (r: any) => r.owner?.id === owner.id && ownsRepo(r.full_name) && !seen.has(String(r.id)),
    )
    if (rows.length) {
      const payload = JSON.stringify(
        rows.map((r: any) => {
          seen.add(String(r.id))
          return [
            String(r.id),
            r.full_name,
            r.default_branch || 'main',
            +r.private,
            +r.archived,
            r.pushed_at || null,
          ]
        }),
      )
      await db.batch([
        // Set the default only for projects that do not yet exist in this transaction.
        db
          .prepare(
            `INSERT OR IGNORE INTO settings(key,value)
          SELECT 'cacheMode:'||json_extract(r.value,'$[0]'),'semantic' FROM json_each(?) r
          WHERE NOT EXISTS(SELECT 1 FROM projects p WHERE p.id=json_extract(r.value,'$[0]'))`,
          )
          .bind(payload),
        db
          .prepare(
            `INSERT INTO projects(id,repo,branch,private,archived)
          SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]') FROM json_each(?) WHERE true
          ON CONFLICT(id) DO UPDATE SET repo=excluded.repo,branch=excluded.branch,private=excluded.private,archived=excluded.archived`,
          )
          .bind(payload),
        db
          .prepare(
            "INSERT OR REPLACE INTO repo_sync SELECT json_extract(value,'$[0]'),json_extract(value,'$[5]'),? FROM json_each(?)",
          )
          .bind(Date.now(), payload),
      ])
    }
    if (list.length < 100) break
  }
  return { count: seen.size }
}
export async function events(db: D1Database, id: string, limit = 20) {
  return (
    await db
      .prepare(
        `SELECT ev.id,ev.created,ev.sha,ev.task,ev.answer,ev.route,
        EXISTS(SELECT 1 FROM jobs j WHERE j.id=ev.id AND j.state='done' AND j.created>=? AND
        (json_extract(j.result,'$.agentEdit')=1 OR ev.route LIKE '% · Code %')) resumable
        FROM project_events ev WHERE ev.project=? ORDER BY ev.created DESC LIMIT ?`,
      )
      .bind(Date.now() - 86400000, id, limit)
      .all<{
        id: string
        resumable: number
        created: number
        sha: string
        task: string
        answer: string
        route: string
      }>()
  ).results
}
export async function enrich(db: D1Database, b: any) {
  delete b.memory
  delete b.plan
  delete b.blocked
  delete b.architect
  if (!b.project) {
    if (b.repo || (b.publish && b.publish.repo !== b.repo)) throw Error('Select a project first.')
    return
  }
  const p = await project(db, b.project)
  if (
    p.repo !== b.repo ||
    (b.publish && (p.archived || b.publish.repo !== p.repo || b.publish.sha !== b.sha)) ||
    (b.sha && !/^[0-9a-f]{40}$/.test(b.sha))
  )
    throw Error('Project repository or commit mismatch.')
  if (secretPattern.test(b.task + b.history)) throw Error('Keep keys out of chat.')
  b.scope = 'project:' + p.id
  if (b.attachments !== undefined) return
  const words = [
    ...new Set<string>(
      String(b.task)
        .toLowerCase()
        .match(/[\p{L}\d_.-]{4,}/gu) || [],
    ),
  ].slice(0, 16)
  if (b.mode === 'ask' && b.cache === undefined && p.cacheMode) {
    b.cache = p.cacheMode !== 'off'
    b.semantic = p.cacheMode === 'semantic'
  }
  const shared = ['orchestrator', 'crew'].includes(b.model)
  const cachedAsk = b.cache === true && b.mode === 'ask'
  const [recent, record] = await Promise.all([events(db, p.id, 60), knowledge(db, p.id)])
  const past = recent
    .filter((r) => !cachedAsk || !r.route?.startsWith('[cache] '))
    .filter((r) => !shared || (b.sha && r.sha === b.sha && !secretPattern.test(r.task + r.answer)))
  const score = (r: (typeof past)[number]) =>
    words.filter((w) => (r.task + ' ' + r.answer).toLowerCase().includes(w)).length
  b.memory = {
    repo: p.repo,
    commit: b.sha,
    notes: [shared ? p.notes.slice(0, 600) : p.notes, relevantNotes(record.entries, words)]
      .filter(Boolean)
      .join('\n'),
    history: past
      .sort((a, b) => score(b) - score(a))
      .slice(0, 3)
      .map((r) => [r.sha.slice(0, 8), r.task.slice(0, 220), r.answer.slice(0, 420)]),
  }
}
export async function remember(db: D1Database, b: any, answer: string, route: string, id: string) {
  if (!b.project || !answer || secretPattern.test(answer + b.task)) return
  const now = Date.now()
  await db.batch([
    db
      .prepare('INSERT OR IGNORE INTO project_events VALUES(?,?,?,?,?,?,?)')
      .bind(id, b.project, now, b.sha || '', b.task, answer.slice(0, 16000), route),
    db.prepare('UPDATE projects SET updated=? WHERE id=?').bind(now, b.project),
  ])
}
export function chooseFiles(paths: string[], task: string, loaded: string[]) {
  const words =
    task
      .toLowerCase()
      .match(/[\p{L}\d_.-]{3,}/gu)
      ?.slice(0, 20) ?? []
  const ranked = paths
    .filter((p) => !loaded.includes(p))
    .map((p) => ({
      p,
      n:
        words.reduce((n, w) => n + (p.toLowerCase().includes(w) ? (w.includes('.') ? 12 : 3) : 0), 0) +
        (/^(README.md|src\/index.ts|index.html|package.json)$/i.test(p) ? 1 : 0),
    }))
  return ranked
    .filter((r) => r.n > 1 || (!loaded.length && r.n))
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .map((r) => r.p)
}

export type MemoryEntry = {
  id: string
  kind: 'Architecture' | 'Decision' | 'Milestone'
  text: string
  pinned: boolean
  created: number
  sha: string
}
export async function knowledge(db: D1Database, id: string) {
  const row = await db
    .prepare('SELECT value FROM settings WHERE key=?')
    .bind('knowledge:' + id)
    .first<string>('value')
  return row
    ? (JSON.parse(row) as { version: string; entries: MemoryEntry[] })
    : { version: '', entries: [] as MemoryEntry[] }
}
export async function updateKnowledge(db: D1Database, b: any) {
  const p = await project(db, b.project)
  const prev = await knowledge(db, p.id)
  const stale = 'Project memory changed. Reopen it before editing.'
  if (b.version !== prev.version) throw Error(stale)
  const entries = prev.entries
  const i = entries.findIndex((x) => x.id === b.id)
  if (b.id && i < 0) throw Error('Entry not found.')
  if (b.op === 'delete' && i >= 0) entries.splice(i, 1)
  else if (b.op === 'save') {
    if (
      typeof b.text !== 'string' ||
      !b.text.trim() ||
      b.text.length > 600 ||
      secretPattern.test(b.text) ||
      !['Architecture', 'Decision', 'Milestone'].includes(b.kind)
    )
      throw Error('Enter up to 600 characters without credentials.')
    if (i < 0 && entries.length >= 40) throw Error('Remove an old entry before adding more than 40.')
    const item: MemoryEntry = {
      id: i < 0 ? crypto.randomUUID() : entries[i].id,
      kind: b.kind,
      text: b.text.trim(),
      created: Date.now(),
      pinned: b.pinned === true,
      sha: /^[a-f0-9]{40}$/.test(b.sha) ? b.sha : '',
    }
    if (i >= 0) entries.splice(i, 1)
    entries.unshift(item)
    if (entries.filter((x) => x.pinned).length > 2) throw Error('Pin up to two entries per project.')
  } else throw Error('Invalid memory action.')
  const next = { version: crypto.randomUUID(), entries }
  const key = 'knowledge:' + p.id
  const result = prev.version
    ? await db
        .prepare("UPDATE settings SET value=? WHERE key=? AND json_extract(value,'$.version')=?")
        .bind(JSON.stringify(next), key, prev.version)
        .run()
    : await db
        .prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)')
        .bind(key, JSON.stringify(next))
        .run()
  if (result.meta.changes !== 1) throw Error(stale)
  return next
}
export function relevantNotes(entries: MemoryEntry[], words: string[]) {
  return entries
    .map((entry) => ({
      entry,
      score: entry.pinned ? 100 : words.filter((w) => entry.text.toLowerCase().includes(w)).length,
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(
      ({ entry }) =>
        '[' + entry.kind + (entry.sha ? ' @ ' + entry.sha.slice(0, 8) : '') + '] ' + entry.text,
    )
    .join('\n')
}
