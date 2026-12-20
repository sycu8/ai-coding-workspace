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
flow = 'fill #q\nclick #go\nvisible #out'
demo = """<input id=q type=search style="width:100px"><button id=go onclick="if(document.querySelector('#q').value==='Orange')setTimeout(()=>document.querySelector('#out').hidden=false,150)">Go</button><p hidden id=out>Results</p>"""
cases = [(s,'',0,flags) for s,flags in zip(samples,[[1,2],[],[4],[3],[0],[]])]
cases += [
    (demo,flow,3,[]),
    (demo.replace('Orange','Other'),flow,2,[5]),
    ('<input type=checkbox id=opt>','click #opt\nchecked #opt\nclick #opt\nunchecked #opt',4,[]),
    ('<input type=search><details><summary>Open</summary>Test</details>','',2,[]),
    ('<input type=checkbox onclick="return false">','',1,[7]),
    ('<input type=search oninput="this.value=String()">','',1,[6]),
    ('<button id=go disabled>Go</button>','click #go\nvisible #go',0,[5]),
    ('<form><button id=go>Go</button></form>','click #go\nvisible #go',0,[5]),
    ('<a id=go href="https://example.invalid/">Go</a>','click #go\nvisible #go',0,[5]),
    ('<input type=password id=p>','fill #p\nvisible #p',0,[5]),
    ('<button id=go onclick="throw new Error(1)">Go</button>','click #go\nvisible #go',2,[4]),
    ('<details><summary id=go>Open</summary><p id=out style="width:2000px">Wide</p></details>','click #go\nvisible #out',2,[1]),
]
source = """
import {fixture} from './src/preview.ts'
import {parseFlow} from './src/flow.ts'
const cases=JSON.parse(process.argv[1])
console.log(JSON.stringify([320,390,820,1440].map(w=>cases.map(([s,flow])=>fixture(s,w,parseFlow(flow))))))
"""
pages = json.loads(subprocess.check_output(['node','--input-type=module','-e',source,json.dumps(cases)]))
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
    for width, documents in zip((320,390,820,1440),pages):
        p = browser.new_page(viewport={'width':width,'height':844})
        p.set_default_timeout(4500)
        network = []
        p.on('request',lambda request:network.append(request.url))
        p.route('**/*',lambda route:route.abort())
        for html, (sample, _, count, expected) in zip(documents, cases):
            if sample == samples[0] and width >= 700:
                expected = []
            p.goto('about:blank')
            p.set_content(html)
            flags = json.loads(p.locator('#report').text_content())
            assert flags==dict(flags=expected,count=count),(width,sample,flags,expected)
        assert not network,network
        print(width,'PASS')
        p.close()
    browser.close()
