"""Exercise the actual sandboxed preview document in Chromium without external traffic."""
import json
import os
import subprocess
from playwright.sync_api import sync_playwright

samples = [
    '<button style="width:700px">wide</button>',
    '<button style="width:700px;max-width:100%;box-sizing:border-box">fixed</button>',
    '<p>Demo</p><script>throw new Error("test")</script>',
    '<style>button{position:absolute;top:4px;left:3px}</style><button>first</button><button>second</button>',
    '<body></body>',
    '<p>Offline</p><script>fetch("https://example.invalid/test").catch(()=>{})</script>',
]
source = """
import {fixture} from './src/preview.ts'
const cases=JSON.parse(process.argv[1])
console.log(JSON.stringify([320,390,820,1440].map(w=>cases.map(s=>fixture(s,w)))))
"""
pages = json.loads(subprocess.check_output(['node','--input-type=module','-e',source,json.dumps(samples)]))
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
    for width, documents in zip((320,390,820,1440),pages):
        p = browser.new_page(viewport={'width':width,'height':844})
        p.set_default_timeout(4500)
        network = []
        p.on('request',lambda request:network.append(request.url))
        p.route('**/*',lambda route:route.abort())
        for html, expected in zip(documents, [[1,2] if width<700 else [],[],[4],[3],[0],[]]):
            p.goto('about:blank')
            p.set_content(html)
            flags = json.loads(p.locator('#report').text_content())
            assert flags==expected,(width,flags,expected)
        assert not network,network
        print(width,'PASS')
        p.close()
    browser.close()
