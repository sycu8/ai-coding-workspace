import assert from 'node:assert/strict'
import demo from '../.cloudflare/output/v1/workers/default/bundle/index.js'
const get = (path, method='GET') => demo.fetch(new Request('https://example.org'+path,{method}))
assert.match(await (await get('/')).text(), /Orange Code/)
assert.equal((await (await get('/api/status')).json()).local, true)
for (const path of ['/api/keys','/api/chat','/api/projects','/api/deploy']) {
  for (const method of ['GET','POST']) assert.equal((await get(path,method)).status,403)
}
console.log('Demo UI and API isolation OK')
