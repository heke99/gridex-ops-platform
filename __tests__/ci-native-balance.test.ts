import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { allocate, patterns } from '../scripts/native-proofs-ci-plan'
import timings from '../scripts/native-proofs-ci-times.json'
import classification from '../.github/native-proofs-ci.json'

it('balances every shard deterministically and keeps new test files', () => {
  const isolated = new Set(classification.isolated.map(row => row.file))
  const files = [...Object.keys(timings.seconds).filter(f => !isolated.has(f)), 'scripts/new-native.test.ts']
  const plan = allocate(files, 8)
  expect(allocate([...files].reverse(), 8)).toEqual(plan)
  expect(plan.flatMap(bin => bin.files).sort()).toEqual([...files, timings.split, timings.split].sort())
  expect(Math.max(...plan.map(bin => bin.seconds))).toBeLessThan(1400)
  for (const name of ['actual H08 original test','public H08 value','public H05 refuses','public H05 without','unknown', 'public H05 without public H08']) {
    expect(patterns.filter(pattern => pattern.test(name))).toHaveLength(1)
  }
})

it('prints file, name and redacted first error line for a red native test without changing the receipt', () => {
  // unittest exits non-zero, and execFileSync throws, if any receipt control fails.
  execFileSync('python3', ['-I', '-W', 'ignore::ResourceWarning', 'scripts/native-proofs-ci-verify.py'], { stdio: 'pipe' })
})
