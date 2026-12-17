"""Run with dev server, CHROMIUM and BASELINE_HTML from the previous build."""
import os,statistics
from playwright.sync_api import sync_playwright
with sync_playwright() as pl:
 b=pl.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--no-sandbox'])
 for old in (True,False):
  p=b.new_page()
  if old:p.route('**/baseline',lambda r:r.fulfill(path=os.environ['BASELINE_HTML'],content_type='text/html'))
  p.add_init_script(r"""
  let start
  const orig=window.fetch
  window.fetch=async(url,o)=>{
    const json=x=>Response.json(x)
    if(url==='/api/run'){start=performance.now();return json({id:'mock'})}
    if(url==='/api/job')return json(performance.now()-start<200?{state:'running'}:{state:'done',result:{summary:'First Last',model:'gemma',updated:{}}})
    if(url==='/api/stream')return new Response(new ReadableStream({start(c){
      const put=o=>c.enqueue(new TextEncoder().encode(JSON.stringify(o)+'\n'))
      setTimeout(()=>put({t:'First'}),40)
      setTimeout(()=>{put({t:' Last'});put({done:true,model:'gemma'});c.close()},200)
    }}),{headers:{'Content-Type':'application/x-ndjson'}})
    return orig(url,o)
  }""")
  times=[]
  for i in range(5):
   p.goto('http://127.0.0.1:4118/'+('baseline' if old else ''))
   p.wait_for_selector('#tree button')
   p.fill('#task','hello')
   times.append(p.evaluate("""()=>new Promise((resolve,reject)=>{
     let t=performance.now(),first,box=document.querySelector('#thread')
     let watch=new MutationObserver(()=>{
       if(box.innerText.includes('First'))first??=performance.now()-t
       if(box.innerText.includes('Last')){watch.disconnect();resolve([first,performance.now()-t])}
     })
     watch.observe(box,{childList:true,subtree:true,characterData:true})
     document.querySelector('#send').click()
     setTimeout(()=>reject(box.innerText.slice(-120)),4500)
   })"""))
   p.evaluate('sessionStorage.clear()')
  print('old' if old else 'new',list(map(statistics.median,zip(*times))))
  p.close()
 b.close()
