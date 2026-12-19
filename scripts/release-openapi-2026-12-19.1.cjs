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
// - Fullmakt validity (owner decision 2026-12-19): the website application's optional
//   powerOfAttorney.validity, the stored period on the public power_of_attorney, the validity
//   refusals and archive-failure conflicts; the sync conflicts and archive failures, and
//   validity_status on the portal power of attorney.
// - Sync fullmakt validity (owner decision 2026-12-19): POST /api/v1/customer/sync accepts the
//   same optional power_of_attorney.validity, with the sync's upper-case 422 codes.
// - Ended fullmakt period (owner decision 2026-12-19): the website and sync refuse a period whose
//   last valid day is before today in Europe/Stockholm (a period ending today is accepted), the
//   sync also for the older valid_to, and the default 12-month period when no validity is sent.
//   A retry with the same idempotency key replays its original answer. Earlier wordings are
//   replaced in place, not appended.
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

// ------------------------------------------------------- fullmakt validity (owner decision 2026-12-19)
// lib/customers/poaApiValidity.ts, lib/website/customerApplicationSchemas.ts and
// customerApplicationLegal.ts (website), lib/customer-portal/tenantSync.ts and externalApi.ts (sync),
// lib/customers/poaValidityStatus.ts and publicDto.ts (portal read). Same shape as the partner API.
const VALIDITY_INPUT = {
  type: 'object',
  additionalProperties: false,
  description: 'Optional. How long the power of attorney is valid. Omitted: from the acceptance day for 12 months, through the day before the same date 12 months later. '
    + 'Validated on the server; an invalid choice returns 422 power_of_attorney_validity_invalid, a period that has already ended (its last valid day is before today, Europe/Stockholm; a period ending today is accepted) 422 power_of_attorney_validity_elapsed, and nothing is stored. '
    + 'The default period is refused the same way when it has already ended.',
  properties: {
    starts: { type: 'string', enum: ['on_signing', 'fixed_date'], default: 'on_signing', description: 'on_signing: the acceptance day. fixed_date: start_date.' },
    start_date: { type: 'string', format: 'date', description: 'Required with starts=fixed_date. Not before the acceptance day (Europe/Stockholm).' },
    ends: { type: 'string', enum: ['months', 'end_date'], default: 'months' },
    months: { type: 'integer', minimum: 1, maximum: 36, default: 12, description: 'With ends=months: valid through the day before the same date this many months after the start.' },
    end_date: { type: 'string', format: 'date', description: 'Required with ends=end_date: the last valid day (inclusive), within 36 months of the start.' },
  },
}
const WEBSITE_VALIDITY_422 = 'power_of_attorney_validity_invalid: powerOfAttorney.validity is not a valid choice (unknown key, wrong type, start before the acceptance day, more than 36 months). power_of_attorney_validity_elapsed: the period has already ended, its last valid day is before today (Europe/Stockholm); a period ending today is accepted. field is powerOfAttorney.validity, or powerOfAttorney.acceptedAt when no validity was sent and the default 12-month period from the acceptance day has ended; nothing is stored. A retry with the same Idempotency-Key replays its original answer.'
// The wordings these sentences replace (prepared 2026-12-19, never published).
const WEBSITE_VALIDITY_422_BEFORE = ['power_of_attorney_validity_invalid: powerOfAttorney.validity is not a valid choice (unknown key, wrong type, start before the acceptance day, more than 36 months). power_of_attorney_validity_elapsed: the period has already ended, its last valid day is before today (Europe/Stockholm); a period ending today is accepted. field is powerOfAttorney.validity; nothing is stored.', 'power_of_attorney_validity_invalid: powerOfAttorney.validity is not a valid choice (unknown key, wrong type, start before the acceptance day, more than 36 months). power_of_attorney_validity_elapsed: the chosen last day has already passed. field is powerOfAttorney.validity; nothing is stored.']
const WEBSITE_ARCHIVE_409 = 'poa_acceptance_identity_uncertain and poa_pdf_unsupported_characters (action manual_review_required): the signed power of attorney is stored, but its PDF cannot be archived until staff resolve the signer identity or the characters no font can draw; an identical retry cannot succeed before that.'
const SYNC_POA_409 = [
  'POWER_OF_ATTORNEY_REFERENCE_CONFLICT: the power_of_attorney_reference belongs to a power of attorney that has ended or covers another document or scope; a new power of attorney needs a new reference.',
  'POWER_OF_ATTORNEY_IMMUTABLE: the power of attorney has ended, or it is signed and its signing evidence cannot change; send a new power of attorney with a new reference.',
  'POA_ACCEPTANCE_IDENTITY_UNCERTAIN and POA_PDF_UNSUPPORTED_CHARACTERS (field power_of_attorney): the signed power of attorney is stored, but its PDF cannot be archived until staff resolve the signer identity or the characters no font can draw; an identical retry cannot succeed before that.',
].join(' ')
const VALIDITY_STATES = ['valid', 'upcoming', 'expired', 'revoked', 'replaced', 'not_yet_valid', 'awaiting_signature', 'missing']
const NULLABLE_TEXT = { type: ['string', 'null'] }
const PORTAL_POWER_OF_ATTORNEY = {
  type: 'object',
  additionalProperties: false,
  required: ['power_of_attorney_reference', 'status'],
  description: 'One item of GET /api/v1/customer/powers-of-attorney (data[]).',
  properties: {
    power_of_attorney_reference: { type: 'string' },
    contract_reference: NULLABLE_TEXT,
    facility_reference: NULLABLE_TEXT,
    scope: NULLABLE_TEXT,
    scopes: { type: 'array', items: { type: 'string', enum: ['supplier_switch', 'facility_information_lookup'] }, description: 'Present only on a signed power of attorney: the signed scopes.' },
    status: { type: ['string', 'null'], description: 'Effective status: expired from the validity boundary, revoked when revoked.' },
    signed_at: NULLABLE_TEXT,
    accepted_at: NULLABLE_TEXT,
    valid_from: { type: ['string', 'null'], description: 'First valid day (Europe/Stockholm).' },
    valid_to: { type: ['string', 'null'], description: 'Last valid day, inclusive (Europe/Stockholm).' },
    validity_status: {
      type: ['string', 'null'],
      enum: [...VALIDITY_STATES, null],
      description: 'The same validity rule as the staff views: valid, upcoming (signed, first day still ahead), expired, revoked, replaced, not_yet_valid, awaiting_signature or missing. Null when the read could not prove the acceptance.',
    },
    expires_at: NULLABLE_TEXT,
    revoked_at: NULLABLE_TEXT,
    created_at: NULLABLE_TEXT,
  },
}

