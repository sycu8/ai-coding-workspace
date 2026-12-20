import { commits, insights } from './intelligence'
function element(parent, tag, text, cls) {
  const node = document.createElement(tag)
  node.textContent = text
  if (cls) node.className = cls
  parent.append(node)
  return node
}

export function brain(root, api, project, progress, events, openEntry, watch, workspace) {
  const $ = (id) => root.querySelector('#' + id)
  const tabs = [
    ['brainView', 'Overview'],
    ['localView', 'Memory'],
    ['globalView', 'Global Memory'],
    ['insightsView', 'Insights'],
    ['agentView', 'Agent'],
  ]
  const loadInsights = insights(root, api, project, watch, workspace)
  let loading = false,
    library
  function select(id) {
    for (const [name] of tabs) {
      $(name).hidden = name !== id
      $(name + 'Btn').setAttribute('aria-pressed', String(name === id))
    }
    if (id === 'insightsView') loadInsights()
    if (id === 'globalView') request({ op: 'list' })
  }
  for (const [id, title] of tabs) {
    const tab = element($('brainTabs'), 'button', title)
    tab.id = id + 'Btn'
    tab.setAttribute('aria-controls', id)
    tab.onclick = () => select(id)
  }
  function edit(item) {
    select('localView')
    openEntry(item)
  }
  function draw(entries) {
    const view = $('brainView')
    view.replaceChildren()
    const header = element(view, 'div', '', 'brainScope')
    element(header, 'strong', project.repo)
    element(header, 'small', project.private ? 'Private project' : 'Public repository')
    const activity = element(view, 'section', '', 'brainActivity')
    element(activity, 'strong', 'Agent activity · Last 24 hours')
    const row = element(activity, 'div', '', 'brainMetrics')
    for (const [key, name] of [
      ['total', 'Tasks'],
      ['done', 'Completed'],
      ['active', 'In progress'],
      ['failed', 'Errors'],
    ]) {
      const cell = element(row, 'div', '')
      element(cell, 'b', progress?.[key] ?? '—')
      element(cell, 'small', name)
    }
    if (events.length) {
      const last = element(activity, 'div', '', 'brainLatest')
      element(last, 'small', 'Latest exchange · ' + new Date(events[0].created).toLocaleString())
      element(last, 'div', events[0].task.slice(0, 160))
    }
    commits(view, project, watch)
    const grid = element(view, 'div', '', 'brainGrid')
    for (const [kind, title, tip] of [
      ['Goal', 'Goals', 'What should this project achieve?'],
      ['Architecture', 'Architecture', 'Record a system or design constraint.'],
      ['Decision', 'Decisions', 'Capture an agreed choice.'],
      ['Milestone', 'Milestones', 'Record a verified result.'],
    ]) {
      const card = element(grid, 'section', '', 'brainCard')
      const heading = element(card, 'div', '', 'memHead')
      const items = entries.filter((e) => e.kind === kind)
      element(heading, 'strong', title + ' · ' + items.length)
      const add = element(heading, 'button', '+ Add')
      add.setAttribute('aria-label', 'Add ' + kind)
      add.onclick = () => edit({ kind })
      if (!items.length) element(card, 'small', tip)
      function show(parent, item) {
        const detail = element(parent, 'details', '')
        element(detail, 'summary', item.text.slice(0, 96) + (item.text.length > 96 ? '…' : ''))
        element(detail, 'p', item.text)
        element(
          detail,
          'small',
          (item.auto ? 'Clef 2' : 'Manual') + ' · ' + new Date(item.created).toLocaleDateString(),
        )
        element(detail, 'button', 'Edit').onclick = () => edit(item)
      }
      items.slice(0, 2).forEach((item) => show(card, item))
      if (items.length > 2) {
        const more = element(card, 'details', '')
        element(more, 'summary', 'Show ' + (items.length - 2) + ' more')
        items.slice(2).forEach((item) => show(more, item))
      }
    }
  }
  const status = $('guideStatus')
  async function request(payload) {
    if (loading) return
    loading = true
    status.textContent = 'Updating…'
    try {
      library = await api('global-memory', {
        project: project.id,
        version: library?.version,
        ...payload,
      })
      if (!root.isConnected) return
      if (payload.op === 'share') $('guideText').value = ''
      status.textContent = library.items.filter((x) => x.enabled).length + ' / 8 enabled in this project'
      const list = $('guideList')
      list.replaceChildren()
      if (!library.items.length) element(list, 'p', 'No shared technical notes yet.')
      for (const item of library.items) {
        const card = element(list, 'article', '', 'brainCard')
        element(
          card,
          'small',
          item.own
            ? item.paused
              ? 'Paused · Source unavailable'
              : 'Shared from this project'
            : item.enabled
              ? 'Enabled in this project'
              : 'Available · Off',
        )
        element(card, 'p', item.text)
        if (item.own) {
          element(card, 'button', 'Revoke').onclick = () => {
            if (
              confirm(
                'Stop including this note in future requests across all projects? Past answers will stay in history.',
              )
            )
              request({ op: 'revoke', id: item.id })
          }
        } else {
          const button = element(card, 'button', item.enabled ? 'Disable' : 'Use in this project')
          button.onclick = () => request({ op: 'use', id: item.id, enabled: !item.enabled })
        }
      }
    } catch (e) {
      status.textContent = e.message
    } finally {
      loading = false
    }
  }
  $('guideRefresh').onclick = () => request({ op: 'list' })
  $('guideForm').hidden = !!(project.private || project.archived)
  $('guideShare').onclick = () => {
    const text = $('guideText').value.trim()
    if (!library || loading) return
    if (text.length < 15) {
      status.textContent = 'Enter at least 15 characters.'
      return
    }
    if (
      confirm(
        'Make this note available to other projects in your workspace? Confirm it contains no private data.\n\n' +
          text,
      )
    )
      request({ op: 'share', text, reviewed: true })
  }
  select('brainView')
  function prepare(text) {
    select('globalView')
    $('guideForm').open = true
    $('guideText').value = text.slice(0, 320)
    $('guideText').focus()
  }
  return { draw, select, prepare }
}
