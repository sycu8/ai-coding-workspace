import { createServer } from 'node:http'
import fs from 'node:fs'
const port = Number(process.env.PORT || 4118)
createServer((r, s) => {
  if (r.url === '/') {
    s.setHeader('Content-Type', 'text/html; charset=utf-8')
    s.end(fs.readFileSync('dist/index.html'))
    return
  }
  s.setHeader('Content-Type', 'application/json')
  if (r.url === '/api/status')
    s.end(JSON.stringify({ user: 'Orange Cloud', local: true, models: ['workers','glm','granite','auto','gemma'] }))
  else {
    s.statusCode = 503
    s.end(JSON.stringify({ error: 'Local preview only. Use a private deployment for cloud features.' }))
  }
}).listen(port, '127.0.0.1')
