const number = (n) => Number(n || 0).toLocaleString('en-US')
function add(parent, tag, value, cls) {
  const x = document.createElement(tag)
  x.textContent = value
  if (cls) x.className = cls
  parent.append(x)
  return x
}
function metric(parent, name, value, hint) {
  const card = add(parent, 'section', '', 'brainCard')
  add(card, 'small', name)
  add(card, 'b', value, 'metricValue')
  add(card, 'small', hint)
}
export function insights(root, api, project, watch, workspace) {
  const $ = (id) => root.querySelector('#' + id)
  const page = $('insightsView'),
    agent = $('agentView')
  page.innerHTML = `<div class="memHead"><strong>Memory Intelligence</strong><select id="period" aria-label="Reporting period"><option value="1">Today</option><option value="7" selected>7 days</option><option value="30">30 days</option></select></div>
 <p id="insightStatus" role="status"></p><div id="insightMetrics" class="brainGrid"></div>
 <p>Memory token estimates use four characters per token. Cache reuse shows original metered tokens and is counted separately. Costs use the configured rates. Days start at midnight in Vietnam.</p>
 <details id="quality"><summary>Rate current Clef 2 entries</summary><div id="ratings"></div></details>`
  let seq = 0
  async function load(extra = {}) {
    const ticket = ++seq
    $('insightStatus').textContent = 'Loading…'
    try {
      const data = await api('memory-stats', {
        project: project.id,
        days: Number($('period').value),
        ...extra,
      })
      if (!root.isConnected || seq !== ticket) return
      const grid = $('insightMetrics'),
        ratings = $('ratings'),
        c = data.clef
      grid.replaceChildren()
      ratings.replaceChildren()
      $('insightStatus').textContent = number(data.calls) + ' model requests with memory'
      metric(
        grid,
        'Estimated tokens saved',
        '≈ ' + number(data.saved),
        'Duplicate memory removed · ≈ ' + number(data.input) + ' tokens included',
      )
      metric(
        grid,
        'Answer cache reuse',
        number(data.reused),
        number(data.unknown) + ' hits without token counts',
      )
      metric(
        grid,
        'Clef 2 memory cost',
        c.priced || !c.calls ? '$' + Number(c.usd).toFixed(6) : 'Unknown',
        number(c.tokens) + ' input tokens · ' + c.priced + '/' + c.calls + ' calls priced',
      )
      metric(
        grid,
        'Current memory quality',
        data.rated ? Math.round((100 * data.useful) / data.rated) + '% useful' : 'Unrated',
        data.useful +
          ' useful · ' +
          data.rated +
          ' rated · ' +
          data.automatic.length +
          ' automatic ' +
          (data.automatic.length === 1 ? 'note' : 'notes'),
      )
      if (!data.automatic.length) add(ratings, 'p', 'No automatic entries to rate.')
      for (const item of data.automatic) {
        const card = add(ratings, 'div', '', 'brainCard')
        add(card, 'p', item.text)
        for (const [rating, label] of [
          ['useful', 'Useful'],
          ['incorrect', 'Needs correction'],
        ]) {
          const button = add(card, 'button', label)
          button.setAttribute('aria-pressed', String(rating === item.rating))
          button.onclick = () => load({ id: item.id, version: data.version, rating })
        }
      }
    } catch (e) {
      if (seq === ticket) $('insightStatus').textContent = e.message
    }
  }
  $('period').onchange = () => load()
  const cfg = watch?.policy || { version: '', paths: [], test: '', enabled: false }
  agent.innerHTML = `<div class="memHead"><strong>Autonomous Agent</strong><b id="agentMode"></b></div>
 <p>Review the current default branch on the next sync and each new head after that. Only reviewed, tested fixes can open a draft. You decide whether to merge. No automatic approval, merge or deployment.</p>
 <div id="lastReview"></div>
 <label for="reviewPaths">Source and test paths · One per line, up to 8</label>
 <textarea rows="4" id="reviewPaths" placeholder="src/app.js&#10;tests/app.test.js"></textarea>
 <label for="reviewTest">Offline sandbox test command</label>
 <input id="reviewTest" type="text" maxlength="500" placeholder="Enter your existing test command">
 <p>Each run uses the committed files listed above, never unsaved edits. Test files stay read-only. Use a saved GitHub connection. GitHub Actions may run on draft branches. Model and sandbox usage apply. Never include credentials.</p>
 <div class="row"><button class="primary" id="enableReview">Enable draft reviews</button><button id="stopReview">Turn off</button></div><p id="reviewStatus" role="status"></p>`
  $('reviewPaths').value = (cfg.paths?.length ? cfg.paths : workspace.paths.slice(0, 8)).join('\n')
  $('reviewTest').value = cfg.test || workspace.test || ''
  function mode() {
    $('agentMode').textContent = cfg.enabled ? 'Draft only' : 'Off'
    $('stopReview').hidden = !cfg.enabled
    $('enableReview').textContent = cfg.enabled ? 'Update scope' : 'Enable draft reviews'
  }
  mode()
  const last = watch?.last
  if (last) {
    const card = add($('lastReview'), 'div', '', 'brainCard')
    add(card, 'strong', 'Latest review · ' + (last.stage || last.state))
    add(card, 'small', ' · ' + new Date(last.created).toLocaleString())
    add(
      card,
      'p',
      last.summary ||
        (last.state === 'error' ? 'Review stopped. Check budget, permissions and files.' : ''),
    )
    if (last.draft?.startsWith('https://github.com/' + project.repo + '/pull/')) {
      const link = add(card, 'a', 'Review draft on GitHub ↗')
      link.href = last.draft
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
  }
  async function save(enabled) {
    const paths = $('reviewPaths')
      .value.split('\n')
      .map((v) => v.trim())
      .filter(Boolean)
    const test = $('reviewTest').value.trim()
    const status = $('reviewStatus')
    if (enabled && (!paths.length || !test)) {
      status.textContent = 'Choose paths and a test command first.'
      return
    }
    if (
      enabled &&
      !confirm(
        'Allow draft PRs for ' +
          project.repo +
          ' on ' +
          project.branch +
          '?\n\n' +
          paths.join('\n') +
          '\n\nTest: ' +
          test +
          '\n\nMerge remains your decision.',
      )
    )
      return
    $('enableReview').disabled = $('stopReview').disabled = true
    try {
      const response = await api('brain-settings', {
        project: project.id,
        repo: project.repo,
        base: project.branch,
        version: cfg.version,
        enabled,
        paths,
        test,
        confirm: enabled ? 'DRAFT ONLY' : '',
      })
      Object.assign(cfg, response)
      mode()
      status.textContent = enabled
        ? 'Draft-only review enabled for the next eligible commit.'
        : 'Automatic reviews disabled.'
    } catch (e) {
      status.textContent = e.message
    } finally {
      $('enableReview').disabled = $('stopReview').disabled = false
    }
  }
  $('enableReview').onclick = () => save(true)
  $('stopReview').onclick = () => save(false)
  return load
}

export function commits(parent, project, watch) {
  const area = add(parent, 'section', '', 'brainCard headWatch')
  add(area, 'strong', 'GitHub · ' + project.branch)
  if (watch?.approved) add(area, 'p', watch.approved)
  if (watch?.issue) add(area, 'p', watch.issue)
  if (!watch?.heads?.length) {
    add(area, 'p', 'Waiting for the next GitHub sync. Checks run every 15 minutes.')
    return
  }
  for (const [i, h] of watch.heads.entries()) {
    const row = add(area, 'details', '')
    row.open = i === 0
    add(row, 'summary', h.sha.slice(0, 8) + ' · ' + (h.subject || 'Commit'))
    const link = add(row, 'a', 'Open commit ↗')
    link.href = 'https://github.com/' + project.repo + '/commit/' + h.sha
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    add(
      row,
      'small',
      '  +' + number(h.added) + ' / −' + number(h.removed) + ' · ' + new Date(h.at).toLocaleString(),
    )
    if (h.paths.length) add(row, 'div', h.paths.join(' · '), 'reviewFiles')
  }
  add(
    area,
    'small',
    'Last checked ' + new Date(watch.checked).toLocaleString() + ' · Observed branch heads',
  )
}
