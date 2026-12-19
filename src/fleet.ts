export async function fleet(e: { ACCOUNT: string; DB: D1Database }, key: string, b: any) {
  key = key.trim().replace(/^Bearer\s+/i, '')
  const account = b.account || e.ACCOUNT
  if (b.account && !/^[0-9a-f]{32}$/i.test(b.account))
    throw Error('Enter a 32-character Cloudflare account ID.')
  if (account !== e.ACCOUNT && b.op === 'rollback') throw Error('External accounts are read-only.')
  if (!key || key.length > 512 || /\s/.test(key)) throw Error('Cloudflare token required.')
  async function request(path: string, body?: object) {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: 'Bearer ' + key,
        'User-Agent': 'OrangeCode/1.5',
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const d: any = await r.json().catch(() => null)
    if (!r.ok || !d?.success) {
      const code = Number(d?.errors?.[0]?.code)
      const hint =
        r.status === 401 || [6003, 6111, 9109].includes(code)
          ? 'Check the API token.'
          : r.status === 403 || code === 10000
            ? 'Check account ID and token permissions.'
            : r.status === 429
              ? 'Rate limited. Retry later.'
              : 'Check account and request.'
      throw Error('HTTP ' + r.status + (code ? ' (' + code + ')' : '') + ' · ' + hint)
    }
    return d
  }
  if (b.op === 'list') {
    const items: any[] = [],
      errors: string[] = []
    await Promise.all(
      ['worker', 'pages'].map(async (kind) => {
        try {
          for (let page = 1; page <= 100; page++) {
            const d = await request(
              kind === 'worker' ? '/workers/scripts' : '/pages/projects?per_page=10&page=' + page,
            )
            for (const row of d.result)
              items.push({
                kind,
                name: kind === 'worker' ? row.id : row.name,
                updated: row.modified_on || row.canonical_deployment?.created_on || row.created_on,
              })
            if (kind === 'worker' || page >= (d.result_info?.total_pages || 1)) break
          }
        } catch (err) {
          const reason =
            err instanceof Error && /^HTTP \d+/.test(err.message)
              ? err.message
              : 'Connection failed. Retry.'
          errors.push((kind === 'worker' ? 'Workers Scripts Read' : 'Pages Read') + ' · ' + reason)
        }
      }),
    )
    return {
      readOnly: account !== e.ACCOUNT,
      items: items.sort((a, b) => a.name.localeCompare(b.name)),
      errors,
    }
  }
  const pages = b.kind === 'pages',
    name = b.name
  if (
    !['worker', 'pages'].includes(b.kind) ||
    typeof name !== 'string' ||
    !/^[-a-zA-Z0-9_]{1,128}$/.test(name)
  )
    throw Error('Invalid app.')
  const root = (pages ? '/pages/projects/' : '/workers/scripts/') + name
  async function history() {
    const d = (await request(root + '/deployments' + (pages ? '?env=production&per_page=10' : '')))
      .result
    const active = pages
      ? (await request(root)).result.canonical_deployment?.id
      : stable(d.deployments[0])
    if (!active) throw Error('No stable production version or traffic is split.')
    const versions: { id: string; at: string }[] = []
    for (const row of pages ? d : d.deployments.slice(1)) {
      const id = pages
        ? row.environment === 'production' && row.latest_stage?.status === 'success'
          ? row.id
          : null
        : stable(row)
      if (id && id !== active && /^[a-f0-9-]{32,36}$/i.test(id) && !versions.some((x) => x.id === id))
        versions.push({ id, at: row.created_on })
    }
    return { active, versions: versions.slice(0, 10) }
  }
  function stable(row: any) {
    return row?.versions?.length === 1 && row.versions[0].percentage === 100
      ? row.versions[0].version_id
      : null
  }
  const data = await history()
  if (b.op === 'history') return data
  if (
    b.op !== 'rollback' ||
    b.from !== data.active ||
    !data.versions.some((x) => x.id === b.to) ||
    b.confirm !== 'ROLLBACK ' + name + ' ' + b.to.slice(0, 8)
  )
    throw Error('Confirmation mismatch or version changed.')
  if (!pages) {
    if (['orange-code', 'orange-code-stage'].includes(name))
      throw Error('Orange Code cannot roll itself back.')
    const registry = await e.DB.prepare(
      "SELECT key FROM settings WHERE key LIKE 'app:%' AND CASE WHEN json_valid(value) THEN json_extract(value,'$.name') END=?",
    )
      .bind(name)
      .first()
    if (registry) throw Error('Use rollback in My apps to keep history consistent.')
  }
  if (pages) await request(root + '/deployments/' + b.to + '/rollback', {})
  else
    await request(root + '/deployments', {
      strategy: 'percentage',
      versions: [{ version_id: b.to, percentage: 100 }],
    })
  const verified = await history().catch(() => null)
  return { verified: verified?.active === b.to, active: verified?.active || null }
}
