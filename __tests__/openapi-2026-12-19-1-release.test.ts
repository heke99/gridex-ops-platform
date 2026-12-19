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
  it('is the current documentation and every current document equals its immutable artifact', () => {
    expect(API_DOCUMENTATION_VERSION).toBe(VERSION)
    for (const name of NAMES) {
      expect(read(`docs/openapi/${name}.json`)).toBe(read(`docs/openapi/releases/${VERSION}/${name}.json`))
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
    expect(required.length - previousRequired.length).toBe(2) // WebsiteQuoteEarliestStart and discount_period's own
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

  it('adds the deduction fields as optional properties and changes nothing else', () => {
    expect(invoice.required).toEqual(['invoice_reference', 'status'])
    expect(Object.keys(invoice.properties)).toEqual(expect.arrayContaining(['credit_deducted_amount', 'amount_to_pay', 'deducted_credit_notes']))
    const normalized = asPrevious('customer-portal-v1')
    const properties = normalized.components.schemas.CustomerInvoice.properties
    for (const field of ['credit_deducted_amount', 'amount_to_pay', 'deducted_credit_notes']) delete properties[field]
    properties.remaining_amount.description = release(PREVIOUS, 'customer-portal-v1').components.schemas.CustomerInvoice.properties.remaining_amount.description
    expect(isDeepStrictEqual(normalized, release(PREVIOUS, 'customer-portal-v1'))).toBe(true)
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
