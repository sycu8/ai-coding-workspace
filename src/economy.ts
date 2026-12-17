// USD per million uncached input / generated tokens. Workers AI model cards, 2026-12-18.
export const rates = { granite: [0.017, 0.112], glm: [0.0605, 0.4], gemma: [0.1, 0.3] } as const
export function localRoute(mode: string, task: string, hasFiles: boolean) {
  if (mode === 'edit') return 'glm'
  if (
    mode === 'plan' ||
    /\b(plan|roadmap|architecture|design|strategy|compare|tradeoffs?)\b/i.test(task)
  )
    return 'gemma'
  if (
    hasFiles ||
    /\b(code|fix|debug|function|refactor|typescript|python|sql|implement|bug|stacktrace|files?|html|css|javascript|project|repository|repo|dependencies|website|homepage|page|layout|tests?)\b|\x60\x60\x60/i.test(
      task,
    )
  )
    return 'glm'
  return 'granite'
}
