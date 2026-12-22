// Documentation release 2026-12-22.1, and the documentation against the code: documented paths have
// a route, documented error codes are raised, and the guides name nothing that does not exist.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { GET as customerRelease } from '@/app/api/v1/openapi/2026-12-22.1/customer-portal-v1.json/route'
import { GET as poaRelease } from '@/app/api/v1/openapi/2026-12-22.1/poa-archive-v1.json/route'
import { GET as staffRelease } from '@/app/api/v1/openapi/2026-12-22.1/staff-v1.json/route'
import { GET as websiteRelease } from '@/app/api/v1/openapi/2026-12-22.1/website-integration-v1.json/route'
import { buildPreContractInformation, checkPreContractInformationShown, ORDER_BUTTON_TEXT } from '@/lib/customer-contracts/preContractInformation'
import PRE_CONTRACT_INFORMATION_SCHEMA from '@/lib/customer-contracts/preContractInformation.schema.json'
import { API_DOCUMENTATION_VERSION } from '@/lib/integrations/websiteIntegrationContract'
import { summaryInput } from './helpers/agreementSummaryFixture'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs')

const VERSION = '2026-12-22.1'
const PREVIOUS = '2026-12-19.1'
const NAMES = ['website-integration-v1', 'customer-portal-v1', 'staff-v1', 'poa-archive-v1'] as const
const read = (path: string) => readFileSync(path, 'utf8')
const release = (version: string, name: string) => JSON.parse(read(`docs/openapi/releases/${version}/${name}.json`)) as Json
const routes = { 'website-integration-v1': websiteRelease, 'customer-portal-v1': customerRelease, 'staff-v1': staffRelease, 'poa-archive-v1': poaRelease }
const PREVIOUS_SHA256 = {
  'website-integration-v1': 'b80bf1c06a0f59ffc84a746f3210a2678595c70f2e3e855b5bd0bd4288178722',
  'customer-portal-v1': '709e74a1d02ccb9e5aba630c7c3d0b9a2912a7a65aa205a34fedb514925644fa',
  'staff-v1': 'dee9a0174b2569db0f9da2e266bb9303a8635e7932d43de649a4226500797b5f',
  'poa-archive-v1': 'e3a8093a76cbbf812ef65b316778dbfd5b2c17ced40d1ef226e22034188dd321',
}

function sources(directory: string): string {
  return readdirSync(directory, { withFileTypes: true }).map((entry) => entry.isDirectory()
    ? sources(`${directory}/${entry.name}`)
    : /\.tsx?$/.test(entry.name) ? read(`${directory}/${entry.name}`) : '').join('\n')
}
const code = ['lib/website', 'lib/pricing', 'lib/staff-api', 'lib/customer-service', 'lib/partner-api', 'lib/customer-contracts', 'app/api/v1/website'].map(sources).join('\n')
const routeSegments = (directory: string): string[][] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
  ? routeSegments(`${directory}/${entry.name}`).map((rest) => [entry.name, ...rest])
  : entry.name === 'route.ts' ? [[]] : [])
const mounted = new Set(routeSegments('app/api').map((segments) => `/api/${segments.map((segment) => segment.replace(/^\[.*\]$/, '{}')).join('/')}`))
const hasRoute = (path: string) => mounted.has(path.replace(/\{[^}]+\}|\[[^\]]+\]|<[^>]+>/g, '{}'))

describe('documentation release 2026-12-22.1', () => {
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
    expect(await response.json()).toEqual(release(VERSION, name))
  })

  it('documents how the supply starts for the website and the customer portal', () => {
    const site = release('2026-12-22.1', 'website-integration-v1').components.schemas.CustomerApplicationRequest.properties.site.properties
    const facility = release('2026-12-22.1', 'customer-portal-v1').components.schemas.CustomerSyncRequest.properties.facility_data.items.properties
    for (const properties of [site, facility]) expect(properties.start_type.enum).toEqual(['switch', 'move_in', 'takeover'])
  })

  it('leaves the 2026-12-19.1 artifacts byte-identical', () => {
    for (const name of NAMES) {
      expect(createHash('sha256').update(read(`docs/openapi/releases/${PREVIOUS}/${name}.json`)).digest('hex')).toBe(PREVIOUS_SHA256[name])
    }
  })

  it('makes nothing new required', () => {
    for (const name of NAMES) {
      const [before, after] = [release(PREVIOUS, name).components.schemas as Json, release(VERSION, name).components.schemas as Json]
      for (const [schema, value] of Object.entries(before)) {
        if (/Manifest/.test(schema)) continue
        expect(isDeepStrictEqual(after[schema].required, value.required), `${name}: ${schema}`).toBe(true)
      }
    }
  })
})

