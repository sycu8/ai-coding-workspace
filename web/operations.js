import { intent } from './intent.js'
function picker(add, parent, title, choices) {
  const select = add(add(parent, 'label', title), 'select')
  for (const [value, text] of choices) select.add(new Option(text, value))
  return select
}

export function trends(box, data, { add, panel, usd, ref }) {
  const card = panel(
    box,
    'Project cost history',
    'Vietnam time · Up to 12 months of recorded project activity. Gaps indicate missing activity or unavailable records.',
  )
  if (!data.history.length) {
    add(card, 'p', 'No project activity recorded yet.')
    return
  }
  const controls = add(card, 'div', '', 'costControls')
  const repos = [...new Set(data.history.map((r) => r.repo))].sort()
  const repo = picker(add, controls, 'Repository', [
    ['', 'All repositories'],
    ...repos.map((r) => [r, r]),
  ])
  const periods = [...new Set(data.history.map((r) => r.day.slice(0, 7)))].sort().reverse()
  const period = picker(add, controls, 'Group by', [
    ['', 'Monthly'],
    ...periods.map((m) => [m, 'Daily · ' + m]),
  ])
  const chart = add(card, 'div', '', 'trendChart')
  const render = () => {
    chart.replaceChildren()
    const groups = new Map()
    for (const r of data.history) {
      if ((repo.value && repo.value !== r.repo) || !r.day.startsWith(period.value)) continue
      const key = r.day.slice(0, period.value ? 10 : 7)
      const g = groups.get(key) || { n: 0, priced: 0, total: 0, workers: 0, i: 0, o: 0 }
      for (const k of Object.keys(g)) g[k] += r[k] ?? 0
      groups.set(key, g)
    }
    const [a, b] = data.savings.rates[ref.value]
    const rows = Array.from(groups, ([date, g]) => ({
      ...g,
      date,
      delta: (g.i * a + g.o * b) / 1e6 - g.workers,
    })).sort((x, y) => y.date.localeCompare(x.date))
    if (!rows.length) {
      add(chart, 'p', 'No records for this selection.')
      return
    }
    const max = Math.max(0.000001, ...rows.flatMap((r) => [r.total, Math.abs(r.delta)]))
    add(
      chart,
      'p',
      'All priced calls vs estimated text savings against ' +
        ref.selectedOptions[0].text +
        '. Both bars use the same USD scale.',
    )
    for (const r of rows) {
      const line = add(chart, 'section')
      add(line, 'b', r.date + ' · ' + r.priced + '/' + r.n + ' priced')
      for (const [label, value] of [
        ['Spend', r.priced ? r.total : null],
        [r.delta < 0 ? 'Extra' : 'Saved', r.i + r.o ? Math.abs(r.delta) : null],
      ]) {
        const row = add(line, 'div', '', 'costBar')
        add(row, 'span', label)
        const bar = add(row, 'progress')
        bar.max = max
        bar.value = value || 0
        bar.setAttribute('aria-label', r.date + ' ' + label)
        if (label === 'Extra') bar.className = 'extra'
        add(row, 'span', value > 0 && value < 0.00001 ? '<$0.00001' : usd(value))
      }
    }
  }
  repo.onchange = period.onchange = render
  ref.addEventListener('change', render)
  render()
}

export function assignment(text, mode, models) {
  if (mode === 'orchestrator' || mode === 'crew') {
    if (!text.trim() || text.length > 4800) throw Error('Enter a brief of up to 4,800 characters.')
    return [{ mode: mode === 'crew' ? 'edit' : 'ask', model: mode, task: text.trim() }]
  }
  const prompts = text
    .trim()
    .split(/\n/)
    .map((x) => x.trim())
    .filter(Boolean)
  if (!prompts.length || prompts.length > 10) throw Error('Enter one to ten tasks.')
  if (mode === 'team' && prompts.length !== 1) throw Error('Use one brief for the three specialists.')
  const tasks =
    mode === 'team'
      ? [
          'Architect — propose a plan',
          'Developer — suggest implementation details',
          'Reviewer — identify risks and tests',
        ].map((role, i) => ({
          task: role + ' · ' + prompts[0],
          model: models.includes(['astra', 'grok', 'workers'][i])
            ? ['astra', 'grok', 'workers'][i]
            : 'workers',
          mode: 'ask',
        }))
      : prompts.map((task) => ({
          task,
          mode:
            mode === 'auto'
              ? intent(task) === 'edit'
                ? 'edit'
                : 'ask'
              : mode === 'read'
                ? 'ask'
                : 'edit',
          model: mode === 'auto' ? 'auto' : mode === 'pair' ? 'pair' : 'workers',
        }))
  if (tasks.some((x) => x.task.length > 4800))
    throw Error('Keep each task under 4,800 characters including role instructions.')
  return tasks
}

