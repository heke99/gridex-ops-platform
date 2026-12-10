#!/usr/bin/env node
// Batch 9 regression, retired form. The eSett/NBS XML family under
// lib/ediel/xml/esett had no importer and was removed as dead code (Ediel
// correction plan, step 2). This script stays because package.json is bound by
// the dependency admission of the native workflows and still names it. It now
// checks that the dead family is gone and that the intent family is still
// registered; a new implementation needs a production importer
// (scripts/check-dead-modules.cjs) and a behaviour test of its own.
const fs = require('fs')
const path = require('path')
const root = process.cwd()
function assert(ok, msg) { if (!ok) { console.error(`✗ ${msg}`); process.exitCode = 1 } else console.log(`✓ ${msg}`) }

const intentTypes = fs.readFileSync(path.join(root, 'lib/ediel/intent/types.ts'), 'utf8')
assert(intentTypes.includes("'ESETT_XML'"), 'ESETT_XML is a registered intent message family')
for (const file of ['schemaRegistry', 'parser', 'validator', 'acknowledgement', 'renderer']) {
  assert(!fs.existsSync(path.join(root, `lib/ediel/xml/esett/${file}.ts`)), `dead module lib/ediel/xml/esett/${file}.ts stays removed`)
}

if (process.exitCode) process.exit(process.exitCode)
console.log('\nBatch 9 eSett XML regression passed.')
