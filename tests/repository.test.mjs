import test from 'node:test'
import assert from 'node:assert/strict'
import { projectTurn, continuing, joinTurns, previousAgent } from '../web/continuation.js'
import { intent } from '../web/intent.js'
import { retrieve } from '../web/repository.js'
import { context } from '../src/core.ts'
import { chooseFiles } from '../src/projects.ts'

const goal = 'Sửa lại UI/UX\nKiểm tra thông tin Cầu thủ ghi bàn và cập nhật dữ liệu'
const start = 'ok tạo agent để thực hiện đi\npull repo để làm tiếp'.normalize('NFD')
const sha = 'a'.repeat(40)
const chat = (text, answer, revision = sha) => [{ user: true, text, revision }, { text: answer }]
const threads = joinTurns([
  chat(goal, 'original ' + 'a'.repeat(7000)),
  chat(start, 'Confirm?'),
  chat('yes', 'Checked Badge.tsx and Forecast.tsx'),
])
const s = { project: '1', repo: 'org/project', sha, threads, current: 0 }
test('Explicit handoff across Ask turns retains the original request and isolates new questions', () => {
  for (const text of ['ok continue', 'Yes, continue!', 'ok tiếp tục đi', 'làm tiếp', 'resume'])
    assert.ok(continuing(text))
  for (const text of [
    'yes',
    'ok',
    'no',
    'continue explaining',
    'do not continue',
    'dừng agent',
    'continue\nedit index.ts',
  ])
    assert.ok(!continuing(text))
  assert.equal(intent(start), 'edit')
  assert.equal(intent('yes'), 'ask')
  assert.equal(intent('dừng agent'), 'ask')
  assert.equal(threads.length, 1)
  const turn = projectTurn(s, 'ok continue')
  assert.equal(turn.goal, goal)
  assert.ok(
    turn.requested &&
      turn.history.includes(goal) &&
      turn.history.includes('Badge.tsx') &&
      turn.history.length <= 2400,
  )
  assert.equal(projectTurn({ ...s, sha: 'b' }, 'continue'), undefined)
  assert.equal(projectTurn(s, 'explain an unrelated task'), undefined)
  assert.equal(joinTurns([chat(goal, 'a'), chat('yes', 'b', 'b')]).length, 2)
  assert.equal(projectTurn({ ...s, threads: [...threads, []], current: 1 }, 'ok continue').goal, goal)
  assert.equal(previousAgent(s), undefined)
})
test('Read the named sources and their direct imports at the pinned SHA without overwriting edits', async () => {
  const paths = [
    'README.md',
    'app/Forecast.tsx',
    'app/Badge.tsx',
    'app/lib/format.ts',
    'app/lang/index.tsx',
    'app/models/limit.ts',
    'app/.env',
    '.git/config',
    'app/GoalScorers.tsx',
  ]
  const calls = []
  const result = await retrieve(
    { ...s, paths, files: { 'app/Badge.tsx': 'unsaved' } },
    goal,
    projectTurn(s, 'ok continue').hints,
    [],
    async (p, repo, rev) => {
      assert.equal(rev, sha)
      assert.equal(repo, s.repo)
      calls.push(p)
      if (p === 'app/Forecast.tsx')
        return "import './lib/format'; import '@/lang'; import '@/models/limit'; import './.env'"
      if (p === 'app/lang/index.tsx') throw Error('HTTP 403')
      return 'code'
    },
  )
  assert.ok(calls.includes('app/GoalScorers.tsx'))
  assert.ok(
    result.sourcePaths.includes('app/lib/format.ts') &&
      result.sourcePaths.includes('app/models/limit.ts'),
  )
  assert.equal(result.files['app/Badge.tsx'], 'unsaved')
  assert.ok(!calls.includes('app/Badge.tsx') && !calls.includes('app/.env'))
  assert.deepEqual(result.missing, ['app/lang/index.tsx · HTTP 403'])
  assert.ok(!result.blocked)
  assert.equal(
    (
      await retrieve({ ...s, paths, files: {} }, 'Fix app/Forecast.tsx', '', [], async () => {
        throw Error('HTTP 403')
      })
    ).blocked,
    true,
  )
})
test('Explicit current paths outrank earlier references and late file names survive long prompts', () => {
  const paths = ['b/A.ts', 'test.ts', 'a/A.ts', 'src/Forecast.tsx']
  assert.equal(chooseFiles(paths, 'word '.repeat(80) + 'a/A.ts', [], 'test.ts')[0], 'a/A.ts')
  assert.equal(chooseFiles(paths, 'Forecast', [])[0], 'src/Forecast.tsx')
})
test('Large open file cannot consume the windows of selected dependencies', () => {
  const files = {
    big: 'x'.repeat(50000),
    small: 'small',
    dep: 'a'.repeat(32000) + 'needle',
    other: 'z'.repeat(5000),
  }
  for (const limit of [3600, 16500]) {
    const result = context(files, 'big', 'needle', limit, ['small', 'dep', 'big'])
    assert.equal(result.small, 'small')
    assert.ok(result.dep.endsWith('needle') && result.big.length > 1000)
    assert.ok(Object.values(result).join('').length <= limit)
  }
})
