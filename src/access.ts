import { createRemoteJWKSet, jwtVerify } from 'jose'
export interface AccessEnv {
  HOST: string
  ISSUER: string
  AUD: string
  OWNER: string
}
let jwks: ReturnType<typeof createRemoteJWKSet> | undefined
export async function access(r: Request, e: AccessEnv) {
  const token = r.headers.get('Cf-Access-Jwt-Assertion')
  if (!token || new URL(r.url).hostname !== e.HOST) return false
  jwks ??= createRemoteJWKSet(new URL(e.ISSUER + '/cdn-cgi/access/certs'))
  const { payload } = await jwtVerify(token, jwks, {
    issuer: e.ISSUER,
    audience: e.AUD,
    algorithms: ['RS256'],
    requiredClaims: ['exp', 'email'],
  })
  return String(payload.email).toLowerCase() === e.OWNER.toLowerCase()
}
