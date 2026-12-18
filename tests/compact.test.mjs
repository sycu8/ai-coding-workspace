import test from 'node:test'
import assert from 'node:assert/strict'
import { compress, minimize } from '../src/compact.ts'
test('Retain quoted code and constraints while collapsing repeated prose', () => {
  const line = 'long log '.repeat(15)
  assert.equal(
    compress([line, line, 'Do not change the API'].join('\n')),
    line + '\nDo not change the API',
  )
  const code = ['```js', line, line, '```'].join('\n')
  assert.equal(compress(code), code)
})
test('Narrow Ask context around a symbol and leave editing and broad requests intact', () => {
  const file = Array.from({ length: 200 }, (_, i) =>
    i === 99
      ? 'function getOrderTotal() {'
      : i === 130
        ? 'return 42 }'
        : i === 131
          ? 'function nextFunction() { }'
          : '// unrelated line ' + i + ' padding',
  ).join('\n')
  const make = (task) => ({ task, files: { 'x.js': file }, history: '' })
  const task = 'Explain getOrderTotal'
  const input = make(task)
  const result = JSON.parse(minimize(input, 'ask'))
  assert.match(result.files['x.js'], /function getOrderTotal/)
  assert.match(result.files['x.js'], /return 42/)
  assert.match(result.files['x.js'], /omitted/)
  assert.ok(result.files['x.js'].length < file.length * 0.5)
  for (const mode of ['edit', 'review', 'plan'])
    assert.equal(JSON.parse(minimize(make(task), mode)).files['x.js'], file)
  for (const broad of ['Review all of getOrderTotal', 'Explain anotherName'])
    assert.equal(JSON.parse(minimize(make(broad), 'ask')).files['x.js'], file)
})
