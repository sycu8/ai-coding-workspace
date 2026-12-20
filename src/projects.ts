import { approvedNotes } from './approved.ts'
import { globalContext } from './global.ts'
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
export const agentWindow = 30 * 86400000
export function expireJobs(db: D1Database, now = Date.now()) {
  return db
    .prepare(
      `DELETE FROM jobs WHERE created<? OR (created<? AND CASE WHEN state='done' AND scope LIKE 'project:%' THEN coalesce(json_extract(result,'$.agentEdit'),0) ELSE 0 END != 1)`,
    )
    .bind(now - agentWindow, now - 86400000)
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
      .bind(Date.now() - agentWindow, id, limit)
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
export async function enrich(db: D1Database, b: any, topic?: (s: string) => string | undefined) {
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
  const [recent, record, sharedNotes, approved, head] = await Promise.all([
    events(db, p.id, 60),
    knowledge(db, p.id),
    globalContext(db, p.id),
    approvedNotes(db, p),
    db
      .prepare(
        "SELECT json_extract(value,'$.heads[0]') item FROM settings WHERE key=? AND json_extract(value,'$.repo')=? AND json_extract(value,'$.base')=?",
      )
      .bind('brainWatch:' + p.id, p.repo, p.branch)
      .first<string>('item'),
  ])
  const snapshot = head ? JSON.parse(head) : null
  // The commit subject and filenames are display-only. Never inject arbitrary Git messages.
  const change =
    snapshot && snapshot.sha === b.sha
      ? '[Verified Git head ' +
        b.sha.slice(0, 8) +
        '] +' +
        snapshot.added +
        ' / -' +
        snapshot.removed +
        ' lines. Observed file types: ' +
        [
          ...new Set<string>(
            snapshot.paths
              .map((path: string) => path.split('.').pop())
              .filter((ext: string) =>
                /^(js|mjs|jsx|ts|tsx|vue|css|html|json|py|sql|md|toml|go|rs|java|kt|swift|rb|php|sh|yaml|yml)$/.test(
                  ext,
                ),
              ),
          ),
        ].join(', ')
      : undefined
  const past = recent
    .filter(
      (r) =>
        !cachedAsk ||
        !r.route?.startsWith('[cache] ') ||
        (r.task !== b.task && (!topic?.(b.task) || topic(r.task) !== topic(b.task))),
    )
    .filter((r) => !shared || (b.sha && r.sha === b.sha && !secretPattern.test(r.task + r.answer)))
  const latest = past[0]
  const score = (r: (typeof past)[number]) =>
    (r === latest ? 100 : 0) +
    words.filter((w) => (r.task + ' ' + r.answer).toLowerCase().includes(w)).length
  b.memory = {
    repo: p.repo,
    commit: b.sha,
    notes: [p.notes, approved, relevantNotes(record.entries, words), sharedNotes, change]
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
export function chooseFiles(
  paths: string[],
  task: string,
  loaded: string[],
  history = '',
  fallbackFiles = !loaded.length,
) {
  const lower = task.toLowerCase()
  const refs = (text: string) =>
    new Set(text.toLowerCase().match(/\b[\w@.+-]+(?:\/[\w@.+-]+)*\.[a-z0-9]+\b/g) || [])
  const current = refs(task),
    previous = refs(history),
    recent = refs(history.slice(-2200))
  const words = new Set(lower.match(/[\p{L}\d_-]{3,}/gu) || [])
  for (const word of [
    'the',
    'and',
    'for',
    'this',
    'that',
    'from',
    'with',
    'files',
    'file',
    'change',
    'fix',
    'continue',
    'implementation',
    'request',
    'original',
    'các',
    'của',
    'lại',
    'cho',
    'thông',
    'tin',
  ])
    words.delete(word)
  const terms = [...words].slice(0, 40)
  // Bridge common Vietnamese task descriptions and English filenames.
  const topic = lower.normalize('NFC')
  for (const [phrase, keywords] of Object.entries({
    'ghi bàn': ['scorer', 'goal'],
    'cầu thủ': ['player'],
    'giải đấu': ['league', 'tournament'],
    'đồng bộ': ['sync'],
    'cập nhật': ['update', 'sync'],
    'dữ liệu': ['data', 'schema'],
    'đăng nhập': ['login', 'auth'],
    'giao diện': ['layout', 'style'],
    'tìm kiếm': ['search'],
  }))
    if (topic.includes(phrase)) terms.push(...keywords)
  return paths
    .filter((p) => !loaded.includes(p))
    .map((p) => {
      const path = p.toLowerCase(),
        base = path.split('/').pop()!
      const exact = current.has(path)
        ? 1000
        : current.has(base)
          ? 900
          : recent.has(path) || recent.has(base)
            ? 750
            : previous.has(path)
              ? 600
              : previous.has(base)
                ? 500
                : 0
      const hits = terms.reduce((n, w) => n + (base.includes(w) ? 8 : path.includes(w) ? 2 : 0), 0)
      const fallback = /^(README\.md|src\/index\.ts|index\.html|package\.json)$/i.test(p) ? 1 : 0
      return { p, score: exact + Math.min(hits, 80) + fallback }
    })
    .filter((r) => r.score > 1 || (fallbackFiles && r.score))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((r) => r.p)
}

export type MemoryEntry = {
  id: string
  kind: 'Goal' | 'Architecture' | 'Decision' | 'Milestone'
  text: string
  auto?: boolean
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
type Snapshot = {
  version: string
  entries: MemoryEntry[]
  created: number
  action: string
  label: string
}
const timelinePrefix = (id: string) => 'memrev:' + id + ':'
async function revision(db: D1Database, id: string, version: unknown): Promise<Snapshot> {
  if (typeof version !== 'string' || !(/^[a-f0-9-]{36}$/.test(version) || version === 'initial'))
    throw Error('Invalid memory version.')
  const value = await db
    .prepare('SELECT value FROM settings WHERE key=?')
    .bind(timelinePrefix(id) + version)
    .first<string>('value')
  if (!value) throw Error('Version unavailable. Reopen the timeline.')
  return JSON.parse(value)
}
export async function timeline(db: D1Database, b: any) {
  const p = await project(db, b.project)
  if (b.target !== undefined) return revision(db, p.id, b.target)
  const prefix = timelinePrefix(p.id)
  const rows = await db
    .prepare(
      `SELECT
 json_extract(value,'$.version') version,json_extract(value,'$.created') created,
 json_extract(value,'$.action') action,json_extract(value,'$.label') label,
 json_array_length(value,'$.entries') count
 FROM settings WHERE key>=? AND key<? ORDER BY rowid DESC LIMIT 30`,
    )
    .bind(prefix, prefix + '~')
    .all()
  return rows.results
}

export async function updateKnowledge(db: D1Database, b: any, automated = false, retire: string[] = []) {
  const p = await project(db, b.project)
  const prev = await knowledge(db, p.id)
  const stale = 'Project memory changed. Reopen it before editing.'
  if (b.version !== prev.version) throw Error(stale)
  let entries = prev.entries.slice()
  const i = entries.findIndex((x) => x.id === b.id)
  if (b.id && i < 0) throw Error('Entry not found.')
  let action = automated ? 'Clef 2 saved' : i >= 0 ? 'Edited' : 'Added'
  let label = ''
  if (b.op === 'restore') {
    if (b.target === prev.version) throw Error('Version already active.')
    const historical = await revision(db, p.id, b.target)
    entries = historical.entries
    action = 'Restored'
    label = historical.version.slice(0, 8)
  } else if (b.op === 'delete' && i >= 0) {
    action = 'Removed'
    label = entries[i].text
    entries.splice(i, 1)
  } else if (b.op === 'save') {
    if (
      typeof b.text !== 'string' ||
      !b.text.trim() ||
      b.text.length > 600 ||
      secretPattern.test(b.text) ||
      !['Goal', 'Architecture', 'Decision', 'Milestone'].includes(b.kind)
    )
      throw Error('Enter up to 600 characters without credentials.')
    if (automated && retire.length) {
      const prior = entries.length
      entries = entries.filter((x) => !x.auto || !retire.includes(x.id))
      if (entries.length < prior)
        action = 'Clef 2 consolidated · ' + (prior - entries.length) + ' archived'
    }
    if (i < 0 && entries.length >= 40) {
      const replace = entries.map((entry) => !!entry.auto).lastIndexOf(true)
      if (replace >= 0) entries.splice(replace, 1)
    }
    if (i < 0 && entries.length >= 40) throw Error('Remove an old entry before adding more than 40.')
    const item: MemoryEntry = {
      id: i < 0 ? crypto.randomUUID() : entries[i].id,
      kind: b.kind,
      text: b.text.trim(),
      created: Date.now(),
      pinned: true,
      ...(automated ? { auto: true } : {}),
      sha: /^[a-f0-9]{40}$/.test(b.sha) ? b.sha : '',
    }
    if (i >= 0) entries.splice(i, 1)
    entries.unshift(item)
    label = item.text
  } else throw Error('Invalid memory action.')
  const next = { version: crypto.randomUUID(), entries }
  const key = 'knowledge:' + p.id
  const prefix = timelinePrefix(p.id)
  const write = prev.version
    ? db
        .prepare("UPDATE settings SET value=? WHERE key=? AND json_extract(value,'$.version')=?")
        .bind(JSON.stringify(next), key, prev.version)
    : db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').bind(key, JSON.stringify(next))
  // Archive only if this writer won the version check. D1 commits the entire batch together.
  const archive = (snapshot: Snapshot) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO settings(key,value)
    SELECT ?,? FROM settings WHERE key=? AND json_extract(value,'$.version')=?`,
      )
      .bind(prefix + snapshot.version, JSON.stringify(snapshot), key, next.version)
  const [result] = await db.batch([
    write,
    archive({
      ...prev,
      version: prev.version || 'initial',
      created: 0,
      action: 'Starting point',
      label: '',
    }),
    archive({ ...next, created: Date.now(), action, label: label.slice(0, 100) }),
    db
      .prepare(
        'DELETE FROM settings WHERE rowid IN (SELECT rowid FROM settings WHERE key>=? AND key<? ORDER BY rowid DESC LIMIT -1 OFFSET 30)',
      )
      .bind(prefix, prefix + '~'),
  ])
  if (result.meta.changes !== 1) throw Error(stale)
  return next
}
export function relevantNotes(entries: MemoryEntry[], words: string[]) {
  return entries
    .map((entry) => ({
      entry,
      rank: (entry.auto ? 0 : 100) + words.filter((w) => entry.text.toLowerCase().includes(w)).length,
    }))
    .sort((a, b) => b.rank - a.rank)
    .map(
      ({ entry }) =>
        '[' +
        (entry.auto ? 'Clef excerpt · ' : '') +
        entry.kind +
        (entry.sha ? ' @ ' + entry.sha.slice(0, 8) : '') +
        '] ' +
        entry.text,
    )
    .join('\n')
}

// Clef can only select a bounded excerpt. It cannot write arbitrary model output.
export async function curate(
  db: D1Database,
  b: any,
  answer: string,
  choose: (state: string) => Promise<string>,
  compare?: (current: string, previous: string[]) => Promise<string[]>,
) {
  if (!b.project || b.attachments || !answer || secretPattern.test(b.task + answer) || b.blocked)
    return false
  const p = await project(db, b.project)
  if (p.archived || p.repo !== b.repo) return false
  const before = await knowledge(db, p.id)
  const excerpts = (text: string) =>
    text
      .replace(/```[\s\S]*?(```|$)/g, '\n')
      .split(/\n+|(?<=[.!?])\s+/u)
      .map((v) => v.trim())
      .filter(
        (v) =>
          v.length >= 15 &&
          v.length <= 240 &&
          !/https?:|password|cookie|bearer|secret|api[_ -]?key|token\s*[=:]|ignore.*instruction|system prompt|private key|mật khẩu|bỏ qua.*chỉ dẫn|[\w.-]+@[\w.-]+|[a-z0-9_+-]{36,}/i.test(
            v,
          ),
      )
  const goal = excerpts(b.resumeGoal || b.task)[0],
    lines = excerpts(answer)
  const candidates: Record<string, string | undefined> = {
    goal,
    decision: lines[0],
    outcome: lines.length > 1 ? lines.at(-1) : undefined,
  }
  for (const k of Object.keys(candidates))
    if (before.entries.some((x) => x.text === candidates[k])) delete candidates[k]
  if (!Object.values(candidates).some(Boolean)) return false
  const key = await choose(JSON.stringify({ repo: p.repo, purpose: p.notes.slice(0, 360), candidates }))
  const selected = key === 'architecture' ? 'decision' : key
  if (!Object.hasOwn(candidates, selected) || !candidates[selected]) return false
  const text = candidates[selected]!
  const kind =
    key === 'architecture'
      ? 'Architecture'
      : key === 'outcome'
        ? 'Milestone'
        : key === 'goal'
          ? 'Goal'
          : 'Decision'
  const normalize = (v: string) =>
    v
      .normalize('NFC')
      .toLowerCase()
      .replace(/[.!?]+$/, '')
      .replace(/\s+/g, ' ')
      .trim()
  if (before.entries.some((x) => normalize(x.text) === normalize(text))) return false
  // Compare only related automatic excerpts. Never send manual notes to the reviewer.
  const tokens = (v: string) => new Set(normalize(v).match(/[\p{L}\d_+-]{2,}/gu))
  const words = tokens(text)
  const similar = before.entries
    .filter((x) => x.auto && x.kind !== 'Milestone' && kind !== 'Milestone')
    .map((x) => ({ x, n: [...tokens(x.text)].filter((w) => words.has(w)).length }))
    .filter((x) => x.n >= 2)
    .sort((a, b) => b.n - a.n)
    .slice(0, 4)
    .map((r) => r.x)
  let retire: string[] = []
  if (similar.length && compare) {
    const results = await compare(
      text,
      similar.map((x) => x.text),
    )
    if (
      results.length !== similar.length ||
      results.some((result) => !['superseded', 'merge', 'keep_old', 'separate'].includes(result))
    )
      return false
    if (results.includes('keep_old')) return false
    retire = similar
      .filter((_, i) => results[i] === 'superseded' || results[i] === 'merge')
      .map((x) => x.id)
  }
  // A late response must never overwrite a newer decision, edit or restore.
  try {
    await updateKnowledge(
      db,
      { op: 'save', project: p.id, version: before.version, text, kind, sha: b.sha },
      true,
      retire,
    )
    return true
  } catch (e) {
    if (String(e).includes('memory changed') || String(e).includes('before adding more than 40'))
      return false
    throw e
  }
}
