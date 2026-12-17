import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, context, clean, price } from '../src/core.ts'
import { starter } from '../web/starter.js'
test('keeps focused file first, caps context', () => {
  const f = { a: 'content', b: 'x'.repeat(20000) }
  assert.deepEqual(Object.keys(context(f, 'b', 'x', 300)), ['b'])
  assert.equal(context(f, 'b', 'x', 300).b.length, 300)
})
test('rejects sensitive paths, traversal and oversized files', () => {
  for (const key of [
    '.env.local',
    '.git/hooks/pre-commit',
    'id.key',
    '../password',
    'foo//bar',
    '/a.txt',
    'a/.dev.vars',
    '__proto__',
    'private.pem',
  ])
    assert.throws(() => clean({ [key]: 'bad' }))
  assert.throws(() => clean({ x: '0'.repeat(56000) }))
  assert.doesNotThrow(() => clean(starter))
})
test('patch requires an exact unique match', () => {
  const a = { x: 'A BB' }
  assert.throws(() => apply(a, [{ path: 'x', before: 'B', after: 'C' }]))
  assert.throws(() => apply(a, [{ path: 'y', before: 'A', after: 'C' }]))
  assert.equal(apply(a, [{ path: 'x', before: 'A', after: '$&' }]).x, '$& BB')
  assert.equal(a.x, 'A BB')
})
test('tracks standard cost and missing usage', () => {
  assert.equal(price('astra', { input_tokens: 3000, output_tokens: 600 }), 0.048)
  assert.equal(price('grok', { prompt_tokens: 3000, completion_tokens: 600 }), 0.0096)
  assert.equal(price('gemma', null), null)
})
