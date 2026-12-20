import { rates } from './economy.ts'
export type Files = Record<string, string>
export const models = {
  glm: '@cf/zai-org/glm-4.7-flash',
  granite: '@cf/ibm-granite/granite-4.0-h-micro',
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
    throw Error('Maximum 100 files per session.')
  for (const [p, c] of Object.entries(files))
    if (
      !valid(p) ||
      ['constructor', '__proto__', 'prototype'].includes(p) ||
      typeof c !== 'string' ||
      c.length > 55000 ||
      c.includes('\0')
    )
      throw Error('Invalid or oversized file.')
  if (JSON.stringify(files).length > 320000) throw Error('Choose fewer files.')
  return files
}
export function context(
  files: Files,
  focus: string,
  task: string,
  limit = 9500,
  preferred: string[] = [],
) {
  const words = [...new Set(task.toLowerCase().match(/[\p{L}\d_.-]{3,}/gu) || [])].slice(0, 24)
  const ranked = Object.keys(files).map((path) => {
    const name = path.toLowerCase(),
      body = files[path].toLowerCase()
    const score =
      (preferred.includes(path) ? 500 - 30 * preferred.indexOf(path) : 0) +
      Number(path === focus) * 20 +
      words.reduce((n, w) => n + (name.includes(w) ? 5 : body.includes(w) ? 1 : 0), 0)
    return { path, score }
  })
  const chosen: Files = Object.create(null)
  const top = ranked.sort((a, b) => b.score - a.score)
  // Share the window across targeted files, redistributing unused space from short files.
  const count = Math.min(preferred.length, Math.floor(limit / 350), 10)
  const shares = new Map<string, number>()
  let remaining = limit
  for (const [i, { path }] of top
    .slice(0, Math.max(0, count))
    .sort((a, b) => files[a.path].length - files[b.path].length)
    .entries()) {
    const size = Math.min(files[path].length, Math.floor(remaining / (count - i)))
    shares.set(path, size)
    remaining -= size
  }
  for (const { path: p } of top) {
    if (limit < 100 && !shares.has(p)) break
    const data = files[p],
      size = shares.get(p) ?? limit
    let start = 0
    if (data.length > size) {
      const body = data.toLowerCase()
      const at = words.map((w) => body.indexOf(w)).find((i) => i >= 0) ?? 0
      start = Math.min(data.length - size, Math.max(0, at - Math.floor(size / 3)))
    }
    chosen[p] = data.slice(start, start + size)
    limit -= chosen[p].length
  }
  return chosen
}
export function apply(files: Files, edits: { path: string; before: string; after: string }[]) {
  if (!Array.isArray(edits) || edits.length > 12) throw Error('Invalid edits.')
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
      throw Error('Could not match a unique snippet. Narrow the change.')
    next[e.path] = next[e.path].replace(e.before, () => e.after)
  }
  return clean(next)
}
export const comparisonRates = { grok: [2, 6], astra: [8, 40] } as const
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
  let [a, b] = (
    {
      clef: [0.24, 0],
      ...rates,
      ...comparisonRates,
    } as any
  )[model]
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
