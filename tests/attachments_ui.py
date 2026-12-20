import os
from playwright.sync_api import sync_playwright
with sync_playwright() as pl:
 b=pl.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--no-sandbox'])
 for w in (320,390,820,1440):
  p=b.new_page(viewport={'width':w,'height':760})
  p.set_default_timeout(4000)
  errors,requests=[],[]
  p.on('pageerror',lambda e:errors.append(str(e)))
  def stream(r):
   requests.append(r.request.post_data_json)
   r.fulfill(content_type='application/x-ndjson',body='{"t":"Done"}\n{"done":true,"route":"local"}\n')
  p.route('**/api/stream',stream)
  p.route('**/api/document',lambda r:r.fulfill(json={'text':'table data'}))
  p.goto('http://127.0.0.1:4118')
  p.wait_for_selector('#task')
  p.fill('#task','Fix the login bug')
  p.evaluate("""()=>{const data=new DataTransfer();for(let name of ['one.js','two.csv','three.txt'])data.items.add(new File(['private file'],name));document.querySelector('#task').dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}))}""")
  assert p.get_attribute('#composer','data-route')=='ask' and not requests
  p.click('[aria-label="Remove three.txt"]')
  p.click('#send')
  p.wait_for_selector('#thread :text("Done")')
  body=requests[0]
  assert not body['cache'] and body['mode']=='ask' and not body['files'] and not body['focus']
  assert [a['text'] for a in body['attachments']]==['private file','table data']
  assert 'private file' not in p.evaluate('JSON.stringify(sessionStorage)')
  assert not p.inner_text('#attachments')
  p.click('[data-act=upload]')
  with p.expect_file_chooser() as chooser:p.click('[data-act=attach]')
  def sample(name):return dict(name=name,mimeType='text/plain',buffer=b'hello')
  chooser.value.set_files([sample('one.txt'),sample('two.md')])
  assert 'two.md' in p.inner_text('#attachments')
  p.set_input_files('#attachPicker',[sample('two.md')])
  assert 'Duplicate' in p.inner_text('#toast')
  p.set_input_files('#attachPicker',[sample(str(i)+'.txt') for i in range(4)])
  assert 'five' in p.inner_text('#toast')
  assert p.evaluate('document.body.scrollWidth<=window.innerWidth')
  assert not errors,errors
  print(w,'PASS')
  p.close()
 b.close()
