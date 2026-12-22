// Documentation release 2026-12-19.1 (owner decisions 2026-12-19): the website quote's optional
// early_start_requested and earliest_start and the offer discount period (00e1637957), and the
// Customer Portal invoice amount to pay: remaining_amount is the invoice's own amount to pay, an
// original is never reduced by its credit note (QB8-1), and deducted credit notes are additive
// optional fields (QB6-4). Earlier immutable releases keep their bytes.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { API_DOCUMENTATION_VERSION } from '@/lib/integrations/websiteIntegrationContract'
import { publicPortalInvoice } from '@/lib/customer-portal/publicDto'
import { GET as websiteRelease } from '@/app/api/v1/openapi/2026-12-19.1/website-integration-v1.json/route'
import { GET as customerRelease } from '@/app/api/v1/openapi/2026-12-19.1/customer-portal-v1.json/route'
import { GET as staffRelease } from '@/app/api/v1/openapi/2026-12-19.1/staff-v1.json/route'
import { GET as poaRelease } from '@/app/api/v1/openapi/2026-12-19.1/poa-archive-v1.json/route'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs')

const VERSION = '2026-12-19.1'
const PREVIOUS = '2026-12-10.1'
const NAMES = ['website-integration-v1', 'customer-portal-v1', 'staff-v1', 'poa-archive-v1'] as const
const read = (path: string) => readFileSync(path, 'utf8')
const release = (version: string, name: string) => JSON.parse(read(`docs/openapi/releases/${version}/${name}.json`)) as Json
const routes = { 'website-integration-v1': websiteRelease, 'customer-portal-v1': customerRelease, 'staff-v1': staffRelease, 'poa-archive-v1': poaRelease }
// The 2026-12-10.1 artifacts as published (b23eb8155d).
const PREVIOUS_SHA256 = {
  'website-integration-v1': 'a2268d3f76a6ce877142725f35900009f64ea457f8ff070a1df398656f384e68',
  'customer-portal-v1': 'b8d21829fce33136a9cf8d09762f846d495e49ac9e2b401e11b39598583db95f',
  'staff-v1': '5b12354480f17662050db45573c7afedfbf934f3bba57aef1d4f9047793718fa',
  'poa-archive-v1': '73e570d3aed55a6255cba7ce5efe7478d022cc2c0816f4f2feb8bc7a3821c304',
}

/** The release with its own versioned route removed and its version strings read as the previous release. */
function asPrevious(name: string): Json {
  const spec = release(VERSION, name)
  delete spec.paths[`/api/v1/openapi/${VERSION}/${name}.json`]
  return JSON.parse(JSON.stringify(spec).split(VERSION).join(PREVIOUS)
    .split(VERSION.replace(/\D/g, '')).join(PREVIOUS.replace(/\D/g, '')))
}

describe('documentation release 2026-12-19.1', () => {
  // 2026-12-22.1 superseded this release as the current documentation
  // (__tests__/openapi-2026-12-22-1-release.test.ts); its artifacts stay immutable.
  it('keeps every immutable artifact at its own version after the next release', () => {
    expect(API_DOCUMENTATION_VERSION).not.toBe(VERSION)
    for (const name of NAMES) {
      expect(release(VERSION, name).info.version).toBe(VERSION)
    }
  })

  it.each(NAMES)('serves %s from its pinned immutable route', async (name) => {
    const response = await routes[name](new NextRequest(`https://synthetic.invalid/api/v1/openapi/${VERSION}/${name}.json`))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(response.headers.get('X-Gridex-Contract-Version')).toBe(VERSION)
    expect(await response.json()).toEqual(release(VERSION, name))
  })

  it('leaves the 2026-12-10.1 artifacts byte-identical', () => {
    for (const name of NAMES) {
      expect(createHash('sha256').update(read(`docs/openapi/releases/${PREVIOUS}/${name}.json`)).digest('hex')).toBe(PREVIOUS_SHA256[name])
    }
  })

  it('changes nothing but the version in the Staff and POA archive documents', () => {
    for (const name of ['staff-v1', 'poa-archive-v1']) expect(isDeepStrictEqual(asPrevious(name), release(PREVIOUS, name))).toBe(true)
  })

  it('documents the quote early start and the discount period as optional website fields', () => {
    const current = release(VERSION, 'website-integration-v1')
    const previous = release(PREVIOUS, 'website-integration-v1')
    expect(current.components.schemas.WebsiteQuoteEarliestStart.properties.basis.enum).toEqual(['market_lead_time', 'withdrawal_period'])
    expect(previous.components.schemas.WebsiteQuoteEarliestStart).toBeUndefined()
    const text = JSON.stringify(current)
    expect(text).toContain('"early_start_requested":{"type":"boolean","default":false')
    expect(text).toContain('"discount_period"')
    expect(JSON.stringify(previous)).not.toContain('early_start_requested')
    // Additive only: no required list names the new fields.
    const required = [...text.matchAll(/"required":\[([^\]]*)\]/g)].map(match => match[1])
    const previousRequired = [...JSON.stringify(previous).matchAll(/"required":\[([^\]]*)\]/g)].map(match => match[1])
    for (const field of ['"early_start_requested"', '"earliest_start"', '"discount_period"']) {
      expect(required.filter(list => list.includes(field) && !list.includes('"withdrawal_applies"'))).toEqual([])
    }
    // WebsiteQuoteEarliestStart and discount_period's own, and (AVT-087/091/094) the new optional objects'
    // own: dynamic_price_consent (request and answer), portal_references and grid_agreement.
    expect(required.length - previousRequired.length).toBe(6)
  })
})

