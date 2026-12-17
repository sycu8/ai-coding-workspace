import { writeFileSync, existsSync } from 'node:fs'
const [username, hostname, zone, clientId] = process.argv.slice(2)
const domain = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
if (
  !/^[a-zA-Z0-9-]{1,39}$/.test(username || '') ||
  !domain.test(zone || '') ||
  !domain.test(hostname || '') ||
  !hostname.endsWith('.' + zone) ||
  (clientId && !/^[a-zA-Z0-9_-]{10,80}$/.test(clientId))
)
  throw Error('Usage: npm run setup -- github-login workspace.example.com example.com [oauth-client-id]')
if (existsSync('workspace.json'))
  throw Error('Existing workspace.json found. Review it before changing ownership.')
const response = await fetch('https://api.github.com/users/' + username, {
  redirect: 'error',
  headers: { 'User-Agent': 'orange-code-setup' },
})
if (!response.ok) throw Error('Cannot verify GitHub identity: ' + response.status)
const { id, login, type } = await response.json()
if (type !== 'User' || !Number.isSafeInteger(id) || login.toLowerCase() !== username.toLowerCase())
  throw Error('A personal GitHub account is required.')
writeFileSync(
  'workspace.json',
  JSON.stringify({ id, login: login.toLowerCase(), host: hostname, domain: zone, clientId }, null, 2) +
    '\n',
  { flag: 'wx' },
)
console.log('Private configuration ready. Keep workspace.json in your own fork. Never commit secrets.')
console.log('Access hostname:', hostname, 'OAuth callback: https://' + hostname + '/api/oauth/callback')
console.log(
  'Set HOST, ISSUER, AUD, OWNER, ACCOUNT, GATEWAY and VAULT in Cloudflare. OAuth requires GITHUB_CLIENT_SECRET. See SELF_HOSTING.md.',
)
