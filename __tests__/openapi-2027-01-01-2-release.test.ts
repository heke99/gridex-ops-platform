import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { NextRequest } from 'next/server'
import { expect, it } from 'vitest'
import { publicRouteContract } from '@/lib/api/publicRouteRegistry'
import { API_DOCUMENTATION_VERSION, WEBSITE_INTEGRATION_CONTRACT_VERSION } from '@/lib/integrations/websiteIntegrationContract'
import { GET as website } from '@/app/api/v1/openapi/2027-01-01.2/website-integration-v1.json/route'
import { GET as portal } from '@/app/api/v1/openapi/2027-01-01.2/customer-portal-v1.json/route'
import { GET as staff } from '@/app/api/v1/openapi/2027-01-01.2/staff-v1.json/route'
import { GET as archive } from '@/app/api/v1/openapi/2027-01-01.2/poa-archive-v1.json/route'
import { GET as priorWebsite } from '@/app/api/v1/openapi/2026-12-29.1/website-integration-v1.json/route'
import { GET as priorPortal } from '@/app/api/v1/openapi/2026-12-29.1/customer-portal-v1.json/route'
import { GET as priorStaff } from '@/app/api/v1/openapi/2026-12-29.1/staff-v1.json/route'
import { GET as priorArchive } from '@/app/api/v1/openapi/2026-12-29.1/poa-archive-v1.json/route'

const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs') as {
  validateSchema(document: unknown, value: unknown, schema: unknown): string[]
}
const version = '2027-01-01.2'
const previous = '2026-12-29.1'
const pinned = (revision: string, name: string) => readFileSync(`docs/openapi/releases/${revision}/${name}.json`, 'utf8')
const doc = (name: string) => JSON.parse(pinned(version, name))

it.each([
  ['website-integration-v1', website, priorWebsite],
  ['customer-portal-v1', portal, priorPortal],
  ['staff-v1', staff, priorStaff],
  ['poa-archive-v1', archive, priorArchive],
] as const)('serves both immutable versions and no staging URL for %s', async (name, current, prior) => {
  expect(API_DOCUMENTATION_VERSION).toBe('2027-01-01.3')
  expect(WEBSITE_INTEGRATION_CONTRACT_VERSION).toBe('2026-10-09.1')
  expect(readFileSync('docs/openapi/' + name + '.json', 'utf8')).toBe(pinned(API_DOCUMENTATION_VERSION, name))
  expect(publicRouteContract('GET', '/api/v1/openapi/' + name + '.json')?.cachePolicy).toBe('private-revalidate')
  expect(publicRouteContract('GET', '/api/v1/openapi/2027-01-01.1/' + name + '.json')).toBeNull()
  expect(Object.keys(doc(name).paths).some(path => path.includes('/2027-01-01.1/'))).toBe(false)
  for (const [revision, handler] of [[previous, prior], [version, current]] as const) {
    const path = '/api/v1/openapi/' + revision + '/' + name + '.json'
    expect(publicRouteContract('GET', path)?.cachePolicy).toBe('public-immutable')
    const response = await handler(new NextRequest('https://example.invalid' + path))
    expect(response.headers.get('x-gridex-contract-version')).toBe(revision)
    expect(response.headers.get('cache-control')).toContain('immutable')
    expect(await response.text()).toBe(pinned(revision, name))
  }
})

const offer = JSON.parse(readFileSync('docs/fixtures/public-contracts-response-2026-10-09.1.json', 'utf8')).data[0]
const site = doc('website-integration-v1')
const customer = doc('customer-portal-v1')
const { ContractPriceOption, PublicContract } = site.components.schemas
it.each([
  ['option', site, ContractPriceOption, offer.price_options[0]],
  ['offer', site, PublicContract, offer],
  ['snapshot', site, PublicContract.properties.pricing_snapshot, {}],
  ['contract', customer, customer.components.schemas.CustomerContract, { contract_reference: 'example', status: 'active' }],
] as const)('preserves monthly terms and validates whole calendar days for %s', (name, spec, schema, base) => {
  const valid = (row: unknown) => validateSchema(spec, row, schema).length === 0
  expect(valid({ ...base, notice_months: 2 })).toBe(true)
  for (const days of [1, 14, 30, 365, 0, 366, 1.5, '14', null]) {
    const row = { ...base, notice_days: days, notice_months: 0 }
    const accepted = [1, 14, 30, 365].includes(Number(days)) && typeof days === 'number'
    expect(valid(row)).toBe(accepted)
    expect(valid({ ...row, notice_months: null })).toBe(accepted && name !== 'option')
    expect(valid({ ...row, notice_months: 1 })).toBe(false)
    expect(valid({ ...row, unexpected: true })).toBe(false)
  }
})
