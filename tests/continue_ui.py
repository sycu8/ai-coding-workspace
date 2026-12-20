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
  page.on('pageerror',lambda e:errors.append(str(e)))
  def api(r):
   path=r.request.url.split('/')[-1]
   data=r.request.post_data_json if r.request.method=='POST' else {}
   if path=='agents':return r.fulfill(json=dict(ok=True,tasks=[]))
   if path=='status':return r.fulfill(json=dict(local=True,github=True,user='example',models=['workers']))
   if path=='stream':asks.append(data)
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
  page.fill('#task',goal)
  page.click('#send')
  assert page.is_checked('#draftAuto')
  page.click('#draftSubmit')
  assert 'test command' in page.inner_text('#draftError') and not runs
  page.click('#localEdit')
  page.wait_for_selector('#thread :text("Pass 1")')
  assert not runs[0]['publish'] and not runs[0]['test'] and runs[0]['files']['app.tsx']=='original'
  assert 'Draft PR' in page.inner_text('#context')
  page.click('#context [data-act=continueAgent]')
  page.wait_for_selector('#thread :text("Pass 2")')
  page.fill('#task','Tiếp tục')
  assert page.inner_text('#mode')=='Agent'
  page.click('#send')
  page.wait_for_selector('#thread :text("Pass 3")')
  for i in (1,2):
   assert runs[i]['mode']=='edit' and runs[i]['resumeGoal']==goal and 'Pass '+str(i) in runs[i]['history']
   assert runs[i]['files']['app.tsx']=='change '+str(i) and not runs[i]['publish']
  assert not asks and not prs
  page.click('#context [data-act=pr]')
  page.fill('#draftTest','false')
  page.click('#draftSubmit')
  page.wait_for_selector('#draftError:text("Tests failed")')
  assert not prs
  page.fill('#draftTest','test -s app.tsx')
  page.click('#draftSubmit')
  page.wait_for_selector('#popup a[href$="/pull/42"]')
  assert len(prs)==1 and prs[0]['changes']=={'app.tsx':'change 3'}
  page.reload()
  page.wait_for_timeout(300)
  page.fill('#task',goal)
  page.click('#send')
  page.fill('#draftTest','test -s app.tsx')
  page.click('#draftSubmit')
  page.wait_for_selector('#thread :text("Pass 4")')
  assert runs[-1]['publish']==dict(repo='org/example',sha='a'*40,base='main')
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
  second.route('**/api/agents',lambda r:r.fulfill(json=dict(settings=dict(autoPR=True,test='npm test'),tasks=[dict(id='cloud-run',state='done',created=1000,goal=goal)])))
  second.route('**/api/resume',lambda r:r.fulfill(json=dict(parentId='cloud-run',model='workers',goal=goal,summary='Mobile patch ready',updated={'app.tsx':'from mobile'},test=0)))
  second.goto('http://127.0.0.1:4118')
  second.click('#context [data-act=agents]')
  second.once('dialog',lambda d:d.accept())
  second.click('#remoteTasks button')
  second.wait_for_selector('#thread :text("Mobile patch ready")')
  assert len(runs)==5
  second.fill('#task','Improve the mobile menu too')
  second.once('dialog',lambda d:d.accept())
  second.click('#context [data-act=continueAgent]')
  second.wait_for_selector('#thread :text("Pass 6")')
  assert runs[-1]['parentId']=='cloud-run' and runs[-1]['test']=='npm test' and runs[-1]['publish']
  assert 'Improve the mobile menu too' in runs[-1]['task'] and runs[-1]['files']['app.tsx']=='from mobile'
  second.close()
  print(width,'PASS')
 b.close()
