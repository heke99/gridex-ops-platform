// Documentation release 2026-12-25.1: the optional amount_to_pay of a customer invoice.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { GET as customerRelease } from '@/app/api/v1/openapi/2026-12-25.1/customer-portal-v1.json/route'
import { publicPortalInvoice } from '@/lib/customer-portal/publicDto'
import { API_DOCUMENTATION_VERSION } from '@/lib/integrations/websiteIntegrationContract'

vi.mock('server-only', () => ({}))
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs') as { validateSchema: (document: unknown, value: unknown, schema: unknown) => string[] }
const VERSION = '2026-12-25.1', PREVIOUS = '2026-12-10.1'
const read = (path: string) => readFileSync(path, 'utf8')
const release = (version: string) => JSON.parse(read(`docs/openapi/releases/${version}/customer-portal-v1.json`)) as Json
const row = { id: '00000000-0000-4000-8000-000000000001', invoice_reference: 'F-1', status: 'paid', amount_inc_vat: 40, currency: 'SEK' }

describe('documentation release 2026-12-25.1', () => {
  it('preserves the published invoice contract across documentation releases', () => {
    expect(API_DOCUMENTATION_VERSION).toBe('2027-01-01.3')
    for (const name of ['website-integration-v1', 'customer-portal-v1', 'staff-v1', 'poa-archive-v1']) {
      const artifact = read(`docs/openapi/releases/${VERSION}/${name}.json`)
      expect(read(`docs/openapi/${name}.json`)).toBe(read(`docs/openapi/releases/${API_DOCUMENTATION_VERSION}/${name}.json`))
      if (name === 'customer-portal-v1') expect(release(API_DOCUMENTATION_VERSION).components.schemas.CustomerInvoice)
        .toEqual(release(VERSION).components.schemas.CustomerInvoice)
      expect(JSON.parse(artifact).info.version).toBe(VERSION)
    }
  })
  it('adds one optional field and changes nothing else in the invoice', async () => {
    const served = await (await customerRelease(new NextRequest(`https://app.example.test/api/v1/openapi/${VERSION}/customer-portal-v1.json`))).json() as Json
    const now = served.components.schemas.CustomerInvoice, before = release(PREVIOUS).components.schemas.CustomerInvoice
    const { amount_to_pay: added, remaining_amount: remaining, ...rest } = now.properties
    const { remaining_amount: earlier, ...restBefore } = before.properties
    expect(rest).toEqual(restBefore); expect(now.required).toEqual(before.required); expect(remaining.type).toEqual(earlier.type)
    expect(added).toMatchObject({ type: 'number', minimum: 0 })
    expect(served['x-contract-schema-version']).toBe(release(PREVIOUS)['x-contract-schema-version'])
  })
  it('describes what the API answers, with and without a deduction', () => {
    const now = release(VERSION), before = release(PREVIOUS)
    const plain = publicPortalInvoice('company', { ...row, amount_to_pay: null }), net = publicPortalInvoice('company', { ...row, amount_to_pay: '0.00' })
    expect(plain).not.toHaveProperty('amount_to_pay'); expect(plain).toEqual(publicPortalInvoice('company', row)); expect(net.amount_to_pay).toBe(0)
    for (const document of [now, before]) expect(validateSchema(document, plain, document.components.schemas.CustomerInvoice)).toEqual([])
    expect(validateSchema(now, net, now.components.schemas.CustomerInvoice)).toEqual([])
    expect(validateSchema(before, net, before.components.schemas.CustomerInvoice)).not.toEqual([])
  })
})
