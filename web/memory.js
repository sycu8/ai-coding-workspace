import { brain } from './brain'
export function memoryEditor(root, api, info, record, events, sha, latest, progress, watch, workspace) {
  const project = info.id
  root.innerHTML = `<div id="brainTabs" role="group" aria-label="Project Brain views"></div>
 <div id="brainView"></div><div id="insightsView" hidden></div><div id="agentView" hidden></div>
 <div id="globalView" hidden>
 <div class="memHead"><b>Global Memory</b><button id="guideRefresh">Refresh</button></div>
 <p>Only reviewed technical notes from public repositories can be shared. Enable each note separately to include it in this project’s prompts. Shared notes may reach your selected model provider.</p>
 <details id="guideForm"><summary>Share a technical note</summary>
 <p>Write a general rule. Omit project names, links, personal data and credentials. Sharing creates a separate workspace note.</p>
 <textarea id="guideText" rows="3" aria-label="Technical note" maxlength="320" placeholder="For example, make retries safe by using idempotent writes."></textarea>
 <button id="guideShare" class="primary">Review and share</button></details>
 <p role="status" id="guideStatus"></p><div id="guideList"></div></div>
 <div id="localView" hidden><div class="memHead"><b>Long-term memory</b><small id="memCount"></small></div>
 <p>Always on · Every project chat and Agent prompt includes all saved entries. Clef 2 consolidates related automatic entries after completion. Manual notes stay protected. Restore previous entries from the timeline.</p>
 <div id="memList"></div>
 <details id="memForm"><summary>Add a memory</summary>
 <select aria-label="Memory type" id="memKind"><option>Decision</option><option>Architecture</option><option>Milestone</option><option>Goal</option></select>
 <textarea id="memText" maxlength="600" rows="4" placeholder="What should future tasks remember?"></textarea>

 <div class="row"><button id="memSave" class="primary">Save entry</button><button id="memCancel">Cancel</button></div></details>
 <p role="status" id="memStatus"></p>
 <details id="memTimeline"><summary>Memory timeline</summary><p>Preview or restore the last 30 versions. Removed entries remain in older versions.</p><div id="memVersions"></div></details>
 <details id="memHistory"><summary>Project history</summary><input type="search" maxlength="100" placeholder="Search all tasks and answers" aria-label="Search project history" id="memQuery"><div id="memEvents"></div></details></div>`
  const $ = (id) => root.querySelector('#' + id)
  const form = $('memForm'),
    text = $('memText'),
    kind = $('memKind'),
    list = $('memList'),
    status = $('memStatus')
  let editing,
    working = false
  function el(parent, tag, value) {
    const node = document.createElement(tag)
    node.textContent = value
    parent.append(node)
    return node
  }
  const dashboard = brain(root, api, info, progress, events, edit, watch, workspace)
  function edit(entry) {
    editing = entry?.id
    text.value = entry?.text || ''
    kind.value = entry?.kind || 'Decision'

    form.open = !!entry
    form.querySelector('summary').textContent = editing ? 'Edit memory' : 'Add a memory'
    if (entry) text.focus()
  }
  async function change(data) {
    if (working) return
    working = true
    try {
      record = await api('knowledge', { project, sha, version: record.version, ...data })
      edit(null)
      draw()
      status.textContent =
        data.op === 'delete'
          ? 'Entry removed.'
          : data.op === 'restore'
            ? 'Memory restored as a new version.'
            : 'Entry saved.'
      if ($('memTimeline').open) await loadTimeline()
    } catch (e) {
      status.textContent = e.message
    } finally {
      working = false
    }
  }
  function draw() {
    dashboard.draw(record.entries)
    list.replaceChildren()
    $('memCount').textContent = record.entries.length + ' / 40'
    for (const item of record.entries) {
      const row = el(list, 'details', '')
      el(
        row,
        'summary',
        (item.auto ? 'Clef 2 · ' : 'Saved · ') + item.kind + ' · ' + item.text.slice(0, 65),
      )
      el(row, 'p', item.text)
      el(row, 'small', new Date(item.created).toLocaleString() + ' · ' + item.sha.slice(0, 8))
      el(row, 'button', 'Edit').onclick = () => edit(item)
      if (
        !info.private &&
        !info.archived &&
        !item.auto &&
        ['Architecture', 'Decision'].includes(item.kind)
      ) {
        el(row, 'button', 'Prepare shared note').onclick = () => dashboard.prepare(item.text)
      }
      el(row, 'button', 'Delete').onclick = () => {
        if (confirm('Remove this entry from active memory? Older versions still contain it.'))
          change({ op: 'delete', id: item.id })
      }
    }
  }
  $('memSave').onclick = () =>
    change({ op: 'save', id: editing, text: text.value, pinned: true, kind: kind.value })
  $('memCancel').onclick = () => edit(null)
  const revisions = $('memVersions')
  let request = 0
  async function loadTimeline() {
    const token = ++request
    revisions.textContent = 'Loading…'
    try {
      const rows = await api('memory-timeline', { project })
      if (token !== request || !root.isConnected) return
      revisions.textContent = rows.length ? '' : 'History starts with the next saved change.'
      for (const row of rows) {
        const item = el(revisions, 'details', '')
        const current = row.version === record.version
        el(
          item,
          'summary',
          (current ? 'Current · ' : '') +
            row.action +
            ' · ' +
            (row.created ? new Date(row.created).toLocaleString() : row.count + ' entries'),
        )
        if (row.label) el(item, 'small', row.label)
        item.ontoggle = async () => {
          if (!item.open || item.dataset.loaded) return
          item.dataset.loaded = '1'
          const preview = el(item, 'div', 'Loading preview…')
          try {
            const version = await api('memory-timeline', { project, target: row.version })
            if (token !== request || !item.isConnected) return
            preview.textContent = version.entries.length ? '' : 'Empty memory'
            for (const entry of version.entries) {
              el(preview, 'p', (entry.auto ? 'Clef 2 · ' : '') + entry.kind + ' · ' + entry.text)
            }
            if (!current) {
              const restore = el(item, 'button', 'Restore version')
              restore.onclick = () => {
                if (
                  confirm(
                    'Restore ' +
                      row.count +
                      ' saved entries? This replaces the active memory and creates a new version. Code and project instructions stay unchanged.',
                  )
                )
                  change({ op: 'restore', target: row.version })
              }
            }
          } catch (e) {
            preview.textContent = e.message
            delete item.dataset.loaded
          }
        }
      }
    } catch (e) {
      if (token === request) revisions.textContent = e.message
    }
  }
  $('memTimeline').ontoggle = () => {
    if ($('memTimeline').open) loadTimeline()
  }

  function history(rows) {
    const area = $('memEvents')
    area.replaceChildren()
    if (!rows.length) el(area, 'p', 'No matching tasks.')
    for (const ev of rows) {
      const detail = el(area, 'details', '')
      el(detail, 'summary', ev.task.slice(0, 90))
      el(detail, 'small', new Date(ev.created).toLocaleDateString() + ' · ' + ev.sha.slice(0, 8))
      el(detail, 'pre', ev.answer)
      el(detail, 'button', 'Save excerpt').onclick = () => edit({ text: ev.answer.slice(0, 600) })
    }
  }
  let debounce
  $('memQuery').oninput = () => {
    clearTimeout(debounce)
    const query = $('memQuery').value.trim()
    if (!query) return history(events)
    debounce = setTimeout(async () => {
      try {
        const rows = await api('project-history', { project, query })
        if (root.isConnected && query === $('memQuery').value.trim()) history(rows)
      } catch (e) {
        status.textContent = e.message
      }
    }, 350)
  }
  draw()
  history(events)
  if (latest) {
    dashboard.select('localView')
    edit({ text: latest.slice(0, 600) })
  }
}