describe('Customer Portal invoice amount to pay (2026-12-19.1)', () => {
  const current = release(VERSION, 'customer-portal-v1')
  const invoice = current.components.schemas.CustomerInvoice as Json
  const schema = { $ref: '#/components/schemas/CustomerInvoice' }

  it('describes remaining_amount as the invoice own amount to pay, never reduced by its credit note', () => {
    const description = invoice.properties.remaining_amount.description as string
    expect(description).toContain('amount_to_pay when credit notes were deducted on this invoice, otherwise amount_inc_vat')
    expect(description).toContain('A credit note issued against this invoice never reduces it')
    expect(invoice.properties.remaining_amount.type).toEqual(['number', 'null'])
    expect(release(PREVIOUS, 'customer-portal-v1').components.schemas.CustomerInvoice.properties.remaining_amount.description)
      .toMatch(/^amount_inc_vat minus credited_amount/)
  })

  it('adds the deduction fields as optional properties and changes nothing else but the fullmakt documentation', () => {
    expect(invoice.required).toEqual(['invoice_reference', 'status'])
    expect(Object.keys(invoice.properties)).toEqual(expect.arrayContaining(['credit_deducted_amount', 'amount_to_pay', 'deducted_credit_notes']))
    const normalized = asPrevious('customer-portal-v1')
    const properties = normalized.components.schemas.CustomerInvoice.properties
    for (const field of ['credit_deducted_amount', 'amount_to_pay', 'deducted_credit_notes']) delete properties[field]
    const previous = release(PREVIOUS, 'customer-portal-v1')
    properties.remaining_amount.description = previous.components.schemas.CustomerInvoice.properties.remaining_amount.description
    // The fullmakt validity documentation of the same release (asserted in its own describe below).
    delete normalized.components.schemas.CustomerPowerOfAttorney
    // The sync validity of the same release (asserted in its own describe below).
    delete normalized.components.schemas.CustomerSyncPowerOfAttorneyValidityInput
    const syncPoa = normalized.components.schemas.CustomerSyncRequest.properties.power_of_attorney
    delete syncPoa.properties.validity
    for (const key of ['valid_from', 'valid_to']) delete syncPoa.properties[key].description
    const sync422 = normalized.paths['/api/v1/customer/sync'].post.responses['422']
    expect(sync422.description.startsWith(previous.paths['/api/v1/customer/sync'].post.responses['422'].description)).toBe(true)
    sync422.description = previous.paths['/api/v1/customer/sync'].post.responses['422'].description
    for (const path of ['/api/v1/customer-portal/sync', '/api/v1/customer/sync']) {
      expect(normalized.paths[path].post.responses['409'].description.startsWith(previous.paths[path].post.responses['409'].description)).toBe(true)
      normalized.paths[path].post.responses['409'].description = previous.paths[path].post.responses['409'].description
    }
    // AVT-087/089/090/100 of the same release (asserted in their own describe below).
    for (const field of ['start_date_basis', 'facility_reference']) delete normalized.components.schemas.CustomerContract.properties[field]
    const contracts = normalized.paths['/api/v1/customer/contracts'].get
    contracts.parameters = contracts.parameters.filter((parameter: Json) => parameter.name !== 'facility_reference')
    delete contracts.responses['404']
    // How the supply starts (byte, inflyttning, övertagande), of the same release.
    const facility = normalized.components.schemas.CustomerSyncRequest.properties.facility_data.items.properties
    expect(facility.start_type.enum).toEqual(['switch', 'move_in', 'takeover'])
    delete facility.start_type
    delete facility.move_in_date.description
    normalized.paths['/api/v1/customer/portal-bundle'].get.description = previous.paths['/api/v1/customer/portal-bundle'].get.description
    if (normalized.paths['/api/v1/customer/portal-bundle'].get.description === undefined) delete normalized.paths['/api/v1/customer/portal-bundle'].get.description
    const list = '/api/v1/customer/powers-of-attorney'
    if (previous.paths[list].get.description === undefined) delete normalized.paths[list].get.description
    else normalized.paths[list].get.description = previous.paths[list].get.description
    expect(isDeepStrictEqual(normalized, previous)).toBe(true)
  })

  it('validates the public invoice DTO with and without deducted credit notes', () => {
    const base = { id: '00000000-0000-4000-8000-000000000003', invoice_number: 'F-2002', status: 'issued', amount_inc_vat: 125, currency: 'SEK', credited_amount: 0 }
    const plain = publicPortalInvoice('00000000-0000-4000-8000-000000000001', { ...base, remaining_amount: 125 })
    expect(validateSchema(current, plain, schema)).toEqual([])
    expect(plain).not.toHaveProperty('amount_to_pay')
    const deducted = publicPortalInvoice('00000000-0000-4000-8000-000000000001', { ...base, remaining_amount: 100,
      credit_deducted_amount: 25, amount_to_pay: 100,
      deducted_credit_notes: [{ creditNumber: 'KR-000123', originalInvoiceNumber: 'F-1001', amountIncVat: 25, released: false }] })
    expect(validateSchema(current, deducted, schema)).toEqual([])
    expect(deducted).toMatchObject({ remaining_amount: 100, amount_to_pay: 100, credit_deducted_amount: 25,
      deducted_credit_notes: [{ credit_number: 'KR-000123', original_invoice_number: 'F-1001', amount_inc_vat: 25, released: false }] })
    // The previous closed schema would refuse the additive fields: they belong to this release.
    expect(validateSchema(release(PREVIOUS, 'customer-portal-v1'), deducted, schema)).not.toEqual([])
  })
})

