import fs from 'node:fs'
const html = fs.readFileSync('showcase/index.html', 'utf8')
const demo = fs.readFileSync('dist/ui.gz', 'base64')
const source = `const landing=${JSON.stringify(html)}, data=${JSON.stringify(demo)}
export default { async fetch(req) {
 const path=new URL(req.url).pathname
 const headers={'Content-Type':'text/html;charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; frame-src 'self' blob:; frame-ancestors 'self'; form-action 'none'; base-uri 'none'",'Cache-Control':'no-store','X-Orange-Version':'1.0.0'}
 if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405})
 if(path==='/')return new Response(landing,{headers})
 if(path==='/demo')return new Response(new Response(Uint8Array.from(atob(data),c=>c.charCodeAt(0))).body.pipeThrough(new DecompressionStream('gzip')),{headers:{...headers,'X-Robots-Tag':'noindex'}})
 if(path==='/icon.svg')return new Response('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="11" fill="#f55a15"/><path d="m10 12 8 8-8 8m10 0h10" fill="none" stroke="white" stroke-width="3.5" stroke-linecap="round"/></svg>',{headers:{'Content-Type':'image/svg+xml'}})
 if(path==='/api/status')return Response.json({local:true,user:'Demo',models:['auto']})
 if(path.startsWith('/api/'))return Response.json({error:'Demo only'},{status:403})
 return new Response('Not found',{status:404})
}}`
fs.writeFileSync('dist/showcase.mjs', source)
