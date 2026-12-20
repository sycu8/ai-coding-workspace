// Run on each revision with the same Node build and hardware. Excludes inference and network.
import { context } from '../src/core.ts'
import { performance } from 'node:perf_hooks'
const files = Object.fromEntries(
  Array.from({ length: 80 }, (_, i) => [
    'file' + i + '.ts',
    ('export const value' + ((i * 13) % 80) + ' = ' + i + ';\n').repeat(120),
  ]),
)
const task =
  'Compare value73 with value12 and value9 in the payment workflow and explain how to migrate validation'
const samples = []
for (let i = 0; i < 105; i++) {
  const start = performance.now()
  context(files, 'file2.ts', task)
  if (i >= 5) samples.push(performance.now() - start)
}
samples.sort((a, b) => a - b)
console.log({
  files: Object.keys(files).length,
  chars: JSON.stringify(files).length,
  samples: samples.length,
  medianMs: samples[49],
  p95Ms: samples[94],
})