// Fullmakt validity (owner decision 2026-12-19, merged in 565b52d53f): the same release documents the
// optional validity choice, the stored period, the validity errors and the archive-failure codes.
describe('fullmakt validity (2026-12-19.1)', () => {
  const website = release(VERSION, 'website-integration-v1')
  const portal = release(VERSION, 'customer-portal-v1')
  const websiteApplication = website.paths['/api/v1/website/customer-applications'].post as Json

  it('documents the optional website validity object the server validates', () => {
    const input = website.components.schemas.PowerOfAttorneyInput as Json
    expect(input.required).not.toContain('validity')
    expect(input.properties.validity).toEqual({ $ref: '#/components/schemas/PowerOfAttorneyValidityInput' })
    const validity = website.components.schemas.PowerOfAttorneyValidityInput as Json
    expect(validity.additionalProperties).toBe(false)
    expect(Object.keys(validity.properties)).toEqual(['starts', 'start_date', 'ends', 'months', 'end_date'])
    expect(validity.properties.months).toMatchObject({ type: 'integer', minimum: 1, maximum: 36, default: 12 })
    const schema = { $ref: '#/components/schemas/PowerOfAttorneyValidityInput' }
    expect(validateSchema(website, { starts: 'fixed_date', start_date: '2027-01-15', ends: 'end_date', end_date: '2027-06-30' }, schema)).toEqual([])
    expect(validateSchema(website, { months: 40 }, schema)).not.toEqual([])
    expect(validateSchema(website, { forever: true }, schema)).not.toEqual([])
  })

  it('documents the website validity refusals and the archive-failure conflicts', () => {
    const unprocessable = websiteApplication.responses['422'].description as string
    expect(unprocessable).toContain('power_of_attorney_validity_invalid')
    expect(unprocessable).toContain('power_of_attorney_validity_elapsed')
    const conflict = websiteApplication.responses['409'].description as string
    expect(conflict).toContain('poa_acceptance_identity_uncertain')
    expect(conflict).toContain('poa_pdf_unsupported_characters')
  })

  it('returns the stored period on the public website power_of_attorney', async () => {
    const { publicWebsiteCustomerApplicationData } = await import('@/lib/website/publicCustomerApplication')
    const data = publicWebsiteCustomerApplicationData({ power_of_attorney_id: 'poa-a', status: 'accepted',
      power_of_attorney: { status: 'pending_verification', valid_from: '2027-01-15', valid_until: '2028-01-14', scope: ['supplier_switch'] } }, 'company-a') as Json
    expect(data.power_of_attorney).toEqual({ status: 'signed', valid_from: '2027-01-15', valid_until: '2028-01-14' })
    const schema = (website.components.schemas.WebsiteCustomerApplicationData as Json).properties.power_of_attorney
    expect(validateSchema(website, data.power_of_attorney, schema)).toEqual([])
    const legacy = publicWebsiteCustomerApplicationData({ power_of_attorney_id: 'poa-a', status: 'accepted' }, 'company-a') as Json
    expect(legacy.power_of_attorney).toEqual({ status: 'signed' })
    expect(validateSchema(website, legacy.power_of_attorney, schema)).toEqual([])
  })

  it('documents the customer portal sync conflicts and archive failures', () => {
    for (const path of Object.keys(portal.paths).filter(path => /\/sync$/.test(path))) {
      const conflict = portal.paths[path].post.responses['409'].description as string
      for (const code of ['POWER_OF_ATTORNEY_REFERENCE_CONFLICT', 'POWER_OF_ATTORNEY_IMMUTABLE', 'POA_ACCEPTANCE_IDENTITY_UNCERTAIN', 'POA_PDF_UNSUPPORTED_CHARACTERS']) {
        expect(conflict, path).toContain(code)
      }
    }
  })

  it('documents validity_status on the portal power of attorney', () => {
    const poa = JSON.stringify(portal.paths['/api/v1/customer/powers-of-attorney'].get) + JSON.stringify(portal.components.schemas)
    expect(poa).toContain('validity_status')
    const schemaName = Object.keys(portal.components.schemas).find(name => (portal.components.schemas[name] as Json).properties?.validity_status)
    expect(schemaName).toBeDefined()
    const status = (portal.components.schemas[schemaName!] as Json).properties.validity_status
    expect(status.type).toEqual(['string', 'null'])
    expect(status.enum).toEqual(['valid', 'upcoming', 'expired', 'revoked', 'replaced', 'not_yet_valid', 'awaiting_signature', 'missing', null])
  })

  it('validates the portal power of attorney DTO, signed and from a fallback read', async () => {
    const { publicPortalPowerOfAttorney } = await import('@/lib/customer-portal/publicDto')
    const schema = { $ref: '#/components/schemas/CustomerPowerOfAttorney' }
    const signed = publicPortalPowerOfAttorney('00000000-0000-4000-8000-000000000001', {
      id: '00000000-0000-4000-8000-000000000005', reference: 'POA-1', status: 'signed', signed_at: '2026-12-01T10:00:00Z',
      accepted_at: '2026-12-01T10:00:00Z', valid_from: '2026-12-01', valid_to: '2027-11-30', signed_scope_snapshot: ['supplier_switch'],
      contract_id: '00000000-0000-4000-8000-000000000006', customer_site_id: '00000000-0000-4000-8000-000000000007', created_at: '2026-12-01T10:00:00Z',
    })
    expect(signed.validity_status).toMatch(/^(valid|expired|not_yet_valid|upcoming)$/)
    expect(validateSchema(portal, signed, schema)).toEqual([])
    const fallback = publicPortalPowerOfAttorney('00000000-0000-4000-8000-000000000001', { id: '00000000-0000-4000-8000-000000000005', status: 'draft' })
    expect(fallback.validity_status).toBeNull()
    expect(validateSchema(portal, fallback, schema)).toEqual([])
  })
})

