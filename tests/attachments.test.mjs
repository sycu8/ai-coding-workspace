import test from 'node:test'
import assert from 'node:assert/strict'
import { references } from '../src/references.ts'
import { context } from '../src/core.ts'
test('Every attachment gets a bounded share of the available context', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ name: 'file' + i, text: String(i).repeat(16000) }))
  for (const limit of [3600, 8000]) {
    const texts = Object.values(references(rows, limit))
    assert.equal(texts.length, 5)
    assert.ok(texts.join('').length <= limit)
    assert.ok(texts.every((s, i) => s.startsWith(String(i)) && s.endsWith('[… shortened]')))
  }
  for (const batch of [
    [],
    null,
    [...rows, rows[0]],
    [{ name: 'file', text: 'sk-' + 'x'.repeat(30) }],
    [{ name: 'test', text: 'x'.repeat(16001) }],
  ])
    assert.throws(() => references(batch, 8000))
})
test('File ranking retains focus, name priority, content matches and stable ties', () => {
  const files = { 'a.ts': 'z', 'b.ts': 'z', 'c.ts': 'test', 'test.ts': 'q', 'focus.ts': 'z' }
  assert.deepEqual(Object.keys(context(files, 'focus.ts', 'test')), [
    'focus.ts',
    'test.ts',
    'c.ts',
    'a.ts',
    'b.ts',
  ])
})
