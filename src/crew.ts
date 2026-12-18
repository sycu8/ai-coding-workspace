import { clean, type Files } from './core'
import { ownsRepo } from './identity'
import { secretPattern } from './projects'

export type Patch = { role: string; changes: Files }

export function allocate(files: Files, roles: string[]) {
  const patterns: Record<string, RegExp> = {
    tests: /test|spec/i,
    documentation: /\.md$|docs\//i,
    interface: /css|html|tsx|vue|jsx/i,
    data: /schema|sql|migration|database/i,
    operations: /deploy|health/i,
    privacy: /auth|access/i,
    performance: /cache|perf/i,
    reliability: /retry|queue/i,
    architecture: /router|core/i,
  }
  const parts = roles.map(() => ({}) as Files)
  let next = 0
  for (const [path, text] of Object.entries(clean(files))) {
    const match = roles.findIndex((role) => patterns[role]?.test(path))
    const idx = match >= 0 ? match : next++ % parts.length
    parts[idx][path] = text
  }
  return parts
}

export function combine(files: Files, patches: Patch[]) {
  const result: Files = {}
  for (const { role, changes } of patches) {
    if (!/^[a-z]{1,24}$/.test(role)) throw Error('Invalid specialist.')
    for (const [path, text] of Object.entries(clean(changes))) {
      if (!Object.hasOwn(files, path) || Object.hasOwn(result, path))
        throw Error('Conflicting or unknown file. No branches created.')
      if (
        secretPattern.test(text) ||
        /(^|\/)\.|(^|\/)(dockerfile|makefile|package\.json|wrangler\.|cloudflare\.config|scripts\/)/i.test(
          path,
        )
      )
        throw Error('Only ordinary source changes are allowed.')
      result[path] = text
    }
  }
  clean({ ...files, ...result })
  return result
}

async function blobId(text: string) {
  const enc = new TextEncoder()
  const raw = enc.encode(text)
  const hash = await crypto.subtle.digest('SHA-1', enc.encode('blob ' + raw.length + '\0' + text))
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
}

// Called only by the background coordinator. No branch update or merge endpoint.
export async function publishCrew(b: any, patches: Patch[], key: string, active: () => Promise<void>) {
  const { repo, sha, project, files } = b
  const changes = combine(files, patches)
  if (
    !key ||
    !ownsRepo(repo) ||
    repo.endsWith('/..') ||
    repo.endsWith('/.') ||
    !project ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !Object.keys(changes).length
  )
    throw Error('Invalid GitHub project or empty patch.')
  const call = async (path: string, payload?: any) => {
    if (payload) await active()
    const r = await fetch('https://api.github.com/repos/' + repo + path, {
      method: payload ? 'POST' : 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Orange-Code',
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + key,
      },
      body: payload ? JSON.stringify(payload) : undefined,
    })
    if (!r.ok) throw Error('GitHub ' + r.status + ' while preparing team PR.')
    return r.json<any>()
  }
  const meta = await call('')
  if (String(meta.id) !== project || meta.archived || meta.default_branch !== b.base)
    throw Error('Repository or branch mismatch.')
  const check = async () => {
    if ((await call('/commits/' + encodeURIComponent(b.base))).sha !== sha)
      throw Error('Base changed. Refresh before retrying.')
  }
  await check()
  const parent = await call('/git/commits/' + sha)
  const snapshot = await call('/git/trees/' + parent.tree.sha + '?recursive=1')
  if (snapshot.truncated) throw Error('Cannot verify the full tree.')
  const entries = new Map<string, any>(snapshot.tree.map((x: any) => [x.path, x]))
  for (const [path, text] of Object.entries(clean(files))) {
    const x = entries.get(path)
    if (
      !x ||
      !['100644', '100755'].includes(x.mode) ||
      x.type !== 'blob' ||
      x.sha !== (await blobId(text))
    )
      throw Error('Open files differ from GitHub. Refresh the project.')
  }
  const prefix = 'orange-code/team-' + crypto.randomUUID().slice(0, 12) + '/'
  const branches: { name: string; commit: string }[] = []
  const commit = async (name: string, delta: Files, parents: string[]) => {
    const tree = await call('/git/trees', {
      base_tree: parent.tree.sha,
      tree: Object.entries(delta).map(([path, content]) => ({
        path,
        content,
        type: 'blob',
        mode: entries.get(path).mode,
      })),
    })
    const c = await call('/git/commits', { message: 'Orange Code · ' + name, tree: tree.sha, parents })
    await call('/git/refs', { ref: 'refs/heads/' + prefix + name, sha: c.sha })
    return { name: prefix + name, commit: c.sha }
  }
  await check()
  for (const p of patches)
    if (Object.keys(p.changes).length) branches.push(await commit(p.role, p.changes, [sha]))
  const head = await commit(
    'combined',
    changes,
    branches.map((x) => x.commit),
  )
  await check()
  const pr = await call('/pulls', {
    title: 'Orange Code · Team changes for ' + repo,
    base: b.base,
    head: head.name,
    draft: true,
    body:
      'Combined sandbox checks passed. Review the diff and repository CI before merging.\n\n' +
      branches.map((x) => '- ' + x.name + ' · ' + x.commit).join('\n'),
  })
  return { url: pr.html_url, branches, head }
}

export async function finishCrew(
  b: any,
  result: any,
  checks: (files: Files) => Promise<number>,
  publish: (patches: Patch[]) => Promise<any>,
) {
  result.approved = false
  if (result.partial) {
    result.publishError = 'Incomplete team results. No branches created.'
    return
  }
  const changes = combine(b.files, result.patches)
  if (!Object.keys(changes).length) {
    result.publishError = 'No edits proposed.'
    return
  }
  if (b.createDraft !== true || !b.test?.trim()) throw Error('Confirm draft creation and supply a test.')
  result.test = { exit: await checks(clean({ ...b.files, ...changes })) }
  if (result.test.exit !== 0) throw Error('Combined sandbox checks failed. No branches created.')
  result.pr = await publish(result.patches)
  result.approved = true
}
