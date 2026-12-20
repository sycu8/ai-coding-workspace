import { approvedNotes } from './approved'
import { clean, valid, type Files } from './core'
import { github } from './github'
import { project, secretPattern, type Project } from './projects'
import { checkBudget } from './monitor'

type Policy = {
  version: string
  repo: string
  base: string
  paths: string[]
  test: string
  enabled: boolean
}
type Head = { sha: string; subject: string; paths: string[]; added: number; removed: number; at: number }
type Watch = {
  repo?: string
  base?: string
  pushed?: string
  checked?: number
  heads: Head[]
  seen: string[]
  policy?: string
  job?: string
  issue?: string
}
const load = async (db: D1Database, key: string) =>
  db.prepare('SELECT value FROM settings WHERE key=?').bind(key).first<string>('value')
async function swap(db: D1Database, key: string, old: string | null, value: unknown) {
  const raw = JSON.stringify(value)
  const stmt =
    old === null
      ? db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)').bind(key, raw)
      : db.prepare('UPDATE settings SET value=? WHERE key=? AND value=?').bind(raw, key, old)
  return (await stmt.run()).meta.changes === 1
}
const policyKey = (id: string) => 'autoPolicy:' + id
const watchKey = (id: string) => 'brainWatch:' + id
const initial: Policy = { version: '', repo: '', base: '', paths: [], test: '', enabled: false }
const readPolicy = (raw: string | null): Policy => (raw ? JSON.parse(raw) : initial)
const enabled = (c: Policy, p: Project) =>
  c.enabled && c.repo === p.repo && c.base === p.branch && !p.archived
export const writable = (path: string) =>
  valid(path) &&
  /\.(?:[cm]?[jt]sx?|py|css|html|vue)$/i.test(path) &&
  !/(^|\/)\.|(?:^|\/)(?:scripts?|ci|deploy|infra|migrations?|vendor|node_modules|__tests__|tests?|spec|fixtures?|generated)(?:[.\/_-]|$)|(?:^|[.\/_-])(?:spec|test|config|deploy|setup|credentials|secret)(?:[.\/_-]|$)/i.test(
    path,
  )
export async function policy(db: D1Database, b: any, connected: boolean) {
  const p = await project(db, b.project)
  const key = policyKey(p.id),
    raw = await load(db, key),
    old = readPolicy(raw)
  if (old.version !== b.version) throw Error('Settings changed. Refresh Project Brain.')
  const cfg: Policy = { ...initial, version: crypto.randomUUID(), repo: p.repo, base: p.branch }
  if (b.enabled === true) {
    if (
      !connected ||
      p.archived ||
      p.repo !== b.repo ||
      p.branch !== b.base ||
      b.confirm !== 'DRAFT ONLY'
    )
      throw Error('Check the saved GitHub connection, project and confirmation.')
    if (
      !Array.isArray(b.paths) ||
      !b.paths.length ||
      b.paths.length > 8 ||
      !b.paths.every(
        (x: any) =>
          valid(x) &&
          !/(^|\/)\./.test(x) &&
          /\.(js|ts|tsx|jsx|html|css|mjs|py|json|md|vue|txt|sql|toml)$/i.test(x),
      ) ||
      !b.paths.some(writable)
    )
      throw Error('Select up to eight source and test files, including editable source.')
    if (
      typeof b.test !== 'string' ||
      !b.test.trim() ||
      b.test.length > 500 ||
      secretPattern.test(b.test) ||
      /^(?:true|:|exit\s+0)$/i.test(b.test.trim())
    )
      throw Error('Enter a real offline test command without credentials.')
    await checkBudget(db, p.id)
    Object.assign(cfg, { enabled: true, paths: [...new Set(b.paths)], test: b.test.trim() })
  } else if (b.enabled !== false) throw Error('Choose an Agent mode.')
  if (!(await swap(db, key, raw, cfg))) throw Error('Settings changed. Refresh Project Brain.')
  return cfg
}
export async function watchInfo(db: D1Database, p: Project) {
  const [saved, raw] = await Promise.all([load(db, policyKey(p.id)), load(db, watchKey(p.id))])
  const cfg = readPolicy(saved),
    w: Watch = JSON.parse(raw || '{}')
  const last = w.job
    ? await db
        .prepare(
          `SELECT state,created,substr(json_extract(result,'$.summary'),1,850) summary,
 json_extract(result,'$.pr.url') draft,json_extract(result,'$.baseSha') sha,json_extract(result,'$.test.exit') test,
 json_extract(result,'$.stage') stage FROM jobs WHERE id=? AND scope=?`,
        )
        .bind(w.job, 'project:' + p.id)
        .first()
    : null
  return {
    policy: { ...cfg, enabled: !!enabled(cfg, p) },
    heads: w.heads || [],
    approved: await approvedNotes(db, p),
    checked: w.checked,
    issue: w.issue,
    last,
  }
}

