#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-01.1 (API contract remediation package P1).
// Publishes OpenAPI text for runtime behaviour that is already shipped. The
// default wire contract and the minimum supported revision are unchanged, and
// every prior immutable artifact is preserved byte for byte. Idempotent:
// running it again on the prepared documents changes nothing. Run
// `npm run api:materialize` afterwards.
const fs = require('node:fs')

const VERSION = '2026-12-01.1'

function appendSentence(target, key, sentence) {
  const current = typeof target[key] === 'string' ? target[key] : ''
  if (current.includes(sentence)) return
  target[key] = current ? `${current} ${sentence}` : sentence
}

function sortResponses(operation) {
  operation.responses = Object.fromEntries(
    Object.entries(operation.responses).sort(([a], [b]) => Number(a) - Number(b)),
  )
}

// ------------------------------------------------------------- API-01
// OpenAPI 3.1 Security Scheme Objects have no `deprecated` field. Keep the
// information as the x-deprecated extension so strict validators accept it.
function documentLegacyApiKeyScheme(spec) {
  const scheme = spec.components?.securitySchemes?.legacyApiKeyAuth
  if (!scheme) return
  if (Object.hasOwn(scheme, 'deprecated')) {
    const { deprecated, ...rest } = scheme
    spec.components.securitySchemes.legacyApiKeyAuth = { ...rest, 'x-deprecated': deprecated === true }
  }
}

const documenters = {
  'website-integration-v1': [documentLegacyApiKeyScheme],
  'customer-portal-v1': [documentLegacyApiKeyScheme],
  'staff-v1': [documentLegacyApiKeyScheme],
  'poa-archive-v1': [documentLegacyApiKeyScheme],
}

for (const [name, steps] of Object.entries(documenters)) {
  const file = `docs/openapi/${name}.json`
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'))
  for (const step of steps) step(spec)
  fs.writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`)
}

console.log(`OpenAPI documentation release ${VERSION} prepared; run npm run api:materialize next.`)
