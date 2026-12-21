// The website route's own flow (processWebsiteCustomerApplication) with a
// personnummer that already belongs to a customer: the steps after the
// onboarding transaction must not write the applicant's details either.
// Ports: see helpers/websiteApplicationProcessHarness.ts. Synthetic data.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { syntheticPersonnummer } from './helpers/customerMatchReviewDatabase'
import { installPortalAccess } from './helpers/portalAccessDatabase'
import { createWebsiteOnboardingDatabase, KEEP_CUSTOMER_MIGRATION, publishWebsiteOffer } from './helpers/websiteOnboardingDatabase'
import * as harness from './helpers/websiteApplicationProcessHarness'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/websiteApplicationProcessHarness')).supabaseServicePort }))
vi.mock('@/lib/customer-numbers/customerNumbers', () => ({ reserveApplicationNumber: async () => 'ANS-1' }))
vi.mock('@/lib/energy/canonicalEnergyEvents', () => ({ recordCanonicalEnergyEvent: async () => undefined }))
vi.mock('@/lib/website/publicContracts', async (original) => ({ ...await original<Record<string, unknown>>(),
  resolvePublicContractOffer: async (input: { client: { company_id: string } }) => (await import('./helpers/websiteApplicationProcessHarness')).offer(input.client.company_id) }))
vi.mock('@/lib/pricing/websiteQuotes', async (original) => ({ ...await original<Record<string, unknown>>(),
  validateWebsiteQuote: async (input: Record<string, unknown>) => harness.loadQuote(db, input) }))
vi.mock('@/lib/website/customerApplicationCore', async (original) => ({ ...await original<Record<string, unknown>>(),
  runEnergyResolution: async (input: { body: unknown }) => ({ body: input.body, resolution: { resolutionId: null, resolutionStatus: 'grid_area_master_validated', confidence: 1, gridOwnerId: null } }) }))
vi.mock('@/lib/website/customerApplicationLegal', async (original) => ({ ...await original<Record<string, unknown>>(),
  assertWebsiteLegalAcceptances: async () => [], contractLegalMailEvidenceReady: () => true, readWebsitePortalReferences: async () => ({}),
  recordWebsiteGridAgreementDeclaration: async () => 'not_declared' }))
vi.mock('@/lib/website/customerApplicationCommunication', async (original) => ({ ...await original<Record<string, unknown>>(),
  loadExistingIdentity: async () => null, upsertPortalIdentity: async () => ({ id: 'identity' }),
  finalizeWebsiteContractSignature: async (input: { contract: Record<string, unknown> }) => ({ contract: { ...input.contract, status: 'signed', signed_at: '2026-12-21T08:00:00Z' }, acceptanceIds: {} }) }))
vi.mock('@/lib/pricing/dynamicPriceConsent', async (original) => ({ ...await original<Record<string, unknown>>(), recordWebsiteDynamicPriceConsent: async () => 'not_required' }))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ applyCustomerSiteAddressCandidate: async (input: Record<string, unknown>) => { harness.record('site_address', input); return { status: 'updated' } } }))
vi.mock('@/lib/website/applicationWorkflow', () => ({ ensureCustomerApplicationWorkflow: async () => ({ operationId: 'o' }), transitionCustomerApplicationWorkflow: async () => undefined }))
vi.mock('@/lib/website/provisioningSaga', () => ({ failApplicationProvisioning: async () => undefined,
  commitApplicationProvisioning: async () => ({ operationId: 'o', state: 'pending_review', workflowId: 'w', continuationJobId: 'job' }) }))

import { processWebsiteCustomerApplication } from '@/lib/website/customerApplicationProcess'

type Row = Record<string, unknown>
const COMPANY = '00000000-0000-4000-8000-0000000084a0'
let db: PGlite
const row = async (table: string, id: unknown) => (await db.query<{ row: Row }>(`SELECT to_jsonb(t) AS row FROM public.${table} t WHERE id = $1`, [id])).rows[0].row

async function submit(payload: Row) {
  const result = await processWebsiteCustomerApplication({ client: harness.apiClient(COMPANY), rawBody: payload, idempotencyKey: harness.nextRequestKey(), portalIdentitySubmissionMode: 'post_auth_allowed' })
  expect({ status: result.status, body: result.body }).toMatchObject({ status: 200, body: { data: { status: 'accepted' } } })
  return (result.body as { data: Row }).data
}

beforeAll(async () => {
  db = await createWebsiteOnboardingDatabase([KEEP_CUSTOMER_MIGRATION])
  await installPortalAccess(db)
  harness.connect(db)
  await db.query(`INSERT INTO public.companies(id, name, slug, status, metadata) VALUES ($1, 'Synthetic A', 'process-a', 'active', '{"website_portal_identity_mode":"post_auth_allowed"}')`, [COMPANY])
  await publishWebsiteOffer(db, COMPANY)
}, 60000)
afterAll(async () => { await db?.close() })
beforeEach(() => harness.resetPorts())

describe('website application flow', () => {
  it('leaves an existing customer and site exactly as stored', async () => {
    const personalNumber = syntheticPersonnummer('19810101', '201')
    const customer = String((await db.query<Row>(`INSERT INTO public.customers(company_id, status, customer_type, first_name, last_name, full_name, email, personal_number, customer_number, intake_status)
      VALUES ($1, 'active', 'private', 'Sparad', 'Kund', 'Sparad Kund', 'sparad@example.invalid', $2, 'P-1', 'active_supply') RETURNING id`, [COMPANY, personalNumber])).rows[0].id)
    const payload = await harness.websitePayload(db, COMPANY, { first_name: 'Annan', last_name: 'Person', email: 'annan@example.invalid', personal_number: personalNumber })
    const site = String((await db.query<Row>(`INSERT INTO public.customer_sites(company_id, customer_id, site_name, facility_id, status, street, postal_code, city)
      VALUES ($1, $2, 'Hemma', $3, 'inactive', 'Sparade gatan 1', '33333', 'Annan stad') RETURNING id`, [COMPANY, customer, (payload.site as Row).facility_id])).rows[0].id)
    const before = [await row('customers', customer), await row('customer_sites', site)]

    const data = await submit(payload)

    expect(data).toMatchObject({ customer_id: customer, customer_site_id: site, created_customer: false })
    expect([await row('customers', customer), await row('customer_sites', site)]).toEqual(before)
    expect(harness.portCalls('site_address')).toEqual([])
  })

  it('still stores the site address and the intake status for a new customer', async () => {
    const data = await submit(await harness.websitePayload(db, COMPANY, { first_name: 'Ny', last_name: 'Kund', email: 'ny@example.invalid', personal_number: syntheticPersonnummer('19820101', '202') }))

    expect(data).toMatchObject({ created_customer: true })
    expect(harness.portCalls('site_address')).toEqual([expect.objectContaining({ customerId: data.customer_id, siteId: data.customer_site_id })])
    expect(await row('customers', data.customer_id)).toMatchObject({ full_name: 'Ny Kund', email: 'ny@example.invalid', intake_quality_score: expect.any(Number) })
  })
})
