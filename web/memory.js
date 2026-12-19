export function memoryEditor(root, api, project, record, events, sha, latest) {
  root.innerHTML = `<div class="memHead"><b>Long-term memory</b><small id="memCount"></small></div>
 <p>Pin two rules to include every time. Up to three pinned or relevant entries accompany each request in this project.</p>
 <div id="memList"></div>
 <details id="memForm"><summary>Add a memory</summary>
 <select aria-label="Memory type" id="memKind"><option>Decision</option><option>Architecture</option><option>Milestone</option></select>
 <textarea id="memText" maxlength="600" rows="4" placeholder="What should future tasks remember?"></textarea>
 <label><input type="checkbox" id="memPin"> Always include</label>
 <div class="row"><button id="memSave" class="primary">Save entry</button><button id="memCancel">Cancel</button></div></details>
 <p role="status" id="memStatus"></p>
 <details id="memHistory"><summary>Project history</summary><input type="search" maxlength="100" placeholder="Search all tasks and answers" aria-label="Search project history" id="memQuery"><div id="memEvents"></div></details>`
  const $ = (id) => root.querySelector('#' + id)
  const form = $('memForm'),
    text = $('memText'),
    pin = $('memPin'),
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
  function edit(entry) {
    editing = entry?.id
    text.value = entry?.text || ''
    kind.value = entry?.kind || 'Decision'
    pin.checked = !!entry?.pinned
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
      status.textContent = data.op === 'delete' ? 'Entry removed.' : 'Entry saved.'
    } catch (e) {
      status.textContent = e.message
    } finally {
      working = false
    }
  }
  function draw() {
    list.replaceChildren()
    $('memCount').textContent = record.entries.length + ' / 40'
    for (const item of record.entries) {
      const row = el(list, 'details', '')
      el(row, 'summary', (item.pinned ? 'Pinned · ' : '') + item.kind + ' · ' + item.text.slice(0, 65))
      el(row, 'p', item.text)
      el(row, 'small', new Date(item.created).toLocaleString() + ' · ' + item.sha.slice(0, 8))
      el(row, 'button', 'Edit').onclick = () => edit(item)
      el(row, 'button', 'Delete').onclick = () => {
        if (confirm('Delete this memory?')) change({ op: 'delete', id: item.id })
      }
    }
  }
  $('memSave').onclick = () =>
    change({ op: 'save', id: editing, text: text.value, pinned: pin.checked, kind: kind.value })
  $('memCancel').onclick = () => edit(null)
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
  if (latest) edit({ text: latest.slice(0, 600) })
}
