// AVT-087, AVT-091, AVT-094 (Ops part): the website application route answers
// with the stored portal references, the grid-agreement declaration and the
// dynamic-price consent outcome, all optional; and the 422 for a missing
// dynamic-price consent carries the risk text and version to show. No other
// error leaks its internal details. Real route; the business process is the
// declared port (its stored answer and its failure are produced the way
// customerApplicationProcess produces them). Two companies.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tenantContextForIntegration } from '@/lib/tenant/context'

const ports = vi.hoisted(() => ({ auth: vi.fn(), readiness: vi.fn(), application: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: ports.auth,
}))
vi.mock('@/lib/integrations/tenantWebsiteReadiness', () => ({ loadTenantWebsiteFlowReadiness: ports.readiness }))
vi.mock('@/lib/website/customerApplications', () => ({ processWebsiteCustomerApplication: ports.application }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      if (table === 'integration_api_requests' || table === 'platform_usage_events') return { insert: async () => ({ error: null }) }
      throw new Error(`Unexpected table: ${table}`)
    },
  },
}))

import { POST } from '@/app/api/v1/website/customer-applications/route'
import { publicReference } from '@/lib/integrations/publicReferences'
import { failureResponse } from '@/lib/website/customerApplicationPersistence'
import { WebsiteApplicationError } from '@/lib/website/customerApplicationShared'
import { WEBSITE_DYNAMIC_PRICE_CONSENT_FIELD, websiteDynamicPriceRiskInformation } from '@/lib/pricing/dynamicPriceConsent'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs')
const website = JSON.parse(readFileSync('docs/openapi/releases/2026-12-19.1/website-integration-v1.json', 'utf8')) as Json

const tenants = {
  A: { client: { id: '00000000-0000-4000-8000-0000000000a1', company_id: '00000000-0000-4000-8000-0000000000a2' }, contract: '00000000-0000-4000-8000-0000000000a3', site: '00000000-0000-4000-8000-0000000000a4' },
  B: { client: { id: '00000000-0000-4000-8000-0000000000b1', company_id: '00000000-0000-4000-8000-0000000000b2' }, contract: '00000000-0000-4000-8000-0000000000b3', site: '00000000-0000-4000-8000-0000000000b4' },
}
type Tenant = typeof tenants.A
const stored = (tenant: Tenant, extra: Json = {}) => ({
  ok: true, status: 200,
  body: { data: {
    application_id: `${tenant.client.company_id}-app`, application_number: 'A-1', status: 'accepted',
    contract_id: tenant.contract, customer_site_id: tenant.site, ...extra,
  } },
})
const references = (tenant: Tenant) => ({
  contract_reference: `contract_${tenant.client.company_id.replace(/-/g, '').slice(-24)}stored`,
  facility_reference: `facility_${tenant.client.company_id.replace(/-/g, '').slice(-24)}stored`,
})

function as(tenant: Tenant) {
  ports.auth.mockResolvedValue({
    ok: true, client: tenant.client,
    context: tenantContextForIntegration({ companyId: tenant.client.company_id, clientId: tenant.client.id, scopes: ['website_applications.write'] }),
  })
}
async function submit() {
  const response = await POST(new NextRequest('http://127.0.0.1/api/v1/website/customer-applications', {
    method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-avt-route-0001' },
  }))
  return { status: response.status, body: await response.json() as Json }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'info').mockImplementation(() => {})
  ports.readiness.mockResolvedValue({ website_checkout_ready: true, customer_portal_ready: true, complete_tenant_website_ready: true,
    portal_identity_submission_mode: 'deferred', checks: {}, blockers: [] })
})

describe('the application answer (2026-12-19.1)', () => {
  it.each(['A', 'B'] as const)('company %s gets its own stored references, its declaration and its consent outcome', async (name) => {
    const tenant = tenants[name]
    as(tenant)
    ports.application.mockResolvedValue(stored(tenant, { portal_references: references(tenant), grid_agreement_status: 'customer_declared',
      dynamic_price_consent_status: 'recorded', dynamic_price_risk_information_version: websiteDynamicPriceRiskInformation().risk_information_version }))
    const { status, body } = await submit()
    expect(status).toBe(200)
    expect(body.data).toMatchObject({
      portal_references: references(tenant),
      grid_agreement: { status: 'customer_declared' },
      dynamic_price_consent: { status: 'recorded', risk_information_version: websiteDynamicPriceRiskInformation().risk_information_version },
      // The derived references stay what they were.
      contract_reference: publicReference('contract', tenant.client.company_id, tenant.contract),
      facility_reference: publicReference('facility', tenant.client.company_id, tenant.site),
    })
    const other = tenants[name === 'A' ? 'B' : 'A']
    expect(JSON.stringify(body)).not.toContain(references(other).contract_reference)
    expect(validateSchema(website, body.data, { $ref: '#/components/schemas/WebsiteCustomerApplicationData' })).toEqual([])
  })

  it('an answer stored before these fields existed has none of them', async () => {
    as(tenants.A)
    ports.application.mockResolvedValue(stored(tenants.A))
    const { body } = await submit()
    for (const field of ['portal_references', 'grid_agreement', 'dynamic_price_consent']) expect(body.data).not.toHaveProperty(field)
    expect(validateSchema(website, body.data, { $ref: '#/components/schemas/WebsiteCustomerApplicationData' })).toEqual([])
  })

  it('a purchase without a dynamic price says the consent was not required and the grid agreement not declared', async () => {
    as(tenants.B)
    ports.application.mockResolvedValue(stored(tenants.B, { grid_agreement_status: 'not_declared', dynamic_price_consent_status: 'not_required' }))
    const { body } = await submit()
    expect(body.data.grid_agreement).toEqual({ status: 'not_declared' })
    expect(body.data.dynamic_price_consent).toEqual({ status: 'not_required', risk_information_version: null })
  })
})

describe('the refusal without a separate dynamic-price consent', () => {
  it('is a 422 on the consent field with the risk text and version to show', async () => {
    as(tenants.A)
    ports.application.mockResolvedValue(failureResponse(new WebsiteApplicationError({
      message: 'x', status: 422, code: 'dynamic_price_consent_required', field: WEBSITE_DYNAMIC_PRICE_CONSENT_FIELD,
      stage: 'legal_acceptance', details: websiteDynamicPriceRiskInformation(),
    })))
    const { status, body } = await submit()
    expect(status).toBe(422)
    expect(body.error).toMatchObject({ code: 'dynamic_price_consent_required', field: 'dynamic_price_consent', stage: 'legal_acceptance',
      message: 'A separate consent to the dynamic price is required for this agreement.', details: websiteDynamicPriceRiskInformation() })
    expect(body.error.details.risk_information.length).toBeGreaterThan(0)
    expect(validateSchema(website, body, { $ref: '#/components/schemas/ErrorEnvelope' })).toEqual([])
  })

  it('other refusals still never return their internal details', async () => {
    as(tenants.B)
    ports.application.mockResolvedValue(failureResponse(new WebsiteApplicationError({
      message: 'x', status: 422, code: 'power_of_attorney_missing', field: 'powerOfAttorney', stage: 'power_of_attorney',
      details: { internal_id: tenants.B.contract },
    })))
    const { status, body } = await submit()
    expect(status).toBe(422)
    expect(body.error.code).toBe('power_of_attorney_missing')
    expect(body.error.details ?? null).toBeNull()
    expect(JSON.stringify(body)).not.toContain(tenants.B.contract)
  })
})
