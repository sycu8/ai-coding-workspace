export async function fleet(e: { ACCOUNT: string; DB: D1Database }, key: string, b: any) {
  if (!key || key.length > 512 || /\s/.test(key)) throw Error('Cần Cloudflare API token.')
  async function request(path: string, body?: object) {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + e.ACCOUNT + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    const d: any = await r.json().catch(() => null)
    if (!r.ok || !d?.success)
      throw Error('Cloudflare ' + r.status + ' · Kiểm tra quyền và phiên bản triển khai.')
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
              kind === 'worker' ? '/workers/scripts' : '/pages/projects?per_page=50&page=' + page,
            )
            for (const row of d.result)
              items.push({
                kind,
                name: kind === 'worker' ? row.id : row.name,
                updated: row.modified_on || row.canonical_deployment?.created_on || row.created_on,
              })
            if (kind === 'worker' || page >= (d.result_info?.total_pages || 1)) break
          }
        } catch {
          errors.push(kind)
        }
      }),
    )
    return { items: items.sort((a, b) => a.name.localeCompare(b.name)), errors }
  }
  const pages = b.kind === 'pages',
    name = b.name
  if (
    !['worker', 'pages'].includes(b.kind) ||
    typeof name !== 'string' ||
    !/^[-a-zA-Z0-9_]{1,128}$/.test(name)
  )
    throw Error('Ứng dụng không hợp lệ.')
  const root = (pages ? '/pages/projects/' : '/workers/scripts/') + name
  async function history() {
    const d = (await request(root + '/deployments' + (pages ? '?env=production&per_page=25' : '')))
      .result
    const active = pages
      ? (await request(root)).result.canonical_deployment?.id
      : stable(d.deployments[0])
    if (!active) throw Error('Chưa có bản production ổn định hoặc đang chia lưu lượng.')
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
    throw Error('Sai xác nhận hoặc phiên bản đã đổi.')
  if (!pages) {
    if (['orange-code', 'orange-code-stage'].includes(name))
      throw Error('Không tự rollback Orange Code.')
    const registry = await e.DB.prepare(
      "SELECT key FROM settings WHERE key LIKE 'app:%' AND CASE WHEN json_valid(value) THEN json_extract(value,'$.name') END=?",
    )
      .bind(name)
      .first()
    if (registry) throw Error('Dùng Rollback trong Ứng dụng của tôi để đồng bộ lịch sử.')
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
