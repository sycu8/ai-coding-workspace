import { owner, ownsRepo } from './identity'
import { valid, clean, type Files } from './core'
export async function github(body: any, key: string, method: string, guard?: () => Promise<void>) {
  const { repo, sha, base, changes } = body
  if (typeof repo !== 'string' || !ownsRepo(repo) || repo.endsWith('/..') || repo.endsWith('/.'))
    throw Error('Only ' + owner.login + ' repositories are supported.')
  const call = async (path: string, payload?: any) => {
    if (payload && guard) await guard()
    let r = await fetch('https://api.github.com/repos/' + repo + path, {
      method: payload ? 'POST' : 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Orange-Code',
        ...(key ? { Authorization: 'Bearer ' + key } : {}),
      },
      redirect: 'manual',
      body: payload ? JSON.stringify(payload) : undefined,
    })
    if (!r.ok) throw Error('GitHub ' + r.status + ' · Check access and repo name.')
    return r.json<any>()
  }
  if (['prs', 'prInfo', 'approve', 'annotations', 'previewTree'].includes(method)) {
    const meta = await call('')
    if (!body.projectId || String(meta.id) !== body.projectId) throw Error('Repository mismatch.')
    if (method === 'prs')
      return (await call('/pulls?state=open&per_page=40')).map((p: any) => ({
        number: p.number,
        title: p.title,
        draft: p.draft,
        sha: p.head.sha,
      }))
    if (!Number.isSafeInteger(body.number) || body.number < 1) throw Error('Sai PR.')
    const root = '/pulls/' + body.number,
      pr = await call(root)
    if (pr.state !== 'open' || pr.head.sha !== sha || !/^([0-9a-f]{40})$/.test(sha))
      throw Error('PR changed. Reload before approving.')
    if (method === 'previewTree') {
      if (pr.head.repo?.id !== meta.id) throw Error('Preview requires a same-repo branch.')
      const tree = await call('/git/trees/' + sha + '?recursive=1')
      const paths = tree.tree
        .filter(
          (x: any) =>
            x.type === 'blob' &&
            x.mode === '100644' &&
            x.size < 50000 &&
            valid(x.path) &&
            /^(index\.html|(?:src\/|app\/|[\w-]+\.)[\w./-]*\.(?:js|jsx|ts|tsx|css)|[\w-]+\.(?:css|js|jsx|tsx|ts))$/.test(
              x.path,
            ),
        )
        .map((x: any) => x.path)
      return {
        paths: paths.sort(
          (x: string, y: string) => Number(y === 'index.html') - Number(x === 'index.html'),
        ),
      }
    }
    if (method === 'annotations') {
      if (!Number.isSafeInteger(body.check)) throw Error()
      const run = await call('/check-runs/' + body.check)
      if (run.head_sha !== sha) throw Error('Sai commit.')
      return (await call('/check-runs/' + body.check + '/annotations?per_page=20')).map((a: any) => [
        a.path,
        a.start_line,
        String(a.message).slice(0, 900),
      ])
    }
    const checks = await call('/commits/' + sha + '/check-runs?per_page=100').catch(() => null)
    if (method === 'approve') {
      if (
        !key ||
        pr.draft ||
        body.confirm !== 'APPROVE ' + body.number + ' ' + sha.slice(0, 8) ||
        !checks?.check_runs.length ||
        checks.total_count > checks.check_runs.length ||
        checks.check_runs.some((c: any) => !['success', 'skipped', 'neutral'].includes(c.conclusion)) ||
        !checks.check_runs.some((c: any) => c.conclusion === 'success')
      )
        throw Error('Approval requires a ready PR, successful CI and the confirmed commit.')
      await call(root + '/reviews', { commit_id: sha, event: 'APPROVE' })
      return { ok: true }
    }
    const files = await call(root + '/files?per_page=40')
    return {
      sha,
      title: pr.title,
      draft: pr.draft,
      changed: pr.changed_files,
      files: files.map((f: any) => ({
        name: f.filename,
        changes: f.changes,
        patch: valid(f.filename) ? f.patch?.slice(0, 5000) : undefined,
      })),
      checks:
        checks?.check_runs.map((r: any) => ({
          name: r.name,
          id: r.id,
          state: r.conclusion || r.status,
          summary: String(r.output?.summary || '').slice(0, 1000),
        })) || [],
      same: pr.head.repo?.id === meta.id,
    }
  }
  if (method === 'browserTree') {
    if (!/^[a-f0-9]{40}$/.test(sha) || !body.projectId) throw Error('Invalid preview revision.')
    const meta = await call('')
    if (String(meta.id) !== body.projectId || meta.archived) throw Error('Repository changed.')
    const data = await call('/git/trees/' + sha + '?recursive=1')
    if (data.truncated || !Array.isArray(data.tree)) throw Error('Incomplete preview tree.')
    return new Map<string, string>(
      data.tree
        .filter(
          (f: any) =>
            f.type === 'blob' &&
            ['100644', '100755'].includes(f.mode) &&
            valid(f.path) &&
            /\.(html?|css|[cm]?js)$/i.test(f.path),
        )
        .map((f: any) => [f.path, f.size <= 50000 ? f.sha : '']),
    )
  }
  if (method === 'snapshot' || method === 'indexTree') {
    const meta = await call('')
    if (
      !body.projectId ||
      String(meta.id) !== body.projectId ||
      meta.default_branch !== base ||
      meta.archived
    )
      throw Error('Repository or branch changed.')
    const commit = await call('/commits/' + encodeURIComponent(base))
    if (!/^[a-f0-9]{40}$/.test(commit.sha)) throw Error('Invalid repository head.')
    if (method === 'indexTree') {
      const data = await call('/git/trees/' + commit.sha + '?recursive=1')
      if (data.truncated) throw Error('GitHub tree truncated')
      return {
        sha: commit.sha,
        files: data.tree
          .filter((f: any) => f.type === 'blob' && ['100644', '100755'].includes(f.mode))
          .map(({ path, sha, size }: any) => ({ path, sha, size })),
      }
    }
    const subject = String(commit.commit?.message || '')
      .split(/[\n\r]/)[0]
      .slice(0, 120)
    return {
      sha: commit.sha,
      at: Date.parse(commit.commit?.committer?.date) || Date.now(),
      subject: /https?:|@|secret|bearer|token|password|private key|[a-z0-9_+-]{28,}/i.test(subject)
        ? 'Commit title withheld'
        : subject,
      paths: (commit.files || [])
        .map((f: any) => f.filename)
        .filter(
          (path: string) =>
            valid(path) && !/(^|\/)\.|token|private|password|[a-z0-9_+-]{28,}/i.test(path),
        )
        .slice(0, 8),
      added: Number(commit.stats?.additions) || 0,
      removed: Number(commit.stats?.deletions) || 0,
    }
  }
  if (method === 'tree') {
    const meta = await call('')
    if (body.projectId && String(meta.id) !== body.projectId)
      throw Error('Repository ID changed. Sync GitHub again.')
    let branch = meta.default_branch
    let commit = (await call('/commits/' + encodeURIComponent(branch))).sha
    let data = await call('/git/trees/' + commit + '?recursive=1')
    let paths = data.tree
      .filter(
        (f: any) =>
          f.type === 'blob' &&
          f.mode === '100644' &&
          f.size <= 50000 &&
          valid(f.path) &&
          /\.(js|ts|tsx|jsx|html|css|mjs|py|json|md|vue|txt|sql|toml|sh)$/i.test(f.path),
      )
      .map((f: any) => f.path)
    return {
      base: branch,
      sha: commit,
      paths: paths.slice(0, 2500),
      partial: data.truncated || paths.length > 2500,
    }
  }
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid commit.')
  if (method === 'compare') {
    if (!/^[a-f0-9]{40}$/.test(body.previous) || !Array.isArray(body.paths))
      throw Error('Missing comparison commit.')
    const data = await call('/compare/' + body.previous + '...' + sha)
    return {
      total: data.total_commits,
      changes: (data.files || [])
        .filter((f: any) => valid(f.filename) && body.paths.includes(f.filename))
        .map((f: any) => [f.filename, f.status, f.patch?.slice(0, 900)]),
    }
  }
  if (method === 'indexFile') {
    if (!valid(body.path) || !/^([0-9a-f]{40})$/.test(body.blob)) throw Error('Invalid source')
    const f = await call('/git/blobs/' + body.blob)
    if (f.sha !== body.blob || f.encoding !== 'base64' || f.size > 50000) throw Error('Source changed')
    const data = Uint8Array.from(atob(f.content), (c) => c.charCodeAt(0))
    let text = ''
    try {
      text = new TextDecoder('utf8', { fatal: true, ignoreBOM: false }).decode(data)
    } catch {}
    return { text }
  }
  if (method === 'file') {
    if (!valid(body.path)) throw Error('Invalid file.')
    let f = await call(
      '/contents/' + body.path.split('/').map(encodeURIComponent).join('/') + '?ref=' + sha,
    )
    if (f.type !== 'file' || f.size > 50000 || f.encoding !== 'base64') throw Error('Cannot open file.')
    return {
      text: new TextDecoder('utf8', { fatal: true, ignoreBOM: false }).decode(
        Uint8Array.from(atob(f.content), (c) => c.charCodeAt(0)),
      ),
    }
  }
  if (!key || method !== 'pr') throw Error('GitHub access required to open PRs.')
  let paths = Object.keys(clean(changes))
  if (
    !paths.length ||
    paths.some((p) =>
      /(^|\/)\.|(^|\/)(dockerfile|makefile|package\.json|wrangler\.|cloudflare\.config|scripts\/)/i.test(
        p,
      ),
    )
  )
    throw Error('PRs are limited to ordinary source changes.')
  let info = await call('')
  if (guard && (String(info.id) !== body.projectId || info.archived)) throw Error('Repository changed.')
  if (base !== info.default_branch || (await call('/commits/' + encodeURIComponent(base))).sha !== sha)
    throw Error('Base branch changed. Reopen the repo before creating a PR.')
  const parent = await call('/git/commits/' + sha)
  const tree = await call('/git/trees', {
    base_tree: parent.tree.sha,
    tree: paths.map((path) => ({ path, mode: '100644', type: 'blob', content: changes[path] })),
  })
  const title = String(body.title || 'Orange Code update')
    .replace(/[\r\n]/g, ' ')
    .slice(0, 100)
  const commit = await call('/git/commits', { message: title, tree: tree.sha, parents: [sha] })
  const head = 'orange-code/' + crypto.randomUUID().slice(0, 12)
  await call('/git/refs', { ref: 'refs/heads/' + head, sha: commit.sha })
  if (guard && (await call('/commits/' + encodeURIComponent(base))).sha !== sha)
    throw Error('Default branch advanced.')
  const pr = await call('/pulls', {
    title,
    base,
    head,
    draft: true,
    body:
      (guard ? 'Autonomous review · Sandbox checks passed. Owner review required.\n\n' : '') +
      'Orange Code · ' +
      paths.length +
      ' file(s). Review the diff and CI before merging. Production deployment requires separate approval.',
  })
  return { url: pr.html_url }
}
