import { cacheReport, queue, trends } from './operations.js'
export function graph(paths, files) {
  const known = new Set(paths),
    edges = [],
    externals = new Set(),
    folders = new Map()
  for (const p of paths) {
    const dir = p.includes('/') ? p.split('/')[0] : '/'
    folders.set(dir, (folders.get(dir) || 0) + 1)
  }
  for (const [file, text] of Object.entries(files)) {
    if (!/\.(?:[cm]?[jt]sx?|vue|py|css)$/.test(file)) continue
    const imports = [
      ...text.matchAll(
        /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*|@import\s*)['"]([^'"]+)['"]/g,
      ),
    ].map((r) => r[1])
    if (file.endsWith('.py'))
      for (const m of text.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm))
        imports.push(m[1].replaceAll('.', '/'))
    for (const target of new Set(imports)) {
      const parts = target.startsWith('.') ? file.split('/').slice(0, -1) : []
      for (const name of target.split('/')) {
        if (name === '..') parts.pop()
        else if (name && name !== '.') parts.push(name)
      }
      const path = parts.join('/')
      const dest = ['', '.js', '.mjs', '.ts', '.jsx', '.tsx', '/index.ts', '/index.js', '.py']
        .map((x) => path + x)
        .find((x) => known.has(x))
      if (dest) edges.push([file, dest])
      else externals.add(target)
    }
  }
  return { edges, externals: [...externals], folders: [...folders] }
}
const fmt = (t) => (t ? new Date(t).toLocaleString('en-US') : '—')
const usd = (v) => (v == null ? '—' : '$' + Number(v).toFixed(5))
export function center(ctx, initial = 'home') {
  const { dialog, popup, api, state: s, escape: esc, apply, openFile, tools, toast } = ctx
  const sections = {
    home: ['Overview', ''],
    map: ['Code map', 'Files and dependencies'],
    prs: ['Pull requests', 'Diff, preview and CI'],
    test: ['Tests', 'Create tests and fix bugs'],
    queue: ['Queue', 'Parallel agents and scheduled reviews'],
    inbox: ['Notifications', 'Health, push and Telegram'],
    cost: ['Costs', 'Workers AI savings and forecasts'],
    cloud: ['Cloudflare', 'Infrastructure and billing'],
    docs: ['Documents', 'PDF, Excel, Figma and voice'],
    memory: ['Cache and MCP', 'Compress context and reuse answers'],
  }
  const need = () => {
    if (!s.project) throw Error('Select a repository in Projects first.')
  }
  const git = (method, options = {}) =>
    api('github', { repo: s.repo, projectId: s.project, method, ...options })
  const add = (parent, tag, text = '', cls = '') => {
    const el = document.createElement(tag)
    el.className = cls
    el.textContent = text
    parent.append(el)
    return el
  }
  const button = (parent, label, action, cls = '') => {
    const btn = add(parent, 'button', label, cls)
    btn.onclick = async () => {
      if (btn.disabled) return
      btn.disabled = true
      const msg = popup.querySelector('#hubError')
      if (msg) msg.textContent = ''
      try {
        await action(btn)
      } catch (e) {
        if (msg?.isConnected) {
          msg.textContent = e.message
          msg.scrollIntoView({ block: 'nearest' })
        } else toast(e.message)
      } finally {
        btn.disabled = false
      }
    }
    return btn
  }
  function field(box, label, type = 'text', value = '') {
    const p = add(box, 'label', label),
      el = add(p, type === 'textarea' ? 'textarea' : 'input')
    if (type !== 'textarea') el.type = type
    if (type === 'checkbox') el.checked = !!value
    else el.value = value
    el.autocomplete = 'off'
    return el
  }
  const panel = (box, title, desc = '') => {
    const el = add(box, 'article', '', 'hubCard')
    add(el, 'b', title)
    if (desc) add(el, 'p', desc)
    return el
  }
  function savings(box, data) {
    const card = panel(
      box,
      'Workers AI savings',
      'Estimated difference for the same number of text tokens.',
    )
    const controls = add(card, 'div', '', 'costControls')
    function choice(title, options) {
      const label = add(controls, 'label', title)
      const select = add(label, 'select')
      for (const [value, name] of Object.entries(options)) select.add(new Option(name, value))
      select.onchange = render
      return select
    }
    const period = choice('Usage', {
      daily: 'Workspace · 24 hours',
      monthly: 'All projects · Month to date (VN)',
    })
    const names = { grok: 'Grok 4.7', astra: 'GPT-6.3 Astra' }
    const baseline = choice('Compare with', names)
    const result = add(card, 'div', '', 'costResult')
    result.setAttribute('aria-live', 'polite')
    const labels = { glm: 'GLM 4.7 Flash', granite: 'Granite 4.0 H Micro', gemma: 'Gemma 4 26B A4B' }
    const money = (value) => (value > 0 && value < 0.00001 ? '<$0.00001' : usd(value))
    const count = (n) => n.toLocaleString('en-US')
    function render() {
      result.replaceChildren()
      const rows = data[period.value]
      const [input, output] = data.rates[baseline.value]
      const compare = (row) => (row.i * input + row.o * output) / 1e6
      const sum = (key) => rows.reduce((total, row) => total + row[key], 0)
      const spent = sum('spent'),
        reference = compare({ i: sum('i'), o: sum('o') })
      const delta = reference - spent
      if (!reference)
        add(
          result,
          'p',
          'No priced text calls yet. Run a Workers AI chat or coding task to see an estimate.',
        )
      else {
        const headline = add(
          result,
          'strong',
          money(Math.abs(delta)) +
            (delta < 0 ? ' extra' : ' saved') +
            ' · ' +
            ((100 * Math.abs(delta)) / reference).toFixed(1) +
            '%',
        )
        if (delta < 0) headline.className = 'over'
        for (const [name, value] of [
          ['Workers AI', spent],
          [names[baseline.value], reference],
        ]) {
          add(result, 'div', name + ' · ' + money(value))
          const bar = add(result, 'progress')
          bar.setAttribute('aria-label', name + ' cost')
          bar.max = Math.max(spent, reference)
          bar.value = value
        }
        add(
          result,
          'p',
          count(sum('n')) +
            ' calls · ' +
            count(sum('i')) +
            ' input / ' +
            count(sum('o')) +
            ' output tokens',
        )
        for (const row of rows.filter((r) => r.n)) {
          const line = add(result, 'div', '', 'costLine')
          add(line, 'span', labels[row.model] + ' · ' + count(row.n))
          const diff = compare(row) - row.spent
          add(line, 'b', money(Math.abs(diff)) + (diff < 0 ? ' extra' : ' saved'))
          add(result, 'small', 'Spent ' + money(row.spent) + ' · Reference ' + money(compare(row)))
        }
      }
      if (sum('skipped'))
        add(result, 'p', count(sum('skipped')) + ' calls excluded for incomplete cost or token data.')
      add(
        result,
        'p',
        'Reference rates per million tokens · $' +
          input +
          ' input / $' +
          output +
          ' output. Estimates exclude caching discounts, free allowances, routing, media and infrastructure. Actual invoices may differ.',
      )
    }
    render()
    return baseline
  }
  async function external(path, key, header, body = {}) {
    const token = key.value.trim()
    key.value = ''
    if (!token) throw Error('Token required.')
    const r = await fetch('/api/' + path, {
      method: 'POST',
      headers: { 'X-Orange': '1', 'Content-Type': 'application/json', [header]: token },
      redirect: 'error',
      body: JSON.stringify(body),
    })
    const d = await r.json()
    if (!r.ok) throw Error(d.error || 'Connection failed.')
    return d
  }
  async function show(id) {
    dialog(
      id === 'home' ? 'Control center' : sections[id][0],
      '<div id="hub"><div id="crumb"></div><div id="hubBody"></div><p id="hubError" role="alert"></p></div>',
    )
    const box = popup.querySelector('#hubBody'),
      crumb = popup.querySelector('#crumb')
    if (id !== 'home') button(crumb, '← Control center', () => show('home'))
    add(crumb, 'small', s.repo || s.name)
    popup.scrollTop = 0
    if (id === 'home') {
      const grid = add(box, 'div', '', 'hubGrid')
      for (const [key, [title, hint]] of Object.entries(sections).slice(1)) {
        const btn = button(grid, title, () => show(key))
        const glyph = {
          map: 'GitBranch',
          prs: 'GitPullRequest',
          test: 'Check',
          queue: 'History',
          inbox: 'MessageSquare',
          cost: 'ChartNoAxesColumn',
          cloud: 'AppWindow',
          docs: 'FileText',
          memory: 'ScanSearch',
        }
        btn.insertAdjacentHTML('afterbegin', ctx.icon(glyph[key]))
        btn.dataset.section = key
        add(btn, 'small', hint)
      }
      const row = add(box, 'div', '', 'hubActions')
      button(row, 'Projects', tools.projects)
      button(row, 'Studio', tools.media)
      button(row, 'Deploy', tools.toolsPanel)
      return
    }
    if (id === 'map') {
      const render = () => {
        box.replaceChildren()
        const g = graph(s.paths, s.files)
        const f = panel(
          box,
          s.paths.length + ' files · ' + Object.keys(s.files).length + ' open',
          g.folders.map((x) => x.join(' × ')).join('   ·   '),
        )
        add(
          f,
          'p',
          'Only static imports from loaded files are analyzed. Dynamic imports and aliases may be missing.',
        )
        if (s.repo)
          button(f, 'Read 8 more files', async () => {
            const paths = s.paths
              .filter((x) => /\.(ts|js|tsx|jsx|py|mjs)$/.test(x) && !Object.hasOwn(s.files, x))
              .slice(0, 8)
            for (const path of paths) {
              const r = await git('file', { sha: s.sha, path })
              ctx.load(path, r.text)
            }
            render()
          })
        const graphBox = panel(
          box,
          'Internal dependencies',
          g.edges.length ? '' : 'No links found between open files.',
        )
        for (const [a, b] of g.edges.slice(0, 80)) {
          const row = add(graphBox, 'div', '', 'edge')
          for (const item of [a, b])
            button(row, item, () => {
              popup.close()
              return openFile(item)
            })
        }
        const meta = panel(
          box,
          'Packages and unresolved imports',
          g.externals.slice(0, 70).join(' · ') || '—',
        )
        button(meta, 'Draft review request', () =>
          apply(
            'Analyze impact, dependency cycles and tests needed for these files.\n' +
              JSON.stringify(g.edges).slice(0, 3500),
          ),
        )
      }
      render()
    }
    if (id === 'prs') {
      need()
      const prs = await git('prs')
      if (!prs.length) add(box, 'p', 'No open pull requests.')
      for (const pr of prs) {
        const item = panel(
          box,
          '#' + pr.number + ' · ' + pr.title,
          (pr.draft ? 'Draft · ' : '') + pr.sha.slice(0, 8),
        )
        const ref = { number: pr.number, sha: pr.sha }
        button(item, 'View changes', async () => {
          const data = await git('prInfo', ref)
          box.replaceChildren()
          button(box, '← Pull requests', () => show('prs'))
          const intro = panel(
            box,
            data.title,
            data.files.length +
              '/' +
              data.changed +
              ' files · ' +
              pr.sha.slice(0, 8) +
              ' · Up to 5,000 diff characters per file',
          )
          const link = add(intro, 'a', 'Full PR and logs on GitHub')
          link.href = 'https://github.com/' + s.repo + '/pull/' + pr.number + '/checks'
          link.target = '_blank'
          link.rel = 'noopener noreferrer'
          if (!data.checks.length) add(box, 'p', 'No CI results or insufficient Checks permissions.')
          for (const c of data.checks) {
            const check = panel(box, c.name + ' · ' + c.state, c.summary)
            button(check, 'Annotations', async () => {
              const result = await git('annotations', { ...ref, check: c.id })
              add(check, 'pre', result.map((x) => x.join(' · ')).join('\n') || 'No annotations.')
            })
          }
          for (const f of data.files) {
            const d = add(box, 'details')
            add(d, 'summary', f.name + ' · ' + f.changes)
            add(d, 'pre', f.patch || 'View full diff on GitHub.')
          }
          if (data.same)
            button(box, 'Build preview at PR commit', async () => {
              const tree = await git('previewTree', ref)
              const paths = tree.paths
              if (!paths.includes('index.html')) throw Error('Preview needs index.html at the root.')
              const files = {}
              for (const path of paths.slice(0, 18)) {
                files[path] = (await git('file', { path, sha: pr.sha })).text
              }
              const r = await api('build', { files, tool: 'vite' })
              if (!r.html) throw Error(r.stdout || 'Build failed.')
              const frame = add(box, 'iframe')
              frame.setAttribute('sandbox', 'allow-scripts')
              frame.title = 'Preview #' + pr.number
              frame.srcdoc = r.html
              frame.scrollIntoView({ block: 'nearest' })
            })
          const phrase = 'APPROVE ' + pr.number + ' ' + pr.sha.slice(0, 8)
          const approve = panel(
            box,
            'Submit review on GitHub',
            'Approval only. No merge. You cannot approve your own PR.',
          )
          const inp = field(approve, 'Enter ' + phrase)
          const submit = button(approve, 'Approve PR', async () => {
            await git('approve', { ...ref, confirm: inp.value })
            approve.replaceChildren()
            add(approve, 'b', 'Approval sent.')
          })
          submit.disabled = true
          inp.oninput = () =>
            (submit.disabled =
              inp.value !== phrase ||
              data.draft ||
              !data.checks.length ||
              data.checks.some((c) => !['success', 'neutral', 'skipped'].includes(c.state)))
        })
      }
    }
    if (id === 'test') {
      need()
      const f = panel(
        box,
        'Auto + Agent',
        'After a failed test the agent can patch once and rerun. API charges may apply.',
      )
      const repair = field(f, 'Allow one repair attempt', 'checkbox', s.repair)
      const cmd = field(f, 'Sandbox test command', 'text', s.test || '')
      button(f, 'Save for this tab', () => {
        s.repair = repair.checked
        s.test = cmd.value.trim().slice(0, 500)
        ctx.save()
        toast('Saved')
      })
      const t = panel(
        box,
        'Unit test · ' + (s.focus || 'No file open'),
        'Choose a JS, MJS or CJS file. Review code before running.',
      )
      button(t, 'Generate AI test', async () => {
        const r = await api('unit', { repo: s.repo, project: s.project, focus: s.focus, files: s.files })
        const code = field(t, 'orange.test.mjs', 'textarea', r.code)
        button(t, 'Run in sandbox', async () => {
          if (Object.hasOwn(s.files, 'orange.test.mjs')) throw Error('File already exists.')
          const out = await api('terminal', {
            files: { ...s.files, 'orange.test.mjs': code.value },
            cmd: 'node --test orange.test.mjs',
          })
          add(t, 'pre', 'Exit ' + out.exit + '\n' + out.stdout)
        })
        button(t, 'Add to workspace', () => {
          if (s.paths.includes('orange.test.mjs')) throw Error('File already exists.')
          ctx.load('orange.test.mjs', code.value, true)
          popup.close()
          return openFile('orange.test.mjs')
        })
      })
    }
    if (id === 'queue') {
      queue(box, ctx, { add, field, button, panel })
      if (!s.project) return
      const row = panel(
        box,
        'Scheduled review · ' + s.name,
        'Read up to six files from the latest default branch. Schedules run on the cron interval and may incur charges.',
      )
      const paths = Object.keys(s.files).slice(0, 6)
      add(row, 'p', paths.join(' · ') || 'Open files before scheduling.')
      const task = field(
        row,
        'Prompt',
        'textarea',
        'Review changes, identify regression risks and suggest tests. Mention affected files.',
      )
      const due = field(
        row,
        'Device time',
        'datetime-local',
        new Date(Date.now() + 300000 - new Date().getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16),
      )
      const period = add(row, 'select')
      for (const [n, v] of [
        ['Once', 0],
        ['Daily', 86400000],
        ['Weekly', 604800000],
      ])
        add(period, 'option', n).value = v
      const watch = field(row, 'Only rerun when SHA changes', 'checkbox', true)
      button(
        row,
        'Schedule',
        async () => {
          await api('plan', {
            project: s.project,
            due: new Date(due.value).getTime(),
            period: +period.value,
            watch: watch.checked,
            task: task.value,
            paths,
          })
          await show('queue')
        },
        'primary',
      )
      const data = await api('center')
      for (const x of data.plans.filter((p) => p.project === s.project)) {
        const el = panel(box, x.title, fmt(x.due) + ' · ' + x.state + ' · ' + (x.last || ''))
        if (x.job)
          button(el, 'Result', async () => {
            const r = await api('job', { id: x.job })
            add(el, 'pre', r.result?.summary || r.result?.error || r.state)
          })
        button(el, 'Remove schedule', async () => {
          if (confirm('Remove schedule? In-progress jobs will continue.')) {
            await api('plan', { project: s.project, remove: x.id })
            await show('queue')
          }
        })
      }
    }
    if (id === 'inbox') {
      const c = await api('center')
      const pref = panel(
        box,
        'Device notifications',
        'Install the app on your home screen if required. Push sends an update signal.',
      )
      async function register(clear) {
        if (!navigator.serviceWorker || !window.PushManager) throw Error('Web Push unavailable.')
        if (!clear && (await Notification.requestPermission()) !== 'granted')
          throw Error('Notifications permission missing.')
        await navigator.serviceWorker.register('/sw.js')
        const reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, reject) => setTimeout(() => reject(Error('Push setup failed.')), 7000)),
        ])
        let sub = await reg.pushManager.getSubscription()
        if (!sub && !clear) {
          const { pub } = await api('push', {})
          const data = Uint8Array.from(atob(pub.replaceAll('-', '+').replaceAll('_', '/')), (ch) =>
            ch.charCodeAt(0),
          )
          sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: data })
        }
        if (sub) {
          await api('push', { endpoint: sub.endpoint, clear })
          if (clear) await sub.unsubscribe()
        }
        add(pref, 'p', clear ? 'Disabled on this device.' : 'Push enabled.')
      }
      button(pref, 'Enable push', () => register(false))
      button(pref, 'Disable push', () => register(true))
      const tel = panel(
        box,
        'Telegram · ' + (c.telegram ? 'Enabled' : 'Disabled'),
        'The bot sends status, repo names or hostnames to the selected chat.',
      )
      if (c.telegram)
        button(tel, 'Disable Telegram', async () => {
          await api('telegram', { clear: true })
          await show('inbox')
        })
      else {
        const t = field(tel, 'Bot token', 'password'),
          ch = field(tel, 'Chat ID'),
          phrase = field(tel, 'Type ENABLE TELEGRAM')
        button(tel, 'Allow notifications', async () => {
          const token = t.value.trim()
          t.value = ''
          await api('telegram', { token, chat: ch.value.trim(), confirm: phrase.value })
          await show('inbox')
        })
      }
      const health = panel(
        box,
        'HTTP checks every 15 minutes',
        'Up to 30 public apps published from this workspace.',
      )
      if (!c.checks.length) add(health, 'p', 'No results yet.')
      for (const item of c.checks)
        add(
          health,
          'p',
          item.host +
            ' · ' +
            (item.status || 'Timeout') +
            ' · ' +
            item.ms +
            ' ms · ' +
            fmt(item.updated),
        )
      const inbox = panel(box, 'Recent events', c.alerts.length ? '' : 'No events yet.')
      for (const item of c.alerts)
        add(inbox, 'p', fmt(item.created) + ' · ' + item.kind + ' · ' + item.note)
    }
    if (id === 'cost') {
      const d = await api('finance')
      if (d.savings) {
        const ref = savings(box, d.savings)
        if (d.history) trends(box, d, { add, panel, usd, ref })
      }
      if (d.cacheStats) cacheReport(box, d.cacheStats, { add, panel })
      const a = panel(
        box,
        'Monthly project costs · Vietnam time',
        d.stats.priced +
          '/' +
          d.stats.n +
          ' priced calls. Daily linear projection excludes infrastructure.',
      )
      add(a, 'strong', usd(d.stats.spent) + '  →  ' + usd(d.forecast))
      button(a, 'Repository budgets', tools.board)
      for (const m of d.models)
        panel(
          box,
          m.model + ' · ' + usd(m.spent),
          m.n + ' calls · ' + m.ms + ' ms · ' + (m.quality ? m.quality + '/5' : 'No ratings'),
        )
      add(box, 'p', 'Background jobs · 24 hours · Estimates may omit incomplete steps.')
      for (const item of d.tasks) {
        const row = panel(
          box,
          item.repo + ' · ' + item.state,
          fmt(item.created) + ' · ' + (item.model || '—') + ' · ' + usd(item.cost),
        )
        if (item.state === 'done')
          for (let i = 1; i <= 5; i++)
            button(
              row,
              i + '★',
              async () => {
                await api('rate', { id: item.id, rating: i })
                await show('cost')
              },
              i === item.rating ? 'primary' : '',
            )
      }
    }
    if (id === 'cloud') {
      const a = panel(
        box,
        'Cloudflare',
        'Leave blank to use the token saved in Workers and Pages. A pasted token is used once for the workspace account.',
      )
      button(a, 'Workers and Pages', tools.fleet)
      const key = field(a, 'Cloudflare API token', 'password'),
        out = add(box, 'div')
      button(
        a,
        'Load resources and costs',
        async () => {
          const data = key.value.trim()
            ? await external('cloud', key, 'X-Deploy-Token')
            : await api('cloud', { useSaved: true })
          out.replaceChildren()
          for (const group of data) {
            const card = panel(
              out,
              group.name + (group.total != null ? ' · ' + group.total : ''),
              group.error || '',
            )
            if (group.items?.length) add(card, 'pre', group.items.join('\n'))
          }
        },
        'primary',
      )
    }
    if (id === 'docs') {
      const audio = panel(
        box,
        'Voice input',
        'Your browser may send audio to a speech service. Review the transcript first.',
      )
      const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
      const doc = panel(
        box,
        'Read a document',
        'Send a PDF, DOCX, XLSX or CSV up to 8 MB to the Worker for text extraction.',
      )
      const file = field(doc, 'Select file', 'file')
      file.accept = '.pdf,.docx,.xlsx,.csv'
      const design = panel(
        box,
        'Figma',
        'Read structure, dimensions, colors and fonts. Up to 100 nodes and three levels.',
      )
      const url = field(design, 'File or frame link'),
        key = field(design, 'Figma token', 'password')
      const text = field(box, 'Editable text', 'textarea')
      const set = (textValue) => {
        text.value = textValue
        text.focus()
      }
      if (Speech)
        button(audio, 'Start dictation', () => {
          const rec = new Speech()
          rec.lang = 'en-US'
          rec.onresult = (e) => {
            if (text.isConnected && popup.open) set(text.value + ' ' + e.results[0][0].transcript)
          }
          rec.onerror = () => add(audio, 'p', 'No speech detected.')
          rec.start()
          popup.addEventListener('close', () => rec.abort(), { once: true })
        })
      else add(audio, 'p', 'Unavailable. Try keyboard dictation.')
      button(doc, 'Extract text', async () => {
        const f = file.files[0]
        if (!f || f.size > 8000000) throw Error('Choose a file up to 8 MB.')
        const r = await fetch('/api/document', {
          method: 'POST',
          headers: { 'X-Orange': '1', 'X-Document': f.name.split('.').pop().toLowerCase() },
          redirect: 'error',
          body: f,
        })
        const d = await r.json()
        if (!r.ok) throw Error(d.error)
        set(d.text)
        if (d.truncated) add(doc, 'p', 'Limited to 16,000 characters.')
      })
      button(design, 'Read design', async () =>
        set((await external('figma', key, 'X-Figma-Token', { url: url.value })).text),
      )
      button(
        box,
        'Add to prompt',
        () => apply(text.value.slice(text.selectionStart, text.selectionEnd) || text.value),
        'primary',
      )
    }
    if (id === 'memory') {
      const cache = panel(
        box,
        'Context compression and cache',
        'Cache the first Ask response in a new project chat for one hour. Select Auto or Workers AI. Start a new chat with caching off for a fresh answer.',
      )
      const opt = field(
        cache,
        s.project ? 'Enable cache for this project' : 'Enable cache for this tab',
        'checkbox',
        s.cache,
      )
      const semantic = field(
        cache,
        'Reuse close paraphrases automatically',
        'checkbox',
        s.semantic && s.cache,
      )
      semantic.disabled = !opt.checked
      async function persist() {
        opt.disabled = semantic.disabled = true
        try {
          if (s.project)
            await api('cache/mode', {
              project: s.project,
              mode: !opt.checked ? 'off' : semantic.checked ? 'semantic' : 'exact',
            })
          s.cache = opt.checked
          s.semantic = semantic.checked
          ctx.save()
        } catch (e) {
          opt.checked = !!s.cache
          semantic.checked = !!s.semantic
          toast(e.message)
        } finally {
          opt.disabled = false
          semantic.disabled = !opt.checked
        }
      }
      semantic.onchange = persist
      add(
        cache,
        'p',
        'Exact hits use no model. Semantic matches require a BGE-M3 embedding and at least 96% similarity for supported explanation prompts. Similarity does not guarantee correctness.',
      )
      const compact = field(cache, 'Compress context', 'checkbox', s.compact !== false)
      compact.onchange = () => {
        s.compact = compact.checked
        ctx.save()
      }
      add(
        cache,
        'p',
        'Trim repeated history and narrow long files around named symbols in Ask. Edit requests keep the original source windows.',
      )
      opt.onchange = () => {
        if (!opt.checked) semantic.checked = false
        return persist()
      }
      const task = field(cache, 'Question', 'textarea', document.querySelector('#task').value)
      button(cache, 'Find similar answers', async () => {
        need()
        const rows = await api('similar', {
          model: document.querySelector('#model').value,
          workspaceDigest: await ctx.workspaceDigest(s.files),
          compact: s.compact !== false,
          task: task.value.trim(),
          files: ctx.context(s.files, s.focus, task.value.trim()),
          focus: s.focus,
          project: s.project,
          repo: s.repo,
          sha: s.sha,
        })
        if (!rows.length) add(cache, 'p', 'No matches in this context.')
        for (const r of rows) {
          const x = panel(cache, r.task, 'Similarity ' + Math.round(r.score * 100) + '%')
          add(x, 'pre', r.answer)
          button(x, 'Use as reference', () => apply(r.answer))
        }
      })
      if (s.project)
        button(cache, 'Clear project cache', async () => {
          const { cleared } = await api('cache/clear', { project: s.project })
          toast(cleared + ' cached answers removed')
          await show('memory')
        })
      const m = panel(
        box,
        'Read-only MCP',
        'Connect through Cloudflare Access as the workspace owner. Supports POST',
      )
      add(m, 'pre', location.origin + '/mcp\nprojects · project_summary')
    }
  }
  return show(initial)
}
