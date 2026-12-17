import { record, validate } from './schema'
import { access, type AccessEnv } from './access'
import { DurableObject } from 'cloudflare:workers'
declare const SITE_HTML: string
interface Env extends AccessEnv {
  VISIBILITY?: string
  TABLES?: string
  DB?: D1Database
  FILES?: R2Bucket
  KV?: KVNamespace
  STATE?: DurableObjectNamespace<AppState>
}
export class AppState extends DurableObject<Env> {
  async read(key: string) {
    return (await this.ctx.storage.get<string>(key)) ?? null
  }
  async write(key: string, value: string) {
    await this.ctx.storage.put(key, value)
  }
}
export default {
  async fetch(req: Request, e: Env) {
    const headers = {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'",
    }
    const reply = (s: string, status: number, type = 'text/plain') =>
      new Response(req.method === 'HEAD' ? null : s, {
        status,
        headers: { ...headers, 'Content-Type': type + ';charset=utf-8' },
      })
    const url = new URL(req.url)
    if (url.hostname !== e.HOST) return reply('Forbidden', 403)
    if (
      (e.VISIBILITY !== 'public' || url.pathname.startsWith('/api/')) &&
      !(await access(req, e).catch(() => false))
    )
      return reply('Forbidden', 403)
    if (url.pathname.startsWith('/api/data/'))
      return e.DB ? record(req, e.DB, validate(JSON.parse(e.TABLES || '{}'))) : reply('Not found', 404)
    if (!url.pathname.startsWith('/api/store/')) {
      if (!['GET', 'HEAD'].includes(req.method)) return reply('Method not allowed', 405)
      return reply(SITE_HTML, 200, 'text/html')
    }
    const match = /^\/api\/store\/(db|files|kv|state)\/([a-zA-Z0-9_-]{1,96})$/.exec(url.pathname)
    if (!match) return reply('Not found', 404)
    const [, store, key] = match
    const write = req.method === 'PUT'
    if (!write && req.method !== 'GET') return reply('Method not allowed', 405)
    let value = ''
    if (write) {
      if (
        req.headers.get('origin') !== url.origin ||
        req.headers.get('content-type')?.split(';')[0] !== 'application/json'
      )
        return reply('Forbidden', 403)
      if (!req.body) return reply('Missing body', 400)
      let size = 0
      const decoder = new TextDecoder()
      for await (const chunk of req.body) {
        size += chunk.length
        if (size > 65536) return reply('Too large', 413)
        value += decoder.decode(chunk, { stream: true })
      }
      value += decoder.decode()
      try {
        JSON.parse(value)
      } catch {
        return reply('Invalid JSON', 400)
      }
    }
    let result: string | null = null
    if (store === 'db' && e.DB) {
      if (write)
        await e.DB.prepare('INSERT OR REPLACE INTO records(k,v) VALUES(?,?)').bind(key, value).run()
      else result = await e.DB.prepare('SELECT v FROM records WHERE k=?').bind(key).first<string>('v')
    } else if (store === 'kv' && e.KV) {
      if (write) await e.KV.put(key, value)
      else result = await e.KV.get(key)
    } else if (store === 'files' && e.FILES) {
      if (write) await e.FILES.put(key, value)
      else result = (await (await e.FILES.get(key))?.text()) ?? null
    } else if (store === 'state' && e.STATE) {
      const stub = e.STATE.get(e.STATE.idFromName('app'))
      if (write) await stub.write(key, value)
      else result = await stub.read(key)
    } else return reply('Not configured', 404)
    return reply(
      write ? '{"ok":true}' : (result ?? 'null'),
      write || result !== null ? 200 : 404,
      'application/json',
    )
  },
}
