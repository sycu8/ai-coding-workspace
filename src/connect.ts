import { project, events, secretPattern } from './projects'
import { listProjects } from './monitor'
export async function mcp(db: D1Database, b: any) {
  const id = b.id ?? null
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } })
  if (b.jsonrpc !== '2.0') return err(-32600, 'Invalid request')
  const tools = [
    {
      name: 'projects',
      description: 'List repository metadata and task states',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'project_summary',
      description: 'Read project notes and recent task titles',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    },
  ]
  let result: any
  if (b.method === 'initialize')
    result = {
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'orange-code', version: '1.0.0' },
    }
  else if (b.method === 'ping') result = {}
  else if (b.method === 'tools/list') result = { tools }
  else if (b.method === 'tools/call') {
    let data
    if (b.params?.name === 'projects') data = await listProjects(db)
    else if (b.params?.name === 'project_summary') {
      const p = await project(db, b.params.arguments.id)
      data = {
        repo: p.repo,
        notes: p.notes,
        history: (await events(db, p.id, 5)).map((x) => x.task.slice(0, 150)),
      }
    } else return err(-32602, 'Unknown tool')
    result = { content: [{ type: 'text', text: JSON.stringify(data) }] }
  } else return err(-32601, 'Method not found')
  return { jsonrpc: '2.0', id, result }
}
export async function figma(key: string, input: string) {
  const m = /^https:\/\/(?:www\.)?figma\.com\/(?:file|design)\/([\w-]{5,128})(?:[/?#]|$)/.exec(input)
  if (!m || !key || key.length > 300) throw Error('Cần link file Figma và token đọc file.')
  const node = new URL(input).searchParams.get('node-id')?.replace('-', ':')
  const url =
    'https://api.figma.com/v1/files/' +
    m[1] +
    '?depth=3' +
    (node && /^\d+:\d+$/.test(node) ? '&ids=' + node : '')
  const r = await fetch(url, {
    headers: { 'X-Figma-Token': key },
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  })
  if (!r.ok || Number(r.headers.get('content-length')) > 8000000)
    throw Error('File quá lớn hoặc thiếu quyền Figma.')
  const data: any = await r.json(),
    out: string[] = []
  function walk(n: any, level = 0) {
    if (!n || out.length >= 100) return
    const { name, type, absoluteBoundingBox: a, style, layoutMode, itemSpacing, cornerRadius, fills } = n
    const c = fills?.find?.((f: any) => f.type === 'SOLID')?.color
    const color = c
      ? '#' +
        [c.r, c.g, c.b]
          .map((x) =>
            Math.round(x * 255)
              .toString(16)
              .padStart(2, '0'),
          )
          .join('')
      : ''
    out.push(
      ' '.repeat(level) +
        [
          type,
          name,
          a && Math.round(a.width) + '×' + Math.round(a.height),
          layoutMode,
          itemSpacing && 'gap ' + itemSpacing,
          cornerRadius && 'radius ' + cornerRadius,
          style?.fontFamily,
          style?.fontSize,
          color,
        ]
          .filter(Boolean)
          .join(' '),
    )
    for (const child of n.children || []) walk(child, level + 1)
  }
  walk(data.document)
  return out.join('\n').slice(0, 12000)
}
export async function cloud(account: string, token: string) {
  if (!token || token.length > 512) throw Error('Cần Cloudflare API token chỉ đọc.')
  const paths: Record<string, string> = {
    D1: 'd1/database',
    R2: 'r2/buckets',
    KV: 'storage/kv/namespaces',
    'Durable Objects': 'workers/durable_objects/namespaces',
    'AI Gateway': 'ai-gateway/gateways',
    Vectorize: 'vectorize/v2/indexes',
    'Thanh toán': 'billing/history',
    'Sử dụng': 'billing/usage',
  }
  return Promise.all(
    Object.entries(paths).map(async ([name, path]) => {
      try {
        const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + '/' + path, {
          headers: { Authorization: 'Bearer ' + token },
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
        })
        const d: any = await r.json()
        if (!r.ok || !d.success) return { name, error: 'HTTP ' + r.status }
        const rows = d.result?.buckets || d.result
        if (!Array.isArray(rows)) return { name, error: 'Chưa có dữ liệu' }
        return {
          name,
          total: d.result_info?.total_count ?? rows.length,
          items: rows.slice(0, 100).map((x: any) =>
            name === 'Thanh toán'
              ? [x.occurred_at, x.action, x.amount, x.currency].filter((v) => v != null).join(' · ')
              : name === 'Sử dụng'
                ? Object.entries(x)
                    .filter(([k, v]) => typeof v === 'number' && Number(v) > 0)
                    .map(([k, v]) => k + ' ' + v)
                    .join(' · ')
                : String(x.name || x.title || x.id || x.uuid),
          ),
        }
      } catch {
        return { name, error: 'Không kết nối được' }
      }
    }),
  )
}
export async function safeText(text: string) {
  if (secretPattern.test(text)) throw Error('Phát hiện khóa trong tài liệu.')
  return { text: text.slice(0, 16000), truncated: text.length > 16000 }
}