export function queue(box, ctx, { add, field, button, panel }) {
  const { state: s, api, models } = ctx
  const card = panel(
    box,
    'Parallel agents',
    'Up to 10 concurrent agents across projects. Edits in the same repository wait their turn. Each proposal uses the original open files. Only Team coding can open a draft PR. Merge and deployment require review.',
  )
  const list = add(box, 'div', '', 'agentList')
  const status = add(card, 'p')
  let loading = false,
    timer
  async function refresh() {
    if (loading || !list.isConnected) return
    clearTimeout(timer)
    loading = true
    try {
      const jobs = await api('queue')
      const open = new Map(
        Array.from(list.querySelectorAll('pre'), (el) => [el.dataset.job, el.textContent]),
      )
      const expanded = new Set(
        Array.from(list.querySelectorAll('details[open]'), (el) => el.dataset.task),
      )
      list.replaceChildren()
      const active = jobs.filter((j) => ['queued', 'running'].includes(j.state))
      add(
        list,
        'b',
        active.filter((j) => j.state === 'running').length +
          ' running · ' +
          active.filter((j) => j.state === 'queued').length +
          ' queued · Latest project jobs (24h)',
      )
      const all = jobs.flatMap((j) => (j.agents ? JSON.parse(j.agents) : []))
      if (all.length) {
        const totals = add(list, 'div', '', 'agentTotals')
        for (const [label, value] of [
          ['Specialists running', all.filter((x) => x.state === 'running').length],
          ['Input tokens', all.reduce((n, x) => n + (x.input || 0), 0).toLocaleString('en-US')],
          ['Output tokens', all.reduce((n, x) => n + (x.output || 0), 0).toLocaleString('en-US')],
          ['Estimated cost', '$' + all.reduce((n, x) => n + (x.cost || 0), 0).toFixed(5)],
        ]) {
          const tile = add(totals, 'div')
          add(tile, 'small', label)
          add(tile, 'b', value)
        }
        add(
          list,
          'small',
          'Reported specialist usage in this list · Excludes routing, synthesis and embeddings. Active jobs refresh every 2 seconds.',
        )
      }
      for (const job of jobs) {
        const row = panel(
          list,
          job.repo + ' · ' + (job.stage || job.state),
          [job.model, job.task, new Date(job.created).toLocaleTimeString('en-US')]
            .filter(Boolean)
            .join(' · '),
        )
        if (job.timeline) {
          const items = JSON.parse(job.timeline)
          if (items.length) {
            const section = add(row, 'details', '', 'execution')
            section.dataset.task = job.id
            section.open = expanded.has(job.id)
            add(section, 'summary', 'Activity · ' + items.length + ' steps')
            const steps = add(section, 'ol')
            for (const item of items) {
              const li = add(steps, 'li')
              add(li, 'time', new Date(item.at).toLocaleTimeString([], { hour12: false }))
              add(li, 'span', item.label)
            }
          }
        }
        if (job.agents) {
          const agents = JSON.parse(job.agents),
            shared = JSON.parse(job.shared || '{}')
          const done = agents.filter((x) => ['done', 'error', 'skipped'].includes(x.state)).length
          const section = add(row, 'section', '', 'agentStats')
          add(section, 'b', done + ' / ' + agents.length + ' finished · Shared memory')
          add(
            section,
            'small',
            (shared.history || 0) + ' history · ' + (shared.vectors || 0) + ' vector matches',
          )
          const progress = add(section, 'progress')
          progress.max = agents.length
          progress.value = done
          progress.setAttribute('aria-label', 'Specialists finished')
          for (const agent of agents) {
            const line = add(section, 'div', '', 'agentMetric')
            add(line, 'b', agent.role + ' · ' + (agent.model || 'pending'))
            add(line, 'span', agent.state)
            add(line, 'small', agent.action || '')
            add(
              line,
              'small',
              (agent.input ?? '—') +
                ' in / ' +
                (agent.output ?? '—') +
                ' out · ' +
                (agent.cost == null ? 'Cost pending or unavailable' : '$' + agent.cost.toFixed(6)),
            )
          }
        }
        if (job.pr && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(job.pr)) {
          const link = add(row, 'a', 'Open draft PR')
          link.href = job.pr
          link.target = '_blank'
          link.rel = 'noopener noreferrer'
        }
        if (job.notice) add(row, 'p', job.notice)
        if (active.includes(job))
          button(row, 'Cancel', async () => {
            await api('job', { id: job.id, cancel: true })
            await refresh()
          })
        else if (['done', 'error'].includes(job.state)) {
          if (open.has(job.id)) add(row, 'pre', open.get(job.id)).dataset.job = job.id
          button(row, open.has(job.id) ? 'Hide result' : 'View result', async (btn) => {
            const old = row.querySelector('pre')
            if (old) {
              old.remove()
              btn.textContent = 'View result'
              return
            }
            const { result } = await api('job', { id: job.id })
            add(
              row,
              'pre',
              result?.specialists
                ? (result.pr?.branches?.map((x) => x.name).join('\n') || result.publishError || '') +
                    '\n' +
                    result.summary +
                    '\n\n' +
                    result.route +
                    '\n\n' +
                    result.specialists
                      .map((x) => x.role + ' · ' + x.model + '\n' + x.summary)
                      .join('\n\n')
                : JSON.stringify(result, null, 2),
            ).dataset.job = job.id
            btn.textContent = 'Hide result'
          })
        }
      }
      if (active.length || jobs.some((j) => j.state === 'stopping'))
        timer = setTimeout(() => refresh().catch((e) => (status.textContent = e.message)), 2000)
    } finally {
      loading = false
    }
  }
  button(card, 'Refresh jobs', refresh)
  if (s.project) {
    const mode = picker(add, card, 'Assignment', [
      ['auto', 'Auto · Clef 2'],
      ['read', 'Workers AI · Read tasks in parallel'],
      ['orchestrator', 'Agent Orchestrator · Clef 2'],
      ['crew', 'Team coding · Branches + draft PR'],
      ['team', 'Three specialists · One brief'],
      ['edit', 'Workers AI · Propose edits'],
      ['pair', 'GPT + Grok + Workers AI · Propose edits'],
    ])
    const prompt = field(card, 'One brief or up to 10 tasks, one per line', 'textarea')
    const settings = add(card, 'div', '', 'crewSettings')
    const command = field(settings, 'Combined sandbox test', 'text', s.test || '')
    const consent = field(
      settings,
      'Create GitHub branches and one draft PR after checks pass',
      'checkbox',
      false,
    )
    const note = add(card, 'p')
    mode.onchange = () => {
      settings.hidden = mode.value !== 'crew'
      consent.checked = false
      if (mode.value === 'crew') {
        note.textContent =
          s.repo +
          ' · Shared memory saves short team summaries. Clef 2 assigns open files to specialists. Each contributor gets a branch. GitHub workflows may run. Configured GPT and Grok providers may receive code and incur charges.'
        return
      }
      note.textContent =
        s.repo +
        ' · ' +
        Object.keys(s.files).length +
        ' open files. ' +
        (mode.value === 'auto'
          ? 'Clef 2 selects the model and approach. Edits stay as proposals. Connected providers may receive code and incur charges.'
          : mode.value === 'orchestrator'
            ? 'One brief. Shared memory saves short team summaries. Clef 2 selects up to 10 specialists. GPT and Grok may receive code when configured. Workers AI combines findings. API charges may apply.'
            : mode.value === 'team'
              ? 'Three independent analyses. Architect uses GPT, developer uses Grok and reviewer uses Workers AI. Missing keys fall back to Workers AI. External API charges may apply.'
              : mode.value === 'pair'
                ? 'Uses available provider keys. Each task can incur planning, edit and review costs.'
                : 'Uses Workers AI. Usage charges may apply.')
    }
    mode.onchange()
    button(
      card,
      'Queue tasks',
      async () => {
        if (!Object.keys(s.files).length) throw Error('Open project files first.')
        const tasks = assignment(prompt.value, mode.value, models)
        if (s.archived && tasks.some((t) => t.mode === 'edit'))
          throw Error('Archived repositories are read-only.')
        const snapshot = {
          project: s.project,
          repo: s.repo,
          sha: s.sha,
          focus: s.focus,
          files: { ...s.files },
          history: '',
          test: '',
        }
        if (mode.value === 'crew') {
          if (!consent.checked || !command.value.trim())
            throw Error('Confirm draft creation and provide a test command.')
          if (
            !s.sha ||
            !s.base ||
            Object.keys(s.files).some((path) => s.files[path] !== s.baseFiles?.[path])
          )
            throw Error('Refresh the project and use clean files.')
          Object.assign(snapshot, { createDraft: true, base: s.base, test: command.value.trim() })
          consent.checked = false
        }
        let sent = 0
        prompt.disabled = mode.disabled = true
        try {
          for (const task of tasks) {
            await api('run', { ...snapshot, ...task })
            sent++
            status.textContent = sent + ' of ' + tasks.length + ' accepted'
          }
          prompt.value = ''
        } catch (e) {
          prompt.value =
            mode.value === 'team'
              ? ''
              : tasks
                  .slice(sent)
                  .map((t) => t.task)
                  .join('\n')
          status.textContent = sent + ' confirmed. Check the queue before retrying.'
          throw e
        } finally {
          prompt.disabled = mode.disabled = false
          await refresh()
        }
      },
      'primary',
    )
  } else add(card, 'p', 'Open a project to assign tasks or schedule reviews.')
  refresh().catch((e) => (status.textContent = e.message))
}