// Sync fullmakt validity (owner decision 2026-12-19): POST /api/v1/customer/sync accepts the same
// optional validity object as the website and partner APIs, with the sync's upper-case 422 codes.
describe('customer sync fullmakt validity (2026-12-19.1)', () => {
  const website = release(VERSION, 'website-integration-v1')
  const portal = release(VERSION, 'customer-portal-v1')
  const previous = release(PREVIOUS, 'customer-portal-v1')
  const syncPoa = (spec: Json) => spec.components.schemas.CustomerSyncRequest.properties.power_of_attorney as Json
  // The sub-schema itself: the repository validator stops at the request's top-level anyOf.
  const body = (poa: Json) => ({ document_reference: 'legal_document_synthetic_reference_0001', scope: ['supplier_switch'],
    accepted: true, accepted_at: '2026-12-18T10:00:00+01:00', ...poa })

  it('documents validity as an optional property of the closed sync power_of_attorney', () => {
    const poa = syncPoa(portal)
    expect(poa.additionalProperties).toBe(false)
    expect(poa.required).not.toContain('validity')
    expect(poa.properties.validity).toEqual({ $ref: '#/components/schemas/CustomerSyncPowerOfAttorneyValidityInput' })
    expect(Object.keys(poa.properties)).toEqual(expect.arrayContaining(['valid_from', 'valid_to', 'validity']))
    expect(syncPoa(previous).properties.validity).toBeUndefined()
  })

  it('has exactly the shape of the website and partner validity object', () => {
    const sync = portal.components.schemas.CustomerSyncPowerOfAttorneyValidityInput as Json
    const shared = website.components.schemas.PowerOfAttorneyValidityInput as Json
    expect(sync.additionalProperties).toBe(false)
    expect(sync.properties).toEqual(shared.properties)
    expect(sync.description).toContain('422 POWER_OF_ATTORNEY_VALIDITY_INVALID')
    expect(sync.description).toContain('422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED')
    expect(sync.description).toContain('Europe/Stockholm')
  })

  it('validates sync bodies with and without validity, and refuses a malformed one', () => {
    expect(validateSchema(portal, body({ validity: { starts: 'fixed_date', start_date: '2027-01-01', ends: 'months', months: 6 } }), syncPoa(portal))).toEqual([])
    expect(validateSchema(portal, body({ valid_from: '2026-12-18', valid_to: '2027-02-28' }), syncPoa(portal))).toEqual([])
    expect(validateSchema(portal, body({ validity: { months: 40 } }), syncPoa(portal))).not.toEqual([])
    expect(validateSchema(portal, body({ validity: { forever: true } }), syncPoa(portal))).not.toEqual([])
    // The previous closed schema refuses the field: it belongs to this release.
    expect(validateSchema(previous, body({ validity: { months: 6 } }), syncPoa(previous))).not.toEqual([])
  })

  it('documents the 422 codes on the sync endpoint that takes a power of attorney', () => {
    const unprocessable = portal.paths['/api/v1/customer/sync'].post.responses['422'].description as string
    expect(unprocessable).toContain('POWER_OF_ATTORNEY_VALIDITY_INVALID')
    expect(unprocessable).toContain('POWER_OF_ATTORNEY_VALIDITY_ELAPSED')
    expect(unprocessable).toContain('disagrees with valid_from/valid_to')
    // The portal account sync takes no power of attorney and is unchanged.
    expect(portal.paths['/api/v1/customer-portal/sync'].post.responses['422'])
      .toEqual(previous.paths['/api/v1/customer-portal/sync'].post.responses['422'])
  })
})

