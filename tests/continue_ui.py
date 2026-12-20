"""Offline regression for first edits, follow-ups, recovery and passing-test-only drafts."""
import os,json
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--no-sandbox'])
 for width in (320,390,820,1440):
  page=b.new_page(viewport={'width':width,'height':820})
  page.set_default_timeout(4500)
  key='orange-code-v1'
  goal='Sửa lại UI/UX\nKiểm tra dữ liệu và cập nhật.'
  initial=dict(project='8',name='example',repo='org/example',sha='a'*40,base='main',paths=['app.tsx'],files={},baseFiles={},threads=[[]],current=0,focus='',test='')
  page.add_init_script("sessionStorage.setItem('orange-code-v1',sessionStorage.getItem('fixture')||"+json.dumps(json.dumps(initial))+")")
  runs,prs,errors,asks=[],[],[],[]
  settings=[]
  page.on('pageerror',lambda e:errors.append(str(e)))
  def api(r):
   path=r.request.url.split('/')[-1]
   data=r.request.post_data_json if r.request.method=='POST' else {}
   if path=='intent':return r.fulfill(json=dict(mode='edit'))
   if path=='agents':
    if 'settings' in data: settings.append(data['settings'])
    return r.fulfill(json=dict(ok=True,tasks=[]))
   if path=='status':return r.fulfill(json=dict(local=True,github=True,user='example',models=['auto','workers','grok','astra']))
   if path=='stream':
    asks.append(data)
    return r.fulfill(content_type='application/x-ndjson',body=json.dumps(dict(t='Review Badge.tsx and Forecast.tsx'))+'\n'+json.dumps(dict(done=True,model='glm',sources=[dict(path=p,chars=len(data['files'][p])) for p in data['sourcePaths']]))+'\n')
   if path=='github':
    if data['method']=='file':return r.fulfill(json={'text':'original'})
    if data['method']=='pr':
     prs.append(data)
     return r.fulfill(json={'url':'https://github.com/org/example/pull/42'})
   if path=='run':
    runs.append(data)
    return r.fulfill(json={'id':str(len(runs))})
   if path=='job':
    return r.fulfill(json={'state':'done','result':dict(summary='Pass '+data['id'],route='Code',model='glm',contextChars=3,updated={'app.tsx':'change '+data['id']},approved=True)})
   if path=='terminal':return r.fulfill(json={'exit':0 if data['cmd']=='test -s app.tsx' else 1,'stdout':'check'})
   if path=='resume':return r.fulfill(json=dict(goal=goal,summary='Earlier patch',updated={'app.tsx':'saved'}))
   r.fulfill(status=404,json={'error':'not available'})
  page.route('**/api/**',api)
  page.goto('http://127.0.0.1:4118')
  page.wait_for_selector('#context [data-act=pr]')
  page.wait_for_timeout(150)
  assert page.inner_text('#model')=='Auto' and not page.locator('#composer select').count()
  page.click('#model')
  page.click('#manualRouting summary')
  page.select_option('#modelOverride','workers')
  assert page.inner_text('#model')=='Workers AI'
  page.click('#model')
  page.click('#resetModel')
  page.fill('#task',goal)
  assert page.inner_text('#model')=='Auto'
  page.click('#send')
  assert not page.locator('#localEdit').is_visible()
  page.wait_for_selector('#thread :text("Pass 1")')
  assert runs[0]['model']=='auto' and not runs[0]['publish'] and not runs[0]['test'] and runs[0]['files']['app.tsx']=='original'
  assert 'Draft PR' in page.inner_text('#context')
  page.click('#context [data-act=continueAgent]')
  page.wait_for_selector('#thread :text("Pass 2")')
  page.fill('#task','Tiếp tục')
  assert page.get_attribute('#composer','data-route')=='edit'
  page.click('#send')
  page.wait_for_selector('#thread :text("Pass 3")')
  for i in (1,2):
   assert runs[i]['mode']=='edit' and runs[i]['resumeGoal']==goal and 'Pass '+str(i) in runs[i]['history']
   assert runs[i]['files']['app.tsx']=='change '+str(i) and not runs[i]['publish']
  assert not asks and not prs
  page.click('#context [data-act=pr]')
  page.click('#flowSettings summary')
  flow='click #show\nvisible #panel'
  page.fill('#draftFlow',flow)
  assert page.locator('#flowSettings').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
  page.fill('#draftTest','false')
  page.click('#draftSubmit')
  page.wait_for_selector('#draftError:text("Tests failed")')
  assert settings[-1]['flow']==flow
  assert not prs
  page.fill('#draftTest','test -s app.tsx')
  page.click('#draftSubmit')
  page.wait_for_selector('#popup a[href$="/pull/42"]')
  assert len(prs)==1 and prs[0]['changes']=={'app.tsx':'change 3'}
  page.reload()
  page.wait_for_timeout(300)
  page.fill('#task',goal)
  page.click('#model')
  page.click('#manualRouting summary')
  page.select_option('#modelOverride','pair')
  page.click('#send')
  assert page.is_checked('#draftAuto')
  page.click('#draftSubmit')
  assert 'test command' in page.inner_text('#draftError') and len(runs)==3
  page.fill('#draftTest','test -s app.tsx')
  page.click('#draftSubmit')
  page.wait_for_selector('#thread :text("Pass 4")')
  assert runs[-1]['model']=='pair' and runs[-1]['publish']==dict(repo='org/example',sha='a'*40,base='main')
  previous=dict(initial,threads=[[dict(user=True,text=goal),dict(text='saved edit',meta='Plan auto · Code grok · Review'),dict(user=True,text='Continue'),dict(text='old ask')]])
  page.add_init_script("localStorage.setItem('orange-last-job-8','old')")
  # Load the old session without overwriting it on document navigation.
  page.evaluate("s=>sessionStorage.setItem('fixture',JSON.stringify(s))",previous)
  page.once('dialog',lambda d:d.accept())
  page.reload()
  page.wait_for_timeout(300)
  page.click('#context [data-act=continueAgent]')
  page.wait_for_selector('#thread :text("Pass 5")')
  assert runs[-1]['files']=={'app.tsx':'saved'} and not asks and not errors,errors
  page.close()
  # Independent device without sessionStorage or localStorage from the first context.
  second=b.new_page(viewport={'width':width,'height':820})
  second.set_default_timeout(6000)
  second.add_init_script("sessionStorage.setItem('orange-code-v1',"+json.dumps(json.dumps(initial))+")")
  second.route('**/api/**',api)
  second.route('**/api/agents',lambda r:r.fulfill(json=dict(settings=dict(autoPR=True,test='npm test',flow=settings[0]['flow']),tasks=[dict(id='cloud-run',state='done',created=1000,goal=goal)])))
  second.route('**/api/resume',lambda r:r.fulfill(json=dict(parentId='cloud-run',model='workers',goal=goal,summary='Mobile patch ready',updated={'app.tsx':'from mobile'},test=0)))
  second.goto('http://127.0.0.1:4118')
  second.click('#context [data-act=agents]')
  second.once('dialog',lambda d:d.accept())
  second.click('#remoteTasks button')
  second.wait_for_selector('#thread :text("Mobile patch ready")')
  assert len(runs)==5
  second.click('#context [data-act=pr]')
  assert second.input_value('#draftFlow')==flow and second.is_visible('#draftFlow')
  second.keyboard.press('Escape')
  second.fill('#task','Improve the mobile menu too')
  second.once('dialog',lambda d:d.accept())
  second.click('#context [data-act=continueAgent]')
  second.wait_for_selector('#thread :text("Pass 6")')
  assert runs[-1]['model']=='auto' and runs[-1]['parentId']=='cloud-run' and runs[-1]['test']=='npm test' and runs[-1]['publish']
  assert 'Improve the mobile menu too' in runs[-1]['task'] and runs[-1]['files']['app.tsx']=='from mobile'
  second.close()
  # Replay a pre-upgrade Ask conversation. A yes alone must never start a job.
  third=b.new_page(viewport={'width':width,'height':820})
  third.set_default_timeout(6000)
  history=[dict(user=True,text=goal),dict(text='Inspect Badge.tsx and Forecast.tsx'+' '*3500),dict(user=True,text='ok tạo agent để thực hiện đi\npull repo để làm tiếp'),dict(text='Confirm?')]
  fixture=dict(initial,threads=[history],paths=['app.tsx','src/Badge.tsx','src/Forecast.tsx'],cache=True,recentEdit=dict(sha=initial['sha'],project='8',goal='unrelated earlier edit'))
  third.add_init_script("sessionStorage.setItem('orange-code-v1',"+json.dumps(json.dumps(fixture))+")")
  third.route('**/api/**',api)
  third.goto('http://127.0.0.1:4118')
  third.wait_for_selector('#context [data-act=pr]')
  third.fill('#task','yes')
  assert third.get_attribute('#composer','data-route')=='ask'
  third.click('#send')
  third.wait_for_selector('#thread details summary:has-text("2 source files sent")')
  assert 'Read-only' in third.inner_text('#thread') and not asks[-1]['cache']
  assert asks[-1]['model']=='auto' and goal in asks[-1]['history'] and len(runs)==6 and len(prs)==1
  assert set(asks[-1]['files'])=={'src/Badge.tsx','src/Forecast.tsx'}
  third.fill('#task','ok continue')
  assert third.get_attribute('#composer','data-route')=='edit'
  third.click('#send')
  third.wait_for_selector('#localEdit')
  assert goal.splitlines()[0] in third.inner_text('#popup') and len(runs)==6
  third.click('#localEdit')
  third.wait_for_selector('#thread :text("Pass 7")')
  assert runs[-1]['task']==goal and not runs[-1]['publish'] and len(prs)==1
  assert 'src/Forecast.tsx' in runs[-1]['sourcePaths']
  assert 'workspace files changed' in third.inner_text('#thread')
  third.close()
  print(width,'PASS')
 b.close()
