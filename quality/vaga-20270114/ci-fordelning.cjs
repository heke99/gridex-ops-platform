'use strict'

// Kör i kodbasens rot före och efter förslaget. Läser bara källfiler.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const yaml = require('js-yaml')
const { balancedParts } = require('../../scripts/lib/balanced-unit-parts.cjs')
const weights = require('../../scripts/lib/ordinary-unit-durations.json')
const files = execFileSync('git', ['ls-files', '-z', '--', '__tests__'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  .split('\0').filter(file => file.endsWith('.test.ts')).sort()
const measured = files.filter(file => Object.hasOwn(weights, file)).length
console.log({ files: files.length, measured, defaultTwoSeconds: files.length - measured })
for (const count of [6, 8]) {
  const groups = balancedParts(files, count)
  assert.deepEqual(groups.flat().sort(), files)
  assert.deepEqual(groups, balancedParts([...files].reverse(), count))
  const seconds = groups.map(group => group.reduce((sum, file) => sum + (weights[file] ?? 2), 0))
  console.log({ count, sizes: groups.map(group => group.length), seconds, max: Math.max(...seconds) })
}
const jobs = name => yaml.load(fs.readFileSync('.github/workflows/' + name + '.yml', 'utf8')).jobs
const ops = jobs('ops-hardening')
const full = jobs('full-e2e')
for (const [workflow, plan] of Object.entries({ ops, full })) {
  const parts = plan['ordinary-unit-part'].strategy.matrix.part
  assert.ok([6, 8].includes(parts.length))
  assert.deepEqual(parts, Array.from({ length: parts.length }, (_, i) => i + 1))
  assert.ok(plan['ordinary-unit-part'].steps.some(step => step.run?.endsWith('--part=${{ matrix.part }}/' + parts.length)))
  const installs = Object.entries(plan).filter(([, job]) => job.steps?.some(step => step.run === 'npm ci'))
  const noCache = installs.filter(([, job]) => !job.steps.some(step => step.uses?.startsWith('actions/setup-node@') && step.with.cache === 'npm'))
  console.log({ workflow, parts: parts.length, npmCiDefinitions: installs.length, noCache: noCache.map(([name]) => name) })
}
const explicit = ops.verify.steps.map(step => step.run).filter(run => run?.includes('npx vitest run '))
const focused = explicit.flatMap(run => run.split(/\s+/).filter(name => name.startsWith('__tests__/')))
assert.ok(focused.every(name => files.includes(name)))
console.log({ calls: explicit.length, alsoOrdinary: focused.length, unique: new Set(focused).size })