// Owner decision 2026-12-19: a period that has already ended (last valid day before today in
// Europe/Stockholm) is refused; the documents say so instead of "a chosen last day that has passed".
describe('ended fullmakt period (2026-12-19.1)', () => {
  const website = release(VERSION, 'website-integration-v1')
  const portal = release(VERSION, 'customer-portal-v1')
  const ENDED = 'last valid day is before today'
  const descriptions = () => [
    website.paths['/api/v1/website/customer-applications'].post.responses['422'].description,
    website.components.schemas.PowerOfAttorneyValidityInput.description,
    portal.paths['/api/v1/customer/sync'].post.responses['422'].description,
    portal.components.schemas.CustomerSyncPowerOfAttorneyValidityInput.description,
  ] as string[]

  it('describes elapsed as a last valid day before today in Europe/Stockholm, once, without the earlier wording', () => {
    for (const text of descriptions()) {
      expect(text).toContain(ENDED)
      expect(text).toContain('Europe/Stockholm')
      expect(text).toContain('a period ending today is accepted')
      expect(text).not.toContain('has already passed')
      expect(text).not.toContain('a chosen last day that has passed')
      expect(text.split(ENDED)).toHaveLength(2)
    }
  })

  it('documents the sync refusal of an ended valid_to', () => {
    const poa = portal.components.schemas.CustomerSyncRequest.properties.power_of_attorney as Json
    expect(poa.properties.valid_to.description).toContain('A last day before today (Europe/Stockholm) returns 422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED')
    expect(portal.paths['/api/v1/customer/sync'].post.responses['422'].description).toContain('power_of_attorney.valid_to')
  })

  it('the partner document uses the same rule', async () => {
    const { partnerOpenApi } = await import('@/lib/partner-api/openApi')
    const text = (partnerOpenApi as Json).components.schemas.PowerOfAttorneyValidityInput.description as string
    expect(text).toContain(ENDED)
    expect(text).toContain('power_of_attorney_validity_elapsed')
    expect(text).toContain('The default period is refused the same way when it has already ended (field accepted_at).')
  })

  it('documents the ended default period and the idempotent replay, once', () => {
    const website422 = website.paths['/api/v1/website/customer-applications'].post.responses['422'].description as string
    const sync422 = portal.paths['/api/v1/customer/sync'].post.responses['422'].description as string
    expect(website422).toContain('powerOfAttorney.acceptedAt when no validity was sent and the default 12-month period from the acceptance day has ended')
    expect(sync422).toContain('power_of_attorney.accepted_at when neither was sent and the default 12-month period from the acceptance day has ended')
    for (const text of [website422, sync422]) {
      expect(text.split('A retry with the same Idempotency-Key replays its original answer.')).toHaveLength(2)
    }
    for (const text of [website.components.schemas.PowerOfAttorneyValidityInput.description, portal.components.schemas.CustomerSyncPowerOfAttorneyValidityInput.description] as string[]) {
      expect(text).toContain('The default period is refused the same way when it has already ended.')
    }
  })
})

