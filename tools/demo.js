import html from '../dist/index.html?raw'
export default {
  async fetch(req) {
    const path = new URL(req.url).pathname
    if (req.method === 'GET' && path === '/')
      return new Response(html.replace('<html ', '<html data-sample '), {
        headers: {
          'Content-Type': 'text/html;charset=UTF-8',
          'Content-Security-Policy':
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src 'self'; frame-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        },
      })
    if (req.method === 'GET' && path === '/api/status')
      return Response.json({ user: 'Demo', local: true, models: ['auto', 'gemma'] })
    return Response.json({ error: 'Live APIs require a private workspace' }, { status: 403 })
  },
}
