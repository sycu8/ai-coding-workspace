"""Check live DOM discovery and generated recipes without external services."""
import json
import os
import subprocess
from playwright.sync_api import sync_playwright

menu = """<button aria-expanded=false aria-controls=panel onclick="const p=document.getElementById('panel');p.hidden=!p.hidden;this.setAttribute('aria-expanded',String(!p.hidden))">Menu</button><section id=panel hidden>Contents</section>"""
tab = """<button role=tab aria-selected=false aria-controls=info onclick="this.setAttribute('aria-selected','true');document.getElementById('info').hidden=false">Tab</button><p id=info hidden>Test</p>"""
cases = [
    (menu, 'panel', 4, []),
    (menu.replace('p.hidden=!p.hidden;', ''), 'panel', 1, [5]),
    (tab, 'tab', 2, []),
    ('<input type=checkbox disabled><input type=checkbox>', 'checkbox', 4, []),
    ('<details><summary>Show</summary>Demo</details>', 'details', 4, []),
    ("""<body><script>document.body.append(Object.assign(document.createElement('input'),{type:'search'}))</script>""", 'search', 2, []),
]
source = """
import {fixture} from './src/preview.ts'
import {inventory,composeScenario} from './src/scenarios.ts'
const [html,key,raw]=JSON.parse(process.argv[1])
if (!raw) console.log(JSON.stringify(fixture(html,390,[],true)))
else {
 const plan=composeScenario(inventory(raw),{scenario:key},'')
 console.log(JSON.stringify([320,390,820,1440].map(w=>fixture(html,w,plan.steps))))
}
"""
def make(html, key='', raw=None):
    return json.loads(subprocess.check_output(['node','--input-type=module','-e',source,json.dumps([html,key,raw])]))

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
    p = browser.new_page()
    network = []
    p.on('request',lambda r:network.append(r.url))
    p.route('**/*',lambda r:r.abort())
    def report(doc,width=390):
        p.goto('about:blank')
        p.set_viewport_size({'width':width,'height':844})
        p.set_content(doc)
        return json.loads(p.locator('#report').text_content(timeout=5000))

    assert report(make('<form><input type=search><input type=checkbox></form><input type=password><a href="/">Link</a>')) == [-1]*5
    for html, key, count, flags in cases:
        raw = report(make(html))
        assert len(raw)==5 and all(isinstance(i,int) for i in raw)
        if key=='checkbox':
            assert raw[0]==1
        for width, doc in zip((320,390,820,1440),make(html,key,raw)):
            value=report(doc,width)
            assert value==dict(count=count,flags=flags),(key,width,value)
        print(key, 'PASS')
    mobile = menu+'<style>@media(min-width:800px){button{display:none}}</style>'
    docs=make(mobile,'panel',report(make(mobile)))
    assert report(docs[1])==dict(count=4,flags=[])
    assert report(docs[3],1440)==dict(count=0,flags=[0],fallback=True)
    assert not network,network
    print('Responsive fallback PASS')
    browser.close()
