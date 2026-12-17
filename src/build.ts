import { owner, ownsRepo } from './identity'
import { validate, ddl } from './schema'
import { kits } from './kits'
export const viteCmd = `import {build} from 'vite'
import {viteSingleFile} from 'vite-plugin-singlefile'
await build({configFile:false,publicDir:false,envFile:false,logLevel:'error',esbuild:{jsx:'automatic'},plugins:[viteSingleFile()],build:{outDir:'/tmp/site',emptyOutDir:true}})`
export const pythonCmd = `import {loadPyodide} from 'pyodide'
import fs from 'node:fs'
const py=await loadPyodide()
py.FS.mkdir('/work')
py.FS.mount(py.FS.filesystems.NODEFS,{root:process.cwd()},'/work')
py.FS.chdir('/work')
py.runPython("import sys;sys.path.insert(0,'/work')")
await py.runPythonAsync(fs.readFileSync(process.argv[1],'utf8'))`
export async function install(c: Container, python: boolean) {
  const entries = Object.entries(kits).filter(([k]) => ['pyodide', 'ws'].includes(k) === python)
  for (let i = 0; i < entries.length; i += 3)
    await Promise.all(
      entries.slice(i, i + 3).map(async ([name, [url, sri]]) => {
        const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) })
        if (!r.ok) throw Error('Cannot download ' + name)
        const data = await r.arrayBuffer()
        const hash = await crypto.subtle.digest('SHA-512', data)
        if ('sha512-' + btoa(String.fromCharCode(...new Uint8Array(hash))) !== sri)
          throw Error('Invalid package signature ' + name)
        const dest = '/tmp/node_modules/' + name
        const proc = await c.exec(
          ['/bin/sh', '-c', 'mkdir -p ' + dest + ' && tar -xzf - --strip-components=1 -C ' + dest],
          { stdin: new Response(data).body! },
        )
        if ((await proc.output()).exitCode !== 0) throw Error('Installation failed ' + name)
      }),
    )
}
export function siteModule(html: string) {
  if (
    typeof html !== 'string' ||
    !html.trim() ||
    html.length > 1000000 ||
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:gh[po]_|github_pat_|sk-|xai-)[a-zA-Z0-9_-]{24,}/.test(
      html,
    )
  )
    throw Error('Check build size and secrets.')
  return 'const SITE_HTML=' + JSON.stringify(html) + ';\n' + SITE_CODE
}
declare const SITE_CODE: string
export async function publish(
  env: { DB: D1Database; ACCOUNT: string; ZONE_ID?: string; OWNER: string; ISSUER: string },
  token: string,
  b: any,
) {
  const slug = b?.slug
  if (
    typeof slug !== 'string' ||
    !/^[a-z][a-z0-9-]{0,29}[a-z0-9]$/.test(slug) ||
    ['code', 'code-preview', 'www', 'mail', 'api', 'admin', 'auth', 'cdn', 'ns1', 'ns2'].includes(
      slug,
    ) ||
    slug.startsWith('xn--')
  )
    throw Error('Invalid or reserved app name.')
  const host = slug + '.' + owner.domain
  if (!token || token.length > 512) throw Error('Token required.')
  const visibility = b.visibility === 'public' ? 'public' : 'private'
  const accessHost = host + (visibility === 'public' ? '/api' : '')
  const name = 'oc-' + slug + '-' + crypto.randomUUID().slice(0, 8)
  const base = '/accounts/' + env.ACCOUNT
  const zone = env.ZONE_ID
  if (!zone || !/^[0-9a-f]{32}$/i.test(zone)) throw Error('Configure ZONE_ID before publishing.')
  const created: string[] = []
  async function call(path: string, method = 'GET', data?: any, paged = false) {
    const form = data instanceof FormData
    const r = await fetch(
      'https://api.cloudflare.com/client/v4' + (path.startsWith('/zones/') ? '' : base) + path,
      {
        method,
        redirect: 'manual',
        headers: {
          Authorization: 'Bearer ' + token,
          ...(data && !form ? { 'Content-Type': 'application/json' } : {}),
        },
        body: form ? data : data ? JSON.stringify(data) : undefined,
      },
    )
    const v: any = await r.json().catch(() => null)
    if (!r.ok || !v?.success)
      throw Error(
        'Cloudflare ' +
          r.status +
          ' · ' +
          method +
          ' ' +
          path.split('?')[0] +
          ' · ' +
          (v?.errors?.[0]?.code ?? 'Check permissions'),
      )
    return paged ? v : v.result
  }
  const registry = 'app:' + host
  const script = (worker: string) => '/workers/scripts/' + worker
  async function active(worker: string) {
    const data = await call(script(worker) + '/deployments')
    const versions = data.deployments?.[0]?.versions
    if (
      versions?.length !== 1 ||
      versions[0].percentage !== 100 ||
      !/^[0-9a-f-]{32,36}$/i.test(versions[0].version_id)
    )
      throw Error('Cannot identify the running version.')
    return versions[0].version_id as string
  }
  async function save(info: any) {
    await env.DB.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)')
      .bind(registry, JSON.stringify(info))
      .run()
  }
  function bundle(code: string, bindings: any[], state: boolean) {
    const f = new FormData()
    const meta = {
      main_module: 'site.js',
      compatibility_date: '2026-12-10',
      bindings,
      ...(state ? { migrations: { new_tag: 'v1', new_sqlite_classes: ['AppState'] } } : {}),
    }
    f.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }))
    f.append('site.js', new Blob([code], { type: 'application/javascript+module' }), 'site.js')
    return f
  }
  if (b.operation === 'update' || b.operation === 'rollback') {
    const previous = await env.DB.prepare('SELECT value FROM settings WHERE key=?')
      .bind(registry)
      .first<string>('value')
    if (!previous) throw Error('Unregistered app.')
    const info = JSON.parse(previous)
    const worker = info.name
    if (
      info.host !== host ||
      !worker.startsWith('oc-' + slug + '-') ||
      !/^oc-[a-z0-9-]+$/.test(worker) ||
      b.from !== info.version ||
      b.confirm !== b.operation.toUpperCase() + ' ' + host ||
      b.visibility !== info.visibility
    )
      throw Error('Confirm the version, domain and access level.')
    const rollback = b.operation === 'rollback'
    if (rollback && (!b.target || b.target !== info.previous)) throw Error('No valid previous version.')
    if (info.locked) throw Error('Deployment in progress.')
    const locked = await env.DB.prepare('UPDATE settings SET value=? WHERE key=? AND value=?')
      .bind(JSON.stringify({ ...info, locked: Date.now() }), registry, previous)
      .run()
    if (!locked.meta.changes || info.locked) throw Error('Deployment in progress or version changed.')
    try {
      const domains = await call('/workers/domains?hostname=' + host)
      if (
        !domains.some((d: any) => d.hostname === host && d.service === worker && d.enabled !== false) ||
        (await active(worker)) !== info.version
      )
        throw Error('Cloudflare state changed. Stopping to avoid overwriting changes.')
      if (rollback)
        await call(script(worker) + '/deployments', 'POST', {
          strategy: 'percentage',
          versions: [{ version_id: info.previous, percentage: 100 }],
        })
      else await call(script(worker), 'PUT', bundle(siteModule(b.html), info.bindings, false))
      const version = await active(worker)
      if (version === info.version || (rollback && version !== info.previous))
        throw Error('New version unverified. Check Cloudflare.')
      await save({ ...info, previous: info.version, version, updated: Date.now() })
      return { name: worker, url: 'https://' + host, version }
    } catch (err) {
      await save(info)
      throw err
    }
  }
  if (b.confirm !== (visibility === 'public' ? 'PUBLIC ' : 'DEPLOY ') + host)
    throw Error('Missing confirmation or token.')
  const resources: string[] = b.resources
  if (
    !Array.isArray(resources) ||
    resources.length > 4 ||
    !resources.every((k) => ['db', 'kv', 'files', 'state'].includes(k))
  )
    throw Error('Invalid resource.')
  const code = siteModule(b.html)
  const tables = validate(b.tables ?? {})
  if (Object.keys(tables).length && !resources.includes('db')) throw Error('D1 required for backend.')
  async function available() {
    const dns = await call('/zones/' + zone + '/dns_records?name=' + host)
    const domains = await call('/workers/domains?hostname=' + host)
    if (
      !Array.isArray(dns) ||
      !Array.isArray(domains) ||
      dns.length ||
      domains.some((d: any) => d.hostname === host)
    )
      throw Error('Domain already in use.')
  }
  try {
    await available()
    for (let page = 1; ; page++) {
      const v = await call('/access/apps?per_page=100&page=' + page, 'GET', undefined, true)
      if (
        v.result.some((a: any) =>
          [
            a.domain,
            ...(a.self_hosted_domains || []),
            ...(a.destinations || []).map((d: any) => d.uri),
          ].some((x) => typeof x === 'string' && x.split('/')[0] === host),
        )
      )
        throw Error('Access already configured.')
      if (page >= (v.result_info?.total_pages ?? 1)) break
    }
    const app = await call('/access/apps', 'POST', {
      name,
      domain: accessHost,
      type: 'self_hosted',
      session_duration: '12h',
      app_launcher_visible: false,
      policies: [
        { name: 'Owner', decision: 'allow', include: [{ email: { email: env.OWNER } }], precedence: 1 },
      ],
    })
    created.push('Access')
    if (!app.id || !app.aud || app.domain !== accessHost) throw Error('Access is not ready.')
    const policies = await call('/access/apps/' + app.id + '/policies')
    if (
      policies.length !== 1 ||
      policies[0].decision !== 'allow' ||
      policies[0].include?.length !== 1 ||
      policies[0].include[0].email?.email !== env.OWNER
    )
      throw Error('Access policy not verified.')
    const bindings: any[] = Object.entries({
      HOST: host,
      VISIBILITY: visibility,
      TABLES: JSON.stringify(tables),
      AUD: app.aud,
      ISSUER: env.ISSUER,
      OWNER: env.OWNER,
    }).map(([name, text]) => ({ name, text, type: 'plain_text' }))
    if (resources.includes('db')) {
      const db = await call('/d1/database', 'POST', { name, primary_location_hint: 'apac' })
      created.push('D1')
      if (!db.uuid) throw Error('D1 is not ready.')
      await call('/d1/database/' + db.uuid + '/query', 'POST', {
        sql: 'CREATE TABLE records(k TEXT PRIMARY KEY,v TEXT NOT NULL);' + ddl(tables),
      })
      bindings.push({ name: 'DB', type: 'd1', id: db.uuid })
    }
    if (resources.includes('kv')) {
      const kv = await call('/storage/kv/namespaces', 'POST', { title: name })
      created.push('KV')
      if (!kv.id) throw Error('KV is not ready.')
      bindings.push({ name: 'KV', type: 'kv_namespace', namespace_id: kv.id })
    }
    if (resources.includes('files')) {
      const bucket = await call('/r2/buckets', 'POST', { name, locationHint: 'apac' })
      created.push('R2')
      if (bucket.name !== name) throw Error('R2 is not ready.')
      bindings.push({ name: 'FILES', type: 'r2_bucket', bucket_name: name })
    }
    const state = resources.includes('state')
    if (state) bindings.push({ name: 'STATE', type: 'durable_object_namespace', class_name: 'AppState' })
    await call(script(name), 'PUT', bundle(code, bindings, state))
    created.push('Worker')
    const sub = await call('/workers/scripts/' + name + '/subdomain', 'POST', {
      enabled: false,
      previews_enabled: false,
    })
    if (sub.enabled !== false || sub.previews_enabled !== false)
      throw Error('Disable workers.dev first.')
    await available()
    const domain = await call('/workers/domains', 'PUT', {
      hostname: host,
      zone_id: zone,
      service: name,
      environment: 'production',
    })
    if (domain.hostname !== host || domain.service !== name || domain.enabled === false)
      throw Error('Domain not verified.')
    const version = await active(name)
    await save({ name, host, version, visibility, resources, bindings, tables, updated: Date.now() })
    return { url: 'https://' + host, name, resources, version }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connection failed'
    throw Error(
      name +
        ' · ' +
        (created.length ? 'Created ' + created.join(', ') + '. Check before retrying. ' : '') +
        msg,
    )
  }
}
