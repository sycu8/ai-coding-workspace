"""Mock the signed-in endpoints to exercise live, disconnected and completed activity."""
import json, os
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None, args=['--no-sandbox'])
    for width in (320, 390, 820, 1440):
        page = browser.new_page(viewport={'width': width, 'height': 800})
        page.set_default_timeout(7000)
        errors, polls = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        files = {'page.ts': 'old'}
        fixture = dict(project='1', repo='org/example', sha='a'*40, base='main', name='sample',
                       files=files, baseFiles=files, focus='page.ts', paths=['page.ts'],
                       threads=[[]], current=0, test='node test.js', autoPR=True)
        page.add_init_script("sessionStorage.setItem('orange-code-v1',"+json.dumps(json.dumps(fixture))+")")
        steps = [dict(label=s, at=1800000000000+1000*i) for i,s in enumerate([
            'Read page.ts', 'Editing · glm', 'Prepared changes · page.ts', 'Running tests',
            'Tests passed', 'Review passed', 'Creating draft PR', 'Draft PR created'])]
        def api(r):
            path = r.request.url.split('/')[-1]
            if path == 'status':
                return r.fulfill(json=dict(user='Example',local=True,github=True,models=['auto','workers']))
            if path == 'agents':
                return r.fulfill(json=dict(tasks=[]))
            if path == 'intent':
                return r.fulfill(json=dict(mode='edit'))
            if path == 'run':
                assert r.request.post_data_json['repair'] and r.request.post_data_json['publish']
                return r.fulfill(json={'id':'test'})
            if path == 'job-events':
                return r.fulfill(content_type='text/event-stream',body='data: '+json.dumps({'history':steps[:2]})+'\n\ndata: {"stage":"Running tests"}\n\n')
            if path == 'job':
                polls.append(True)
                if len(polls)==1:
                    return r.fulfill(json=dict(state='running',result=dict(timeline=steps[:4],stage='Running tests')))
                return r.fulfill(json=dict(state='done',result=dict(summary='Fixed title',route='Auto',contextChars=3,model='glm',
                    timeline=steps,test=dict(exit=0,stdout='passed'),updated={'page.ts':'new'},pr=dict(url='https://github.com/org/example/pull/42'))))
            if path == 'stream':
                assert r.request.post_data_json['mode']=='ask'
                frames=[{'t':'Original'}, {'stage':'Continuing output · 2'}, {'t':' result'}, {'replace':'Complete corrected prompt'}, {'done':True,'model':'glm'}]
                return r.fulfill(content_type='application/x-ndjson',body=''.join(json.dumps(x)+'\n' for x in frames))
            r.fulfill(status=404,json={'error':'unexpected'})
        page.route('**/api/**', api)
        page.goto('http://127.0.0.1:4118')
        page.wait_for_selector('#context [data-act=pr]')
        assert not page.locator('#mode').count()
        page.fill('#task','Viết prompt về UI')
        page.click('#send')
        page.wait_for_selector('#thread :text("Complete corrected prompt")')
        assert 'Original' not in page.inner_text('#thread')
        page.fill('#task','Fix page.ts')
        page.click('#send')
        page.wait_for_selector('#liveSteps :text("Running tests")')
        assert 'Read page.ts' in page.inner_text('#liveSteps')
        page.wait_for_selector('#thread :text("Fixed title")',state='attached')
        if width < 760: page.click('#mobile [data-act=chat]')
        activity=page.locator('#thread .execution').last
        activity.locator('summary').click()
        assert activity.locator('li').count()==8 and 'Draft PR created' in activity.inner_text()
        assert activity.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        if os.environ.get('OC_SCREENS'):
            activity.screenshot(path='../timeline'+str(width)+'.png')
            page.locator('#composer').screenshot(path='../composer'+str(width)+'.png')
        assert not errors,errors
        page.close()
        print(width,'PASS')
    browser.close()
