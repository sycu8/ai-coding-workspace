export function commands({ dialog, popup, state, icon, latest, mobile, publicDemo }) {
  const items = [
    ['mobileterm', 'Terminal', 'SquareTerminal'],
    ['changes', 'Changes & diff', 'GitCompare'],
    ['projects', 'Switch project', 'GitBranch'],
    ['memory', 'Project Brain · Memory', 'History'],
    ['copyLatest', 'Copy last answer', 'FileText'],
    ['rememberLatest', 'Remember last answer', 'MessageSquare'],
    ['center', 'Control center', 'AppWindow'],
    ['toolsPanel', 'Build & deploy', 'AppWindow'],
    ['usage', 'Performance & costs', 'ChartNoAxesColumn'],
    ['autoWeb', 'Standard research', 'ScanSearch'],
    ['deepResearch', 'Deep research', 'ScanSearch'],
    ['researchLibrary', 'Research library', 'FileText'],
    ['documents', 'Documents & voice', 'FileText'],
    ['media', 'Images, video & OCR', 'Smartphone'],
    ['apps', 'Cloudflare apps', 'AppWindow'],
    ['keys', 'API keys', 'KeyRound'],
    ['connect', 'GitHub settings', 'GitBranch'],
    ['download', 'Download ZIP', 'Download'],
    ['help', 'Help & shortcuts', 'CircleHelp'],
    ['logout', 'Sign out', 'LogOut'],
  ].filter(
    ([act]) =>
      !(
        (act === 'copyLatest' && !latest) ||
        (act === 'memory' && !state.project) ||
        (act === 'rememberLatest' && (!latest || !state.project)) ||
        (act === 'mobileterm' && !mobile) ||
        (publicDemo && !['changes', 'download', 'help'].includes(act))
      ),
  )
  dialog(
    'Workspace',
    '<input id="findCommand" type="search" autocomplete="off" aria-label="Find actions and files" placeholder="Find actions and files…"><div id="commandList"></div>',
  )
  const field = popup.querySelector('#findCommand'),
    list = popup.querySelector('#commandList')
  let index = 0
  function highlight() {
    Array.from(list.children).forEach((b, i) => b.classList.toggle('selected', i === index))
    list.children[index]?.scrollIntoView({ block: 'nearest' })
  }
  function draw() {
    list.replaceChildren()
    index = 0
    const query = field.value.trim().toLowerCase()
    function add(label, glyph, key, value) {
      const b = document.createElement('button')
      b.innerHTML = icon(glyph)
      const name = document.createElement('span')
      name.textContent = label
      b.append(name)
      b.dataset[key] = value
      b.onclick = () => popup.close()
      list.append(b)
    }
    for (const [act, label, glyph] of items)
      if (label.toLowerCase().includes(query)) add(label, glyph, 'act', act)
    if (query)
      for (const [i, path] of state.paths.entries()) {
        if (path.toLowerCase().includes(query)) add(path, 'FileCode2', 'path', String(i))
        if (list.children.length >= 40) break
      }
    if (!list.children.length) list.textContent = 'No matches'
    highlight()
  }
  field.oninput = draw
  field.onkeydown = (e) => {
    const count = list.children.length
    if (!count) return
    if (e.key === 'Enter') {
      e.preventDefault()
      list.children[index].click()
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      index = (index + (e.key === 'ArrowUp' ? -1 : 1) + count) % count
      highlight()
    }
  }
  draw()
  field.focus()
}