/** Appends a sentence to a response description once, replacing earlier wordings of it. */
function appendDescription(response, text, where, before = []) {
  if (!response || response.$ref || typeof response.description !== 'string') throw new Error(`${where} response missing`)
  for (const earlier of before) {
    if (earlier !== text && response.description.includes(` ${earlier}`)) response.description = response.description.replace(` ${earlier}`, '')
  }
  if (!response.description.includes(text)) response.description = `${response.description} ${text}`
}

function documentWebsitePoaValidity(spec) {
  const input = spec.components?.schemas?.PowerOfAttorneyInput
  if (!input?.properties || input.additionalProperties !== false) throw new Error('PowerOfAttorneyInput missing')
  input.properties.validity = { $ref: '#/components/schemas/PowerOfAttorneyValidityInput' }
  spec.components.schemas.PowerOfAttorneyValidityInput = structuredClone(VALIDITY_INPUT)
  const poa = spec.components.schemas.WebsiteCustomerApplicationData?.properties?.power_of_attorney
  if (!poa?.properties?.status) throw new Error('WebsiteCustomerApplicationData.power_of_attorney missing')
  poa.properties.valid_from = { type: ['string', 'null'], format: 'date', description: 'First valid day of the stored power of attorney (Europe/Stockholm). Present together with valid_until once the period is stored.' }
  poa.properties.valid_until = { type: ['string', 'null'], format: 'date', description: 'Last valid day, inclusive (Europe/Stockholm): the chosen validity, or the day before the same date 12 months after the first day.' }
  const application = spec.paths['/api/v1/website/customer-applications']?.post
  appendDescription(application?.responses?.['422'], WEBSITE_VALIDITY_422, 'customer-applications 422', WEBSITE_VALIDITY_422_BEFORE)
  appendDescription(application?.responses?.['409'], WEBSITE_ARCHIVE_409, 'customer-applications 409')
}

function documentPortalPoaValidity(spec) {
  const syncPaths = Object.keys(spec.paths).filter(path => /\/sync$/.test(path))
  if (syncPaths.length !== 2) throw new Error('customer sync paths missing')
  for (const path of syncPaths) appendDescription(spec.paths[path].post?.responses?.['409'], SYNC_POA_409, `${path} 409`)
  spec.components.schemas.CustomerPowerOfAttorney = structuredClone(PORTAL_POWER_OF_ATTORNEY)
  const list = spec.paths['/api/v1/customer/powers-of-attorney']?.get
  if (!list) throw new Error('powers-of-attorney list missing')
  const note = 'Each item follows components.schemas.CustomerPowerOfAttorney, including validity_status (2026-12-19.1).'
  list.description = typeof list.description === 'string' && list.description.includes(note) ? list.description
    : [list.description, note].filter(Boolean).join(' ')
}

