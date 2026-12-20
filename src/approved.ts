import { owner, ownsRepo } from './identity.ts'
import type { Project } from './projects.ts'

type Example = { number: number; sha: string; patterns: string[] }
type History = { repo: string; base: string; examples: Example[] }
const key = (id: string) => 'approvedPRs:' + id
const patterns = [
  ['regression tests', /(?:^|\/)(__tests__|tests?|spec)\/|\.(?:test|spec)\./i],
  ['documentation', /\.mdx?$/i],
  ['schema migrations', /(?:^|\/)migrations?\//i],
  ['typed source', /\.tsx?$/i],
  ['stylesheets', /\.(?:s?css|less)$/i],
  ['CI checks', /^\.github\/workflows\//],
  ['localization', /(?:^|\/)(?:locales?|i18n|translations)\//i],
] as const
// No raw PR titles, comments, filenames or patch content are stored or used as instructions.
export function observations(files: { filename: string; patch?: string }[]) {
  const values: string[] = patterns
    .filter(([, test]) => files.some((f) => test.test(f.filename)))
    .map(([label]) => label)
  const lines = files
    .filter((f) => /\.[jt]sx?$/.test(f.filename))
    .flatMap((f) => (f.patch || '').split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')))
  if (lines.some((l) => /\bimport type\b/.test(l))) values.push('type-only imports')
  if (lines.some((l) => /\b(?:aria-[a-z]+|role)=/.test(l))) values.push('accessible markup')
  if (lines.some((l) => /\?\?/.test(l))) values.push('nullish defaults')
  if (lines.some((l) => /\b(?:assert\.|expect\()/.test(l))) values.push('explicit assertions')
  return values
}
export async function approvedNotes(db: D1Database, p: Project) {
  const row = await db
    .prepare('SELECT value FROM settings WHERE key=?')
    .bind(key(p.id))
    .first<string>('value')
  if (!row || p.archived) return ''
  const h: History = JSON.parse(row)
  if (h.repo !== p.repo || h.base !== p.branch || !h.examples.length) return ''
  const counts = new Map<string, number>()
  for (const example of h.examples)
    for (const label of example.patterns) counts.set(label, (counts.get(label) || 0) + 1)
  const details = [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([x, n]) => x + ' ' + n + '/' + h.examples.length)
  return (
    'Patterns from owner-approved merges (' +
    h.examples.map((x) => '#' + x.number).join(', ') +
    '). ' +
    details.join(' · ') +
    '. Historical examples only. Follow current requirements.'
  )
}
export async function collect(p: Project, token: string, examples: Example[]) {
  if (!token || !ownsRepo(p.repo) || p.archived) return []
  const get = async (path: string) => {
    const r = await fetch('https://api.github.com/repos/' + p.repo + '/pulls' + path, {
      // Workers supports manual redirects. Reject every non-2xx response below.
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': 'Orange-Code',
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
      },
    })
    if (!r.ok) {
      await r.body?.cancel().catch(() => {})
      throw Error('GitHub ' + r.status)
    }
    return await r.json<any>()
  }
  const list = await get(
    '?state=closed&sort=updated&direction=desc&per_page=12&base=' + encodeURIComponent(p.branch),
  )
  const results = examples.slice()
  let remaining = 3
  for (const item of list) {
    const n = item.number
    if (!item.merged_at || !Number.isSafeInteger(n) || n <= 0 || results.some((x) => x.number === n))
      continue
    if (!remaining--) break
    const path = '/' + n,
      pr = await get(path)
    if (
      pr.number !== n ||
      pr.state !== 'closed' ||
      pr.draft ||
      !pr.merged ||
      !pr.merged_at ||
      String(pr.base?.repo?.id) !== p.id ||
      pr.base.repo.owner?.id !== owner.id ||
      pr.base.ref !== p.branch ||
      !/^[a-f0-9]{40}$/.test(pr.head?.sha) ||
      !pr.changed_files ||
      pr.changed_files > 100
    )
      continue
    if (pr.merged_by?.id !== owner.id) {
      const reviews = await get(path + '/reviews?per_page=100')
      if (reviews.length >= 100) continue
      const last = reviews
        .filter(
          (r: any) =>
            r.user?.id === owner.id && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state),
        )
        .at(-1)
      if (
        last?.state !== 'APPROVED' ||
        last.commit_id !== pr.head.sha ||
        !(Date.parse(last.submitted_at) <= Date.parse(pr.merged_at))
      )
        continue
    }
    const files = await get(path + '/files?per_page=100')
    if (files.length !== pr.changed_files) continue
    results.push({ number: n, sha: pr.head.sha, patterns: observations(files) })
  }
  return results.sort((a, b) => b.number - a.number).slice(0, 12)
}
export async function refreshApproved(db: D1Database, token: string, now = Date.now()) {
  if (!token) return
  const { results } = await db
    .prepare(
      `SELECT p.*,s.pushed,h.value saved FROM projects p JOIN repo_sync s ON s.id=p.id
 LEFT JOIN settings h ON h.key='approvedPRs:'||p.id
 WHERE p.archived=0 AND s.seen>=? AND (h.value IS NULL OR json_extract(h.value,'$.pushed') IS NOT s.pushed OR
 json_extract(h.value,'$.base') IS NOT p.branch OR json_extract(h.value,'$.repo') IS NOT p.repo OR json_extract(h.value,'$.at')<?)
 ORDER BY CASE WHEN json_extract(h.value,'$.issue')=1 THEN 0 ELSE 1 END,
 coalesce(json_extract(h.value,'$.at'),0),p.updated DESC,p.id LIMIT 4`,
    )
    .bind(now - 3600000, now - 86400000)
    .all<Project & { pushed: string; saved: string | null }>()
  await Promise.all(
    results.map(async (p) => {
      const old = p.saved ? JSON.parse(p.saved) : null
      const history: Example[] = old?.repo === p.repo && old.base === p.branch ? old.examples : []
      let next
      try {
        next = { pushed: p.pushed, examples: await collect(p, token, history) }
      } catch (err) {
        const issue =
          err instanceof Error && /^GitHub [0-9]{3}$/.test(err.message)
            ? err.message
            : 'PR sync interrupted'
        next = { examples: history, issue }
      }
      await db
        .prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)')
        .bind(key(p.id), JSON.stringify({ ...next, at: now, repo: p.repo, base: p.branch }))
        .run()
    }),
  )
}
