import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
// @ts-expect-error js-yaml ships no type declarations in this repo
import yaml from 'js-yaml'
import { readDb01Workflow } from './helpers/db01WorkflowSource'

const folder = '.github/workflows'
const db01 = `${folder}/ediel-db01-current-native.yml`
const script = 'scripts/ediel-db01/qualify-current-guards.py'
// DB01-arbetsflödet före flytten.
const before = 'dbd75bcc93d86151f03a0cd11f4d8f1e603d46e6'
const sums = (text: string) => text.match(/[0-9a-f]{64}/g) ?? []

it('keeps every workflow below the size GitHub accepts', () => {
  const files = readdirSync(folder)
  expect(files).toContain('ediel-db01-current-native.yml')
  // GitHub startar inga jobb för en fil över 512 000 byte.
  for (const file of files) expect(statSync(path.join(folder, file)).size, file).toBeLessThanOrEqual(500_000)
})

it('keeps every checksum from the DB01 workflow in the workflow or its script', () => {
  const old = execFileSync('git', ['show', `${before}:${db01}`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  expect(createHash('sha256').update(old).digest('hex')).toBe('22957ff6105c8d148fca3fdad26c4cefb1733a2013173380ff50d871475ec7c4')
  const now = new Set([...sums(readFileSync(db01, 'utf8')), ...sums(readFileSync(script, 'utf8'))])
  expect(new Set(sums(old)).size).toBe(451)
  // Kärnans två filer låses i den lydelse som gäller. Deras förra summor är de enda som får lämna, och de nya ska stå där.
  const kernel = { '2ff6518dedb53dd1d9dff298c7f1baa2c50dc7db9fd7111870a2b363a710bbd8': 'lib/ediel/core/kernel.ts',
    '75c05b233f026870c5502eafa8ebe18887a53257e49ba15d0c1fb8797bfc2497': 'lib/ediel/core/kernelLegacy.ts' }
  expect([...new Set(sums(old))].filter(sum => !now.has(sum)).sort()).toEqual(Object.keys(kernel).sort())
  for (const file of Object.values(kernel)) expect(now).toContain(createHash('sha256').update(readFileSync(file)).digest('hex'))
})

it('gives the DB01 step exactly the reviewed script', () => {
  const workflow = yaml.load(readFileSync(db01, 'utf8')) as { jobs: Record<string, { steps: Array<{ run?: string }> }> }
  const lines = Object.values(workflow.jobs).flatMap(job => job.steps).flatMap(step => step.run?.split('\n') ?? [])
  const writes = lines.filter(line => line.includes('> "$DB01_PRIVATE/qualify-current-guards.py"'))
  expect(writes).toEqual([`cat "$CURRENT_ROOT/${script}" > "$DB01_PRIVATE/qualify-current-guards.py"`])
  const target = mkdtempSync(path.join(tmpdir(), 'db01-guards-'))
  try {
    execFileSync('bash', ['-euo', 'pipefail', '-c', writes[0]], { env: { ...process.env, CURRENT_ROOT: process.cwd(), DB01_PRIVATE: target } })
    expect(readFileSync(path.join(target, 'qualify-current-guards.py')).equals(readFileSync(script))).toBe(true)
  } finally { rmSync(target, { recursive: true, force: true }) }
  // De andra proven läser samma text på den gamla platsen.
  const indented = readFileSync(script, 'utf8').split('\n').slice(0, -1).map(line => line && ' '.repeat(10) + line).join('\n')
  expect(readDb01Workflow()).toContain(`<<'PY'\n${indented}\n          PY\n`)
})

it('requires the same number of locked DB01 inputs in all three controls', () => {
  const workflow = readFileSync(db01, 'utf8'), config = readFileSync('scripts/ediel-db01-current-native.config.ts', 'utf8')
  const numbers = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map(match => Number(match[1]))
  const counts = [
    ...numbers(workflow, /\blen\(required\) != (\d+)/g),
    ...numbers(workflow, /\blen\(receipt\['required_input_paths'\]\)!=(\d+)/g),
    ...numbers(workflow, /\blen\(set\(receipt\['required_input_paths'\]\)\)!=(\d+)/g),
    ...numbers(config, /receipt\.required_input_paths\?\.length !== (\d+)/g),
    ...numbers(config, /new Set\(receipt\.required_input_paths\)\.size !== (\d+)/g),
  ]
  expect(counts).toEqual([60, 60, 60, 60, 60])
})
