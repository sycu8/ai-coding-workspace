import test from 'node:test'
import assert from 'node:assert/strict'
import { readCheckpoint, recoverable, retryable, marker } from '../web/recovery.js'

test('Only temporary read errors reconnect, with a capped backoff', async () => {
  const delays = []
  const errors = [
    new TypeError('offline'),
    { status: 408 },
    { status: 429 },
    { status: 502 },
    { status: 503 },
    { name: 'TimeoutError' },
    { status: 504 },
  ]
  const result = await readCheckpoint(
    async () => {
      if (errors.length) throw errors.shift()
      return { state: 'done' }
    },
    new AbortController().signal,
    (d) => delays.push(d),
    async () => {},
  )
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, 30000, 30000])
  assert.equal(result.state, 'done')
  for (const status of [400, 401, 403, 404, 409, 413]) assert.equal(retryable({ status }), false)
  await assert.rejects(
    readCheckpoint(
      async () => {
        throw Object.assign(Error('Sign in'), { login: true, status: 503 })
      },
      new AbortController().signal,
      assert.fail,
    ),
    /Sign in/,
  )
})

test('Leaving a project terminates observation during a network failure', async () => {
  const controller = new AbortController()
  let calls = 0
  const result = await readCheckpoint(
    async () => {
      calls++
      throw new TypeError('offline')
    },
    controller.signal,
    () => {},
    async () => controller.abort(),
  )
  assert.equal(calls, 1)
  assert.equal(result, undefined)
})

test('A completed run cannot clear another tab’s checkpoint or pick an unrelated edit', (t) => {
  const values = new Map()
  t.after(() => {
    delete globalThis.localStorage
  })
  globalThis.localStorage = {
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
  marker('1', 'a')
  marker('2', 'c')
  marker('1', 'b')
  marker('1', null, 'a')
  assert.equal(marker('1'), 'b')
  assert.equal(marker('2'), 'c')
  const tasks = [
    { id: 'x', state: 'done' },
    { id: 'y', state: 'running' },
    { id: 'b', state: 'done' },
  ]
  assert.equal(recoverable(tasks, marker('1')).id, 'b')
  assert.equal(recoverable(tasks, marker('2')).id, 'y')
  marker('1', null, 'b')
  assert.equal(recoverable([tasks[0]], marker('1')), undefined)
  assert.equal(values.size, 1)
})