// Process a bounded batch, prioritizing enabled repositories and rotating failed checks.
export async function watch(
  db: D1Database,
  token: string,
  run: (b: any, id: string) => Promise<void>,
  now = Date.now(),
) {
  const rows = await db
    .prepare(
      `SELECT p.*,s.pushed,w.value saved,c.value config
 FROM projects p JOIN repo_sync s ON s.id=p.id
 LEFT JOIN settings w ON w.key='brainWatch:'||p.id LEFT JOIN settings c ON c.key='autoPolicy:'||p.id
 WHERE p.archived=0 AND (?=1 OR p.private=0) AND s.seen>=? AND s.pushed IS NOT NULL AND
 (w.value IS NULL OR json_extract(w.value,'$.pushed') IS NOT s.pushed OR json_extract(w.value,'$.base') IS NOT p.branch OR
 json_extract(w.value,'$.repo') IS NOT p.repo OR json_extract(w.value,'$.policy') IS NOT COALESCE(json_extract(c.value,'$.version'),'') OR json_extract(w.value,'$.checked')<?)
 ORDER BY CASE WHEN json_extract(c.value,'$.enabled')=1 AND (w.value IS NULL OR json_extract(w.value,'$.issue') IS NULL) THEN 0 ELSE 1 END,
 COALESCE(json_extract(w.value,'$.checked'),0),p.id LIMIT 12`,
    )
    .bind(+!!token, now - 20 * 60000, now - 86400000)
    .all<Project & { pushed: string; saved: string | null; config: string | null }>()
  let admitted = 0
  for (const p of rows.results) {
    const c = readPolicy(p.config),
      old: Watch = JSON.parse(p.saved || '{"heads":[],"seen":[]}')
    const active = enabled(c, p)
    if (active && admitted >= 4) continue
    const key = watchKey(p.id)
    let next: Watch = { ...old, checked: now }
    try {
      const head = (await github(
        { repo: p.repo, projectId: p.id, base: p.branch },
        token,
        'snapshot',
      )) as Head
      next = {
        ...old,
        repo: p.repo,
        base: p.branch,
        pushed: p.pushed,
        checked: now,
        policy: c.version,
        issue: undefined,
      }
      if (old.heads[0]?.sha !== head.sha)
        next.heads = [head, ...old.heads.filter((x) => x.sha !== head.sha)].slice(0, 10)
      if (!active || old.seen.includes(head.sha)) {
        await swap(db, key, p.saved, next)
        continue
      }
      if (!token) throw Error('connection')
      await checkBudget(db, p.id)
      const tree: any = await github({ repo: p.repo, projectId: p.id }, token, 'tree')
      if (
        tree.sha !== head.sha ||
        tree.base !== p.branch ||
        c.paths.some((path) => !tree.paths.includes(path))
      )
        throw Error('snapshot')
      const files = clean(
        Object.fromEntries(
          await Promise.all(
            c.paths.map(async (path) => {
              const f: any = await github({ repo: p.repo, sha: head.sha, path }, token, 'file')
              return [path, f.text]
            }),
          ),
        ),
      )
      if (secretPattern.test(JSON.stringify(files))) throw Error('sensitive')
      const id = crypto.randomUUID()
      next.job = id
      next.seen = [head.sha, ...old.seen].slice(0, 64)
      if (!(await swap(db, key, p.saved, next))) continue
      admitted++
      try {
        await run(
          {
            project: p.id,
            repo: p.repo,
            base: p.branch,
            sha: head.sha,
            autonomous: c.version,
            mode: 'edit',
            model: 'workers',
            files,
            task: 'Review the selected source for a concrete defect. Propose the smallest correction.',
            focus:
              c.paths.find((path) => writable(path) && head.paths.includes(path)) ||
              c.paths.find(writable),
            history: '',
            test: c.test,
          },
          id,
        )
      } catch {
        // Release admission only when no job exists. Never replay an uncertain publication.
        if (!(await db.prepare('SELECT id FROM jobs WHERE id=?').bind(id).first()))
          await swap(db, key, JSON.stringify(next), {
            ...next,
            seen: old.seen,
            job: old.job,
            pushed: null,
            issue: 'Queue unavailable. Retrying on the next sync.',
          })
      }
    } catch {
      await swap(db, key, p.saved, {
        ...next,
        checked: now,
        pushed: null,
        issue: 'Sync paused. Check GitHub, selected files and project budget.',
      })
    }
  }
}

