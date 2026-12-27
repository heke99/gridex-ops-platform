#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-25.1. The customer invoice gets one optional field,
// amount_to_pay, present only when compensation for the customer's own electricity
// production has been deducted. The text of remaining_amount follows it. The default wire
// contract and the minimum supported revision are unchanged, and every prior immutable
// artifact is preserved byte for byte. Idempotent. Run `npm run api:materialize` afterwards.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2026-12-25.1'
const MINIMUM = '2026-10-02.3'
const RUNTIME = '2026-10-09.1'
const PREVIOUS = {
  'website-integration-v1': '2026-12-10.1',
  'customer-portal-v1': '2026-12-10.1',
  'staff-v1': '2026-12-10.1',
  'poa-archive-v1': '2026-12-10.1',
}

const versionPath = (version, name) => `/api/v1/openapi/${version}/${name}.json`
const compactVersion = (version) => version.replace(/\D/g, '')

// Targeted bump: only the document version fields and the new versioned route change. The
// versioned route of VERSION is a copy of the previous revision's route whose summary,
// description and operationId name VERSION; X-Gridex-Contract-Version consts follow from
// documentVersionedOpenApiHeaders and the release manifest consts from releaseManifestSchemas.
// No other occurrence of the previous version string is rewritten.
function bumpRelease(original, previous) {
  if (![previous, VERSION].includes(original.info.version)) throw new Error(`unexpected version ${original.info.version}`)
  if (original.info.version === VERSION) return original
  const spec = structuredClone(original)
  spec.info.version = VERSION
  if (spec['x-gridex-release-version'] !== undefined) {
    if (spec['x-gridex-release-version'] !== previous) throw new Error('unexpected x-gridex-release-version')
    spec['x-gridex-release-version'] = VERSION
  }
  const paths = {}
  for (const [route, item] of Object.entries(original.paths)) {
    const match = /^\/api\/v1\/openapi\/(\d{4}-\d{2}-\d{2}\.\d+)\/([a-z0-9-]+)\.json$/.exec(route)
    if (match?.[1] === previous) {
      const next = structuredClone(item)
      for (const operation of Object.values(next)) {
        if (!operation || typeof operation !== 'object') continue
        for (const key of ['summary', 'description']) {
          if (typeof operation[key] === 'string') operation[key] = operation[key].split(previous).join(VERSION)
        }
        if (typeof operation.operationId === 'string') {
          operation.operationId = operation.operationId.replace(compactVersion(previous), compactVersion(VERSION))
        }
      }
      paths[versionPath(VERSION, match[2])] = next
    }
    paths[route] = spec.paths[route]
  }
  spec.paths = paths
  return spec
}

const AMOUNT_TO_PAY = {
  type: 'number',
  minimum: 0,
  description: 'What the customer pays, in the same unit as amount_inc_vat. Present only when compensation for the customer\'s own electricity production has been deducted from the invoice. amount_inc_vat is then still the electricity invoice including VAT, before the deduction. 0 means that production covers the whole invoice and nothing is to be paid.',
}
const REMAINING = 'amount_inc_vat minus credited_amount, never below 0, in the same unit as amount_inc_vat. Equals amount_inc_vat when the invoice has not been credited and 0 when it is fully credited. Null when amount_inc_vat is null or the credit read model is unavailable.'
const REMAINING_NET = `${REMAINING} When amount_to_pay is present, it is what remains of amount_to_pay instead.`

function documentAmountToPay(spec) {
  const properties = spec.components?.schemas?.CustomerInvoice?.properties
  if (!properties?.remaining_amount || ![REMAINING, REMAINING_NET].includes(properties.remaining_amount.description)) throw new Error('unexpected CustomerInvoice')
  const next = {}
  for (const [key, value] of Object.entries(properties)) {
    if (key === 'amount_to_pay') continue
    next[key] = value
    if (key === 'amount_inc_vat') next.amount_to_pay = structuredClone(AMOUNT_TO_PAY)
  }
  next.remaining_amount.description = REMAINING_NET
  spec.components.schemas.CustomerInvoice.properties = next
}

const documenters = {
  'website-integration-v1': [],
  'customer-portal-v1': [documentAmountToPay],
  'staff-v1': [],
  'poa-archive-v1': [],
}

for (const [name, steps] of Object.entries(documenters)) {
  const file = `docs/openapi/${name}.json`
  const spec = bumpRelease(JSON.parse(fs.readFileSync(file, 'utf8')), PREVIOUS[name])
  for (const step of steps) step(spec, name)
  if (name !== 'poa-archive-v1') {
    Object.assign(spec.components.schemas, releaseManifestSchemas(VERSION, MINIMUM, { includeStaff: true, runtimeVersion: RUNTIME }))
  }
  documentVersionedOpenApiHeaders(spec)
  fs.writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`)
}

console.log(`OpenAPI documentation release ${VERSION} prepared; run npm run api:materialize next.`)
