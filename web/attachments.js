import { secretPattern } from '../src/projects'
import { readDocuments } from './research'

const doc = /\.(pdf|docx|xlsx|csv)$/i
const plain =
  /\.(txt|md|mdx|json|xml|html?|css|scss|js|jsx|ts|tsx|mjs|cjs|vue|svelte|py|rb|rs|go|java|kt|swift|cs|c|cpp|h|php|sql|sh|yaml|yml|toml|ini|log|diff|patch)$/i
export const audiovisual = (f) => /^(image|video|audio)\//.test(f.type)
export function combine(current, incoming) {
  const batch = [...current, ...incoming]
  if (batch.length > 5) throw Error('Attach up to five files at a time.')
  const seen = new Set()
  for (const f of batch) {
    if (
      !f.size ||
      f.name.length > 200 ||
      /^(\.env|\.dev\.vars)|credentials|secret|[\u0000-\u001f]/i.test(f.name) ||
      secretPattern.test(f.name)
    )
      throw Error('Remove empty or sensitive files.')
    const name = f.name.toLowerCase()
    if (seen.has(name)) throw Error('Duplicate file name. Rename one file first.')
    seen.add(name)
    if (audiovisual(f)) {
      if (f.size > 250000000) throw Error('Use media up to 250 MB.')
    } else if (doc.test(name)) {
      if (f.size > 8000000) throw Error('Documents must be 8 MB or smaller.')
    } else if (!plain.test(name) || f.size > 55000)
      throw Error('Use supported text or code files up to 55 KB, or PDF, DOCX, XLSX and CSV.')
  }
  return batch
}
export async function readBatch(files) {
  const result = []
  for (const file of files) {
    if (doc.test(file.name)) continue
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (!text.trim() || text.includes('\0') || secretPattern.test(text))
      throw Error('Remove blank, binary or sensitive files.')
    result.push({ name: file.name, text })
  }
  const docs = files.filter((f) => doc.test(f.name))
  if (docs.length) result.push(...(await readDocuments(docs)))
  return files.map((f) => {
    const item = result.find((r) => r.name === f.name)
    return {
      name: item.name,
      text: item.text.slice(0, 16000),
      truncated: !!item.truncated || item.text.length > 16000,
    }
  })
}
export function attachmentTray({ root, composer, picker, current, busy, notify, media, refresh }) {
  const batches = new WeakMap()
  const list = () => batches.get(current()) || []
  function draw() {
    root.replaceChildren()
    for (const f of list()) {
      const row = document.createElement('span')
      const label = document.createElement(audiovisual(f) ? 'button' : 'span')
      label.textContent = f.name
      if (audiovisual(f)) {
        label.title = 'Analyze in AI Studio'
        label.onclick = () => media(f)
      }
      const remove = document.createElement('button')
      remove.textContent = '×'
      remove.setAttribute('aria-label', 'Remove ' + f.name)
      remove.onclick = () => {
        if (busy()) return
        batches.set(
          current(),
          list().filter((v) => v !== f),
        )
        draw()
        refresh()
      }
      row.append(label, remove)
      root.append(row)
    }
    if (list().length) {
      const hint = document.createElement('small')
      hint.textContent = list().some(audiovisual)
        ? 'Tap media to analyze each item. Remove it before sending text.'
        : 'Read-only · Up to 8,000 characters shared across files. Long files may be shortened.'
      root.append(hint)
    }
  }
  function add(files) {
    if (busy()) return notify('Wait for the current task.')
    try {
      const next = combine(list(), files)
      if (next.length === 1 && audiovisual(next[0])) return media(next[0])
      batches.set(current(), next)
      draw()
      refresh()
      composer.querySelector('textarea').focus()
    } catch (e) {
      notify(e.message)
    }
  }
  for (const type of ['drop', 'paste', 'dragover'])
    composer.addEventListener(type, (e) => {
      const data = e.clipboardData || e.dataTransfer
      if (!data?.types.includes('Files') && !data?.files.length) return
      e.preventDefault()
      if (type !== 'dragover' && data.files.length) add(Array.from(data.files))
    })
  picker.onchange = () => {
    if (picker.files.length) add(Array.from(picker.files))
    picker.value = ''
  }
  return {
    draw,
    list,
    clear: () => {
      batches.delete(current())
      draw()
    },
  }
}