// lib/customer-portal/syncPoaValidity.ts, customerSyncContract.ts, tenantSync.ts and externalApi.ts;
// the database repeats the check (20261219510000). The same shape as the website and partner APIs.
const SYNC_VALIDITY_INPUT = {
  ...structuredClone(VALIDITY_INPUT),
  description: 'Optional. How long the power of attorney is valid, judged against the acceptance day of accepted_at (Europe/Stockholm). '
    + 'Omitted: valid_from/valid_to as sent, or without them from the acceptance day for 12 months, through the day before the same date 12 months later. '
    + 'Sent together with valid_from or valid_to, those must equal the resolved period. '
    + 'Validated on the server; an invalid or disagreeing choice returns 422 POWER_OF_ATTORNEY_VALIDITY_INVALID, a period that has already ended (its last valid day is before today, Europe/Stockholm; a period ending today is accepted) 422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED, and nothing is stored. '
    + 'The default period is refused the same way when it has already ended.',
}
const SYNC_INVALID_422 = 'POWER_OF_ATTORNEY_VALIDITY_INVALID: power_of_attorney.validity is not a valid choice (unknown key, wrong type, start before the acceptance day, more than 36 months, last day not after the first) or disagrees with valid_from/valid_to.'
const SYNC_VALIDITY_422 = [
  SYNC_INVALID_422,
  'POWER_OF_ATTORNEY_VALIDITY_ELAPSED: the period has already ended, its last valid day is before today (Europe/Stockholm); a period ending today is accepted. field is power_of_attorney.validity, power_of_attorney.valid_to when the ended day was sent as valid_to without a validity, or power_of_attorney.accepted_at when neither was sent and the default 12-month period from the acceptance day has ended; nothing is stored. A retry with the same Idempotency-Key replays its original answer.',
].join(' ')
// The wordings SYNC_VALIDITY_422 replaces (prepared 2026-12-19, never published).
const SYNC_VALIDITY_422_BEFORE = [[
  SYNC_INVALID_422,
  'POWER_OF_ATTORNEY_VALIDITY_ELAPSED: the period has already ended, its last valid day is before today (Europe/Stockholm); a period ending today is accepted. field is power_of_attorney.validity, or power_of_attorney.valid_to when the ended day was sent as valid_to without a validity; nothing is stored.',
].join(' '), [
  'POWER_OF_ATTORNEY_VALIDITY_INVALID: power_of_attorney.validity is not a valid choice (unknown key, wrong type, start before the acceptance day, more than 36 months, last day not after the first) or disagrees with valid_from/valid_to.',
  'POWER_OF_ATTORNEY_VALIDITY_ELAPSED: the chosen last day has already passed. field is power_of_attorney.validity; nothing is stored.',
].join(' ')]
const SYNC_DATE_NOTE = 'With validity, optional and equal to the resolved period.'
const SYNC_VALID_TO_NOTE = 'A last day before today (Europe/Stockholm) returns 422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED and nothing is stored.'

function documentSyncPoaValidity(spec) {
  const poa = spec.components?.schemas?.CustomerSyncRequest?.properties?.power_of_attorney
  if (!poa?.properties?.valid_from || !poa.properties.valid_to || poa.additionalProperties !== false) {
    throw new Error('CustomerSyncRequest.power_of_attorney missing')
  }
  spec.components.schemas.CustomerSyncPowerOfAttorneyValidityInput = structuredClone(SYNC_VALIDITY_INPUT)
  // Inserted after valid_to; not required.
  const properties = {}
  for (const [key, value] of Object.entries(poa.properties)) {
    if (key === 'validity') continue
    properties[key] = value
    if (key === 'valid_to') {
      properties.validity = { $ref: '#/components/schemas/CustomerSyncPowerOfAttorneyValidityInput' }
    }
  }
  poa.properties = properties
  for (const key of ['valid_from', 'valid_to']) {
    const field = poa.properties[key]
    field.description = typeof field.description === 'string' && field.description.includes(SYNC_DATE_NOTE) ? field.description
      : [field.description, SYNC_DATE_NOTE].filter(Boolean).join(' ')
  }
  const validTo = poa.properties.valid_to
  if (!validTo.description.includes(SYNC_VALID_TO_NOTE)) validTo.description = `${validTo.description} ${SYNC_VALID_TO_NOTE}`
  const sync = spec.paths['/api/v1/customer/sync']?.post
  if (sync?.requestBody?.content?.['application/json']?.schema?.$ref !== '#/components/schemas/CustomerSyncRequest') {
    throw new Error('customer sync request missing')
  }
  appendDescription(sync.responses?.['422'], SYNC_VALIDITY_422, '/api/v1/customer/sync 422', SYNC_VALIDITY_422_BEFORE)
}

const documenters = {
  'website-integration-v1': [documentWebsitePoaValidity],
  'customer-portal-v1': [documentInvoiceAmountToPay, documentPortalPoaValidity, documentSyncPoaValidity],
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
