"""Run against the local preview. All model and repository endpoints are mocked."""
import os
from playwright.sync_api import sync_playwright
with sync_playwright() as pl:
    browser = pl.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None, args=['--no-sandbox'])
    for width in [320, 390, 820, 1440]:
        page = browser.new_page(viewport={'width': width, 'height': 800})
        page.set_default_timeout(5000)
        errors, jobs = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/api/status', lambda r: r.fulfill(json=dict(user='Example',local=True,models=['workers','astra','grok'])))
        page.route('**/api/center', lambda r: r.fulfill(json={'plans': []}))
        page.route('**/api/queue', lambda r: r.fulfill(json=jobs))
        def submit(r):
            body = r.request.post_data_json
            assert not body.get('publish')
            jobs.append(dict(id=str(len(jobs)),repo=body['repo'],created=1800000000000,task=body['task'],state='queued',model=body['model']))
            if body['model']=='crew':
                assert body['createDraft'] and body['test']=='node test.js'
                jobs[-1].update(state='done',pr='https://github.com/demo/repo/pull/1',agents='[{"role":"tests","action":"Review tests","model":"glm","state":"done","input":55,"output":32,"cost":0.00003}]',shared='{"history":1,"vectors":2}')
            r.fulfill(json={'id':jobs[-1]['id']})
        def job(r):
            body = r.request.post_data_json
            if body.get('cancel'):
                jobs[int(body['id'])]['state']='cancelled'
            r.fulfill(json={'result':{'summary':'Proposal ready'}})
        page.route('**/api/run', submit)
        page.route('**/api/job', job)
        page.goto('http://127.0.0.1:4118')
        page.evaluate("""sessionStorage.setItem('orange-code-v1',JSON.stringify({project:'1',sha:'a'.repeat(40),base:'main',repo:'demo/repo',name:'demo',files:{'a.js':'let i=1'},baseFiles:{'a.js':'let i=1'},paths:['a.js'],focus:'a.js',threads:[[]],current:0}))""")
        page.reload()
        page.wait_for_timeout(550)
        if width<=1040:page.click('#mobile [data-act=side]' if width<760 else 'main [data-act=side]')
        page.click('[data-act=center]')
        page.click('[data-section=queue]')
        assert page.locator('#hub select').first.input_value()=='auto'
        page.locator('#hub select').first.select_option('team')
        page.locator('#hub textarea').first.fill('Improve performance')
        page.get_by_text('Queue tasks',exact=True).click()
        page.get_by_text('3 of 3 accepted').wait_for()
        assert [item['model'] for item in jobs]==['astra','grok','workers'],jobs
        page.locator('.agentList button').first.click()
        page.wait_for_function("document.querySelector('.agentList').innerText.includes('cancelled')")
        jobs[1]['state']='done'
        page.get_by_text('Refresh jobs').click()
        page.get_by_text('View result').click()
        page.get_by_text('Proposal ready',exact=False).first.wait_for()
        assert page.evaluate("document.querySelector('#popup').scrollWidth <= document.querySelector('#popup').clientWidth+1")
        page.locator('#hub select').first.select_option('orchestrator')
        page.locator('#hub textarea').first.fill('Review costs\nCheck throughput')
        page.get_by_text('Queue tasks',exact=True).click()
        page.get_by_text('1 of 1 accepted').wait_for()
        assert len(jobs)==4 and jobs[-1]['model']=='orchestrator'
        page.locator('#hub select').first.select_option('crew')
        page.locator('#hub textarea').first.fill('Update the implementation')
        page.locator('.crewSettings input[type=text]').fill('node test.js')
        page.get_by_text('Queue tasks',exact=True).click()
        page.get_by_text('Confirm draft creation',exact=False).first.wait_for()
        assert len(jobs)==4
        page.locator('.crewSettings input[type=checkbox]').check()
        page.get_by_text('Queue tasks',exact=True).click()
        page.locator('.agentMetric').first.wait_for()
        assert '55 in / 32 out' in page.inner_text('.agentMetric')
        assert page.locator('.agentList a').first.get_attribute('href').endswith('/pull/1')
        assert page.evaluate("document.querySelector('#popup').scrollWidth <= document.querySelector('#popup').clientWidth+1")
        assert not errors,errors
        print(width,'PASS')
        page.close()
    browser.close()
