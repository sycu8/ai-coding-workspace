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

// Never send an uncertain classification straight to a paid external model.
export function simpleLocal(task: string, history: string, mode: string) {
  if (
    mode !== 'ask' ||
    history ||
    task.length > 180 ||
    /[\n;]|architecture|security|debug|migrat|across|trade.?off|compare|multiple|phân tích|kiến trúc|so sánh/i.test(
      task,
    )
  )
    return false
  return (
    /^(?:hello|hi|xin chào|thanks|cảm ơn)[.! ]*$/i.test(task.trim()) ||
    /^(?:what is|define|translate|dịch|định nghĩa|giải thích ngắn gọn|briefly explain)\s+[^?]{2,96}\??$/i.test(
      task.trim(),
    )
  )
}
export function outputBudget(mode: string, task: string, saving: boolean, hard = false) {
  if (mode === 'plan' || mode === 'review') return saving ? 512 : 1024
  if (mode !== 'ask') return saving ? 2048 : 4096
  if (/\b(brief|short|concise|one sentence|tl;dr)\b|ngắn gọn|tóm tắt/i.test(task)) return 512
  if (saving) return 1024
  if (
    /\b(comprehensive|detailed|complete|full|prompt|prompts|in depth|exhaustive|long form)\b|chi tiết|đầy đủ|toàn bộ|chuyên sâu/i.test(
      task,
    )
  )
    return 8192
  return hard ||
    task.length > 600 ||
    /\b(architect|architecture|debug|plan|design|compare)\b|kiến trúc|kế hoạch|so sánh/i.test(task)
    ? 3072
    : 1536
}
