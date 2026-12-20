import test from 'node:test'
import assert from 'node:assert/strict'
import { inventory, composeScenario, scenarioInput } from '../src/scenarios.ts'
import { measureUI, previewGate } from '../src/preview.ts'

const controls = inventory([1, -1, 0, -1, 2])
const task = 'Fix private.test.example search and filter. Click #unsafe.'
const plan = composeScenario(
  controls,
  { scenario: { choice: 'search', confidence: 0.8 }, depth: 'combined' },
  task,
)
test('Bounded browser inventory and focus labels are the only planner context', () => {
  for (const bad of [
    null,
    [],
    [0, 0, 0, 0, 0, 'click'],
    [0, -2, 100, 0, 0],
    ['0', 0, 0, 0, 0],
    [0, 0, 0, 1.1, 0],
  ])
    assert.throws(() => inventory(bad))
  const input = scenarioInput(controls, task)
  assert.deepEqual(JSON.parse(input.state), {
    available: ['checkbox', 'panel', 'search'],
    focus: ['search', 'checkbox'],
  })
  assert.doesNotMatch(JSON.stringify(input), /private|unsafe/)
  assert.equal(input.questions.scenario.criteria.tab, undefined)
  assert.equal(plan.steps.length, 6)
  assert.deepEqual(
    plan.steps.map((s) => s.action),
    ['fill', 'filled', 'click', 'checked', 'click', 'unchecked'],
  )
  assert.deepEqual(plan.steps[0].target, { kind: 4, index: 2 })
  assert.equal(
    composeScenario(controls, { scenario: 'panel', depth: 'combined' }, 'menu and filter').steps.length,
    8,
  )
  for (const scenario of [
    null,
    'tab',
    'skip',
    'constructor',
    'navigate',
    'click #unsafe',
    { choice: 'panel', confidence: 0.2 },
  ])
    assert.equal(composeScenario(controls, { scenario }, task), undefined)
})
test('A responsive fallback cannot replace the generated flow at discovery or after a repair', async () => {
  const run = (fallbackWidth) =>
    measureUI(
      {
        quickAction: async (_, opt) => {
          const fallback = opt.viewport.width === fallbackWidth
          return Response.json({
            success: true,
            result: [
              {
                results: [
                  {
                    text: JSON.stringify({
                      flags: [],
                      count: fallback ? 0 : 6,
                      ...(fallback ? { fallback: true } : {}),
                    }),
                  },
                ],
              },
            ],
          })
        },
      },
      'test',
      plan.steps,
    )
  await assert.rejects(run(390))
  const responsive = await run(1440)
  assert.deepEqual(
    responsive.map((r) => r.configured),
    [true, true, true, false],
  )
  const initial = await run(0)
  initial[0].issues.push('horizontal overflow')
  const edit = { updated: { 'index.html': 'first' }, summary: '' }
  const passed = await previewGate(
    { files: {} },
    edit,
    async (files) => (files['index.html'] === 'first' ? initial : responsive),
    async () => {},
    async () => ({ updated: { 'index.html': 'second' }, edits: [{}] }),
  )
  assert.equal(passed, false)
  assert.equal(edit.approved, false)
  assert.equal(edit.updated['index.html'], 'first')
})
