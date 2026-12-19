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
 <div class="researchActions"><button id="autoLookup" aria-pressed="false">Auto Web Search</button><button id="deepLookup" aria-pressed="false">Deep Research</button></div>
 <p id="lookupHint"></p>
 <label id="topicField">Public search topic<input id="topic" maxlength="220" placeholder="Latest Workers AI pricing and availability"></label>
 <label>Private question<textarea id="question" rows="3" maxlength="3000" placeholder="Compare the evidence and flag contradictions"></textarea></label>
 <label>Documents · Optional<input type="file" id="researchFiles" multiple accept=".pdf,.docx,.xlsx,.csv"></label>
 <p>Up to 5 files, 8 MB and 16,000 extracted characters each. Workers AI processes your question and files. Only the public topic and search instructions go to OpenAI. Charges may apply.</p>
 <div id="fileNames"></div>
 <button id="runResearch" class="primary">Run analysis</button>
 <p id="researchStatus" role="status"></p>
 <button id="printReport" hidden>Print / Save PDF</button>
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
  let mode
  function choose(m) {
    mode = m
    auto.setAttribute('aria-pressed', String(m === 'auto'))
    deep.setAttribute('aria-pressed', String(m === 'deep'))
    $('topicField').hidden = m === 'off'
    $('lookupHint').textContent =
      m === 'deep'
        ? 'Two parallel searches for primary evidence and independent checks, then a combined report.'
        : m === 'auto'
          ? 'Clef 2 decides if the public topic needs a live search. At most one search. Leave it blank for private analysis.'
          : 'Web search off. Analyze documents or a private question.'
    run.textContent = m === 'deep' ? 'Run Deep Research' : 'Run analysis'
  }
  choose(initial)
  auto.onclick = () => choose(mode === 'auto' ? 'off' : 'auto')
  deep.onclick = () => choose(mode === 'deep' ? 'off' : 'deep')
  const renderFiles = () => {
    $('fileNames').textContent = files.map((f) => f.name).join(' · ')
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
    const publicTopic = mode === 'off' ? '' : topic.value.trim()
    if (mode === 'deep' && !publicTopic) {
      status.textContent = 'Enter a public topic first.'
      topic.focus()
      return
    }
    if (!publicTopic && !question.value.trim() && !files.length) {
      status.textContent = 'Add a question or document.'
      return
    }
    const controls = [auto, deep, topic, question, input, run]
    controls.forEach((c) => (c.disabled = true))
    out.replaceChildren()
    print.hidden = true
    try {
      const documents = files.length ? await readDocuments(files, (m) => (status.textContent = m)) : []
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
      add('h2', publicTopic || 'Document analysis')
      add('p', result.reason + ' · ' + new Date(result.created).toLocaleString())
      if (question.value.trim()) add('p', question.value.trim())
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
      print.scrollIntoView({ block: 'nearest' })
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
