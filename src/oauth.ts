import { owner } from './identity.ts'
type Config = {
  DB: D1Database
  HOST: string
  OWNER: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
}
function random() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}
async function digest(s: string) {
  return btoa(
    String.fromCharCode(
      ...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))),
    ),
  )
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}
export async function oauth(req: Request, e: Config, save: (key: string) => Promise<void>) {
  const u = new URL(req.url),
    client = e.GITHUB_CLIENT_ID,
    secret = e.GITHUB_CLIENT_SECRET
  if (!client || !secret || u.origin !== 'https://' + e.HOST)
    return new Response('OAuth not configured', { status: 404 })
  const redirect_uri = u.origin + '/api/oauth/callback'
  const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  const cookie = '__Host-orange-state'
  if (
    u.pathname === '/api/oauth/start' &&
    req.method === 'POST' &&
    req.headers.get('origin') === u.origin &&
    req.headers.get('x-orange') === '1'
  ) {
    const state = random(),
      verifier = random(),
      key = 'oauth:' + (await digest(state))
    await e.DB.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)')
      .bind(
        'oauth:pending',
        JSON.stringify({ key, proof: await digest(verifier), owner: e.OWNER, exp: Date.now() + 600000 }),
      )
      .run()
    headers.set(
      'Set-Cookie',
      cookie + '=' + verifier + '; Secure; HttpOnly; Path=/; Max-Age=600; SameSite=Lax',
    )
    const params = new URLSearchParams({
      client_id: client,
      redirect_uri,
      state,
      login: owner.login,
      scope: 'read:user',
      code_challenge: await digest(verifier),
      code_challenge_method: 'S256',
    })
    return Response.json({ url: 'https://github.com/login/oauth/authorize?' + params }, { headers })
  }
  if (u.pathname !== '/api/oauth/callback' || req.method !== 'GET')
    return new Response('Forbidden', { status: 403 })
  const state = u.searchParams.get('state') || '',
    code = u.searchParams.get('code') || '',
    verifier = req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-orange-state=([\w-]{43})(?:;|$)/)?.[1]
  headers.set('Set-Cookie', cookie + '=; Secure; HttpOnly; Path=/; Max-Age=0; SameSite=Lax')
  const fail = () =>
    new Response(
      'GitHub connection failed. Check account, scope and OAuth configuration. Return to the workspace to retry.',
      { status: 403, headers },
    )
  if (!verifier || !/^[-\w]{43}$/.test(state) || !/^[-\w]{1,256}$/.test(code)) return fail()
  const row = await e.DB.prepare(
    "DELETE FROM settings WHERE key='oauth:pending' AND json_extract(value,'$.key')=? AND json_extract(value,'$.proof')=? AND json_extract(value,'$.owner')=? AND json_extract(value,'$.exp')>? RETURNING key",
  )
    .bind('oauth:' + (await digest(state)), await digest(verifier), e.OWNER, Date.now())
    .first()
  if (!row) return fail()
  try {
    const r = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      redirect: 'error',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: client,
        client_secret: secret,
        code,
        code_verifier: verifier,
        redirect_uri,
      }),
    })
    if (!r.ok) return fail()
    const data = await r.json<any>()
    if (!/^gho_[\w-]{20,450}$/.test(data.access_token) || data.scope !== 'read:user') return fail()
    const user = await fetch('https://api.github.com/user', {
      redirect: 'error',
      headers: { 'User-Agent': 'Orange-Code', Authorization: 'Bearer ' + data.access_token },
    })
    if (!user.ok) return fail()
    const identity = await user.json<any>()
    if (identity.id !== owner.id || identity.login?.toLowerCase() !== owner.login) return fail()
    await save(data.access_token)
    headers.set('Location', '/?github=connected')
    return new Response(null, { status: 303, headers })
  } catch {
    return fail()
  }
}
