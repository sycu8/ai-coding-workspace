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
  if (mode === 'orchestrator') {
    if (!text.trim() || text.length > 4800) throw Error('Enter a brief of up to 4,800 characters.')
    return [{ mode: 'ask', model: 'orchestrator', task: text.trim() }]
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
          mode: mode === 'read' ? 'ask' : 'edit',
          model: mode === 'pair' ? 'pair' : 'workers',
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
    'Up to 10 concurrent agents across projects. Edits in the same repository wait their turn. Each proposal uses the original open files. No automatic apply, PR, merge or deploy.',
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
      for (const job of jobs) {
        const row = panel(
          list,
          job.repo + ' · ' + (job.stage || job.state),
          [job.model, job.task, new Date(job.created).toLocaleTimeString('en-US')]
            .filter(Boolean)
            .join(' · '),
        )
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
                ? result.summary +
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
        timer = setTimeout(() => refresh().catch((e) => (status.textContent = e.message)), 5000)
    } finally {
      loading = false
    }
  }
  button(card, 'Refresh jobs', refresh)
  if (s.project) {
    const mode = picker(add, card, 'Assignment', [
      ['read', 'Workers AI · Read tasks in parallel'],
      ['orchestrator', 'Agent Orchestrator · Clef 2'],
      ['team', 'Three specialists · One brief'],
      ['edit', 'Workers AI · Propose edits'],
      ['pair', 'GPT + Grok + Workers AI · Propose edits'],
    ])
    const prompt = field(card, 'One brief or up to 10 tasks, one per line', 'textarea')
    const note = add(card, 'p')
    mode.onchange = () => {
      note.textContent =
        s.repo +
        ' · ' +
        Object.keys(s.files).length +
        ' open files. ' +
        (mode.value === 'orchestrator'
          ? 'One brief. Clef 2 selects up to 10 specialists. GPT and Grok may receive code when configured. Workers AI combines findings. API charges may apply.'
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
        if (s.archived && tasks[0].mode === 'edit') throw Error('Archived repositories are read-only.')
        const snapshot = {
          project: s.project,
          repo: s.repo,
          sha: s.sha,
          focus: s.focus,
          files: { ...s.files },
          history: '',
          test: '',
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
