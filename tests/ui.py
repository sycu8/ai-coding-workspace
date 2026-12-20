import os
from playwright.sync_api import sync_playwright
with sync_playwright() as pl:
 b=pl.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None,args=['--no-sandbox'])
 for name,w,h in [('Desktop',1440,900),('Mobile',390,844),('Small',320,568),('Tablet',820,1000)]:
  p=b.new_page(viewport={'width':w,'height':h})
  p.set_default_timeout(3000)
  def command(action):
   p.click('#mobile [data-act=commands]' if w<760 else 'main [data-act=commands]')
   p.click('#commandList [data-act='+action+']')
  errors=[]
  p.on('pageerror',lambda e:errors.append(str(e)))
  p.goto('http://127.0.0.1:4118')
  p.wait_for_timeout(410)
  if w<=1040:p.click('#mobile [data-act=side]' if w<760 else 'main [data-act=side]')
  p.click('[data-act=center]')
  assert p.locator('#hub [data-section]').count()==9
  assert p.evaluate("document.querySelector('#popup').scrollWidth <= document.querySelector('#popup').clientWidth+1")
  finance={'stats':{'n':0,'priced':0,'spent':None},'models':[],'tasks':[],'savings':{'rates':{'grok':[2,6],'astra':[8,40]},'daily':[{'model':'glm','i':1000,'o':500,'n':1,'skipped':2,'spent':0.00026}],'monthly':[]}}
  finance['history']=[dict(repo='demo/repo',day='2026-12-18',n=1,priced=1,i=1000,o=500,total=0.003,workers=0.00026),dict(repo='demo/other',day='2026-12-17',n=1,priced=1,i=0,o=0,total=0.002,workers=0)]
  finance['cacheStats']=dict(today=42,rows=[dict(repo='demo/repo',date=42,exact=1,semantic=1,miss=2,grokTicks=10000000,grokHits=2,input=1234,output=10,unmetered=0,embeddings=5,unknownEmbeddings=0),dict(repo='demo/other',date=30,exact=0,semantic=0,miss=4,input=0,output=0,unmetered=0,embeddings=0,unknownEmbeddings=0)])
  p.route('**/api/finance',lambda r:r.fulfill(json=finance))
  p.click('[data-section=cost]')
  report=p.locator('.cacheReport')
  assert '25.0%' in report.inner_text() and '1,244 tokens reused' in report.inner_text()
  assert 'Grok 4.7' in report.inner_text() and 'Net savings $0.00099994' in report.inner_text()
  report.locator('select').last.select_option('1')
  assert '50.0%' in report.inner_text()
  report.locator('select').first.select_option('demo/other')
  assert 'No eligible' in report.inner_text()
  result=p.locator('.costResult')
  assert '$0.00474 saved · 94.8%' in result.inner_text() and '2 calls excluded' in result.inner_text()
  p.select_option('.hubCard:has(.costResult) .costControls label:last-child select','astra')
  assert '$0.02774 saved' in result.inner_text()
  assert '$0.00500' in p.inner_text('.trendChart') and '$0.02774' in p.inner_text('.trendChart')
  p.select_option('.hubCard:has(.trendChart) label:first-child select','demo/repo')
  p.select_option('.hubCard:has(.trendChart) label:last-child select','2026-12')
  assert '2026-12-18' in p.inner_text('.trendChart') and '2026-12-17' not in p.inner_text('.trendChart')
  assert p.evaluate("document.querySelector('#popup').scrollWidth <= document.querySelector('#popup').clientWidth+1")
  p.select_option('.hubCard:has(.costResult) .costControls label:first-child select','monthly')
  assert 'No priced text calls' in result.inner_text() and not result.locator('progress').count()
  p.click('#crumb button')
  finance['savings']['daily'][0]['spent']=0.006
  p.click('[data-section=cost]')
  assert '$0.00100 extra' in result.inner_text()
  p.click('#crumb button')
  p.click('[data-section=map]')
  assert 'Internal dependencies' in p.inner_text('#hub')
  p.click('#crumb button')
  p.click('[data-section=memory]')
  p.get_by_label('Enable cache for this tab').check()
  p.get_by_label('Reuse close paraphrases automatically').check()
  p.get_by_label('Compress context',exact=True).uncheck()
  assert p.evaluate("JSON.parse(sessionStorage.getItem('orange-code-v1')).semantic && !JSON.parse(sessionStorage.getItem('orange-code-v1')).compact")
  assert p.evaluate("JSON.parse(sessionStorage.getItem('orange-code-v1')).cache")
  p.click('#crumb button')
  p.click('[data-section=docs]')
  p.fill('#hub textarea','UI test')
  p.click('#hub button:has-text("Add to prompt")')
  if w<=1040 and p.locator('#shade').is_visible():p.click('#shade')
  assert 'UI test' in p.input_value('#task')
  p.fill('#task','')
  if name in ('Desktop','Small'):
   import tempfile,subprocess
   with tempfile.TemporaryDirectory() as temp:
    video=temp+'/sample.webm'
    subprocess.run(['ffmpeg','-loglevel','error','-f','lavfi','-i','testsrc2=size=240x320:rate=10:duration=3','-f','lavfi','-i','sine=frequency=440:duration=3','-c:v','libvpx','-threads','2','-c:a','libopus',video],check=True)
    seen=[]
    def inspect(r):
     assert 'multipart/form-data' in r.request.headers['content-type']
     seen.append(r.request.post_data_buffer)
     if len(seen)==2:
      r.fulfill(status=403,content_type='text/html',headers={'cf-mitigated':'challenge','cf-ray':'demo-ray'},body='Verify')
      return
     if len(seen)==3:
      assert b'public test query' in seen[2] and b'"autoWeb":true' in seen[2]
      r.fulfill(json=dict(answer='Combined [1]',web=dict(checkedAt='2026-12-19T07:29:00Z',summary='Briefing',sources=[dict(url='https://example.org/news',title='News')])))
      return
     r.fulfill(json={'answer':'Test media output','transcript':'Voice'})
    p.route('**/api/media',inspect)
    p.click('[data-act=upload]')
    p.click('[data-act=media]')
    p.select_option('#frames','4')
    p.set_input_files('#sourceFile',video)
    p.wait_for_selector('#sheet:visible',timeout=12000)
    assert '4 frames' in p.inner_text('#fileStatus') and not seen
    p.check('#audio')
    p.click('#inspect')
    p.wait_for_selector('#useResult:visible',timeout=6000)
    assert b'preview.jpg' in seen[0] and b'sample.wav' in seen[0]
    p.click('#useResult')
    assert 'Test media output' in p.input_value('#task')
    p.fill('#task','')
    assert not p.locator('#mode').count()
    p.click('[data-act=upload]')
    p.click('[data-act=media]')
    p.set_input_files('#sourceFile',{'name':'test.png','mimeType':'image/png','buffer':p.screenshot()})
    p.wait_for_selector('#sheet:visible')
    assert not p.is_visible('#speech')
    p.click('#inspect')
    p.wait_for_selector('#err a')
    assert 'demo-ray' in p.inner_text('#err') and 'Session expired' not in p.inner_text('#err')
    assert p.is_visible('#sheet') and p.is_enabled('#inspect')
    p.check('#webToggle')
    p.check('#studioAuto')
    p.fill('#webQuery','public test query')
    p.click('#inspect')
    p.wait_for_selector('#useResult:visible')
    assert len(seen)==3 and b'preview.jpg' in seen[2]
    assert p.locator('#webSources a').get_attribute('href')=='https://example.org/news'
    assert 'Combined' in p.inner_text('#report')
    p.keyboard.press('Escape')
  if name=='Desktop':
   p.route('**/api/apps',lambda r:r.fulfill(body='[]',content_type='application/json'))
   def inventory(r):
    assert r.request.headers['x-deploy-token']=='dummy'
    op=r.request.post_data_json['op']
    assert op in ('list','history')
    if op=='list' and not r.request.post_data_json.get('account'):
     r.fulfill(json=dict(accounts=[dict(id='a'*32,name='One'),dict(id='b'*32,name='Two')]))
     return
    assert r.request.post_data_json['account']=='a'*32
    r.fulfill(json=dict(items=[dict(name='sample',kind='worker')],errors=[]) if op=='list' else dict(active='a'*32,versions=[dict(id='b'*32,at='2026-12-14')]))
   p.route('**/api/fleet',inventory)
   command('apps')
   p.click('[data-act=fleet]')
   p.fill('#cloudKey','Bearer dummy')
   p.click('#inventory')
   p.select_option('#accountPick','a'*32)
   p.click('#cloudList .meter button')
   p.click('#cloudList button:has-text("bbbbbbbb")')
   assert p.locator('#cloudList .danger').is_disabled()
   p.fill('#cloudList input','ROLLBACK sample bbbbbbbb')
   assert p.locator('#cloudList .danger').is_enabled()
   p.keyboard.press('Escape')
   p.wait_for_function("!document.querySelector('#cloudKey').value")
  rows=[dict(id=str(i),repo='sycu8/'+repo,branch='main',private=0,archived=0,notes=repo) for i,repo in enumerate(['alpha','beta'],1)]
  p.route('**/api/agents',lambda r:r.fulfill(json=dict(ok=True,tasks=[])))
  p.route('**/api/projects',lambda r:r.fulfill(json=rows))
  watch=dict(heads=[dict(sha='a'*40,at=1700000000000,subject='Fix rounding on order totals',added=12,removed=3,paths=['src/calc.js'])],checked=1700000000000,policy=dict(version='',enabled=False,paths=[],test=''))
  p.route('**/api/project',lambda r:r.fulfill(json=dict(watch=watch,project=rows[int(r.request.post_data_json['id'])-1],events=[],progress=dict(total=8,done=6,active=1,failed=1))))
  p.route('**/api/github',lambda r:r.fulfill(json=dict(sha='a'*40,base='main',paths=['README.md']) if r.request.post_data_json['method']=='tree' else dict(text='project code')))
  p.route('**/api/stream',lambda r:r.fulfill(content_type='application/x-ndjson',body='{"t":"answer '+r.request.post_data_json['project']+'"}\n{"done":true,"route":"GPT"}\n'))
  def select(repo):
   if w<=1040:p.click('#mobile [data-act=side]' if w<760 else 'main [data-act=side]')
   p.click('button.repo')
   if name=='Desktop' and not rows[0].get('job'):
    p.wait_for_selector('.projectChoice')
    rows[0].update(job='running',stage='review',budget='save')
    p.wait_for_selector('.jobTags :text("Review")',timeout=6000)
    p.click('#activeFilter')
    assert p.locator('.projectChoice').count()==1 and 'Savings' in p.inner_text('.projectChoice')
    p.click('#activeFilter')
   p.fill('#projectSearch',repo)
   p.click('.projectChoice')
   p.wait_for_function("document.querySelector('#repo').textContent==='"+repo+"'")
  select('alpha')
  p.fill('#task','Read README.md')
  p.click('#send')
  p.wait_for_selector('#thread :text("answer 1")')
  p.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>window.copied=t}})")
  command('copyLatest')
  assert p.evaluate('window.copied')=='answer 1'
  command('rememberLatest')
  assert p.input_value('#memText')=='answer 1'
  p.keyboard.press('Escape')
  p.fill('#task','draft alpha')
  select('beta')
  assert not p.input_value('#task') and 'answer 1' not in p.inner_text('#thread')
  p.click('#context [data-act=memory]')
  assert "sycu8/beta" in p.inner_text("#brainView")
  assert p.locator('#brainView .brainGrid .brainCard').count()==4
  assert 'Fix rounding' in p.inner_text('.headWatch')
  assert p.get_attribute('.headWatch a','href')=='https://github.com/sycu8/beta/commit/'+'a'*40
  stats=[]
  def insights(r):
   d=r.request.post_data_json
   stats.append(d)
   assert d['project']=='2'
   rating=d.get('rating')
   r.fulfill(json=dict(calls=24,saved=1520,input=3400,clef=dict(calls=5,priced=5,usd=0.0035,tokens=15000),useful=int(rating=='useful'),rated=int(bool(rating)),automatic=[dict(id='example',text='Keep the test fixture small.',rating=rating)],version='m0',reused=4300,unknown=0))
  p.route('**/api/memory-stats',insights)
  p.click('#insightsViewBtn')
  p.wait_for_selector('#insightMetrics :text("Unrated")')
  assert '1,520' in p.inner_text('#insightMetrics') and '$0.003500' in p.inner_text('#insightMetrics')
  p.select_option('#period','30')
  p.wait_for_selector('#insightStatus:text("24 model")')
  p.click('#quality summary')
  p.click('#ratings button:has-text("Useful")')
  p.wait_for_selector('#insightMetrics :text("100% useful")')
  assert stats[-1]['days']==30 and stats[-1]['id']=='example'
  assert p.evaluate("document.querySelector('#popup').scrollWidth<=document.querySelector('#popup').clientWidth")
  def policy(r):
   d=r.request.post_data_json
   assert d['project']=='2' and d['repo']=='sycu8/beta'
   if d['enabled']:
    assert d['confirm']=='DRAFT ONLY' and d['test']=='node --test' and d['paths']==['src/calc.js']
   else:assert d['version']=='saved'
   r.fulfill(json=dict(enabled=d['enabled'],version='saved'))
  p.route('**/api/brain-settings',policy)
  p.click('#agentViewBtn')
  p.fill('#reviewPaths','src/calc.js')
  p.fill('#reviewTest','node --test')
  p.once('dialog',lambda d:d.accept())
  p.click('#enableReview')
  p.wait_for_selector('#agentMode:text("Draft only")')
  p.click('#stopReview')
  p.wait_for_selector('#agentMode:text("Off")')
  p.click('#brainViewBtn')
  p.click('[aria-label="Add Goal"]')
  assert p.input_value('#memKind')=='Goal'
  p.click('#memCancel')
  shared=dict(id='other',text='Validate every incoming document.',enabled=False,own=False)
  def guide(r):
   d=r.request.post_data_json
   assert d['project']=='2'
   if d['op']=='use':
    assert d['id']=='other' and d['version']=='g1'
    shared['enabled']=d['enabled']
   if d['op']=='share':
    assert d['reviewed'] and d['text']=='Check the queue retry limit.'
    return r.fulfill(json=dict(version='g2',items=[shared,dict(id='mine',text=d['text'],own=True)]))
   if d['op']=='revoke':
    assert d['id']=='mine' and d['version']=='g2'
   return r.fulfill(json=dict(version='g1',items=[shared]))
  p.route('**/api/global-memory',guide)
  p.click('#globalViewBtn')
  p.click('#guideList button:has-text("Use in this project")')
  p.wait_for_selector('#guideStatus:text("1 / 8")')
  p.click('#guideList button:has-text("Disable")')
  p.wait_for_selector('#guideStatus:text("0 / 8")')
  p.click('#guideForm summary')
  p.fill('#guideText','Check the queue retry limit.')
  p.once('dialog',lambda d:d.accept())
  p.click('#guideShare')
  p.once('dialog',lambda d:d.accept())
  p.click('#guideList button:has-text("Revoke")')
  p.wait_for_selector('#guideList button:has-text("Revoke")',state='detached')
  assert p.evaluate("document.querySelector('#popup').scrollWidth<=document.querySelector('#popup').clientWidth")
  p.click("#localViewBtn")
  p.click('#conventions summary')
  assert p.input_value('#notes')=='beta'
  def store_memory(r):
   d=r.request.post_data_json
   if d['op']=='restore':
    assert d['version']=='v1' and d['target']=='original' and d['project']=='2'
    return r.fulfill(json=dict(version='v2',entries=[]))
   assert d['project']=='2' and d['pinned'] and d['version']==''
   r.fulfill(json=dict(version='v1',entries=[dict(d,id='1',created=1234)]))
  p.route('**/api/knowledge',store_memory)
  p.click('#memForm summary')
  p.fill('#memText','Store decisions in D1')
  p.click('#memSave')
  p.wait_for_selector('#memList summary:has-text("Saved")')
  p.click('#memList summary')
  p.click('#memList button:has-text("Prepare shared note")')
  assert p.input_value('#guideText')=='Store decisions in D1'
  p.click('#brainViewBtn')
  assert 'Store decisions in D1' in p.inner_text('#brainView')
  assert p.evaluate("document.querySelector('#popup').scrollWidth<=document.querySelector('#popup').clientWidth")
  p.click('#localViewBtn')
  p.route('**/api/memory-timeline',lambda r:r.fulfill(json=dict(entries=[]) if 'target' in r.request.post_data_json else [dict(version='original',action='Starting point',count=0,created=0)]))
  p.click('#memTimeline > summary')
  p.click('#memVersions summary')
  p.wait_for_selector('#memVersions :text("Empty memory")')
  p.once('dialog',lambda d:d.accept())
  p.click('#memVersions button')
  p.wait_for_selector('#memStatus:text("Memory restored")')
  assert p.inner_text('#memCount')=='0 / 40' and not p.locator('#memList summary').count()
  p.keyboard.press('Escape')
  select('alpha')
  assert p.input_value('#task')=='draft alpha' and 'answer 1' in p.inner_text('#thread')
  p.keyboard.press('Control+Shift+P')
  p.fill('#findCommand','readme')
  assert p.inner_text('#commandList').strip()=='README.md'
  p.press('#findCommand','Enter')
  p.wait_for_selector('#editor:visible')
  if w<760:p.click('#mobile [data-act=chat]')
  p.route('**/api/overview',lambda r:r.fulfill(json={'rows':[dict(rows[0],usd=1,spent=0.1,i=100,o=21,n=1,priced=1,first=130,elapsed=600,job='done')]}))
  budgets=[]
  def budget(r):
   budgets.append(r.request.post_data_json)
   r.fulfill(json={'ok':True})
  p.route('**/api/budget',budget)
  command('usage')
  p.click('#popup [data-act=board]')
  p.fill('.monthly input','2.5')
  p.click('.monthly button')
  p.wait_for_function("document.querySelector('.monthly progress').max===2.5")
  assert budgets==[dict(id='1',usd=2.5)]
  p.keyboard.press('Escape')
  jobs=[]
  def run(r):
   jobs.append(r.request.post_data_json['project'])
   r.fulfill(json={'id':jobs[-1]})
  def job(r):
   i=r.request.post_data_json['id']
   r.fulfill(json=dict(state='running') if len(jobs)<2 else dict(state='done',result=dict(summary='work '+i,updated={},model='gemma',contextChars=5)))
  p.route('**/api/run',run)
  p.route('**/api/job',job)
  p.route('**/api/intent',lambda r:r.fulfill(json=dict(mode='edit')))
  p.fill('#task','Fix README.md')
  p.click('#send')
  p.wait_for_function("!!JSON.parse(sessionStorage.getItem('orange-code-v1')).job")
  select('beta')
  p.fill('#task','edit README.md')
  assert p.get_attribute('#composer','data-route')=='edit'
  # Editing alone does not authorize a PR.
  p.click('#send')
  assert not p.locator('#localEdit').is_visible()
  p.wait_for_selector('#thread :text("work 2")')
  select('alpha')
  p.wait_for_selector('#thread :text("work 1")')
  assert jobs==['1','2'] and 'work 2' not in p.inner_text('#thread')
  p.evaluate('sessionStorage.clear()')
  p.reload()
  p.wait_for_timeout(410)
  command('keys')
  p.wait_for_selector("#popup[open] #key-astra")
  assert p.locator('#popup input[type=password]').count()==2
  p.fill('#key-astra','sk-example')
  p.keyboard.press('Escape')
  p.wait_for_function("!document.querySelector('#popup').open && !document.querySelector('#key-astra').value")
  assert not p.input_value('#key-astra')
  p.route('**/api/metrics',lambda r:r.fulfill(json={'models':[{'model':'gemma','n':1,'i':32,'o':12,'cost':0.000007,'speed':12,'elapsed':1050,'first':50,'priced':1}],'recent':[]}))
  command('usage')
  p.wait_for_selector('.meter')
  assert '12 tok/s' in p.inner_text('#meters')
  p.route('**/api/compare',lambda r:r.fulfill(json={'prompt':'same','run':{'rows':[{'model':'GPT','complete':True,'first':100,'speed':30,'elapsed':250,'cost':0.003},{'model':'Grok','error':'http','status':403}]}}))
  p.click('[data-act=compare]')
  p.wait_for_selector('#pair .meter')
  assert '30 token/s' in p.inner_text('#pair') and '403' in p.inner_text('#pair')
  p.click('#popup [data-act=close]')
  p.route('**/api/build',lambda r:r.fulfill(json={'html':'<h1>Demo</h1>','exit':0}))
  command('toolsPanel')
  p.click('[data-act=bundle]')
  assert p.frame_locator('#built').locator('h1').inner_text()=='Demo'
  p.click('[data-act=review]')
  p.fill('#slug','demo')
  p.select_option('#visibility','public')
  assert 'PUBLIC demo.orangecloud.vn' in p.inner_text('#phrase')
  p.select_option('#visibility','private')
  p.route('**/api/design',lambda r:r.fulfill(json={'tables':{'notes':{'title':'text'}},'ddl':'CREATE TABLE app_notes'}))
  p.click('#popup details:first-of-type summary')
  p.fill('#brief','notes')
  p.click('[data-act=design]')
  p.wait_for_function("document.querySelector('#schemaOut').textContent.includes('/api/data/notes')")
  p.click('#popup details:first-of-type summary')
  assert p.inner_text('#siteHost')=='demo.orangecloud.vn'
  assert p.locator('#services input:checked').count()==4
  p.uncheck('#services input[value="files"]')
  assert p.locator('#services input:checked').count()==3
  p.click('[data-act=publishSite]')
  p.wait_for_function("document.querySelector('#err').textContent.includes('DEPLOY demo.orangecloud.vn')")
  p.route('**/api/publish',lambda r:r.fulfill(json={'url':'https://example.invalid'}))
  p.fill('#confirmSite','DEPLOY demo.orangecloud.vn')
  p.fill('#deployToken','mock')
  p.click('[data-act=publishSite]')
  p.wait_for_selector('#popup a[href="https://example.invalid"]')
  p.click('#popup [data-act=close]')
  p.screenshot(path='/tmp/Orange-Code-'+name+'.png')
  assert p.locator('#tree button').count()==4
  if w<760:
   p.click('#mobile [data-tab=preview]')
   p.wait_for_timeout(380)
   p.screenshot(path='/tmp/Orange-Code-Preview-'+name+'.png')
  assert p.evaluate('document.body.scrollWidth<=window.innerWidth')
  iframe=p.frame_locator('iframe')
  iframe.locator('#next').click()
  assert 'Sunrise' in iframe.locator('h1').inner_text()
  if w<=1040:p.click('#mobile [data-act=side]' if w<760 else 'main [data-act=side]')
  p.click('#tree button:first-child')
  editor=p.locator('#editor')
  editor.fill(editor.input_value().replace('Among','Hello'))
  command('changes') if w<760 else p.click('.tabs [data-tab=diff]')
  assert 'Hello' in p.locator('#panel').inner_text()
  p.click('#mobile [data-tab=preview]' if w<760 else '.tabs [data-tab=preview]')
  assert 'Hello' in iframe.locator('h1').inner_text()
  command('mobileterm') if w<760 else p.click('#shell [data-act=term]')
  p.fill('#cmd','help')
  p.press('#cmd','Enter')
  assert 'Debian' in p.locator('#out').inner_text()
  if w<760:p.click('#mobile [data-act=chat]')
  p.click('[data-tip="1"]')
  assert p.get_attribute('#composer','data-route')=='edit'
  p.reload()
  assert p.locator('#count').inner_text()=='1'
  if w<=1040:p.click('#mobile [data-act=side]' if w<760 else 'main [data-act=side]')
  p.click('[data-act=logout]')
  p.click('#popup [data-act=close]')
  p.route('**/cdn-cgi/access/logout',lambda r:r.fulfill(content_type='text/html',body='<p>Signed out</p>'))
  p.click('[data-act=logout]')
  p.click('[data-act=confirmLogout]')
  p.wait_for_url('**/cdn-cgi/access/logout')
  assert not p.evaluate("sessionStorage.getItem('orange-code-v1')")
  assert not errors,errors
  print(name,'PASS')
  p.close()
 b.close()
