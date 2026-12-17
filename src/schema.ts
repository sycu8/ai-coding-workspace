export type Tables = Record<string, Record<string, string>>
export function validate(input: any): Tables {
  const bad = () => {
    throw Error('Schema không hợp lệ. Dùng tên chữ thường và kiểu text, integer, real.')
  }
  function pairs(o: any, max: number) {
    if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).length > max) bad()
    for (const k of Object.keys(o))
      if (
        !/^[a-z][a-z0-9_]{0,29}$/.test(k) ||
        ['constructor', 'prototype', 'id', 'rowid', 'oid'].includes(k)
      )
        bad()
    return Object.entries(o)
  }
  const tables: Tables = {}
  for (const [name, cols] of pairs(input, 8)) {
    tables[name] = {}
    for (const [k, t] of pairs(cols, 20)) {
      if (typeof t !== 'string' || !['text', 'real', 'integer'].includes(t)) bad()
      tables[name][k] = String(t)
    }
    if (!Object.keys(tables[name]).length) bad()
  }
  return tables
}
export function ddl(tables: Tables) {
  return Object.entries(validate(tables))
    .map(
      ([name, cols]) =>
        'CREATE TABLE "app_' +
        name +
        '" ("id" TEXT PRIMARY KEY,' +
        Object.entries(cols)
          .map(([k, v]) => '"' + k + '" ' + v.toUpperCase() + ' NOT NULL')
          .join(',') +
        ');',
    )
    .join('\n')
}
export async function record(req: Request, db: D1Database, tables: Tables) {
  const url = new URL(req.url)
  const match = /^\/api\/data\/([a-z][a-z0-9_]*)(?:\/([A-Za-z0-9_-]{1,96}))?$/.exec(url.pathname)
  const reply = (obj: unknown, status = 200) =>
    Response.json(obj, {
      status,
      headers: { 'Cache-Control': 'private,no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  if (!match || !Object.hasOwn(tables, match[1])) return reply(null, 404)
  const [, name, id] = match,
    table = '"app_' + name + '"',
    cols = tables[name],
    keys = Object.keys(cols)
  if (req.method === 'GET') {
    if (!id)
      return reply(
        (await db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid DESC LIMIT 100').all()).results,
      )
    const row = await db
      .prepare('SELECT * FROM ' + table + ' WHERE id=?')
      .bind(id)
      .first()
    return reply(row, row ? 200 : 404)
  }
  if (
    req.headers.get('origin') !== url.origin ||
    req.headers.get('content-type')?.split(';')[0] !== 'application/json'
  )
    return reply(null, 403)
  if (!((req.method === 'POST' && !id) || (req.method === 'PUT' && id))) return reply(null, 405)
  const obj: any = await req.json().catch(() => null)
  if (
    !obj ||
    Object.keys(obj).length !== keys.length ||
    keys.some(
      (k) =>
        !Object.hasOwn(obj, k) ||
        (cols[k] === 'text'
          ? typeof obj[k] !== 'string' || obj[k].length > 3000
          : cols[k] === 'integer'
            ? !Number.isSafeInteger(obj[k])
            : !Number.isFinite(obj[k])),
    )
  )
    return reply({ error: 'Invalid fields' }, 400)
  const key = id || crypto.randomUUID()
  const sql =
    'INSERT OR REPLACE INTO ' +
    table +
    ' ("id",' +
    keys.map((k) => '"' + k + '"').join(',') +
    ') VALUES (?' +
    ',?'.repeat(keys.length) +
    ')'
  await db
    .prepare(sql)
    .bind(key, ...keys.map((k) => obj[k]))
    .run()
  return reply({ id: key }, id ? 200 : 201)
}
