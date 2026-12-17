import { build } from 'esbuild'
import fs from 'node:fs'
import { gzipSync } from 'node:zlib'
fs.mkdirSync('dist', { recursive: true })
let [ui, css] = await Promise.all(
  ['app.js', 'style.css'].map(
    async (file) =>
      (
        await build({
          entryPoints: ['web/' + file],
          bundle: true,
          minify: true,
          write: false,
          legalComments: 'none',
          target: 'es2022',
        })
      ).outputFiles[0].text,
  ),
)
let html = fs
  .readFileSync('web/index.html', 'utf8')
  .replace('/*CSS*/', () => css)
  .replace('/*APP*/', () => ui.replace(/<\/script/gi, '<\\/script'))
fs.writeFileSync('dist/index.html', html)
fs.writeFileSync('dist/ui.gz', gzipSync(html, { level: 9 }))
await build({
  entryPoints: ['src/site.ts'],
  external: ['cloudflare:workers'],
  format: 'esm',
  bundle: true,
  minify: true,
  target: 'es2022',
  outfile: 'dist/site.js',
})
await build({
  entryPoints: ['src/index.ts'],
  define: {
    SITE_CODE: JSON.stringify(fs.readFileSync('dist/site.js', 'utf8')),
    UI_DATA: JSON.stringify(fs.readFileSync('dist/ui.gz', 'base64')),
  },
  bundle: true,
  external: ['cloudflare:workers'],
  minify: true,
  keepNames: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'dist/worker.js',
})
