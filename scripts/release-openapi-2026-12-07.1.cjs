#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-07.1 (BILLNEG01.04, owner decision 2026-12-06).
// Documents the additive credited_amount and remaining_amount on CustomerInvoice
// (customer invoice list, invoice detail and portal-bundle invoices): the sum of
// issued single-invoice credit notes including VAT and what remains, both
// nullable numbers in the invoice currency. The default wire contract and the
// minimum supported revision are unchanged, and every prior immutable artifact
// is preserved byte for byte. Idempotent: running it again on the prepared
// documents changes nothing. Run `npm run api:materialize` afterwards.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2026-12-07.1'
const MINIMUM = '2026-10-02.3'
const RUNTIME = '2026-10-09.1'
const PREVIOUS = {
  'website-integration-v1': '2026-12-01.2',
  'customer-portal-v1': '2026-12-01.2',
  'staff-v1': '2026-12-01.2',
  'poa-archive-v1': '2026-12-01.2',
}

function replaceVersion(value, previous) {
  if (typeof value === 'string') return value.split(previous).join(VERSION)
  if (Array.isArray(value)) return value.map((item) => replaceVersion(item, previous))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceVersion(item, previous)]))
  }
  return value
}

// Moves the current document to VERSION and adds the versioned route for
// VERSION next to the preserved route of the previous revision.
function bumpRelease(original, previous) {
  if (![previous, VERSION].includes(original.info.version)) throw new Error(`unexpected version ${original.info.version}`)
  if (original.info.version === VERSION) return original
  const spec = replaceVersion(original, previous)
  const paths = {}
  for (const [route, item] of Object.entries(original.paths)) {
    if (!route.startsWith(`/api/v1/openapi/${previous}/`)) {
      paths[route] = spec.paths[route]
      continue
    }
    const next = replaceVersion(item, previous)
    for (const operation of Object.values(next)) {
      if (operation && typeof operation.operationId === 'string') {
        operation.operationId = operation.operationId.replace(previous.replace(/\D/g, ''), VERSION.replace(/\D/g, ''))
      }
    }
    paths[route.replace(previous, VERSION)] = next
    paths[route] = structuredClone(item)
  }
  spec.paths = paths
  return spec
}

// ------------------------------------------------------ BILLNEG01.04
const CREDIT_FIELDS = {
  credited_amount: {
    type: ['number', 'null'],
    description: 'Sum of issued credit notes against this invoice, including VAT, as a positive amount in the invoice currency (same unit as amount_inc_vat). 0 when the invoice has not been credited. Null only while the credit read model is unavailable.',
  },
  remaining_amount: {
    type: ['number', 'null'],
    description: 'amount_inc_vat minus credited_amount, never below 0, in the same unit as amount_inc_vat. Equals amount_inc_vat when the invoice has not been credited and 0 when it is fully credited. Null when amount_inc_vat is null or the credit read model is unavailable.',
  },
}

function documentInvoiceCreditFields(spec) {
  const invoice = spec.components?.schemas?.CustomerInvoice
  if (!invoice?.properties?.amount_inc_vat) throw new Error('CustomerInvoice schema missing')
  // Optional and additive: required fields are unchanged. Inserted after amount_inc_vat.
  const properties = {}
  for (const [key, value] of Object.entries(invoice.properties)) {
    if (key === 'credited_amount' || key === 'remaining_amount') continue
    properties[key] = value
    if (key === 'amount_inc_vat') Object.assign(properties, structuredClone(CREDIT_FIELDS))
  }
  invoice.properties = properties
}

const REVISION_PATTERN = '^\\d{4}-\\d{2}-\\d{2}\\.\\d+$'
const ALIAS_PATHS = new Set([
  '/api/v1/openapi/poa-archive-v1.json',
  '/api/v1/openapi/website-integration-v1.json',
  '/api/v1/openapi/customer-portal-v1.json',
  '/api/v1/openapi/staff-v1.json',
])

function documentAdvancingVersionHeaders(spec) {
  const documentation = spec.components?.headers?.GridexDocumentationVersion
  if (documentation) {
    documentation.description = 'Current documentation revision of the deployment that served this business response (the info.version of the current OpenAPI document). It advances with new documentation revisions and does not change contract_schema_version or the supported wire schema.'
    documentation.schema = { type: 'string', pattern: REVISION_PATTERN }
  }
  for (const path of ALIAS_PATHS) {
    for (const status of ['200', '304']) {
      const header = spec.paths[path]?.get?.responses?.[status]?.headers?.['X-Gridex-Contract-Version']
      if (!header) continue
      header.description = 'Documentation revision (info.version) of the current OpenAPI document being served. This alias advances to each new revision; pin a versioned URL for a fixed revision. Business responses use x-contract-schema-version.'
      header.schema = { type: 'string', pattern: REVISION_PATTERN }
    }
  }
}

const documenters = {
  'website-integration-v1': [documentAdvancingVersionHeaders],
  'customer-portal-v1': [documentInvoiceCreditFields, documentAdvancingVersionHeaders],
  'staff-v1': [documentAdvancingVersionHeaders],
  'poa-archive-v1': [documentAdvancingVersionHeaders],
}

for (const [name, steps] of Object.entries(documenters)) {
  const file = `docs/openapi/${name}.json`
  const spec = bumpRelease(JSON.parse(fs.readFileSync(file, 'utf8')), PREVIOUS[name])
  for (const step of steps) step(spec)
  if (name !== 'poa-archive-v1') {
    Object.assign(spec.components.schemas, releaseManifestSchemas(VERSION, MINIMUM, { includeStaff: true, runtimeVersion: RUNTIME }))
  }
  documentVersionedOpenApiHeaders(spec)
  fs.writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`)
}

console.log(`OpenAPI documentation release ${VERSION} prepared; run npm run api:materialize next.`)
