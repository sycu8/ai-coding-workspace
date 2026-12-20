const normalize = (text) =>
  text.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd')
export const continuing = (text) =>
  /^(?:(?:ok(?:ay)?|yes|please|duoc|dong y)[\s,.!]+)*(?:continue|resume|keep going|tiep tuc|lam tiep)(?: (?:di|please))?[.!…]*$/.test(
    normalize(text),
  )

export const followup = (text) =>
  continuing(text) || /^(?:yes|ok(?:ay)?|duoc|dong y|co)[.!…]*$/.test(normalize(text))

// A request to start the Agent can follow an analysis of the actual task.
export const startAgent = (text) =>
  /^(?:ok(?:ay)?[ ,]+)?(?:(?:tao|chay|bat) agent(?: de (?:thuc hien|lam tiep))?(?: di)?|(?:run|start|use) (?:the )?agent)[.!…]*(?:\s+pull repo de lam tiep[.!…]*)?$/.test(
    normalize(text),
  )

export function projectTurn(s, text) {
  if (!s.project || !s.sha || !(followup(text) || startAgent(text))) return
  const current = s.threads[s.current]
  const messages = current.length ? current : s.threads[s.current - 1]
  if (!messages?.length || (!current.length && messages[0].revision !== s.sha)) return
  let start = messages.length,
    requested = startAgent(text),
    goal
  while (start > 0) {
    const item = messages[--start]
    if (!item.user) continue
    if (item.revision && item.revision !== s.sha) return
    if (item.agent) {
      if (item.agent.sha !== s.sha || item.agent.project !== s.project) return
      goal = item.agent.goal
      break
    }
    if (followup(item.text)) continue
    if (startAgent(item.text)) {
      requested = true
      continue
    }
    goal = item.text
    break
  }
  // Preserve context after a follow-up begins a fresh conversation on a second device.
  const turns = messages.slice(start).slice(-10)
  const recent = turns.map((m) => (m.user ? 'User: ' : 'Answer: ') + m.text).join('\n')
  const lead = goal ? 'Original request: ' + goal.slice(0, 1050) + '\n' : ''
  return {
    goal,
    requested,
    preceding: !current.length ? messages : undefined,
    hints: recent,
    history: lead + recent.slice(-(2350 - lead.length)),
  }
}

// D1 stores individual exchanges. Rejoin only adjacent follow-ups at the same revision.
export function joinTurns(exchanges) {
  const threads = []
  for (const pair of exchanges) {
    const previous = threads.at(-1),
      item = pair[0]
    if (
      previous &&
      item.revision &&
      previous[0].revision === item.revision &&
      (followup(item.text) || startAgent(item.text))
    )
      previous.push(...pair)
    else threads.push(pair)
  }
  return threads
}

export function previousAgent(s) {
  if (!s.project || !s.sha || s.archived) return
  const messages = s.threads[s.current]
  for (let i = messages.length - 1; i >= 0; i--) {
    const item = messages[i]
    if (!item.user) continue
    if (item.agent)
      return item.agent.sha === s.sha && item.agent.project === s.project ? item.agent : undefined
    if (followup(item.text)) continue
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
