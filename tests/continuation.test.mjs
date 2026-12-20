import test from 'node:test'
import assert from 'node:assert/strict'
import {
  continuing,
  resumable,
  previousAgent,
  continuationHistory,
  continuationTask,
} from '../web/continuation.js'
test('Continue uses the latest edit and stays scoped to the same project and commit', () => {
  const goal = 'Sửa giao diện'
  const agent = { goal, sha: 'a', project: '1', paths: ['app.tsx'], summary: 'first' }
  const s = {
    project: '1',
    sha: 'a',
    current: 0,
    threads: [
      [
        { user: true, text: goal, agent },
        { user: true, text: 'Continue', agent: { ...agent, summary: 'second' } },
      ],
    ],
  }
  assert.equal(previousAgent(s).summary, 'second')
  assert.match(continuationHistory(resumable(s)), /second.*\nChanged files: app.tsx/)
  assert.ok(continuationTask(agent).includes(goal))
  assert.equal(resumable({ ...s, sha: 'b' }), undefined)
  assert.equal(resumable({ ...s, project: '2' }), undefined)
  assert.equal(resumable({ ...s, archived: true }), undefined)
  assert.ok(['Continue', 'tiếp tục', 'Làm tiếp!', 'resume'].every(continuing))
  assert.equal(continuing('continue explaining this'), false)
  assert.equal(resumable({ ...s, threads: [[{ user: true, text: 'Explain this' }]] }), undefined)
})
