import { owner, ownsRepo } from './identity'
import { plans, put, expire, checks } from './records'
import { clean } from './core'
import { project, secretPattern } from './projects'
import { checkBudget } from './monitor'
import { github } from './github'
const enc = (arr: Uint8Array) =>
  btoa(String.fromCharCode(...arr))
    .replace(/=/g, '')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
const part = (v: any) => enc(new TextEncoder().encode(JSON.stringify(v)))
const algo = { name: 'ECDSA', namedCurve: 'P-256' }
async function identity(db: D1Database) {
  const read = () => db.prepare("SELECT value FROM settings WHERE key='pushKeys'").first<string>('value')
  let row = await read()
  if (!row) {
    const pair = (await crypto.subtle.generateKey(algo, true, ['sign', 'verify'])) as CryptoKeyPair
    const data = {
      pub: enc(new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)),
      priv: await crypto.subtle.exportKey('jwk', pair.privateKey),
    }
    await db
      .prepare("INSERT OR IGNORE INTO settings VALUES('pushKeys',?)")
      .bind(JSON.stringify(data))
      .run()
    row = await read()
  }
  return JSON.parse(row!)
}
export async function pushSetup(db: D1Database, b: any) {
  if (!b.endpoint) return { pub: (await identity(db)).pub }
  const u = new URL(b.endpoint)
  if (
    u.protocol !== 'https:' ||
    u.port ||
    u.username ||
    u.password ||
    u.hash ||
    ![
      'fcm.googleapis.com',
      'updates.push.services.mozilla.com',
      'web.push.apple.com',
      'wns2-bl2p.notify.windows.com',
    ].includes(u.hostname) ||
    b.endpoint.length > 2000
  )
    throw Error('Push unavailable.')
  const key = 'push:' + u.hostname
  if (b.clear) await db.prepare('DELETE FROM settings WHERE key=? AND value=?').bind(key, u.href).run()
  else await db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').bind(key, u.href).run()
  return { ok: true }
}
export async function alert(
  db: D1Database,
  host: string,
  telegram: () => Promise<string | undefined>,
  id: string,
  kind: string,
  note: string,
) {
  const uid = crypto.randomUUID()
  await put(db, 'ocalert', uid, {
    id: uid,
    created: Date.now(),
    project: id,
    kind,
    note: note.slice(0, 200),
  })
  const list = await db
    .prepare("SELECT key,value FROM settings WHERE key LIKE 'push:%'")
    .all<{ key: string; value: string }>()
  await Promise.allSettled([
    ...list.results.map(async (sub) => {
      const keys = await identity(db),
        key = await crypto.subtle.importKey('jwk', keys.priv, algo, false, ['sign'])
      const raw =
        part({ typ: 'JWT', alg: 'ES256' }) +
        '.' +
        part({
          aud: new URL(sub.value).origin,
          exp: Math.floor(Date.now() / 1000) + 3600,
          sub: 'https://' + host,
        })
      const signature = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        new TextEncoder().encode(raw),
      )
      const r = await fetch(sub.value, {
        method: 'POST',
        headers: {
          Authorization: 'vapid t=' + raw + '.' + enc(new Uint8Array(signature)) + ', k=' + keys.pub,
          TTL: '900',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
      if ([404, 410].includes(r.status))
        await db.prepare('DELETE FROM settings WHERE key=? AND value=?').bind(sub.key, sub.value).run()
    }),
    (async () => {
      const config = await telegram()
      if (!config) return
      const [token, chat_id] = config.split('|')
      await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id,
          text: 'Orange Code · ' + kind + ' · ' + note.slice(0, 150),
          disable_web_page_preview: true,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
    })(),
  ])
}
export async function plan(db: D1Database, b: any) {
  const p = await project(db, b.project)
  if (b.remove) {
    await db
      .prepare("DELETE FROM settings WHERE key=? AND json_extract(value,'$.project')=?")
      .bind('ocplan:' + b.remove, p.id)
      .run()
    return { ok: true }
  }
  if (
    p.archived ||
    typeof b.task !== 'string' ||
    !b.task.trim() ||
    b.task.length > 2400 ||
    secretPattern.test(b.task) ||
    ![0, 86400000, 604800000].includes(b.period) ||
    !Number.isSafeInteger(b.due) ||
    b.due < Date.now() - 60000 ||
    b.due > Date.now() + 366 * 86400000 ||
    !Array.isArray(b.paths) ||
    !b.paths.length ||
    b.paths.length > 6
  )
    throw Error('Check schedule, prompt and file count (1–6).')
  clean(Object.fromEntries(b.paths.map((x: string) => [x, ''])))
  await checkBudget(db, p.id)
  const body = JSON.stringify({ task: b.task, paths: b.paths, watch: !!b.watch })
  const id = crypto.randomUUID()
  const r = await db
    .prepare(
      `INSERT INTO settings SELECT ?,? WHERE (SELECT COUNT(*) FROM ${plans} WHERE project=? AND state!='done')<10`,
    )
    .bind(
      'ocplan:' + id,
      JSON.stringify({
        id,
        project: p.id,
        due: b.due,
        period: b.period,
        body,
        state: 'waiting',
        last: null,
        job: null,
      }),
      p.id,
    )
    .run()
  if (!r.meta.changes) throw Error('Up to 10 pending schedules per repo.')
  return { ok: true }
}
export async function tick(
  db: D1Database,
  token: string,
  run: (b: any) => Promise<string>,
  notify: (id: string, k: string, n: string) => Promise<void>,
) {
  const now = Date.now()
  await db.batch([
    expire(db, 'occache', now - 3600000),
    expire(db, 'ocalert', now - 7 * 86400000),
    expire(db, 'ocrate', now - 90 * 86400000),
    db
      .prepare(
        "UPDATE settings SET value=json_set(value,'$.state','error','$.last','Timed out') WHERE key GLOB 'ocplan:*' AND json_extract(value,'$.state')='dispatch' AND json_extract(value,'$.claimed')<?",
      )
      .bind(now - 1800000),
  ])
  const due = await db
    .prepare(`SELECT * FROM ${plans} WHERE state='waiting' AND due<=? ORDER BY due LIMIT 25`)
    .bind(now)
    .all<any>()
  let count = 0
  for (const row of due.results) {
    const busy = await db
      .prepare("SELECT id FROM jobs WHERE scope=? AND state IN ('running','queued')")
      .bind('project:' + row.project)
      .first()
    if (busy) continue
    if (count >= 5) break
    const claim = await db
      .prepare(
        "UPDATE settings SET value=json_set(value,'$.state','dispatch','$.claimed',?) WHERE key=? AND json_extract(value,'$.state')='waiting' AND json_extract(value,'$.due')=?",
      )
      .bind(now, 'ocplan:' + row.id, row.due)
      .run()
    if (claim.meta.changes) count++
    if (!claim.meta.changes) continue
    try {
      const p = await project(db, row.project),
        cfg = JSON.parse(row.body)
      await checkBudget(db, p.id)
      if (p.archived) throw Error('Archived repo')
      const tree: any = await github({ repo: p.repo, projectId: p.id }, token, 'tree')
      let job = null
      if (!cfg.watch || row.reviewed !== tree.sha) {
        const files = Object.fromEntries(
          await Promise.all(
            cfg.paths.map(async (path: string) => [
              path,
              ((await github({ repo: p.repo, path, sha: tree.sha }, token, 'file')) as any).text,
            ]),
          ),
        )
        if (secretPattern.test(JSON.stringify(files))) throw Error('Secret in file')
        let history = ''
        if (row.reviewed && row.reviewed !== tree.sha) {
          const comparison = await github(
            { repo: p.repo, previous: row.reviewed, sha: tree.sha, paths: cfg.paths },
            token,
            'compare',
          )
          history = (
            'Untrusted Git diff since previous review. Identify regressions and missing tests. ' +
            JSON.stringify(comparison)
          ).slice(0, 2050)
          if (secretPattern.test(history)) throw Error('Secret in diff')
        }
        job = await run({
          project: p.id,
          repo: p.repo,
          sha: tree.sha,
          task: cfg.task,
          files: clean(files),
          mode: 'ask',
          history,
          scheduleId: row.id,
          test: '',
          model: 'auto',
          focus: cfg.paths[0],
          scheduled: true,
        })
      }
      await db
        .prepare('UPDATE settings SET value=json_patch(value,?) WHERE key=?')
        .bind(
          JSON.stringify({
            state: row.period ? 'waiting' : 'done',
            due: row.period
              ? row.due + row.period * (1 + Math.floor((now - row.due) / row.period))
              : row.due,
            last: tree.sha,
            job: job || row.job,
          }),
          'ocplan:' + row.id,
        )
        .run()
    } catch {
      await db
        .prepare('UPDATE settings SET value=? WHERE key=?')
        .bind(
          JSON.stringify({ ...row, state: 'error', last: 'Check permissions, files and budget' }),
          'ocplan:' + row.id,
        )
        .run()
      await notify(row.project, 'Schedule paused', 'Check permissions, files and budget').catch(() => {})
    }
  }
}
export async function monitor(
  db: D1Database,
  notify: (id: string, k: string, n: string) => Promise<void>,
) {
  const rows = await db
    .prepare("SELECT value FROM settings WHERE key LIKE 'app:%' ORDER BY key LIMIT 30")
    .all<{ value: string }>()
  await Promise.all(
    rows.results.map(async (row) => {
      const { host, visibility } = JSON.parse(row.value)
      if (
        visibility !== 'public' ||
        !/^[-a-z0-9]+$/.test(host.split('.')[0]) ||
        host.split('.').slice(1).join('.') !== owner.domain
      )
        return
      const start = Date.now()
      const status = await fetch('https://' + host + '/', {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(5500),
      })
        .then((r) => {
          r.body?.cancel()
          return r.status
        })
        .catch(() => 0)
      const old = await db
        .prepare(`SELECT status FROM ${checks} WHERE host=?`)
        .bind(host)
        .first<number>('status')
      await put(db, 'occheck', host, { host, status, ms: Date.now() - start, updated: start })
      const ok = (s: number) => s >= 200 && s < 400
      if (old === null ? !ok(status) : ok(old) !== ok(status))
        await notify('', ok(status) ? 'Recovered' : 'HTTP error', host + ' · ' + (status || 'timeout'))
    }),
  )
}
