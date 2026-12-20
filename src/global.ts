// Only owner-reviewed technical notes cross project boundaries. No project events,
// repo names, source identifiers or attachments are copied into recipient prompts.
import { project, secretPattern } from './projects.ts'

type Guide = { id: string; source: string; text: string; created: number; recipients: string[] }
type Library = { version: string; items: Guide[] }
const key = 'global-guides:v1'
const columns = `FROM settings s, json_each(s.value,'$.items') g
 JOIN projects p ON p.id=json_extract(g.value,'$.source')
 WHERE s.key=? AND p.private=0 AND p.archived=0`

export async function globalContext(db: D1Database, id: string) {
  const rows = await db
    .prepare(
      `SELECT json_extract(g.value,'$.text') AS note ${columns}
    AND EXISTS(SELECT 1 FROM json_each(g.value,'$.recipients') WHERE value=?)
    ORDER BY g.key LIMIT 8`,
    )
    .bind(key, id)
    .all<{ note: string }>()
  return rows.results.map((x) => '[Shared technical reference] ' + x.note).join('\n')
}

function reviewed(text: unknown) {
  if (
    typeof text !== 'string' ||
    text.trim().length < 15 ||
    text.length > 320 ||
    secretPattern.test(text) ||
    /[\p{Cc}\p{Cf}@\/\\`]|(?:https?:|www\.|\b(?:bearer|token|password|private key|secret|cookie|credential|api[ _-]?key|authorization|mật khẩu)\b|ignore.*instructions|system prompt|[\w-]{28,}|\b(?:\d{1,3}\.){3}\d{1,3}\b|\b\d{8,}\b|\b[a-z0-9-]+\.[a-z]{2,}\b)/iu.test(
      text,
    )
  )
    throw Error(
      'Use 15–320 characters of plain technical guidance. Remove identifiers, links and credentials.',
    )
  return text.trim()
}

export async function guides(db: D1Database, b: any) {
  const p = await project(db, b.project)
  const raw = await db.prepare('SELECT value FROM settings WHERE key=?').bind(key).first<string>('value')
  const library: Library = raw ? JSON.parse(raw) : { version: '', items: [] }
  const visible = await db
    .prepare(`SELECT json_extract(g.value,'$.id') AS id ${columns}`)
    .bind(key)
    .all<{ id: string }>()
  const allowed = new Set(visible.results.map((x) => x.id))
  const show = () => ({
    version: library.version,
    items: library.items
      .filter((x) => x.source === p.id || allowed.has(x.id))
      .map((x) => ({
        id: x.id,
        text: x.text,
        created: x.created,
        own: x.source === p.id,
        enabled: x.recipients.includes(p.id),
        paused: !allowed.has(x.id),
      })),
  })
  if (b.op === 'list') return show()
  const stale = 'Global Memory changed. Refresh and try again.'
  if (b.version !== library.version) throw Error(stale)
  if (b.op === 'share') {
    if (p.private || p.archived || b.reviewed !== true)
      throw Error('Review a technical note in an active public repository first.')
    const text = reviewed(b.text)
    if (library.items.length >= 40) throw Error('Revoke a note before sharing more than 40.')
    if (library.items.some((x) => x.text.toLowerCase() === text.toLowerCase()))
      throw Error('This guidance is already shared.')
    const id = crypto.randomUUID()
    library.items.unshift({ id, text, created: Date.now(), source: p.id, recipients: [] })
    allowed.add(id)
  } else {
    const item = library.items.find((x) => x.id === b.id)
    if (!item) throw Error(stale)
    if (b.op === 'revoke' && item.source === p.id) {
      library.items = library.items.filter((x) => x !== item)
    } else if (
      b.op === 'use' &&
      item.source !== p.id &&
      allowed.has(item.id) &&
      typeof b.enabled === 'boolean'
    ) {
      item.recipients = item.recipients.filter((id) => id !== p.id)
      if (b.enabled) {
        if (p.archived || library.items.filter((x) => x.recipients.includes(p.id)).length >= 8)
          throw Error('Enable up to 8 notes per active project.')
        item.recipients.push(p.id)
      }
    } else throw Error('Invalid Global Memory action.')
  }
  library.version = crypto.randomUUID()
  const value = JSON.stringify(library)
  const write = raw
    ? db.prepare('UPDATE settings SET value=? WHERE key=? AND value=?').bind(value, key, raw)
    : db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').bind(key, value)
  if ((await write.run()).meta.changes !== 1) throw Error(stale)
  return show()
}