describe('the documentation against the code', () => {
  const website = release(VERSION, 'website-integration-v1')

  it('documents the pre-contract information the code builds and the statement the code accepts', () => {
    expect(website.components.schemas.PreContractInformation).toEqual(PRE_CONTRACT_INFORMATION_SCHEMA)
    const information = buildPreContractInformation(summaryInput())
    expect(validateSchema(website, information, { $ref: '#/components/schemas/PreContractInformation' })).toEqual([])
    const statement = { shown: true, sha256: information.sha256, button_text: ORDER_BUTTON_TEXT, shown_at: '2026-12-22T10:00:00Z' }
    expect(validateSchema(website, statement, website.components.schemas.CustomerApplicationRequest.properties.pre_contract_information)).toEqual([])
    expect(checkPreContractInformationShown({ information, statement, acceptedAt: '2026-12-22T10:01:00Z' })).toMatchObject({ shown: true })
  })

  it('documents every reason the customer must sign on a link', () => {
    const reasons = website.components.schemas.WebsiteCustomerApplicationData.properties.contract_signature.properties.reason.enum as Array<string | null>
    const type = /reason: ((?:'[a-z_]+'(?: \| )?)+)/.exec(read('lib/customer-contracts/preContractInformation.ts'))?.[1] ?? ''
    // The website route adds its own reason when an existing customer's identity is not confirmed.
    expect(read('lib/website/customerApplicationProcess.ts')).toContain('"identity_not_confirmed"')
    expect(reasons.filter(Boolean).sort()).toEqual([...[...type.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]), 'identity_not_confirmed'].sort())
  })

  it('has a route for every documented path', () => {
    for (const name of NAMES) {
      const missing = Object.keys(release(VERSION, name).paths).filter((path) => !hasRoute(path))
      expect(missing, name).toEqual([])
    }
  })

  it.each(['docs/external-website-api-integration-guide.md', 'docs/gridex-staff-api.md', 'docs/gridex-customer-portal-api.md'])('names only paths that exist in %s', (guide) => {
    const paths = [...new Set([...read(guide).matchAll(/\/api\/v1\/[A-Za-z0-9_\-/{}<>.[\]]+/g)].map((match) => match[0].replace(/[./]+$/, '')))]
      .filter((path) => !path.includes('<revision>') && path !== '/api/v1/staff') // the base URL
    expect(paths.length).toBeGreaterThan(5)
    expect(paths.filter((path) => !hasRoute(path))).toEqual([])
  })

  it.each([
    ['/api/v1/website/customer-applications', 'post', '409', 'offer_republish_required'],
    ['/api/v1/website/customer-applications', 'post', '422', 'one_application_per_site_required'],
    ['/api/v1/website/customer-applications', 'post', '422', 'power_of_attorney_missing'],
    ['/api/v1/website/quote', 'post', '409', 'offer_republish_required'],
  ])('%s %s documents %s %s, which the code raises', (path, method, status, errorCode) => {
    expect(website.paths[path][method].responses[status].description).toContain(`${errorCode}:`)
    expect(code).toMatch(new RegExp(`['"]${errorCode}['"]`))
  })

  it('documents the identifier conflict on every customer operation', () => {
    expect(sources('lib/customer-portal')).toContain("'customer_identifier_conflict'")
    for (const [path, item] of Object.entries(release(VERSION, 'customer-portal-v1').paths as Json)) {
      if (!path.startsWith('/api/v1/customer/')) continue
      for (const method of ['get', 'post']) if (item[method]) expect(item[method].responses['409'].description, `${method} ${path}`).toContain('customer_identifier_conflict:')
    }
  })

  it('documents that a new company needs a customer login, on every customer operation', () => {
    expect(read('lib/customer-portal/externalApi.ts')).toContain("'customer_assertion_configuration_required'")
    for (const [path, item] of Object.entries(release(VERSION, 'customer-portal-v1').paths as Json)) {
      if (!path.startsWith('/api/v1/customer/')) continue
      for (const method of ['get', 'post']) if (item[method]) expect(item[method].responses['503'].description, `${method} ${path}`).toContain('customer_assertion_configuration_required:')
    }
  })

  it('documents how the supply starts, only from this release', () => {
    const start = (version: string) => [release(version, 'website-integration-v1').components.schemas.CustomerApplicationRequest.properties.site.properties.start_type,
      release(version, 'customer-portal-v1').components.schemas.CustomerSyncRequest.properties.facility_data.items.properties.start_type]
    expect(start(PREVIOUS)).toEqual([undefined, undefined])
    for (const schema of start(VERSION)) expect(schema.enum).toEqual(['switch', 'move_in', 'takeover'])
  })

  it('documents every payment method refusal the staff API can answer', () => {
    const document = read('docs/openapi/staff-payment-methods-v1.json')
    const guide = [...read('docs/gridex-staff-api.md').matchAll(/`\d{3} (payment_method_[a-z_]+)`/g)].map((match) => match[1])
    expect(guide.length).toBeGreaterThan(0)
    for (const errorCode of guide) {
      expect(document).toContain(errorCode)
      expect(read('lib/billing/paymentMethods/customerPaymentMethod.ts')).toContain(errorCode)
    }
  })

  it('documents every reason and refusal of the partner sales channel', () => {
    const source = read('lib/customer-contracts/apiSalesChannel.ts')
    const documented = read('docs/api-migration-guide.md') + read('lib/partner-api/openApi.ts')
    const codes = [...new Set([...source.matchAll(/'(sales_channel_[a-z_]+)'/g)].map((match) => match[1]))]
    expect(codes.filter((errorCode) => !documented.includes(errorCode))).toEqual([])
  })

  it('documents the staff same-party refusals the code raises', () => {
    const description = release(VERSION, 'staff-v1').paths['/api/v1/staff/customers/{ref}/identity-change'].post.responses['422'].description as string
    for (const errorCode of ['identity_change_same_party_required', 'identity_change_email_missing']) {
      expect(description).toContain(`${errorCode}:`)
      expect(code).toContain(`'${errorCode}'`)
    }
  })
})
