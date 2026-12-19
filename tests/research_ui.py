import os,subprocess
from playwright.sync_api import sync_playwright

with sync_playwright() as pl:
 b=pl.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None,args=['--no-sandbox'])
 for width in [320,390,820,1440]:
  p=b.new_page(viewport={'width':width,'height':820})
  p.set_default_timeout(4000)
  errors=[]
  p.on('pageerror',lambda error:errors.append(str(error)))
  p.goto('http://127.0.0.1:4118')
  p.wait_for_timeout(400)
  requests=[]
  def analyze(r):
   requests.append(r.request.post_data_json)
   r.fulfill(json=dict(reason='Test coverage',answer='Verified test report [1]',created='2026-12-19T10:00:00Z',sources=[dict(url='https://example.org/report',title='Evidence')],findings=[dict(role='Primary evidence',summary='Test fact',references=[1],checkedAt='2026-12-19')]))
  p.route('**/api/research',analyze)
  p.route('**/api/document',lambda r:r.fulfill(json=dict(text='Read '+r.request.headers['x-document'],truncated=False)))
  p.click('[data-act=autoWeb]')
  assert p.get_attribute('#deepLookup','aria-pressed')=='false'
  p.fill('#topic','news')
  p.click('#runResearch')
  p.wait_for_selector('#printReport:visible')
  assert requests[-1]['mode']=='auto'
  p.keyboard.press('Escape')
  p.click('[data-act=deepResearch]')
  assert p.get_attribute('#deepLookup','aria-pressed')=='true'
  assert len(requests)==1
  p.click('#runResearch')
  assert len(requests)==1
  p.fill('#topic','Public topic')
  p.fill('#question','Question')
  p.set_input_files('#researchFiles',[dict(name='test.'+ext,mimeType='application/octet-stream',buffer=b'test') for ext in ['pdf','docx','xlsx','csv']])
  p.click('#runResearch')
  p.wait_for_selector('#printReport:visible')
  assert requests[-1]['mode']=='deep'
  assert [d['text'] for d in requests[-1]['documents']]==['Read pdf','Read docx','Read xlsx','Read csv']
  assert p.evaluate("document.querySelector('#popup').scrollWidth<=document.querySelector('#popup').clientWidth+1")
  p.evaluate('window.print=()=>{}')
  p.click('#printReport')
  if width==1440:
   text=subprocess.run(['pdftotext','-','-'],input=p.pdf(format='A4'),capture_output=True,check=True).stdout.decode()
   assert 'Verified test report' in text and 'example.org/report' in text and 'Run Deep Research' not in text,text[:300]
  p.evaluate("window.dispatchEvent(new Event('afterprint'))")
  assert not p.locator('#printResearch').count()
  assert not errors,errors
  print(width,'PASS')
  p.close()
 b.close()
