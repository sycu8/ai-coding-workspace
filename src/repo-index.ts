import { valid, clean, type Files } from './core'
import { github } from './github'
import { secretPattern, type Project } from './projects'
import { checkBudget } from './monitor'

type Env = { DB: D1Database; REPOSITORIES?: R2Bucket; MEMORY?: Vectorize }
type Active = Env & { REPOSITORIES: R2Bucket; MEMORY: Vectorize }
type Embed = (id: string, text: string[]) => Promise<number[][]>
type Entry = { path: string; sha: string; size: number; key?: string; parts?: number }
type Manifest = {
  repo: string
  sha: string
  files: Entry[]
  retired: Entry[]
  cursor: number
  count: number
  skipped: number
}
type Progress = {
  repo: string
  base: string
  pushed: string
  sha: string
  at: number
  status: string
  done: number
  total: number
  count: number
  skipped: number
  issue?: string
  retry?: number
}
type Row = Project & { pushed: string; saved: string | null }
const prefix = (id: string) => 'repositories/' + id + '/'
const stateKey = (id: string) => 'repoIndex:' + id
const indexPath = (id: string) => prefix(id) + 'manifest.json'
const span = 1800,
  stride = 1650
export function enabled(e: Env): e is Active {
  return !!(e.REPOSITORIES && e.MEMORY)
}
export function indexable(x: Entry) {
  return (
    valid(x.path) &&
    !secretPattern.test(x.path) &&
    x.size > 0 &&
    x.size <= 50000 &&
    /^[0-9a-f]{40}$/.test(x.sha) &&
    !/(^|\/)\.|(?:^|\/)(?:generated|cache|out|target|fixtures?|snapshots?|archives?|backups?|__snapshots__)(?:\/|$)|(?:password|passwd|token|private[-_]key|service[-_]?account|\.min\.|\.lock\.|yarn.lock|pnpm-lock|testdata|dump\.sql)/i.test(
      x.path,
    ) &&
    /\.(?:[cm]?[jt]sx?|html?|css|scss|less|vue|svelte|astro|py|rb|php|go|rs|java|kt|swift|c|h|cpp|hpp|cs|dart|scala|lua|sh|sql|graphql|proto|mdx?|json|toml|ya?ml)$/i.test(
      x.path,
    )
  )
}
function safe(text: string) {
  return (
    !!text &&
    !text.includes('\0') &&
    !secretPattern.test(text) &&
    !/-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|\b(?:api[_-]?key|access[_-]?token|secret|password|authorization|client[_-]?secret|auth[_-]?token)\s*["']?\s*[:=]\s*["']?[a-zA-Z0-9+_=.\/-]{10,}|\bbearer\s+[a-zA-Z0-9._~-]{16,}|[a-z]+:\/\/[^\s/:]+:[^\s/]+@|\beyJ[\w-]{8,}\.[\w-]+\.[\w-]+/i.test(
      text,
    )
  )
}
async function fileKey(id: string, x: Entry) {
  const buf = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([id, x.path, x.sha])),
  )
  return Array.from(new Uint8Array(buf).slice(0, 22), (n) => n.toString(16).padStart(2, '0')).join('')
}
const vectorId = (x: Entry, i: number) => 'src-' + x.key + '-' + i
export async function indexStatus(e: Env, id: string): Promise<Progress | undefined> {
  if (!enabled(e)) return
  const s = await e.DB.prepare('SELECT value FROM settings WHERE key=?')
    .bind(stateKey(id))
    .first<string>('value')
  return s
    ? JSON.parse(s)
    : {
        repo: '',
        base: '',
        pushed: '',
        sha: '',
        at: 0,
        status: 'Queued',
        done: 0,
        total: 0,
        count: 0,
        skipped: 0,
      }
}
async function checkpoint(e: Active, p: Row, m: Manifest) {
  await e.REPOSITORIES.put(indexPath(p.id), JSON.stringify(m))
  return {
    sha: m.sha,
    total: m.files.length,
    done: m.cursor,
    count: m.count,
    skipped: m.skipped,
    status: m.cursor === m.files.length && !m.retired.length ? 'Indexed' : 'Indexing',
  }
}
async function buildBatch(e: Active, p: Row, key: string, old: Progress | null, embed: Embed) {
  if (await checkBudget(e.DB, p.id)) throw Error('Savings')
  let manifest = await (await e.REPOSITORIES.get(indexPath(p.id)))?.json<Manifest>()
  if (
    !manifest ||
    manifest.repo !== p.repo ||
    old?.pushed !== p.pushed ||
    old?.base !== p.branch ||
    old?.sha !== manifest.sha
  ) {
    const head = (await github({ repo: p.repo, base: p.branch, projectId: p.id }, key, 'indexTree')) as {
      sha: string
      files: Entry[]
    }
    const before = new Map(manifest?.files.map((x) => [x.path, x]))
    const files = head.files.filter(indexable).map((x) => {
      const prev = before.get(x.path)
      if (prev?.sha === x.sha && prev.parts !== undefined) {
        before.delete(x.path)
        return prev
      }
      return x
    })
    const carried = files.filter((x) => x.parts !== undefined)
    manifest = {
      repo: p.repo,
      sha: head.sha,
      files: [...carried, ...files.filter((x) => x.parts === undefined)],
      retired: [...(manifest?.retired || []), ...[...before.values()].filter((x) => x.key && x.parts)],
      cursor: carried.length,
      count: carried.reduce((n, x) => n + (x.parts || 0), 0),
      skipped: carried.filter((x) => !x.parts).length,
    }
    // Persist the head before reading blobs so a restart can safely replay the same IDs.
    await e.REPOSITORIES.put(indexPath(p.id), JSON.stringify(manifest))
  }
  const m = manifest
  if (m.retired.length) {
    const expired = m.retired.splice(0, 12)
    const ids = expired.flatMap((x) => Array.from({ length: x.parts! }, (_, i) => vectorId(x, i)))
    if (ids.length) await e.MEMORY.deleteByIds(ids)
    await e.REPOSITORIES.delete(expired.map((x) => prefix(p.id) + x.key))
    return checkpoint(e, p, m)
  }
  const batch: Entry[] = []
  let size = 0
  for (const x of m.files.slice(m.cursor, m.cursor + 6)) {
    if (batch.length && size + x.size > 60000) break
    batch.push(x)
    size += x.size
  }
  const chunks: { id: string; text: string }[] = []
  const reads = await Promise.all(
    batch.map(async (x) => {
      const data = (await github(
        { repo: p.repo, sha: m.sha, path: x.path, blob: x.sha },
        key,
        'indexFile',
      )) as { text: string }
      return data.text
    }),
  )
  for (const [i, x] of batch.entries()) {
    const text = reads[i]
    if (!safe(text)) {
      x.parts = 0
      m.skipped++
      continue
    }
    x.key = await fileKey(p.id, x)
    await e.REPOSITORIES.put(prefix(p.id) + x.key, text)
    x.parts = 0
    for (let offset = 0; offset < text.length; offset += stride) {
      chunks.push({
        id: vectorId(x, x.parts++),
        text: x.path + '\n' + text.slice(offset, offset + span),
      })
      if (offset + span >= text.length) break
    }
  }
  for (let i = 0; i < chunks.length; i += 16) {
    const slice = chunks.slice(i, i + 16)
    const vectors = await embed(
      p.id,
      slice.map((x) => x.text),
    )
    await e.MEMORY.upsert(slice.map((x, j) => ({ id: x.id, namespace: 'r' + p.id, values: vectors[j] })))
  }
  m.count += chunks.length
  m.cursor += batch.length
  return checkpoint(e, p, m)
}
// A single named Durable Object rotates through active projects. Each alarm is bounded.
export async function advance(e: Env, key: string, embed: Embed, now = Date.now()) {
  if (!enabled(e) || !key) return false
  const row = await e.DB.prepare(
    `SELECT p.*,s.pushed,i.value saved FROM projects p JOIN repo_sync s ON s.id=p.id
 LEFT JOIN settings i ON i.key='repoIndex:'||p.id
 WHERE p.archived=0 AND s.seen>=? AND s.pushed IS NOT NULL AND COALESCE(json_extract(i.value,'$.retry'),0)<=?
 AND (i.value IS NULL OR json_extract(i.value,'$.status')!='Indexed' OR json_extract(i.value,'$.pushed') IS NOT s.pushed
 OR json_extract(i.value,'$.base') IS NOT p.branch OR json_extract(i.value,'$.repo') IS NOT p.repo)
 ORDER BY COALESCE(json_extract(i.value,'$.at'),0),p.updated DESC,p.id LIMIT 1`,
  )
    .bind(now - 3600000, now)
    .first<Row>()
  if (!row) return false
  const old: Progress | null = row.saved ? JSON.parse(row.saved) : null
  const stamp = { repo: row.repo, base: row.branch, pushed: row.pushed, at: now }
  let state
  try {
    state = { ...stamp, ...(await buildBatch(e, row, key, old, embed)) }
  } catch (err) {
    const msg = String(err)
    const budget = /Savings|budget/.test(msg)
    state = {
      total: 0,
      done: 0,
      count: 0,
      skipped: 0,
      ...old,
      at: now,
      status: 'Retry pending',
      issue: budget
        ? 'Project budget'
        : msg.match(/GitHub \d{3}/)?.[0] ||
          (/truncated/.test(msg)
            ? 'Incomplete tree'
            : /embedding|Workers AI/.test(msg)
              ? 'Embedding unavailable'
              : 'Index interrupted'),
      retry: now + (budget ? 3600000 : 900000),
    }
  }
  await e.DB.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)')
    .bind(stateKey(row.id), JSON.stringify(state))
    .run()
  return true
}
export async function indexedSources(e: Env, b: any, q: number[], opened?: Files) {
  if (!enabled(e)) return []
  const scope = await e.DB.prepare(
    `SELECT i.value FROM projects p JOIN repo_sync s ON s.id=p.id JOIN settings i ON i.key='repoIndex:'||p.id
 WHERE p.id=? AND p.repo=? AND p.archived=0 AND s.seen>=? AND json_extract(i.value,'$.base')=p.branch`,
  )
    .bind(b.project, b.repo, Date.now() - 3600000)
    .first<string>('value')
  if (!scope) return []
  const state: Progress = JSON.parse(scope)
  if (state.sha !== b.sha || state.repo !== b.repo || !state.count) return []
  const m = await (await e.REPOSITORIES.get(indexPath(b.project)))?.json<Manifest>()
  if (!m || m.sha !== b.sha || m.repo !== b.repo) return []
  const files = new Map(
    m.files
      .slice(0, m.cursor)
      .filter((x) => x.key && x.parts)
      .map((x) => [x.key, x]),
  )
  const matches = await e.MEMORY.query(q, { namespace: 'r' + b.project, topK: 12 })
  const rows: string[][] = []
  for (const match of matches.matches) {
    const id = /^src-([a-f0-9]{44})-(\d+)$/.exec(match.id)
    if (!id) continue
    const file = files.get(id[1])
    if (!file || +id[2] >= file.parts! || rows.some(([p]) => p === file.path)) continue
    const code = await (await e.REPOSITORIES.get(prefix(b.project) + file.key))?.text()
    if (!code || !safe(code)) continue
    if (Object.hasOwn(b.files, file.path) && (b.files[file.path] !== code || code.length <= 3600))
      continue
    if (opened && b.mode === 'edit' && b.model === 'auto' && !Object.hasOwn(b.files, file.path)) {
      // Include the full original in the workspace so the normal unique-patch and diff checks apply.
      try {
        const next = clean({ ...b.files, [file.path]: code })
        b.files = next
        opened[file.path] = code
      } catch {
        /* A full workspace can still use read-only excerpts. */
      }
    }
    rows.push([file.path, code.slice(+id[2] * stride, +id[2] * stride + 800)])
    if (rows.length === 2) break
  }
  if (opened && Object.keys(opened).length) {
    const priority = b.sourcePaths || []
    b.sourcePaths = [...new Set([...priority.slice(0, 3), ...Object.keys(opened), ...priority])].slice(
      0,
      10,
    )
  }
  return rows
}
