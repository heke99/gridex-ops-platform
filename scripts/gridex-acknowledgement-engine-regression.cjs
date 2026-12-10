#!/usr/bin/env node
// Batch 6 regression, retired form. lib/ediel/ack/acknowledgementEngine.ts and
// adminActionEngine.ts had no importer and were removed as dead code (Ediel
// correction plan, step 2). This script stays because package.json is bound by
// the dependency admission of the native workflows and still names it. It now
// checks that the dead modules are gone; the live acknowledgement path is
// lib/ediel/ack/canonicalAckEngine.ts with its own behaviour tests.
const fs = require('fs')
const path = require('path')
const root = process.cwd()
function assert(ok, msg) { if (!ok) { console.error(`✗ ${msg}`); process.exitCode = 1 } else console.log(`✓ ${msg}`) }

for (const file of ['lib/ediel/ack/acknowledgementEngine.ts', 'lib/ediel/ack/adminActionEngine.ts']) {
  assert(!fs.existsSync(path.join(root, file)), `dead module ${file} stays removed`)
}
assert(fs.existsSync(path.join(root, 'lib/ediel/ack/canonicalAckEngine.ts')), 'canonical acknowledgement engine exists')

if (process.exitCode) process.exit(process.exitCode)
console.log('\nBatch 6 AcknowledgementEngine regression passed.')