export function cacheReport(box, data, { add, panel }) {
  const card = panel(box, 'Cache performance', 'Eligible Ask lookups · Vietnam time')
  card.classList.add('cacheReport')
  const controls = add(card, 'div', '', 'costControls')
  const repo = picker(add, controls, 'Repository', [
    ['', 'All repositories'],
    ...[...new Set(data.rows.map((r) => r.repo))].sort().map((r) => [r, r]),
  ])
  const period = picker(add, controls, 'Period', [
    ['30', 'Last 30 days'],
    ['7', 'Last 7 days'],
    ['1', 'Today'],
  ])
  const result = add(card, 'div')
  result.setAttribute('aria-live', 'polite')
  function draw() {
    result.replaceChildren()
    const rows = data.rows.filter(
      (r) =>
        (!repo.value || r.repo === repo.value) &&
        r.date > data.today - Number(period.value) &&
        r.date <= data.today,
    )
    const sum = (k) => rows.reduce((n, r) => n + (r[k] ?? 0), 0)
    const hits = sum('exact') + sum('semantic'),
      total = hits + sum('miss')
    if (!total) {
      add(result, 'p', 'No eligible cache lookups in this period.')
      return
    }
    const fmt = (n) => n.toLocaleString('en-US')
    const tiles = add(result, 'div', '', 'agentTotals')
    for (const [label, value] of [
      ['Hit rate', ((100 * hits) / total).toFixed(1) + '%'],
      ['Hits / lookups', fmt(hits) + ' / ' + fmt(total)],
      ['Input tokens reused', fmt(sum('input'))],
      ['Output tokens reused', fmt(sum('output'))],
    ]) {
      const tile = add(tiles, 'div')
      add(tile, 'small', label)
      add(tile, 'b', value)
    }
    add(
      result,
      'p',
      fmt(sum('exact')) +
        ' exact · ' +
        fmt(sum('semantic')) +
        ' semantic · ' +
        fmt(sum('miss')) +
        ' misses',
    )
    add(result, 'strong', fmt(sum('input') + sum('output')) + ' tokens reused')
    const names = {
      grok: 'Grok 4.7',
      astra: 'GPT-6.3 Astra',
      glm: 'GLM 4.7 Flash',
      gemma: 'Gemma 4',
      granite: 'Granite Micro',
    }
    const money = (v) => '$' + v.toFixed(8)
    const byModel = Object.entries(names)
      .map(([model, name]) => ({ name, hits: sum(model + 'Hits'), usd: sum(model + 'Ticks') / 1e10 }))
      .filter((m) => m.hits)
      .sort((a, b) => b.usd - a.usd)
    const gross = byModel.reduce((s, m) => s + m.usd, 0)
    const missing = hits - byModel.reduce((s, m) => s + m.hits, 0)
    const overhead = (sum('embeddings') * 0.0118) / 1e6
    add(result, 'h4', 'Estimated USD saved by model')
    for (const m of byModel) {
      const line = add(result, 'div', '', 'costLine')
      add(line, 'span', m.name + ' · ' + fmt(m.hits) + ' hits')
      add(line, 'b', money(m.usd))
      const bar = add(result, 'progress')
      bar.setAttribute('aria-label', m.name + ' share of gross savings')
      bar.max = gross || 1
      bar.value = m.usd
    }
    if (missing) add(result, 'p', fmt(missing) + ' hits without model pricing excluded.')
    add(result, 'p', 'Gross ' + money(gross) + ' · Recorded embeddings ' + money(overhead))
    if (!missing && !sum('unknownEmbeddings'))
      add(
        result,
        'strong',
        gross >= overhead
          ? 'Net savings ' + money(gross - overhead)
          : 'Net extra cost ' + money(overhead - gross),
      )
    else add(result, 'p', 'Net savings unavailable until pricing and embedding usage are complete.')

    add(
      result,
      'p',
      'Based on original provider usage. A fresh answer may use different tokens.' +
        (sum('unmetered')
          ? ' Hits excluded from token totals due to missing usage: ' + fmt(sum('unmetered')) + '.'
          : ''),
    )
    add(
      result,
      'p',
      'Embedding tokens reported separately: ' +
        fmt(sum('embeddings')) +
        (sum('unknownEmbeddings')
          ? ' · Unknown usage for ' + fmt(sum('unknownEmbeddings')) + ' lookups'
          : ''),
    )
  }
  repo.onchange = period.onchange = draw
  draw()
}
