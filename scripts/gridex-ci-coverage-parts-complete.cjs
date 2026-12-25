#!/usr/bin/env node
'use strict'

// The merged coverage report must hold every ordinary test file exactly once.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const report = fs.readFileSync(path.join(root, 'coverage', 'ediel-unit-junit.xml'), 'utf8')
const observed = [...report.matchAll(/^ {4}<testsuite name="([^"]+)"/gm)].map(([, file]) => file).sort()
const listed = JSON.parse(execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'list', '--filesOnly', '--json'],
  { cwd: root, encoding: 'utf8', timeout: 90_000, maxBuffer: 4 * 1024 * 1024 }))
const expected = listed.map(({ file }) => path.relative(root, file).split(path.sep).join('/')).sort()

const missing = expected.filter((file) => !observed.includes(file))
const unknown = observed.filter((file) => !expected.includes(file))
const repeated = observed.filter((file, index) => observed[index - 1] === file)
if (expected.length === 0 || missing.length || unknown.length || repeated.length) {
  console.error(`Merged coverage does not hold the whole suite once: ${JSON.stringify({ expected: expected.length, observed: observed.length,
    missing: missing.slice(0, 20), unknown: unknown.slice(0, 20), repeated: repeated.slice(0, 20) })}`)
  process.exit(1)
}
console.log(`Merged coverage holds all ${expected.length} test files, each once.`)