// AVT-087, 089, 090, 091, 094 and 100 (Ops part, combined plan section 4): the same release documents
// the shared portal references, the fullmakt assignment headings and facilities, the contract start
// date basis and facility filter, the grid-agreement declaration and the separate dynamic-price consent.
// Every field is optional; no required list changes.
describe('shared references, assignment headings, facility history and website legal inputs (2026-12-19.1)', () => {
  const website = release(VERSION, 'website-integration-v1')
  const portal = release(VERSION, 'customer-portal-v1')
  const previousWebsite = release(PREVIOUS, 'website-integration-v1')
  const previousPortal = release(PREVIOUS, 'customer-portal-v1')
  const COMPANY = '00000000-0000-4000-8000-000000000001'
  const CUSTOMER = '00000000-0000-4000-8000-000000000002'
  const CONTRACT = '00000000-0000-4000-8000-000000000006'
  const SITE = '00000000-0000-4000-8000-000000000007'
  const OTHER_SITE = '00000000-0000-4000-8000-000000000008'
  const STORED_CONTRACT = 'contract_0123456789abcdef0123456789abcdef'
  const STORED_SITE = 'facility_0123456789abcdef0123456789abcdef'
  const STORED_OTHER_SITE = 'facility_fedcba9876543210fedcba9876543210'

  it('documents the optional website inputs and refusals, absent from the previous release', () => {
    const request = website.components.schemas.CustomerApplicationRequest as Json
    for (const field of ['dynamic_price_consent', 'grid_agreement_holder']) {
      expect(request.required).not.toContain(field)
      expect(previousWebsite.components.schemas.CustomerApplicationRequest.properties[field]).toBeUndefined()
    }
    const consent = request.properties.dynamic_price_consent
    expect(validateSchema(website, { accepted: true, risk_information_version: 'dynpris-risk-2026-12+sha256:ab' }, consent)).toEqual([])
    expect(validateSchema(website, { accepted: false, risk_information_version: 'x' }, consent)).not.toEqual([])
    expect(validateSchema(website, true, consent)).not.toEqual([])
    const unprocessable = website.paths['/api/v1/website/customer-applications'].post.responses['422'].description as string
    for (const code of ['dynamic_price_consent_required', 'dynamic_price_consent_outdated']) expect(unprocessable.split(`${code}:`)).toHaveLength(2)
    // Owner decision 2026-12-20: every offer priced or settled per quarter-hour (or hour), whatever its type.
    expect(unprocessable).toContain("the offer's price or settlement uses quarter-hour (or hourly) values, whatever its contract type")
    expect(unprocessable).not.toContain('the offer has a dynamic price')
    expect(consent.description).toContain('the signed contract and its confirmation show the consent with the risk information version and the time it was given')
    expect(JSON.stringify(website)).not.toContain('"consents"')
  })

  it('validates the website answer with the additions from a stored answer, and without them', async () => {
    const { publicWebsiteCustomerApplicationData } = await import('@/lib/website/publicCustomerApplication')
    const { publicWebsiteApplicationAdditions } = await import('@/lib/website/customerApplicationLegal')
    const stored = { application_id: 'a', status: 'accepted', application_number: 'A-1', contract_id: CONTRACT, customer_site_id: SITE,
      portal_references: { contract_reference: STORED_CONTRACT, facility_reference: STORED_SITE },
      grid_agreement_status: 'customer_declared', dynamic_price_consent_status: 'recorded', dynamic_price_risk_information_version: 'v1' }
    const data = { ...publicWebsiteCustomerApplicationData(stored, COMPANY), ...publicWebsiteApplicationAdditions(stored) }
    expect(data).toMatchObject({ portal_references: { contract_reference: STORED_CONTRACT, facility_reference: STORED_SITE },
      grid_agreement: { status: 'customer_declared' }, dynamic_price_consent: { status: 'recorded', risk_information_version: 'v1' } })
    const schema = { $ref: '#/components/schemas/WebsiteCustomerApplicationData' }
    expect(validateSchema(website, data, schema)).toEqual([])
    const legacy = { application_id: 'a', status: 'accepted', application_number: 'A-1' }
    expect(publicWebsiteApplicationAdditions(legacy)).toEqual({})
    expect(validateSchema(website, publicWebsiteCustomerApplicationData(legacy, COMPANY), schema)).toEqual([])
  })

  it('documents and validates the portal contract and fullmakt additions', async () => {
    const { publicPortalContract, publicPortalPowerOfAttorney } = await import('@/lib/customer-portal/publicDto')
    const links = { companyId: COMPANY, customerId: CUSTOMER, contracts: [{ id: CONTRACT, reference: STORED_CONTRACT, siteId: SITE }],
      sites: [{ id: SITE, reference: STORED_SITE }, { id: OTHER_SITE, reference: STORED_OTHER_SITE }] }
    const contract = publicPortalContract(COMPANY, { id: CONTRACT, customer_contract_reference: STORED_CONTRACT, status: 'signed',
      customer_site_id: SITE, requested_start_date: '2027-02-01' }, false, false, links)
    expect(contract).toMatchObject({ start_date: '2027-02-01', start_date_basis: 'requested', facility_reference: STORED_SITE })
    expect(validateSchema(portal, contract, { $ref: '#/components/schemas/CustomerContract' })).toEqual([])
    const poa = publicPortalPowerOfAttorney(COMPANY, { id: '00000000-0000-4000-8000-000000000005', reference: 'POA-1', status: 'signed',
      signed_at: '2026-12-01T10:00:00Z', accepted_at: '2026-12-01T10:00:00Z', signed_scope_snapshot: ['grid_owner_data'],
      contract_id: CONTRACT, customer_site_id: null, site_id: null, metering_point_id: null, created_at: '2026-12-01T10:00:00Z' }, links)
    expect(poa).toMatchObject({ assignment: 'information_only', heading: 'Fullmakt för inhämtning av uppgifter',
      portal_references: { contract_reference: STORED_CONTRACT, facility_reference: null },
      covered_facility_references: [STORED_SITE, STORED_OTHER_SITE] })
    expect(validateSchema(portal, poa, { $ref: '#/components/schemas/CustomerPowerOfAttorney' })).toEqual([])
    const list = portal.paths['/api/v1/customer/contracts'].get as Json
    expect(list.parameters.find((parameter: Json) => parameter.name === 'facility_reference')).toMatchObject({ in: 'query', required: false })
    expect(list.responses['404'].description).toContain('facility_not_found')
    expect(previousPortal.paths['/api/v1/customer/contracts'].get.responses['404']).toBeUndefined()
    expect(previousPortal.components.schemas.CustomerContract.properties.start_date_basis).toBeUndefined()
    expect(portal.components.schemas.CustomerContract.required).toEqual(previousPortal.components.schemas.CustomerContract.required)
  })
})
