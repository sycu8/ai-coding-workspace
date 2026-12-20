"""Render a three-page loop with a linked stylesheet and a defect on the last page."""
import json
import os
import subprocess
from playwright.sync_api import sync_playwright

source = """
import {build} from 'esbuild'
import {Miniflare} from 'miniflare'
import {fixture,widths} from './src/preview.ts'
const input = {
  'index.html': '<a href="docs/start.html#first">Start</a>',
  'docs/start.html': '<p id="first">Ready</p><a href="./end.html">End</a>',
  'docs/end.html': '<link rel="stylesheet" href="../base.css"><a href="/">Back</a><button>Done</button>',
  'base.css': 'button{width:520px}'
}
const worker = await build({
  stdin:{resolveDir:process.cwd(),contents:`
    import {pagesFor} from './src/pages.ts'
    import {documentFor} from './src/preview.ts'
    export default {async fetch(req){
      const files=await req.json(), changed={'index.html':files['index.html']}
      const {pages}=await pagesFor(files,changed)
      const output=[]
      for(const page of pages){
        const html=await documentFor(files,changed,async()=>'',{path:page.path,seen:new Set()})
        output.push({...page,html})
      }
      return Response.json(output)
    }}
  `},bundle:true,format:'esm',write:false
})
const mf=new Miniflare({modules:true,script:worker.outputFiles[0].text,compatibilityDate:'2026-07-01'})
try {
  const pages=await (await mf.dispatchFetch('https://preview.invalid/',{method:'POST',body:JSON.stringify(input)})).json()
  console.log(JSON.stringify(pages.map(({html,...page})=>({...page,docs:widths.map(w=>fixture(html,w))}))))
} finally {await mf.dispose()}
"""
pages = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', source]))
assert [page['path'] for page in pages] == ['index.html', 'docs/start.html', 'docs/end.html']
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
    p = browser.new_page()
    network = []
    p.on('request', lambda req: network.append(req.url))
    p.route('**/*', lambda r: r.abort())
    for i, page in enumerate(pages):
        assert page['checked'] == 1 and not page['issues'] and not page['skipped']
        for width, doc in zip((320, 390, 820, 1440), page['docs']):
            p.goto('about:blank')
            p.set_viewport_size({'width':width, 'height':844})
            p.set_content(doc)
            data = json.loads(p.locator('#report').text_content(timeout=5000))
            expected = [1, 2] if i == 2 and width < 520 else []
            assert data['flags'] == expected, (page['path'], width, data)
        print(page['path'], 'PASS')
    assert not network, network
    browser.close()
