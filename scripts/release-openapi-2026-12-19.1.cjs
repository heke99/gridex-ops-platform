#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-19.1 (owner decisions 2026-12-19).
// - Website: the quote's optional early_start_requested input, its earliest_start result
//   (withdrawal period, lag 2005:59 2 kap. 15 §) and the offer discount period (AVT-060),
//   added to the current document by 00e1637957, become a release of their own.
// - Customer Portal: remaining_amount on an invoice is the invoice's own amount to pay; a credit
//   note issued against an invoice never reduces it (QB8-1). An invoice where credit notes were
//   deducted carries the additive optional credit_deducted_amount, amount_to_pay and
//   deducted_credit_notes (QB6-4). Required fields are unchanged.
// - Staff and POA archive: version bump only.
// The default wire contract and the minimum supported revision are unchanged, and every prior
// immutable artifact is preserved byte for byte. Idempotent: running it again on the prepared
// documents changes nothing. Run `npm run api:materialize` afterwards.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2026-12-19.1'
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

// Targeted bump, as in 2026-12-10.1: only the document version fields and the new versioned route.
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

// ------------------------------------------------------- QB8-1 and QB6-4 (owner decisions 2026-12-19)
const REMAINING_AMOUNT_BEFORE = 'amount_inc_vat minus credited_amount, never below 0, in the same unit as amount_inc_vat. Equals amount_inc_vat when the invoice has not been credited and 0 when it is fully credited. Null when amount_inc_vat is null or the credit read model is unavailable.'
const REMAINING_AMOUNT = [
  'The invoice\'s own amount to pay, including VAT, in the same unit as amount_inc_vat: amount_to_pay when credit notes were deducted on this invoice, otherwise amount_inc_vat.',
  'A credit note issued against this invoice never reduces it: the credit is deducted on a later invoice of the customer and appears there in deducted_credit_notes. credited_amount on this invoice still shows what was credited against it.',
  'Null only while the credit read model is unavailable.',
].join(' ')
const DEDUCTION_FIELDS = {
  credit_deducted_amount: {
    type: 'number',
    minimum: 0,
    description: 'Present only when credit notes were deducted on this invoice: the deducted amount, including VAT, as a positive amount in the invoice currency. amount_inc_vat stays the invoice total.',
  },
  amount_to_pay: {
    type: 'number',
    minimum: 0,
    description: 'Present only when credit notes were deducted on this invoice: what the customer is asked to pay, including VAT (amount_inc_vat minus credit_deducted_amount, never below 0; a surplus moves to the next invoice). Equals remaining_amount.',
  },
  deducted_credit_notes: {
    type: 'array',
    description: 'Present only when credit notes were deducted on this invoice: each deducted credit note with the invoice it credits.',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['credit_number', 'original_invoice_number', 'amount_inc_vat', 'released'],
      properties: {
        credit_number: { type: ['string', 'null'], description: 'Credit note number (KR-…).' },
        original_invoice_number: { type: ['string', 'null'], description: 'Number of the invoice the credit note was issued against.' },
        amount_inc_vat: { type: ['number', 'null'], description: 'Deducted on this invoice, including VAT, positive.' },
        released: { type: 'boolean', description: 'True when this invoice was cancelled and the deduction was released to a later invoice.' },
      },
    },
  },
}

function documentInvoiceAmountToPay(spec) {
  const invoice = spec.components?.schemas?.CustomerInvoice
  const remaining = invoice?.properties?.remaining_amount
  if (!remaining || !invoice.properties.credited_amount) throw new Error('CustomerInvoice credit fields missing')
  if (![REMAINING_AMOUNT_BEFORE, REMAINING_AMOUNT].includes(remaining.description)) throw new Error('unexpected remaining_amount description')
  remaining.description = REMAINING_AMOUNT
  // Optional and additive: required fields are unchanged. Inserted after remaining_amount.
  const properties = {}
  for (const [key, value] of Object.entries(invoice.properties)) {
    if (key in DEDUCTION_FIELDS) continue
    properties[key] = value
    if (key === 'remaining_amount') Object.assign(properties, structuredClone(DEDUCTION_FIELDS))
  }
  invoice.properties = properties
}

const documenters = {
  'website-integration-v1': [],
  'customer-portal-v1': [documentInvoiceAmountToPay],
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
