"""Mock the server boundary, including an accepted request whose response is lost."""
import json
import os
from playwright.sync_api import sync_playwright

origin = 'http://127.0.0.1:4118'
storage = 'orange-code-v1'
marker = 'orange-checkpoint-8'
files = {'page.ts': 'original'}
goal = 'Fix page.ts'
fixture = dict(project='8', repo='org/example', sha='a'*40, base='main', name='example',
               files=files, baseFiles=files, paths=['page.ts'], focus='page.ts',
               threads=[[]], current=0, test='', autoPR=False)
timeline = [dict(label='Editing', at=1800000000000)]
delta = {'page.ts': 'fixed'}


def scenario(browser, width):
    context = browser.new_context(viewport={'width': width, 'height': 820})
    runs, writes, errors = [], [], []
    mode = 'offline'
    polls = 0

    def api(route):
        nonlocal polls
        path = route.request.url.split('/')[-1]
        body = route.request.post_data_json if route.request.method == 'POST' else {}
        if path == 'status':
            return route.fulfill(json=dict(user='Demo', github=True, local=True, models=['auto']))
        if path == 'intent':
            return route.fulfill(json=dict(mode='edit'))
        if path == 'run':
            runs.append(body['checkpointId'])
            if mode == 'lost':
                return route.abort('connectionreset')
            return route.fulfill(json=dict(id=runs[-1]))
        if path == 'job-events':
            return route.fulfill(status=503, json={})
        if path == 'agents':
            if 'checkpointId' in body:
                assert body['checkpointId'] == runs[-1]
            tasks = []
            if runs:
                tasks = [dict(id=runs[-1], goal=goal, created=1800000000000,
                              state='running' if mode == 'running' else 'done')]
            return route.fulfill(json=dict(tasks=tasks))
        if path == 'job':
            assert body['id'] == runs[-1]
            if body.get('cancel'):
                writes.append('cancel')
            polls += 1
            if mode == 'offline':
                return route.abort('internetdisconnected')
            if mode == 'running':
                return route.fulfill(json=dict(state='running',result=dict(stage='Editing',timeline=timeline)))
            return route.fulfill(json=dict(state='done',result=dict(updated=delta,baseSha=fixture['sha'],
                repo=fixture['repo'],timeline=timeline,summary='Recovered changes',model='glm',contextChars=10)))
        if path == 'resume':
            assert body['id'] == runs[-1] and body['sha'] == fixture['sha']
            return route.fulfill(json=dict(parentId=runs[-1],updated=delta,goal=goal,
                timeline=timeline,model='glm',summary='Restored from server'))
        if path in ('github','terminal'):
            writes.append(path)
        route.fulfill(status=404,json={'error':'Unexpected request'})

    def new_tab(dirty=False, device=context):
        page = device.new_page()
        page.set_default_timeout(7000)
        initial = dict(fixture, files={'page.ts':'local change'}) if dirty else fixture
        page.add_init_script("if (!sessionStorage.getItem('orange-code-v1')) sessionStorage.setItem('orange-code-v1',"+json.dumps(json.dumps(initial))+")")
        page.route('**/api/**', api)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(origin)
        page.wait_for_selector('#context [data-act=agents]')
        return page

    def start(page):
        page.fill('#task', goal)
        page.click('#send')

    def saved(page):
        return page.evaluate("key=>JSON.parse(sessionStorage.getItem(key))", storage)

    # Read failures must preserve the job ID. Reconnect before the timer expires.
    p = new_tab()
    start(p)
    p.wait_for_selector('#liveSteps :text("Reconnecting")')
    assert saved(p)['job']['id'] == runs[0]
    mode = 'done'
    p.evaluate("window.dispatchEvent(new Event('online'))")
    p.wait_for_selector('#thread :text("Recovered changes")',state='attached')
    assert saved(p)['files'] == delta and not saved(p)['job'] and len(runs) == 1
    p.close()

    # Recover the server-generated context when /run was accepted but never acknowledged.
    mode = 'lost'
    p = new_tab()
    p.once('dialog',lambda d:d.accept())
    start(p)
    p.wait_for_selector('#thread :text("Restored from server")',state='attached')
    assert saved(p)['files'] == delta and len(runs) == 2
    p.close()

    # Reload, close the tab completely, follow from a new session, then detach without cancelling.
    mode = 'running'
    p = new_tab()
    start(p)
    p.wait_for_selector('#liveSteps :text("Editing")')
    p.reload()
    p.wait_for_selector('#liveSteps :text("Editing")')
    assert saved(p)['job']['steps'] == timeline
    assert p.evaluate("key=>localStorage.getItem(key)",marker) == runs[-1]
    p.close()
    p = new_tab()
    p.click('#context [data-act=checkpoint]:text("Follow task")')
    p.wait_for_selector('#liveSteps :text("Editing")')
    p.click('#send')
    p.wait_for_selector('#context [data-act=checkpoint]')
    assert not writes
    p.close()

    # A second device has no checkpoint in localStorage. Discover the live run by revision.
    device = browser.new_context(viewport={'width': width, 'height': 820})
    second = new_tab(device=device)
    assert not second.evaluate("key=>localStorage.getItem(key)",marker)
    second.click('#context [data-act=agents]')
    second.click('#remoteTasks button:text("Follow")')
    second.wait_for_selector('#liveSteps :text("Editing")')
    second.once('dialog',lambda d:d.accept())
    mode = 'done'
    second.wait_for_selector('#thread :text("Restored from server")',state='attached')
    assert saved(second)['files'] == delta and not saved(second)['job']
    device.close()

    # Reopening a saved result cannot clobber an unrelated edit.
    mode = 'done'
    p = new_tab(True)
    p.click('#context [data-act=checkpoint]:text("Recover edit")')
    p.wait_for_selector('#toast:text("Save your local changes")')
    assert saved(p)['files'] == {'page.ts':'local change'}
    p.close()
    p = new_tab()
    p.once('dialog',lambda d:d.accept())
    p.click('#context [data-act=checkpoint]:text("Recover edit")')
    p.wait_for_selector('#thread :text("Restored from server")',state='attached')
    assert saved(p)['files'] == delta
    assert not p.evaluate("key=>localStorage.getItem(key)",marker)
    assert len(set(runs)) == len(runs) == 3 and polls >= 5 and not writes and not errors, (runs,writes,errors)
    context.close()
    print(width, 'PASS')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
    for width in (320,390,820,1440):
        scenario(browser,width)
    browser.close()
