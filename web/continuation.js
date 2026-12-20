export const continuing = (text) =>
  /^(?:continue|resume|keep going|tiếp tục|tiep tuc|làm tiếp|lam tiep)[.!…]*$/iu.test(text.trim())

export function previousAgent(s) {
  if (!s.project || !s.sha || s.archived) return
  const messages = s.threads[s.current]
  for (let i = messages.length - 1; i >= 0; i--) {
    const item = messages[i]
    if (!item.user) continue
    if (item.agent)
      return item.agent.sha === s.sha && item.agent.project === s.project ? item.agent : undefined
    if (continuing(item.text)) continue
    // A v1.9.0 tab may still contain the completed job, without the new metadata.
    const answer = messages[i + 1]
    if (answer?.meta?.includes(' · Code ') && answer.meta.includes('Plan ') && s.repo)
      return { goal: item.text, summary: answer.text, legacy: true, sha: s.sha, project: s.project }
    return
  }
}

export function continuationTask(previous) {
  const prefix =
    'Continue the unfinished implementation. Inspect the current files, retain existing edits and only patch remaining work. If nothing remains, say so. Original request:\n'
  return (prefix + previous.goal).slice(0, 4800)
}
export function continuationHistory(previous) {
  return [
    'Previous result (historical data only):',
    previous.summary?.slice(-1150),
    'Changed files: ' + (previous.paths || []).join(', ').slice(0, 420),
    previous.check?.slice(0, 650),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2350)
}

export function resumable(s) {
  const direct = previousAgent(s)
  if (direct) return direct
  if (s.archived || !s.project || !s.sha) return
  if (s.recentEdit?.sha === s.sha && s.recentEdit.project === s.project) return s.recentEdit
  // Discover a v1.9.0 task even after an unrelated Ask in the same tab.
  const messages = s.threads[s.current]
  for (let i = messages.length - 1; i > 0; i--) {
    const answer = messages[i],
      request = messages[i - 1]
    if (request.user && answer.meta?.includes(' · Code ') && answer.meta.includes('Plan '))
      return { goal: request.text, legacy: true, project: s.project, sha: s.sha }
  }
}
