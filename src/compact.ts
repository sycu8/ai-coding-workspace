// Preserve verbatim spans for edits, quoted code and indentation-sensitive content.
export function compress(history: string) {
  if (/^\s*(?:```|~~~)|^\s+\S/m.test(history)) return history
  const lines = history.split('\n')
  return lines
    .filter((line, i) => line.length < 80 || line !== lines[i - 1])
    .join('\n')
    .replace(/\n{4,}/g, '\n\n')
}

// Include the file header and neighboring lines around an explicit identifier.
// Ambiguous or broad requests keep the regular context window.
function excerpt(text: string, task: string) {
  if (
    text.length < 3200 ||
    /\b(entire|all|whole|full|overview|review|complete)\b|toàn bộ|tất cả/i.test(task)
  )
    return text
  const words = [...new Set(task.match(/[a-zA-Z_$][\w$]{3,}/g) || [])].filter(
    (w) => /[a-z][A-Z]|[_$]|[A-Z]{2}/.test(w) || task.includes('`' + w + '`'),
  )
  if (!words.length || words.length > 4) return text
  const lines = text.split('\n')
  if (lines.length < 60) return text
  const keep = new Set<number>([0, 1, 2, 3, 4])
  for (const word of words) {
    let hits = 0
    for (let i = 0; i < lines.length; i++)
      if (lines[i].includes(word)) {
        if (++hits > 4) return text
        let end = i + 18
        if (
          /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|def|const|let|interface|type)\s/.test(
            lines[i],
          )
        ) {
          let next = i + 1
          while (
            next < lines.length &&
            !/^(?:export\s+|(?:async\s+)?(?:function|class|def|const|let|interface|type)\s)/.test(
              lines[next],
            )
          )
            next++
          end = Math.max(end, next - 1)
        }
        for (let j = Math.max(0, i - 10); j <= Math.min(lines.length - 1, end); j++) keep.add(j)
      }
    if (!hits) return text
  }
  const result: string[] = []
  let last = -1
  for (const n of [...keep].sort((a, b) => a - b)) {
    if (n > last + 1) result.push('[… lines ' + (last + 2) + '–' + n + ' omitted …]')
    result.push(lines[n])
    last = n
  }
  if (last < lines.length - 1) result.push('[… remaining lines omitted …]')
  const compact = result.join('\n')
  return compact.length < text.length * 0.85 ? compact : text
}
export function minimize(data: any, mode: string) {
  const memory = data.projectMemory
  if (memory) {
    const seen = new Set<string>()
    memory.history = memory.history.filter((entry: any) => {
      const key = JSON.stringify(entry)
      if (seen.has(key)) return false
      seen.add(key)
      return !(
        Array.isArray(entry) &&
        entry.length === 3 &&
        entry[2]?.length >= 80 &&
        data.history.includes(entry[2]) &&
        data.history.includes(entry[1])
      )
    })
    const snippets = new Set<string>()
    memory.related = memory.related.filter(([path, s]: string[]) => {
      const k = JSON.stringify([path, s])
      if (snippets.has(k) || data.files[path]?.includes(s)) return false
      snippets.add(k)
      return true
    })
  }
  if (mode === 'ask')
    for (const path of Object.keys(data.files)) data.files[path] = excerpt(data.files[path], data.task)
  return JSON.stringify(data)
}
