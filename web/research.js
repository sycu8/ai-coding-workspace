export async function readDocuments(files, progress = () => {}) {
  const list = Array.from(files)
  if (
    !list.length ||
    list.length > 5 ||
    list.some(
      (f) =>
        !f.size || f.size > 8000000 || !/[.](pdf|docx|xlsx|csv)$/i.test(f.name) || f.name.length > 200,
    )
  )
    throw Error('Choose 1–5 PDF, DOCX, XLSX or CSV files up to 8 MB each.')
  const rows = []
  for (const f of list) {
    progress('Reading ' + (rows.length + 1) + ' of ' + list.length + ' · ' + f.name)
    const r = await fetch('/api/document', {
      method: 'POST',
      headers: { 'X-Orange': '1', 'X-Document': f.name.split('.').pop().toLowerCase() },
      redirect: 'manual',
      body: f,
    })
    const d = await r.json().catch(() => null)
    if (!r.ok || !d?.text?.trim())
      throw Error(
        f.name + ' · ' + (d?.error || 'No readable text. Check access or use a text-based document.'),
      )
    rows.push({ name: f.name, text: d.text, truncated: !!d.truncated })
  }
  return rows
}

export function openResearch(dialog, popup, api, project, initial, files = []) {
  dialog(
    'Research',
    `<div id="research">
 <div class="researchActions"><button id="autoLookup" aria-pressed="false">Standard</button><button id="deepLookup" aria-pressed="false">Deep</button><button id="showLibrary" aria-expanded="false">Research Library</button></div>
 <div id="savedReports" hidden><label>Search report titles<input type="search" maxlength="220" id="filterReports"></label><button id="findReports">Search</button><div id="reportList"></div><button id="moreReports" hidden>Load more</button></div>
 <div id="brief">
 <p id="lookupHint"></p>
 <label id="topicField">Public search topic<input id="topic" maxlength="220" placeholder="Latest Workers AI pricing and availability"></label>
 <label>Private question<textarea id="question" rows="3" maxlength="3000" placeholder="Compare the evidence and flag contradictions"></textarea></label>
 <label>Documents · Optional<input type="file" id="researchFiles" multiple accept=".pdf,.docx,.xlsx,.csv"></label>
 <p>Up to 5 files, 8 MB and 16,000 extracted characters each. Workers AI processes your question and files. Only the public topic and search instructions go to OpenAI. Charges may apply.</p>
 <div id="fileNames"></div>
 <button id="runResearch" class="primary">Run analysis</button>
 </div><p id="researchStatus" role="status"></p>
 <div id="reportControls" hidden><label>Report title<input id="reportTitle" maxlength="220"></label>
 <p>Save the report and its sources in this workspace. The private question and files are excluded, but the report may quote them.</p>
 <button id="saveReportCopy">Save to library</button>
 <button id="reuseReport">Reuse as context</button>
 <button id="printReport" hidden>Print / Save PDF</button></div>
 <article id="researchResult"></article></div>`,
  )
  const $ = (id) => popup.querySelector('#' + id)
  const auto = $('autoLookup'),
    deep = $('deepLookup'),
    topic = $('topic'),
    question = $('question'),
    input = $('researchFiles'),
    run = $('runResearch'),
    status = $('researchStatus'),
    out = $('researchResult'),
    print = $('printReport')
  const showLibrary = $('showLibrary'),
    list = $('reportList'),
    shelf = $('savedReports'),
    brief = $('brief'),
    save = $('saveReportCopy'),
    reuse = $('reuseReport'),
    title = $('reportTitle'),
    controlsBox = $('reportControls'),
    more = $('moreReports'),
    find = $('findReports'),
    filter = $('filterReports')
  let mode,
    current,
    prior,
    offset = 0,
    query = ''
  const library = (op, body = {}) => api('research/library', { project, op, ...body })
  function toggleShelf(open) {
    shelf.hidden = !open
    brief.hidden = open
    showLibrary.setAttribute('aria-expanded', String(open))
  }
  function choose(m) {
    toggleShelf(false)
    mode = m === 'deep' ? 'deep' : 'standard'
    auto.setAttribute('aria-pressed', String(mode === 'standard'))
    deep.setAttribute('aria-pressed', String(mode === 'deep'))
    $('lookupHint').textContent =
      mode === 'deep'
        ? 'Two parallel searches for primary evidence and independent checks, then a combined report.'
        : 'Auto Web Search · Clef 2 decides whether to search once. Leave the topic blank for private analysis.'
    run.textContent = mode === 'deep' ? 'Run Deep Research' : 'Run Standard'
  }
  choose(initial)
  auto.onclick = () => choose('standard')
  deep.onclick = () => choose('deep')
  function action(button, fn) {
    button.onclick = async () => {
      button.disabled = true
      try {
        await fn()
      } catch (e) {
        status.textContent = e.message
      } finally {
        button.disabled = false
      }
    }
  }
  async function load(append = false) {
    if (!append) {
      offset = 0
      query = filter.value.trim()
      list.replaceChildren()
    }
    const data = await library('list', { search: query, offset })
    for (const item of data.items) {
      const row = document.createElement('div'),
        open = document.createElement('button'),
        remove = document.createElement('button')
      row.className = 'libraryRow'
      open.textContent =
        item.title + ' · ' + item.level + ' · ' + new Date(item.created).toLocaleDateString()
      remove.textContent = 'Delete'
      action(open, async () => {
        const report = await library('get', { id: item.id })
        display(report)
        status.textContent = 'Saved report · No new model calls'
      })
      action(remove, async () => {
        if (!confirm('Delete “' + item.title + '” from this library?')) return
        await library('delete', { id: item.id })
        if (current?.id === item.id) {
          out.replaceChildren()
          controlsBox.hidden = true
          current = null
        }
        await load()
      })
      row.append(open, remove)
      list.append(row)
    }
    offset += data.items.length
    more.hidden = !data.more
    status.textContent = offset
      ? project
        ? 'Project reports'
        : 'Workspace reports'
      : 'No saved reports found.'
  }
  action(showLibrary, async () => {
    toggleShelf(shelf.hidden)
    if (!shelf.hidden) await load()
  })
  action(find, () => load())
  action(more, () => load(true))
  filter.onkeydown = (e) => {
    if (e.key === 'Enter') find.click()
  }
  if (initial === 'library') showLibrary.click()
  action(save, async () => {
    if (current.id) return
    if (!title.value.trim()) throw Error('Enter a report title.')
    const pending = current,
      name = title.value.trim()
    const result = await library('save', { report: { ...pending, title: name } })
    if (current !== pending) return
    current.id = result.id
    current.title = title.value = name
    title.readOnly = true
    save.hidden = true
    out.querySelector('h2').textContent = current.title
    if (!shelf.hidden) await load()
    status.textContent = 'Saved to Research Library'
  })
  reuse.onclick = () => {
    const context = [
      current.created,
      current.answer,
      ...current.sources.map((s, i) => '[' + (i + 1) + '] ' + s.url),
    ].join('\n')
    input.value = ''
    files = []
    prior = {
      name: current.title.slice(0, 200),
      text: context.slice(0, 16000),
      truncated: context.length > 16000,
    }
    choose('standard')
    topic.value = ''
    question.value = ''
    renderFiles()
    question.focus()
  }
  function display(result, privateQuestion = '', documents = []) {
    current = result
    out.replaceChildren()
    controlsBox.hidden = false
    save.hidden = !!result.id
    title.value = result.title
    title.readOnly = !!result.id
    add('h2', result.title)
    add(
      'p',
      result.level.toUpperCase() +
        ' · ' +
        result.reason +
        ' · ' +
        new Date(result.created).toLocaleString(),
    )
    if (privateQuestion) add('p', privateQuestion)
    documents.forEach((d) =>
      add('div', d.name + (d.truncated ? ' · Truncated to 16,000 characters' : '')),
    )
    add('section', result.answer)
    if (result.sources.length) add('h3', 'Sources')
    result.sources.forEach((s, i) => {
      const url = new URL(s.url)
      if (url.protocol !== 'https:' || url.username || url.password) return
      const link = add('a', '[' + (i + 1) + '] ' + s.title + ' · ' + url.hostname)
      link.href = url.href
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    })
    for (const item of result.findings) {
      add('h3', item.role)
      add('p', item.checkedAt + ' · ' + item.references.map((n) => '[' + n + ']').join(' '))
      add('section', item.summary)
    }
    print.hidden = false
    controlsBox.scrollIntoView({ block: 'nearest' })
  }
  const renderFiles = () => {
    $('fileNames').textContent = files.map((f) => f.name).join(' · ')
    if (prior) {
      const clear = document.createElement('button')
      clear.textContent = 'Remove context · ' + prior.name
      clear.onclick = () => {
        prior = null
        renderFiles()
      }
      $('fileNames').append(clear)
    }
  }
  renderFiles()
  input.onchange = () => {
    files = Array.from(input.files)
    renderFiles()
  }
  function add(tag, text) {
    const el = document.createElement(tag)
    el.textContent = text
    out.append(el)
    return el
  }
  run.onclick = async () => {
    const publicTopic = topic.value.trim()
    if (mode === 'deep' && !publicTopic) {
      status.textContent = 'Enter a public topic first.'
      topic.focus()
      return
    }
    if (!publicTopic && !question.value.trim() && !files.length && !prior) {
      status.textContent = 'Add a question or document.'
      return
    }
    if (prior && files.length >= 5) {
      status.textContent = 'Use up to four files with a saved report.'
      return
    }
    const controls = [
      auto,
      deep,
      topic,
      question,
      input,
      run,
      showLibrary,
      ...$('fileNames').querySelectorAll('button'),
    ]
    controls.forEach((c) => (c.disabled = true))
    current = null
    out.replaceChildren()
    controlsBox.hidden = true
    print.hidden = true
    try {
      const documents = files.length ? await readDocuments(files, (m) => (status.textContent = m)) : []
      if (prior) documents.unshift(prior)
      if (!popup.open || !run.isConnected) return
      status.textContent = mode === 'deep' ? 'Searching and comparing evidence…' : 'Analyzing…'
      const result = await api('research', {
        project,
        mode,
        topic: publicTopic,
        question: question.value.trim(),
        documents,
      })
      if (!run.isConnected || !popup.open) return
      status.textContent = 'Report ready'
      display(
        { ...result, title: publicTopic || 'Document analysis', level: mode },
        question.value.trim(),
        documents,
      )
    } catch (e) {
      status.textContent = e.message
    } finally {
      controls.forEach((c) => (c.disabled = false))
    }
  }
  print.onclick = () => {
    const copy = out.cloneNode(true)
    copy.id = 'printResearch'
    document.body.append(copy)
    const clean = () => copy.remove()
    window.addEventListener('afterprint', clean, { once: true })
    window.print()
  }
}
