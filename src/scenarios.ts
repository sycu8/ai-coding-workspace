import type { FlowStep, Target } from './flow.ts'

export const discoveryWidth = 390
// The inventory contains only a control type and its ordinal in the rendered DOM.
// Never accept page text, selectors, scripts, input values or model-supplied steps.
const recipes = [
  {
    key: 'checkbox',
    selector: 'input[type=checkbox]',
    description: 'Select and clear a checkbox',
    actions: ['click', 'checked', 'click', 'unchecked'],
  },
  {
    key: 'details',
    selector: 'details>summary:first-of-type',
    description: 'Open and close a native disclosure',
    actions: ['click', 'expanded', 'click', 'collapsed'],
  },
  {
    key: 'panel',
    selector: 'button[aria-expanded][aria-controls]:not([role=tab])',
    description: 'Expand and collapse a button-controlled panel',
    actions: ['click', 'expanded', 'click', 'collapsed'],
  },
  {
    key: 'tab',
    selector: 'button[role=tab][aria-controls]',
    description: 'Activate an inactive tab and check its panel',
    actions: ['click', 'selected'],
  },
  {
    key: 'search',
    selector: 'input[type=search]',
    description: 'Enter sample text in a search field and check retention',
    actions: ['fill', 'filled'],
  },
] as const

export const controlSelectors = recipes.map((r) => r.selector)
export function inventory(raw: unknown): Target[] {
  if (
    !Array.isArray(raw) ||
    raw.length !== recipes.length ||
    raw.some((n) => !Number.isInteger(n) || n < -1 || n >= 100)
  )
    throw Error('Invalid browser inventory.')
  return raw.flatMap((index, kind) => (index < 0 ? [] : [{ kind, index }]))
}

function focusOf(task: string) {
  const intent = [
    ['search', /search|tìm kiếm|tìm nhanh/i],
    ['tab', /\btabs?\b|thẻ nội dung/i],
    ['panel', /accordion|menu|expand|collapse|mở rộng|thu gọn|điều hướng/i],
    ['checkbox', /checkbox|toggle|filter|bộ lọc|chọn mục/i],
    ['details', /faq|details|disclosure|câu hỏi thường gặp/i],
  ] as const
  return intent.filter(([, re]) => re.test(task)).map(([key]) => key)
}

export function scenarioInput(targets: Target[], task: string, prior: number[] = []) {
  const available = targets.map((t) => recipes[t.kind])
  return {
    state: JSON.stringify({
      available: available.map((r) => r.key),
      focus: focusOf(task),
      ...(prior.length
        ? { regression: targets.filter((t) => prior.includes(t.kind)).map((t) => recipes[t.kind].key) }
        : {}),
    }),
    questions: {
      scenario: {
        type: 'choice',
        instructions:
          'Prioritize previous regressions, then choose the most useful available interaction for the edit focus. Prefer a panel or tab with a verifiable state change when ambiguous.',
        criteria: Object.fromEntries([
          ...available.map((r) => [r.key, r.description]),
          ['skip', 'No relevant interaction'],
        ]),
      },
      depth: {
        type: 'choice',
        instructions: 'Select the extent of this browser test.',
        criteria: {
          focused: 'Verify the primary interaction alone.',
          combined:
            'Exercise another relevant independent control as well when the focus spans multiple controls.',
        },
      },
    },
  }
}

function choice(answer: any) {
  if (
    answer?.confidence !== undefined &&
    (!Number.isFinite(answer.confidence) || answer.confidence < 0.6 || answer.confidence > 1)
  )
    return
  const key = answer?.choice ?? answer?.value ?? answer?.answer ?? answer?.label ?? answer
  return typeof key === 'string' ? key : undefined
}
export function composeScenario(targets: Target[], answers: any, task: string, prior: number[] = []) {
  const key = choice(answers?.scenario)
  const primary = targets.find((t) => recipes[t.kind].key === key)
  const chosen = prior.flatMap((kind) => targets.filter((t) => t.kind === kind)).slice(0, 2)
  if (primary && !chosen.includes(primary) && chosen.length < 2) chosen.push(primary)
  if (!chosen.length) return
  if (primary && chosen.length === 1 && choice(answers?.depth) === 'combined') {
    const focus = focusOf(task)
    const extra = targets.find((t) => t !== primary && focus.includes(recipes[t.kind].key))
    if (extra) chosen.push(extra)
  }
  const steps: FlowStep[] = chosen.flatMap((target) =>
    recipes[target.kind].actions.map((action) => ({ action, id: '', target })),
  )
  return { steps, label: chosen.map((t) => recipes[t.kind].description).join(' · ') }
}
