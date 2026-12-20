import test from 'node:test'
import assert from 'node:assert/strict'
import { Miniflare } from 'miniflare'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
test('Worker Access JWT, origin and isolation', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test' }
  const domain = 'https://code.orangecloud.vn',
    iss = 'https://demo.cloudflareaccess.com'
  const mf = new Miniflare({
    modules: true,
    script: readFileSync('dist/worker.js', 'utf8')
      .replace(
        'async alarm(){',
        `async alarm(){
      this.env.AI={run:async(model,q)=>q.messages?.[1]?.content.includes('Device transfer fixture')?
        {response:JSON.stringify({summary:'Changed app.tsx',edits:[{path:'app.tsx',before:'initial',after:'revised'}]}),usage:{input_tokens:8,output_tokens:4}}:q.questions?{answers:{tests:0.99,performance:0.9},usage:{input_tokens:10}}:{response:'Mock answer',usage:{input_tokens:12,output_tokens:2}}}
      await new Promise(resolve=>setTimeout(resolve,150))
    `,
      )
      .replace(
        /(\w+) as default};\s*$/,
        (_, worker) =>
          worker +
          ' as originalWorker};' +
          `export default {fetch(req,env,ctx){
      // Keep request mocks isolated from pending Durable Object alarms.
      env=Object.create(env)
      env.AI={run:async(model,q)=>{
       if(q.questions?.memory)return {answers:{memory:{choice:q.state.includes('Mobile first for this project')||q.state.includes('Desktop first for this project')?'goal':'skip'}},usage:{input_tokens:5}}
       if(q.questions?.pair0){
         const {current,previous}=JSON.parse(q.state)
         if(current==='Desktop first for this project'&&previous.length===1&&previous[0]==='Mobile first for this project')return {answers:{pair0:{choice:'superseded'}},usage:{input_tokens:12}}
         throw Error('Wrong consolidation scope')
       }
       if(q.questions?.web)return {answers:{web:{choice:q.state==='news'?'yes':'no'}},usage:{input_tokens:3}}
       if(q.messages?.[0]?.content?.startsWith('Write a concise research report'))return {response:'Research result',usage:{input_tokens:10,output_tokens:2}}
       if(q.messages?.[1]?.content?.[0]?.text?.includes('Public result'))return {response:'Combined answer [1]',usage:{input_tokens:20,output_tokens:3}}
       if(q.messages?.[1]?.content?.[1]?.type==='image_url')return {response:'Image analyzed',usage:{input_tokens:2,output_tokens:3}}
       if(model.includes('bge-m3')){
         if(q.text[0].startsWith('Clarify')) throw Error('Unavailable')
         return {data:q.text.map(()=>[1,0]),usage:{input_tokens:5}}
       }
       return {answers:{level:'hard'},usage:{input_tokens:12}}
      },
       gateway:()=>({run:async ({provider,headers,query})=>{
       if(query.tools){
         if(provider!=='openai'||query.store!==false||query.tools[0].external_web_access!==true||query.max_tool_calls!==1||JSON.stringify(query).includes('screenshot')||JSON.stringify(query).includes('base64'))throw Error('private data')
         return Response.json({status:'completed',usage:{input_tokens:100,output_tokens:10},output:[{type:'web_search_call',status:'completed'},{type:'message',content:[{type:'output_text',text:'Public result',annotations:[{type:'url_citation',url:'javascript:alert(1)'},...(query.input.endsWith('news')?[{type:'url_citation',url:'https://example.org/news',title:'News'}]:[])]}]}]})
       }
       if(query.max_tokens===512 || query.max_output_tokens===512){
         await env.DB.prepare("INSERT INTO mock_calls VALUES(?)").bind(provider).run()
       }
       if(!query.stream){
         if(provider==='openai')return Response.json({output_text:JSON.stringify({notes:{title:'text'}})})
         if(!JSON.stringify(query).includes('notes')) throw Error('no draft')
         return Response.json({choices:[{message:{content:JSON.stringify({notes:{title:'text',count:'integer'}})}}]})
       }
       if(query.messages?.[1]?.content.includes('Check inherited decisions')&&JSON.parse(query.messages[1].content).task==='Check inherited decisions'){
         const m=JSON.parse(query.messages[1].content).projectMemory
         if(!m.notes.includes('Mobile first for this project')||!m.notes.includes('Keep tests small')||!m.history[0][1].includes('Mobile first'))throw Error('Incomplete project memory')
       }
       if(query.messages?.[1]?.content.includes('Attachment test')){
         const content=JSON.parse(query.messages[1].content)
         if(!Object.values(content.files).includes('DAISY')||!Object.values(content.files).includes('ORCHID'))throw Error('Missing reference')
         if(content.task==='Attachment test standalone'){
           if(content.projectMemory)throw Error('Unrelated project memory')
         }else if(content.projectMemory?.repo!=='sycu8/demo'||!content.projectMemory.notes.includes('Keep tests small')||content.projectMemory.related.length)throw Error('Wrong attachment context')
       }
       if(!headers.Authorization.startsWith(provider==='openai'?'Bearer sk-':'Bearer xai-')) throw Error('missing key')
       if(provider==='openai')return new Response('',{status:429})
       return new Response('data: {"choices":[{"delta":{"content":"OK"}}],"usage":{"prompt_tokens":12,"completion_tokens":2}}\\n\\ndata: [DONE]\\n\\n')
      }})}
      return ${worker}.fetch(req,env,ctx)
    }}`,
      ),
    compatibilityDate: '2026-07-01',
    bindings: {
      VAULT: Buffer.alloc(32, 77).toString('base64'),
      ACCOUNT: 'a'.repeat(32),
      AUD: 'workspace',
      ISSUER: iss,
      OWNER: 'owner@example.org',
      HOST: 'code.orangecloud.vn',
    },
    d1Databases: ['DB'],
    durableObjects: { RUNNER: 'Runner', AGENT: 'Agent' },
    outboundService: async (r) => {
      if (r.url.startsWith('https://api.cloudflare.com/client/v4/accounts')) {
        assert.equal(r.headers.get('authorization'), 'Bearer ' + 's'.repeat(40))
        if (r.url.includes('/accounts?'))
          return Response.json({ success: true, result: [{ id: 'a'.repeat(32), name: 'Demo' }] })
        assert.ok(r.url.includes('a'.repeat(32)))
        return Response.json({
          success: true,
          result: r.url.endsWith('/workers/scripts') ? [{ id: 'sample' }] : [],
        })
      }
      if (r.url === 'https://api.openai.com/v1/models')
        return Response.json({ data: [{ id: 'gpt-6.3-astra' }] })
      if (r.url === 'https://api.x.ai/v1/models') return new Response('private', { status: 401 })
      assert.equal(r.url, iss + '/cdn-cgi/access/certs')
      return Response.json({ keys: [jwk] })
    },
  })
  try {
    const db = await mf.getD1Database('DB')
    for (let sql of readFileSync('schema.sql', 'utf8').trim().split('\n')) await db.prepare(sql).run()
    await db
      .prepare("INSERT INTO settings VALUES('ui-00',?)")
      .bind(readFileSync('dist/ui.gz', 'base64'))
      .run()
    async function headers(email = 'owner@example.org', aud = 'workspace') {
      let jwt = await new SignJWT({ email })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuer(iss)
        .setAudience(aud)
        .setExpirationTime('1m')
        .sign(privateKey)
      return { 'CF-Access-Jwt-Assertion': jwt }
    }
    let owner = await headers()
    for (const path of [
      '/api/queue',
      '/api/center',
      '/api/finance',
      '/manifest.webmanifest',
      '/sw.js',
      '/icon.svg',
    ]) {
      assert.equal((await mf.dispatchFetch(domain + path)).status, 403)
      assert.equal((await mf.dispatchFetch(domain + path, { headers: owner })).status, 200)
    }
    const rpc = await mf.dispatchFetch(domain + '/mcp', {
      method: 'POST',
      headers: { ...owner, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list' }),
    })
    assert.equal((await rpc.json()).result.tools.length, 2)

    for (let h of [{}, await headers('intruder@example.org'), await headers(undefined, 'wrong')])
      assert.equal((await mf.dispatchFetch(domain + '/', { headers: h })).status, 403)
    let ui = await mf.dispatchFetch(domain + '/', { headers: owner })
    assert.equal(ui.status, 200)
    assert.equal(await ui.text(), gunzipSync(readFileSync('dist/ui.gz')).toString())
    assert.equal(
      (await mf.dispatchFetch(domain + '/api/terminal', { method: 'POST', headers: owner })).status,
      403,
    )
    let status = await mf.dispatchFetch(domain + '/api/status', { headers: owner })
    assert.deepEqual((await status.json()).models, ['auto', 'workers', 'glm', 'granite', 'gemma'])
    const keyRequest = (model, value, origin = domain) =>
      mf.dispatchFetch(domain + '/api/keys', {
        method: 'POST',
        headers: { ...owner, 'x-orange': '1', origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, value }),
      })
    for (let [model, prefix] of [
      ['astra', 'sk-'],
      ['grok', 'xai-'],
    ]) {
      let value = prefix + 'x'.repeat(35)
      assert.equal((await keyRequest(model, value, 'https://other.org')).status, 403)
      assert.equal((await keyRequest(model, 'cookie')).status, 400)
      assert.deepEqual(await (await keyRequest(model, value)).json(), { ok: true })
      let stored = () =>
        db
          .prepare('SELECT value FROM settings WHERE key=?')
          .bind('key-' + model)
          .first('value')
      const one = await stored()
      assert.ok(one && !one.includes(value))
      await keyRequest(model, value)
      assert.notEqual(await stored(), one)
      const status = await (await mf.dispatchFetch(domain + '/api/status', { headers: owner })).json()
      assert.ok(status.models.includes(model) && !JSON.stringify(status).includes(value))
      assert.equal((await keyRequest(model, null)).status, 200)
      assert.equal(await stored(), null)
    }
    for (const [model, prefix] of [
      ['astra', 'sk-'],
      ['grok', 'xai-'],
    ])
      await keyRequest(model, prefix + 'x'.repeat(35))
    await db.prepare('CREATE TABLE mock_calls(provider TEXT)').run()
    const run = () =>
      mf.dispatchFetch(domain + '/api/compare', {
        method: 'POST',
        headers: { ...owner, 'x-orange': '1', origin: domain, 'Content-Type': 'application/json' },
        body: '{}',
      })
    await Promise.all([run(), run()])
    const existing = await (await run()).json()
    assert.equal(existing.run.rows.length, 2)
    assert.equal(existing.run.rows[0].status, 429)
    assert.equal(existing.run.rows[1].status, 200)
    assert.deepEqual(
      (await db.prepare('SELECT provider FROM mock_calls ORDER BY provider').all()).results,
      [{ provider: 'grok' }, { provider: 'openai' }],
    )
    const checks = await (
      await mf.dispatchFetch(domain + '/api/check', {
        method: 'POST',
        headers: { ...owner, 'x-orange': '1', origin: domain, 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).json()
    assert.equal(checks[0].available, true)
    assert.equal(checks[1].status, 401)
    assert.ok(!JSON.stringify(checks).includes('private'))
    const stream = await mf.dispatchFetch(domain + '/api/stream', {
      method: 'POST',
      headers: { ...owner, 'x-orange': '1', origin: domain, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'auto',
        mode: 'ask',
        task: 'test',
        test: '',
        history: '',
        files: {},
        focus: '',
      }),
    })
    const lines = (await stream.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(
      lines
        .filter((x) => x.t)
        .map((x) => x.t)
        .join(''),
      'OK',
    )
    assert.ok(lines.some((x) => x.stage === 'Checking answer · Clef 2'))
    assert.equal(lines.at(-1).model, 'grok')
    assert.match(lines.at(-1).route, /astra → grok/)
    const metrics = await (await mf.dispatchFetch(domain + '/api/metrics', { headers: owner })).json()
    assert.equal(metrics.models.length, 2)
    assert.equal(metrics.models.find((m) => m.model === 'grok').o, 2)
    assert.ok(!JSON.stringify(metrics).includes('sk-'))
    const plan = await (
      await mf.dispatchFetch(domain + '/api/design', {
        method: 'POST',
        headers: { ...owner, 'x-orange': '1', origin: domain, 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: 'notes' }),
      })
    ).json()
    assert.deepEqual(plan.tables, { notes: { title: 'text', count: 'integer' } })
    assert.match(plan.ddl, /CREATE TABLE "app_notes"/)
    const resp = await mf.dispatchFetch(domain + '/api/terminal', {
      method: 'POST',
      headers: { ...owner, 'x-orange': '1', origin: domain, 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: { '.env': 'foo' }, cmd: 'ls' }),
    })
    assert.equal(resp.status, 400)
    await db
      .prepare(
        "INSERT INTO projects(id,repo,branch,private,archived) VALUES('11','sycu8/demo','main',0,0)",
      )
      .run()
    // Expire the simulated provider cooldown before the independent concurrency test.
    await db.prepare("DELETE FROM settings WHERE key='queue:cooldown'").run()
    const submit = async (task, model = 'workers') => {
      const r = await mf.dispatchFetch(domain + '/api/run', {
        method: 'POST',
        headers: { ...owner, 'x-orange': '1', origin: domain, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: '11',
          repo: 'sycu8/demo',
          mode: 'ask',
          model,
          test: '',
          history: '',
          task,
          files: { 'a.js': 'let i=1' },
          focus: 'a.js',
        }),
      })
      assert.equal(r.status, 200)
      return (await r.json()).id
    }
    const firstJob = await submit('Task 0')
    const progressResponse = await mf.dispatchFetch(domain + '/api/job-events', {
      method: 'POST',
      headers: { ...owner, 'x-orange': '1', origin: domain, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: firstJob }),
    })
    assert.match(progressResponse.headers.get('content-type'), /event-stream/)
    const stages = progressResponse.text()
    const ids = [
      firstJob,
      ...(await Promise.all(Array.from({ length: 9 }, (_, i) => submit('Task ' + (i + 1))))),
    ]
    assert.equal(new Set(ids).size, 10)
    const group = await submit('Improve throughput', 'orchestrator')
    for (let i = 0; i < 1200; i++) {
      await mf.dispatchFetch(domain + '/api/status', { headers: owner })
      const rows = (await db.prepare("SELECT state FROM jobs WHERE scope='project:11'").all()).results
      if (rows.every((r) => r.state === 'done' || r.state === 'error')) break
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.match(await stages, /"end":true/)
    const jobs = await (await mf.dispatchFetch(domain + '/api/queue', { headers: owner })).json()
    assert.equal(jobs.length, 11)
    const combined = JSON.parse(
      await db.prepare('SELECT result FROM jobs WHERE id=?').bind(group).first('result'),
    )
    assert.ok(combined.route, JSON.stringify(combined))
    assert.match(combined.route, /Clef 2.*2\/2.*synthesized/)
    assert.ok(
      jobs.every((j) => j.state === 'done' && !j.request && !j.result),
      JSON.stringify(
        (await db.prepare("SELECT id,state,result FROM jobs WHERE state!='done'").all()).results,
      ),
    )
    const finance = await (await mf.dispatchFetch(domain + '/api/finance', { headers: owner })).json()
    assert.equal(finance.history[0].repo, 'sycu8/demo')
    assert.equal(finance.history[0].i, 156)
    assert.equal(finance.history[0].o, 26)
    const post = async (path, payload) =>
      mf.dispatchFetch(domain + '/api/' + path, {
        method: 'POST',
        headers: { ...owner, 'x-orange': '1', origin: domain, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    const ask = async (task) => {
      const res = await post('stream', {
        task,
        project: '11',
        repo: 'sycu8/demo',
        sha: 'a'.repeat(40),
        model: 'auto',
        mode: 'ask',
        history: '',
        files: {},
        focus: '',
        test: '',
        cache: true,
        semantic: true,
      })
      assert.equal(res.status, 200)
      return (await res.text())
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
        .at(-1).route
    }
    assert.match(await ask('Explain getOrderTotal'), /grok/)
    assert.match(await ask('Explain getOrderTotal'), /Exact cache/)
    assert.match(await ask('Describe getOrderTotal'), /Semantic cache/)
    assert.match(await ask('Clarify getOrderTotal'), /grok/)
    assert.equal((await (await post('cache/clear', { project: '11' })).json()).cleared, 2)
    assert.match(await ask('Explain getOrderTotal'), /grok/)
    const stats = (await (await mf.dispatchFetch(domain + '/api/finance', { headers: owner })).json())
      .cacheStats
    assert.deepEqual(stats.rows, [
      {
        project: '11',
        repo: 'sycu8/demo',
        date: stats.today,
        exact: 1,
        semantic: 1,
        miss: 3,
        input: 24,
        output: 4,
        grokHits: 2,
        grokTicks: 720000,
        embeddings: 5,
        unknownEmbeddings: 1,
        unmetered: 0,
      },
    ])
    assert.equal((await post('cache/mode', { project: '11', mode: 'invalid' })).ok, false)
    assert.equal((await post('cache/mode', { project: '11', mode: 'off' })).ok, true)
    assert.equal((await (await post('project', { id: '11' })).json()).project.cacheMode, 'off')
    const upload = async (
      origin = domain,
      type = 'image/jpeg',
      webQuery = undefined,
      autoWeb = false,
    ) => {
      const f = new FormData()
      f.set(
        'meta',
        JSON.stringify({ kind: 'summary', task: 'Explain this screenshot', webQuery, autoWeb }),
      )
      f.set('image', new Blob([new Uint8Array([255, 216, 255, 224, 10, 22])], { type }), 'preview.jpg')
      const req = new Request(domain + '/api/media', {
        method: 'POST',
        headers: { ...owner, origin, 'x-orange': '1' },
        body: f,
      })
      return mf.dispatchFetch(req.url, {
        method: 'POST',
        headers: Object.fromEntries(req.headers),
        body: new Uint8Array(await req.arrayBuffer()),
      })
    }
    assert.equal((await upload('https://other.org')).status, 403)
    assert.equal((await upload(domain, 'text/plain')).status, 400)
    assert.deepEqual(await (await upload()).json(), { answer: 'Image analyzed', transcript: '' })
    const combinedWeb = await (await upload(domain, 'image/jpeg', 'public news')).json()
    assert.equal(combinedWeb.answer, 'Combined answer [1]')
    assert.deepEqual(combinedWeb.web.sources, [{ url: 'https://example.org/news', title: 'News' }])
    assert.equal((await db.prepare("SELECT cost FROM telemetry WHERE mode='web'").first()).cost, 0.0112)
    assert.match((await (await upload(domain, 'image/jpeg', 'uncited')).json()).error, /citations/)
    assert.equal((await upload(domain, 'image/jpeg', 'Bearer ' + 's'.repeat(40))).status, 400)
    const token = 's'.repeat(40)
    const storeCloud = () =>
      mf.dispatchFetch(domain + '/api/fleet', {
        method: 'POST',
        headers: {
          ...owner,
          origin: domain,
          'x-orange': '1',
          'Content-Type': 'application/json',
          'X-Deploy-Token': token,
        },
        body: JSON.stringify({ op: 'list', save: true }),
      })
    const storedCloud = () =>
      db.prepare("SELECT value FROM settings WHERE key='key-cloudflare'").first('value')
    const loaded = await (await storeCloud()).json()
    assert.equal(loaded.saved, true, JSON.stringify(loaded))
    assert.equal(loaded.account, 'a'.repeat(32))
    assert.ok(!JSON.stringify(loaded).includes(token))
    const cipher = await storedCloud()
    assert.ok(cipher && !cipher.includes(token))
    await storeCloud()
    assert.notEqual(await storedCloud(), cipher)
    const savedList = await (await post('fleet', { op: 'list', useSaved: true })).json()
    assert.equal(savedList.items[0].name, 'sample')
    assert.equal(
      (await post('fleet', { op: 'list', account: 'b'.repeat(32), useSaved: true })).status,
      400,
    )
    assert.equal((await post('fleet', { op: 'rollback', useSaved: true })).status, 400)
    assert.equal((await post('fleet', { op: 'forget' })).ok, true)
    assert.equal(await storedCloud(), null)
    assert.equal((await post('fleet', { op: 'list', useSaved: true })).status, 400)
    const skipped = await (await upload(domain, 'image/jpeg', 'stable', true)).json()
    assert.match(skipped.lookup, /No lookup/)
    assert.equal(skipped.web, undefined)
    assert.equal((await (await upload(domain, 'image/jpeg', 'news', true)).json()).web.sources.length, 1)
    const report = await (
      await post('research', { mode: 'deep', topic: 'news', question: 'private screenshot' })
    ).json()
    assert.equal(report.findings.length, 2)
    assert.equal(report.answer, 'Research result')
    assert.equal(report.sources.length, 1)
    const library = async (op, body = {}) => post('research/library', { op, ...body })
    const snapshot = {
      ...report,
      title: 'Đối chiếu · Project review',
      level: 'deep',
      question: 'private screenshot',
      documents: [{ text: 'private document' }],
    }
    const { id } = await (await library('save', { project: '11', report: snapshot })).json()
    assert.ok(id)
    assert.equal((await library('get', { id })).status, 400)
    assert.equal((await (await library('delete', { id })).json()).deleted, false)
    const copy = await (await library('get', { project: '11', id })).json()
    assert.deepEqual(copy.sources, report.sources)
    assert.doesNotMatch(JSON.stringify(copy), /private screenshot|private document/)
    const found = await (await library('list', { project: '11', search: 'REVIEW' })).json()
    assert.equal(found.items.length, 1)
    assert.equal(
      (await (await library('list', { project: '11', search: 'doi chieu' })).json()).items.length,
      1,
    )
    assert.equal(found.items[0].answer, undefined)
    assert.equal(
      (
        await library('save', {
          report: { ...snapshot, sources: [{ title: 'Unsafe', url: 'javascript:alert(1)' }] },
        })
      ).status,
      400,
    )
    assert.equal((await (await library('delete', { project: '11', id })).json()).deleted, true)
    assert.equal((await library('get', { project: '11', id })).status, 400)
    const prior = { id: 'old-job', project: '11', repo: 'sycu8/demo', sha: 'a'.repeat(40) }
    await db
      .prepare("INSERT INTO jobs(id,created,state,scope,result) VALUES(?,?,'done','project:11',?)")
      .bind(
        prior.id,
        Date.now(),
        JSON.stringify({
          baseSha: prior.sha,
          route: 'Plan model · Code model',
          summary: 'done',
          updated: { 'app.tsx': 'patch' },
        }),
      )
      .run()
    await db
      .prepare(
        "INSERT INTO project_events VALUES(?,'11',?,?, 'Fix UI','done','Plan model · Code model')",
      )
      .bind(prior.id, Date.now(), prior.sha)
      .run()
    const recovered = await (await post('resume', prior)).json()
    assert.equal(recovered.goal, 'Fix UI')
    assert.equal(recovered.updated['app.tsx'], 'patch')
    const projectData = await (await post('project', { id: '11' })).json()
    assert.equal(projectData.events.find((row) => row.id === prior.id).resumable, 1)
    for (const change of [{ sha: 'b'.repeat(40) }, { project: '12' }, { repo: 'sycu8/other' }])
      assert.equal((await post('resume', { ...prior, ...change })).status, 400)
    await db.prepare('UPDATE jobs SET created=0 WHERE id=?').bind(prior.id).run()
    assert.equal((await post('resume', prior)).status, 400)
    const device = { ...prior, id: 'new-device' }
    const settings = { test: 'npm test', autoPR: true }
    assert.equal((await post('agents', { ...device, settings })).ok, true)
    assert.deepEqual((await (await post('agents', device)).json()).settings, settings)
    const flow = 'fill #query\nclick #go\nvisible #results'
    assert.equal((await post('agents', { ...device, settings: { ...settings, flow } })).ok, true)
    assert.equal(
      (await post('agents', { ...device, settings: { ...settings, flow: 'click #go' } })).status,
      400,
    )
    await post('agents', { ...device, settings })
    assert.deepEqual((await (await post('agents', device)).json()).settings, { ...settings, flow })
    await post('agents', { ...device, settings: { ...settings, flow: '' } })
    assert.deepEqual((await (await post('agents', device)).json()).settings, settings)
    assert.equal((await post('agents', { ...device, repo: 'other/example' })).status, 400)
    assert.equal(
      (await post('agents', { ...device, settings: { ...settings, test: 'sk-' + 'z'.repeat(32) } }))
        .status,
      400,
    )
    const running = {
      repo: device.repo,
      sha: device.sha,
      mode: 'edit',
      task: 'Fix project',
      files: { 'app.tsx': 'private source' },
    }
    await db
      .prepare("INSERT INTO jobs(id,created,state,scope,request) VALUES(?,?,'running','project:11',?)")
      .bind(device.id, Date.now(), JSON.stringify(running))
      .run()
    const remote = await (await post('agents', device)).json()
    assert.equal(remote.tasks[0].state, 'running')
    assert.doesNotMatch(JSON.stringify(remote), /private source/)
    assert.deepEqual((await (await post('agents', { ...device, sha: 'b'.repeat(40) })).json()).tasks, [])
    const done = {
      repo: device.repo,
      baseSha: device.sha,
      agentEdit: true,
      agentModel: 'workers',
      originalGoal: running.task,
      updated: { 'app.tsx': 'fixed' },
      carried: { 'old.ts': 'earlier' },
      test: { exit: 0 },
      pr: { url: 'https://github.com/sycu8/demo/pull/5' },
    }
    await db
      .prepare("UPDATE jobs SET state='done',request=NULL,result=? WHERE id=?")
      .bind(JSON.stringify(done), device.id)
      .run()
    await db
      .prepare('UPDATE jobs SET created=? WHERE id=?')
      .bind(Date.now() - 29 * 86400000, device.id)
      .run()
    const handoff = await (await post('resume', device)).json()
    assert.deepEqual(handoff.updated, { 'app.tsx': 'fixed', 'old.ts': 'earlier' })
    assert.equal(handoff.parentId, device.id)
    assert.equal(handoff.pr, done.pr.url)
    assert.equal((await (await post('agents', device)).json()).tasks[0].test, 0)
    await db
      .prepare('UPDATE jobs SET created=? WHERE id=?')
      .bind(Date.now() - 31 * 86400000, device.id)
      .run()
    assert.equal((await post('resume', device)).status, 400)
    assert.deepEqual((await (await post('agents', device)).json()).tasks, [])
    await db.prepare('DELETE FROM jobs WHERE id=?').bind(device.id).run()
    const attached = {
      project: '11',
      repo: 'sycu8/demo',
      sha: 'a'.repeat(40),
      task: 'Attachment test',
      mode: 'ask',
      history: '',
      model: 'grok',
      test: '',
      files: {},
      focus: '',
      cache: true,
      semantic: true,
      attachments: [
        { name: 'one.txt', text: 'DAISY' },
        { name: 'two.csv', text: 'ORCHID' },
      ],
    }
    assert.equal((await post('run', { ...attached, mode: 'edit' })).status, 400)
    assert.equal((await post('stream', { ...attached, attachments: [] })).status, 400)
    const selection = {
      ...attached,
      model: 'grok',
      task: 'ok continue',
      history: 'Explain both files',
      cache: false,
      attachments: undefined,
      files: { 'view.ts': 'x'.repeat(22000), 'lib.ts': 'helper' },
      sourcePaths: ['view.ts', 'lib.ts'],
    }
    for (const sourcePaths of [['missing.ts'], ['lib.ts', 'lib.ts'], 'lib.ts'])
      assert.equal((await post('stream', { ...selection, sourcePaths })).status, 400)
    const evidence = await post('stream', selection)
    assert.equal(evidence.status, 200)
    const receipt = JSON.parse((await evidence.text()).trim().split('\n').at(-1))
    assert.deepEqual(receipt.sources, [
      { path: 'view.ts', chars: 16494 },
      { path: 'lib.ts', chars: 6 },
    ])
    const entry = { project: '11', version: '', op: 'save', kind: 'Decision', text: 'Keep tests small' }
    const stored = await (await post('knowledge', entry)).json()
    assert.equal(stored.entries[0].text, entry.text)
    assert.equal((await post('knowledge', entry)).status, 400)
    assert.deepEqual((await (await post('project', { id: '11' })).json()).knowledge, stored)
    const standalone = await post('stream', {
      ...attached,
      task: 'Attachment test standalone',
      project: undefined,
      repo: undefined,
      sha: undefined,
    })
    assert.match(await standalone.text(), /OK/)
    const attachedResult = await post('stream', attached)
    assert.match(await attachedResult.text(), /OK/)
    assert.deepEqual(
      await (await post('project-history', { project: '11', query: 'Attachment test' })).json(),
      [],
    )
    const matches = await (
      await post('project-history', { project: '11', query: 'getOrderTotal' })
    ).json()
    assert.ok(matches.some((row) => row.task === 'Explain getOrderTotal'))
    await ask('Mobile first for this project')
    for (let n = 0; n < 30; n++) {
      const record = (await (await post('project', { id: '11' })).json()).knowledge
      if (record.entries.some((item) => item.auto && item.text === 'Mobile first for this project'))
        break
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    const inherited = (await (await post('project', { id: '11' })).json()).knowledge
    assert.ok(
      inherited.entries.some((item) => item.auto && item.text === 'Mobile first for this project'),
    )
    assert.match(await ask('Check inherited decisions'), /grok/)
    await ask('Desktop first for this project')
    let dashboard
    for (let n = 0; n < 30; n++) {
      dashboard = await (await post('project', { id: '11' })).json()
      if (dashboard.knowledge.entries.some((x) => x.text === 'Desktop first for this project')) break
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    assert.equal(dashboard.progress.total >= 0, true)
    assert.equal(
      dashboard.knowledge.entries.some((x) => x.text === 'Mobile first for this project'),
      false,
    )
    assert.equal(
      dashboard.knowledge.entries.some(
        (x) => x.kind === 'Goal' && x.text === 'Desktop first for this project',
      ),
      true,
    )
    assert.equal(
      dashboard.knowledge.entries.some((x) => !x.auto && x.text === 'Keep tests small'),
      true,
    )
    const shared = await (
      await post('global-memory', {
        op: 'share',
        project: '11',
        version: '',
        reviewed: true,
        text: 'Use retries only for idempotent requests.',
      })
    ).json()
    assert.equal(shared.items[0].own, true)
    assert.equal(
      (
        await post('global-memory', {
          op: 'revoke',
          project: '11',
          version: shared.version,
          id: shared.items[0].id,
        })
      ).status,
      200,
    )
    // Fire a real local Durable Object alarm and stop observing the original client.
    const input = {
      project: '11',
      sha: 'a'.repeat(40),
      repo: 'sycu8/demo',
      mode: 'edit',
      model: 'gemma',
      task: 'Device transfer fixture',
      checkpointId: crypto.randomUUID(),
      files: { 'app.tsx': 'initial', 'lib.ts': 'prior edit' },
      dirtyPaths: ['lib.ts'],
      focus: 'app.tsx',
      history: '',
      test: '',
    }
    const started = await (await post('run', input)).json()
    assert.equal(started.id, input.checkpointId)
    assert.equal((await post('run', input)).status, 400)
    assert.equal((await post('run', { ...input, checkpointId: 'bad' })).status, 400)
    assert.equal((await post('agents', { ...input, checkpointId: 'bad' })).status, 400)
    assert.equal(
      (await post('run', { ...input, mode: 'ask', checkpointId: crypto.randomUUID() })).status,
      400,
    )
    assert.deepEqual((await (await post('agents', { ...input, sha: 'b'.repeat(40) })).json()).tasks, [])
    assert.deepEqual(
      (await (await post('agents', { ...input, checkpointId: crypto.randomUUID() })).json()).tasks,
      [],
    )
    let task
    for (let n = 0; n < 80; n++) {
      task = (await (await post('agents', input)).json()).tasks.find((t) => t.id === started.id)
      if (task?.state === 'done') break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.equal(task?.state, 'done')
    const cloudSnapshot = await (
      await post('resume', { project: input.project, repo: input.repo, sha: input.sha, id: started.id })
    ).json()
    assert.deepEqual(cloudSnapshot.updated, { 'app.tsx': 'revised', 'lib.ts': 'prior edit' })
    assert.equal(cloudSnapshot.model, 'gemma')
    assert.equal(cloudSnapshot.parentId, started.id)
    assert.equal(
      (await post('run', { ...input, parentId: started.id, resumeGoal: 'Unrelated goal' })).status,
      400,
    )
  } finally {
    await mf.dispose()
  }
})
