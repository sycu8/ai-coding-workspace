import { secretPattern } from './projects.ts'

export type Target = { kind: number; index: number }
export type FlowStep = { action: string; id: string; target?: Target }
export const maxSteps = 8

// Only simple IDs and built-in actions. Never evaluate a selector, script or value from project settings.
export function parseFlow(value: unknown): FlowStep[] {
  if (typeof value !== 'string' || value.length > 640 || secretPattern.test(value))
    throw Error('Use up to eight browser steps with element IDs only.')
  if (!value.trim()) return []
  const steps = value
    .trim()
    .split(/\r?\n/)
    .map((line, i) => {
      const match = /^(fill|click|visible|hidden|checked|unchecked) +#([A-Za-z][\w-]{0,63})$/.exec(
        line.trim(),
      )
      if (!match) throw Error('Check browser step ' + (i + 1) + '. Use an action and #id.')
      return { action: match[1], id: match[2] }
    })
  if (
    steps.length > maxSteps ||
    !steps.some((s) => ['fill', 'click'].includes(s.action)) ||
    ['fill', 'click'].includes(steps.at(-1)!.action)
  )
    throw Error('Use up to eight steps including fill or click. End with an assertion.')
  return steps
}

export async function agentPrefs(db: D1Database, project: string, repo: string) {
  const row = await db
    .prepare('SELECT value FROM settings WHERE key=?')
    .bind('agentPrefs:' + project)
    .first<{ value: string }>()
  const saved = JSON.parse(row?.value || '{}')
  if (!saved.repo || saved.repo !== repo) return null
  return { test: saved.test, autoPR: saved.autoPR, ...(saved.flow ? { flow: saved.flow } : {}) }
}
