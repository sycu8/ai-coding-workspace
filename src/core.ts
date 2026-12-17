export type Files = Record<string, string>
export const models = {
  clef: '@cf/cloudflare/clef-2',
  gemma: '@cf/google/gemma-4-26b-a4b-it',
  astra: 'gpt-6.3-astra',
  grok: 'grok-4.7',
}
export function valid(path: string) {
  return (
    typeof path === 'string' &&
    path.length < 200 &&
    path
      .split('/')
      .every(
        (p) =>
          /^[\w@.-][\w@. +()-]*$/u.test(p) &&
          !/^([.]+|\.git.*|\.env.*|node_modules|vendor|dist|build|coverage|.*(?:\.pem|\.key|\.p12|\.lock|\.map)|.*credentials.*|.*secret.*|.*\.npmrc|.*\.dev\.vars.*|package-lock.json)$/i.test(
            p,
          ),
      )
  )
}
export function clean(files: Files) {
  if (!files || Array.isArray(files) || typeof files !== 'object' || Object.keys(files).length > 100)
    throw Error('Tối đa 100 tệp mỗi phiên.')
  for (const [p, c] of Object.entries(files))
    if (
      !valid(p) ||
      ['constructor', '__proto__', 'prototype'].includes(p) ||
      typeof c !== 'string' ||
      c.length > 55000 ||
      c.includes('\0')
    )
      throw Error('Tệp không hợp lệ hoặc quá lớn.')
  if (JSON.stringify(files).length > 320000) throw Error('Hãy chọn ít tệp hơn cho phiên này.')
  return files
}
export function context(files: Files, focus: string, task: string, limit = 9500) {
  const words = [...new Set(task.toLowerCase().match(/[\p{L}\d_.-]{3,}/gu) || [])].slice(0, 24)
  const score = (p: string) =>
    Number(p === focus) * 20 +
    words.reduce(
      (n, w) => n + (p.toLowerCase().includes(w) ? 5 : files[p].toLowerCase().includes(w) ? 1 : 0),
      0,
    )
  const chosen: Files = Object.create(null)
  for (const p of Object.keys(files).sort((a, b) => score(b) - score(a))) {
    if (limit < 100) break
    let data = files[p],
      start = 0
    if (data.length > limit) {
      let at = words.map((w) => data.toLowerCase().indexOf(w)).find((i) => i >= 0) ?? 0
      start = Math.max(0, at - Math.floor(limit / 3))
    }
    chosen[p] = data.slice(start, start + limit)
    limit -= chosen[p].length + p.length
  }
  return chosen
}
export function apply(files: Files, edits: { path: string; before: string; after: string }[]) {
  if (!Array.isArray(edits) || edits.length > 12) throw Error('Danh sách thay đổi không hợp lệ.')
  const next = { ...files }
  for (const e of edits) {
    if (
      !valid(e.path) ||
      typeof e.before !== 'string' ||
      typeof e.after !== 'string' ||
      !Object.hasOwn(next, e.path) ||
      !e.before ||
      next[e.path].split(e.before).length !== 2
    )
      throw Error('Không tìm thấy đoạn mã duy nhất để sửa. Hãy thu hẹp yêu cầu.')
    next[e.path] = next[e.path].replace(e.before, () => e.after)
  }
  return clean(next)
}
export function price(model: string, usage: any) {
  let input = Number(usage?.input_tokens ?? usage?.prompt_tokens),
    output = model === 'clef' ? 0 : Number(usage?.output_tokens ?? usage?.completion_tokens)
  if (
    model === 'grok' &&
    usage?.cost_in_usd_ticks != null &&
    Number.isFinite(Number(usage.cost_in_usd_ticks))
  )
    return Number(usage.cost_in_usd_ticks) / 1e10
  if (!Number.isFinite(input + output)) return null
  let [a, b] = ({ clef: [0.24, 0], gemma: [0.1, 0.3], grok: [2, 6], astra: [8, 40] } as any)[model]
  const cached = Math.min(
    input,
    Number(
      usage?.input_tokens_details?.cached_tokens ?? usage?.prompt_tokens_details?.cached_tokens ?? 0,
    ),
  )
  const rate = model === 'astra' ? 0.4 : model === 'grok' ? 0.5 : a
  const extra = model === 'grok' ? Number(usage?.completion_tokens_details?.reasoning_tokens ?? 0) : 0
  return (a * (input - cached) + rate * cached + b * (output + extra)) / 1e6
}
