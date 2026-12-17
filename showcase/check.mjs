import assert from 'node:assert/strict'
import worker from '../dist/showcase.mjs'
const get = (path, method = 'GET') => worker.fetch(new Request('https://example.org' + path, { method }))
assert.match(await (await get('/')).text(), /Mở bản demo/)
assert.match(await (await get('/demo')).text(), /Orange Code/)
assert.equal((await (await get('/api/status')).json()).local, true)
for (const path of [
  '/api/keys',
  '/api/stream',
  '/api/github',
  '/api/projects',
  '/api/deploy',
  '/api/terminal',
]) {
  assert.equal((await get(path)).status, 403)
  assert.equal((await get(path, 'POST')).status, 405)
}
console.log('Public landing page, demo and API isolation OK')