export async function autonomousRun(
  db: D1Database,
  id: string,
  b: any,
  generate: (input: any) => Promise<any>,
  test: (files: Files, cmd: string) => Promise<any>,
  token: () => Promise<string>,
  step?: (label: string) => Promise<void>,
  preview?: (edit: any) => Promise<boolean>,
) {
  const gate = async () => {
    const cfg = readPolicy(await load(db, policyKey(b.project)))
    const p = await project(db, b.project)
    const job = await db
      .prepare("SELECT id FROM jobs WHERE id=? AND state='running' AND scope=?")
      .bind(id, 'project:' + p.id)
      .first()
    const current: Watch = JSON.parse((await load(db, watchKey(b.project))) || '{}')
    if (
      !job ||
      !enabled(cfg, p) ||
      cfg.version !== b.autonomous ||
      cfg.repo !== b.repo ||
      cfg.base !== b.base ||
      cfg.test !== b.test ||
      !cfg.test.trim() ||
      current.job !== id ||
      current.heads?.[0]?.sha !== b.sha ||
      b.publish ||
      cfg.paths.length !== Object.keys(b.files).length ||
      !cfg.paths.every((path) => Object.hasOwn(b.files, path))
    )
      throw Error('Autonomous review cancelled or outdated.')
    await checkBudget(db, p.id)
  }
  await gate()
  const paths = Object.keys(b.files).filter(writable)
  await step?.('Read ' + paths.join(', '))
  const inspect = await generate({
    ...b,
    mode: 'ask',
    inspect: true,
    model: 'workers',
    task:
      'Identify a reproducible correctness or reliability problem only in these paths: ' +
      JSON.stringify(paths),
  })
  const finding = JSON.parse(inspect.summary.replace(/^```(?:json)?/i, '').replace(/```$/, ''))
  const result: any = {
    ...inspect,
    updated: {},
    approved: false,
    summary: 'No actionable defect identified in the reviewed context.',
  }
  if (finding.actionable === false) return result
  if (
    finding.actionable !== true ||
    !paths.includes(finding.path) ||
    typeof finding.problem !== 'string' ||
    !finding.problem.trim() ||
    typeof finding.fix !== 'string' ||
    !finding.fix.trim() ||
    secretPattern.test(JSON.stringify(finding))
  )
    throw Error('Unverified finding.')
  const proposal = (finding.path + ' · ' + finding.problem + '\nProposed change · ' + finding.fix).slice(
    0,
    600,
  )
  result.summary = proposal
  await gate()
  await step?.('Editing · ' + finding.path)
  const edit = await generate({
    ...b,
    mode: 'edit',
    model: 'workers',
    focus: finding.path,
    plan: proposal,
    task: 'Fix the verified problem only in ' + finding.path + '. Preserve all tests and settings.',
  })
  const changes = Object.keys(edit.updated)
  if (
    changes.length !== 1 ||
    changes[0] !== finding.path ||
    secretPattern.test(JSON.stringify(edit.updated)) ||
    !edit.updated[finding.path]?.trim()
  ) {
    result.summary += '\nNo eligible single-file patch.'
    return result
  }
  if (preview) {
    await gate()
    if (!(await preview(edit))) {
      result.summary += '\nBrowser Preview did not pass. No draft created.'
      return result
    }
    if (edit.previewRepaired) result.summary += '\nLayout repaired and checked.'
    result.preview = edit.preview
  }
  const patch = JSON.stringify(edit.edits)
  if (!edit.edits?.length || !patch || patch.length > 16000) {
    result.summary += '\nPatch too large for automatic review.'
    return result
  }
  await gate()
  await step?.('Review')
  const review = await generate({
    ...b,
    mode: 'review',
    task: proposal,
    files: {},
    patch,
    model: 'gemma',
  })
  if (JSON.parse(review.summary.replace(/^```(?:json)?/i, '').replace(/```$/, '')).ok !== true) {
    result.summary += '\nPatch review did not pass.'
    return result
  }
  await gate()
  await step?.('Running tests')
  const check = await test(clean({ ...b.files, ...edit.updated }), b.test)
  await step?.(check.exit === 0 ? 'Tests passed' : 'Tests failed')
  result.test = { exit: check.exit }
  if (check.exit !== 0) {
    result.summary += '\nSandbox tests did not pass.'
    return result
  }
  await gate()
  await step?.('Creating draft PR')
  const key = await token()
  if (!key) throw Error('GitHub connection required.')
  // Only this fixed draft capability is exposed to the review pipeline.
  try {
    result.pr = await github(
      {
        repo: b.repo,
        projectId: b.project,
        base: b.base,
        sha: b.sha,
        changes: edit.updated,
        title: 'Orange Code · Fix ' + finding.path,
      },
      key,
      'pr',
      gate,
    )
  } catch {
    result.publishError = 'Draft not confirmed. Check GitHub, review settings and the current commit.'
    result.summary += '\n' + result.publishError
    return result
  }
  result.approved = true
  result.summary += '\nTests passed. Draft ready for owner review.'
  return result
}
