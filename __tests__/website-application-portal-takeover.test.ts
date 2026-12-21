// An applicant logged in on the website who writes someone else's personnummer:
// the application may be linked to that customer, the login may not. The route's
// process, the portal identity and link code, the public answer and the SQL
// (PGlite, with the application triggers) are real. Ports: see
// helpers/websiteApplicationProcessHarness.ts. Synthetic data.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { syntheticPersonnummer } from './helpers/customerMatchReviewDatabase'
import { installPortalAccess, portalAccess } from './helpers/portalAccessDatabase'
import { createWebsiteOnboardingDatabase, KEEP_CUSTOMER_MIGRATION, publishWebsiteOffer } from './helpers/websiteOnboardingDatabase'
import * as harness from './helpers/websiteApplicationProcessHarness'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/websiteApplicationProcessHarness')).supabaseServicePort }))
vi.mock('@/lib/customer-numbers/customerNumbers', () => ({ reserveApplicationNumber: async () => `ANS-${harness.nextRequestKey()}` }))
vi.mock('@/lib/energy/canonicalEnergyEvents', () => ({ recordCanonicalEnergyEvent: async () => undefined }))
vi.mock('@/lib/website/publicContracts', async (original) => ({ ...await original<Record<string, unknown>>(),
  resolvePublicContractOffer: async (input: { client: { company_id: string } }) => harness.offer(input.client.company_id) }))
vi.mock('@/lib/pricing/websiteQuotes', async (original) => ({ ...await original<Record<string, unknown>>(),
  validateWebsiteQuote: async (input: Record<string, unknown>) => harness.loadQuote(db, input) }))
vi.mock('@/lib/website/customerApplicationCore', async (original) => ({ ...await original<Record<string, unknown>>(),
  runEnergyResolution: async (input: { body: unknown }) => ({ body: input.body, resolution: { resolutionId: null, resolutionStatus: 'grid_area_master_validated', confidence: 1, gridOwnerId: null } }) }))
vi.mock('@/lib/website/customerApplicationLegal', async (original) => ({ ...await original<Record<string, unknown>>(),
  assertWebsiteLegalAcceptances: async () => [], contractLegalMailEvidenceReady: () => true, readWebsitePortalReferences: async () => ({}),
  recordWebsiteGridAgreementDeclaration: async () => 'not_declared' }))
vi.mock('@/lib/website/customerApplicationCommunication', async (original) => ({ ...await original<Record<string, unknown>>(),
  finalizeWebsiteContractSignature: async (input: Record<string, unknown>) => {
    if (harness.ports.signatureError) throw harness.ports.signatureError
    return { contract: { ...input.contract as Record<string, unknown>, status: 'signed', signed_at: '2026-12-21T08:00:00Z' }, acceptanceIds: {} }
  } }))
vi.mock('@/lib/pricing/dynamicPriceConsent', async (original) => ({ ...await original<Record<string, unknown>>(), recordWebsiteDynamicPriceConsent: async () => 'not_required' }))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ applyCustomerSiteAddressCandidate: async () => ({ status: 'updated' }) }))
vi.mock('@/lib/website/applicationWorkflow', () => ({ ensureCustomerApplicationWorkflow: async () => ({ operationId: 'o' }), transitionCustomerApplicationWorkflow: async () => undefined }))
vi.mock('@/lib/website/provisioningSaga', () => ({ failApplicationProvisioning: async () => undefined,
  commitApplicationProvisioning: async (input: Record<string, unknown>) => { harness.record('provisioning', input); return { operationId: 'o', state: 'pending_review', workflowId: 'w', continuationJobId: 'job' } } }))

vi.mock('@/lib/integrations/apiAuth', async (original) => ({ ...await original<Record<string, unknown>>(), logIntegrationApiRequest: async () => undefined,
  requireIntegrationApiAccess: async () => ({ ok: true, client: harness.apiClient(COMPANY), context: { companyId: COMPANY } }) }))
vi.mock('@/lib/api/strictRequest', async (original) => ({ ...await original<Record<string, unknown>>(),
  claimPortalWriteIdempotency: async () => ({ recordId: 'record', replay: false }), completePortalWriteIdempotency: async () => undefined, failPortalWriteIdempotency: async () => undefined }))

import { NextRequest } from 'next/server'
import { POST as syncPortal } from '@/app/api/v1/customer-portal/sync/route'
import { resolvePortalCustomer } from '@/lib/customer-portal/customerResolver'
import { applicationMailRecipient, eventVariables } from '@/lib/website/customerApplicationCommunication'
import { processWebsiteCustomerApplication } from '@/lib/website/customerApplicationProcess'
import { publicWebsiteCustomerApplicationData } from '@/lib/website/publicCustomerApplication'

type Row = Record<string, unknown>
const COMPANY = '00000000-0000-4000-8000-0000000091a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000091b0'
let db: PGlite
let serial = 300
const uuid = () => { serial += 1; return `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}` }

async function storedCustomer(company = COMPANY) {
  serial += 1
  const personalNumber = syntheticPersonnummer('19850505', String(serial))
  const id = String((await db.query<Row>(`INSERT INTO public.customers(company_id, status, customer_type, first_name, last_name, full_name, email, personal_number, customer_number, created_at)
    VALUES ($1,'active','private','Sparad','Kund','Sparad Kund',$2,$3,$4, now() - interval '1 year') RETURNING id`, [company, `sparad-${serial}@example.invalid`, personalNumber, `K-${serial}`])).rows[0].id)
  return { id, personalNumber, email: `sparad-${serial}@example.invalid`, number: `K-${serial}` }
}

async function apply(personalNumber: string, input: { login?: string; external?: string; company?: string; email?: string; key?: string; payload?: Row } = {}) {
  const company = input.company ?? COMPANY
  const payload = input.payload ?? await harness.websitePayload(db, company, { first_name: 'Annan', last_name: 'Person', email: input.email ?? 'annan@example.invalid', personal_number: personalNumber },
    { ...(input.external ? { external_customer_id: input.external } : {}), ...(input.login ? { auth_user_id: input.login, customer_portal_user_id: input.login } : {}) })
  const request = { client: harness.apiClient(company), rawBody: payload, idempotencyKey: input.key ?? harness.nextRequestKey(),
    portalIdentitySubmissionMode: input.login ? 'pre_auth_required' as const : 'post_auth_allowed' as const }
  const result = await processWebsiteCustomerApplication(request)
  return { result, data: (result.ok ? result.body.data : {}) as Row, request, payload }
}
async function sync(login: string, body: Row) {
  const response = await syncPortal(new NextRequest('https://api.example.invalid/api/v1/customer-portal/sync', { method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': harness.nextRequestKey(), 'x-gridex-customer-portal-user-id': login, 'x-gridex-auth-user-id': login },
    body: JSON.stringify({ external_customer_id: `sync-${login}`, auth_user_id: login, customer_portal_user_id: login, ...body }) }))
  return ((await response.json()) as { data: Row }).data
}
const staff = '00000000-0000-4000-8000-0000000091f1'
const decide = (claimId: unknown, decision: string, company = COMPANY) => db.query<{ r: Row }>(`SELECT public.gridex_decide_website_portal_claim_v1($1, $2, $3, $4, 'Ringt kunden.') AS r`, [company, claimId, decision, staff]).then(({ rows }) => rows[0].r)
const reads = (identifiers: Row, mode: 'read' | 'link' = 'read') => resolvePortalCustomer({ client: harness.apiClient(COMPANY), identifiers, mode })

beforeAll(async () => {
  db = await createWebsiteOnboardingDatabase([KEEP_CUSTOMER_MIGRATION])
  await installPortalAccess(db)
  harness.connect(db)
  await db.query(`INSERT INTO public.companies(id, name, slug, status, metadata) VALUES ($1, 'Synthetic A', 'portal-a', 'active', '{"website_portal_identity_mode":"post_auth_allowed"}'), ($2, 'Synthetic B', 'portal-b', 'active', '{"website_portal_identity_mode":"post_auth_allowed"}')`, [COMPANY, OTHER_COMPANY])
  await publishWebsiteOffer(db, COMPANY)
  await publishWebsiteOffer(db, OTHER_COMPANY)
}, 60000)
afterAll(async () => { await db?.close() })
beforeEach(() => harness.resetPorts())

describe('an application with the personnummer of a stored customer', () => {
  it('is accepted but gives the applicant\'s login no access; staff get a pending claim', async () => {
    const customer = await storedCustomer()
    const login = uuid()
    const { result, data, payload } = await apply(customer.personalNumber, { login })

    expect(result).toMatchObject({ ok: true, status: 200 })
    expect(data).toMatchObject({ customer_id: customer.id, created_customer: false, customer_portal_linked: false, customer_portal_link_pending: true })
    const access = await portalAccess(db, COMPANY, customer.id)
    expect(access).toMatchObject({ accounts: [], identities: [] })
    expect(access.claims).toEqual([expect.objectContaining({ status: 'pending', claim_type: 'website_application', user_id: login, user_email: 'annan@example.invalid',
      email_matched: false, name_matched: false, personal_number_matched: true, installation_matched: false, matched_site_id: data.customer_site_id })])
    expect(JSON.stringify(access.claims)).not.toContain(customer.personalNumber.replace(/\D/g, '').slice(2))
    expect(await reads({ authUserId: login, customerPortalUserId: login, externalCustomerId: payload.external_customer_id })).toMatchObject({ ok: false })
  })

  it('gives no access through the website account when nobody is logged in', async () => {
    const customer = await storedCustomer()
    const { payload } = await apply(customer.personalNumber)
    expect(await portalAccess(db, COMPANY, customer.id)).toMatchObject({ accounts: [], identities: [], claims: [{ status: 'pending', user_id: null }] })
    expect(await reads({ externalCustomerId: payload.external_customer_id })).toMatchObject({ ok: false })
    const login = uuid()
    expect(await reads({ externalCustomerId: payload.external_customer_id, email: 'annan@example.invalid', authUserId: login, customerPortalUserId: login }, 'link')).toMatchObject({ ok: false })
  })

  it('answers without the stored customer\'s number, in the documented form', async () => {
    const customer = await storedCustomer()
    const { data } = await apply(customer.personalNumber, { login: uuid() })
    const answer = publicWebsiteCustomerApplicationData(data, COMPANY)
    expect(answer).toMatchObject({ customer_number: null, status: 'accepted', contract_number: expect.any(String), warnings: expect.arrayContaining(['customer_portal_access_pending_review']) })
    expect(JSON.stringify(answer)).not.toMatch(/Sparad Kund|sparad-/)
  })

  it('stays pending when a failed application is resumed with the same key', async () => {
    const customer = await storedCustomer()
    const login = uuid()
    harness.ports.signatureError = new Error('synthetic failure')
    const first = await apply(customer.personalNumber, { login })
    expect(first.result.ok).toBe(false)
    harness.resetPorts()
    const resumed = await apply(customer.personalNumber, { login, key: first.request.idempotencyKey, payload: first.payload })
    expect(resumed.result).toMatchObject({ ok: true, body: { data: { customer_portal_linked: false, customer_portal_access: 'pending_review', warnings: expect.arrayContaining(['customer_portal_access_pending_review']) } } })
    expect(await portalAccess(db, COMPANY, customer.id)).toMatchObject({ accounts: [], identities: [], claims: [{ status: 'pending' }] })
    expect((await portalAccess(db, COMPANY, customer.id)).claims).toHaveLength(1)
  })
})

describe('the other way in: portal sync', () => {
  it('does not accept the site the application added as proof, but does accept the customer\'s own login address', async () => {
    const customer = await storedCustomer()
    const login = uuid()
    const { payload, data } = await apply(customer.personalNumber, { login })
    const facts = { personal_number: customer.personalNumber, facility_id: (payload.site as Row).facility_id }
    expect(await sync(login, facts)).toMatchObject({ status: 'pending_review', access_granted: false })
    expect(await sync(uuid(), { customer_number: customer.number, facility_id: facts.facility_id })).toMatchObject({ access_granted: false })
    expect((await portalAccess(db, COMPANY, customer.id)).identities.filter((row) => row.status === 'active')).toEqual([])
    // A site the customer had before still counts, and so does the stored address of a login.
    await db.query(`UPDATE public.customer_portal_claims SET installation_matched = true WHERE matched_site_id = $1`, [data.customer_site_id])
    expect(await sync(uuid(), facts)).toMatchObject({ access_granted: true })
    expect(await sync(uuid(), { personal_number: customer.personalNumber, email: customer.email })).toMatchObject({ access_granted: true })
  })
})

describe('the staff decision', () => {
  it('approval links exactly the login of the claim, once', async () => {
    const customer = await storedCustomer()
    const login = uuid()
    const { data, payload, request: approvedRequest } = await apply(customer.personalNumber, { login })
    const claim = (await portalAccess(db, COMPANY, customer.id)).claims[0]
    await expect(decide(claim.id, 'approve', OTHER_COMPANY)).rejects.toThrow('portal_claim_not_found')
    expect(await decide(claim.id, 'approve')).toMatchObject({ status: 'approved', replayed: false, customer_id: customer.id })
    expect(await decide(claim.id, 'approve')).toMatchObject({ status: 'approved', replayed: true })
    await expect(decide(claim.id, 'reject')).rejects.toThrow('portal_claim_already_decided')
    expect(await portalAccess(db, COMPANY, customer.id)).toMatchObject({ accounts: [{ portal_user_id: login, is_active: true }], identities: [{ auth_user_id: login, external_customer_id: payload.external_customer_id, status: 'active' }], claims: [{ status: 'approved', reviewed_by: staff }] })
    expect(await reads({ authUserId: login, customerPortalUserId: login })).toMatchObject({ ok: true, customer: { customer_id: customer.id } })
    const stored = (await db.query<{ answer: Row }>('SELECT response_payload AS answer FROM public.website_customer_applications WHERE id = $1', [data.application_id])).rows[0].answer
    expect(publicWebsiteCustomerApplicationData(stored, COMPANY)).toMatchObject({ customer_number: customer.number })
    // The same request again answers what staff decided.
    const replay = await apply(customer.personalNumber, { login, key: approvedRequest.idempotencyKey, payload })
    expect(replay.result).toMatchObject({ ok: true })
    expect(publicWebsiteCustomerApplicationData(replay.data, COMPANY)).toMatchObject({ customer_number: customer.number })
    expect(replay.data.warnings).not.toContain('customer_portal_access_pending_review')
    // The next application by the same login needs no new decision.
    expect((await apply(customer.personalNumber, { login })).data).toMatchObject({ customer_portal_linked: true })
  })

  it('refusal links nothing, also when the application is updated later', async () => {
    const customer = await storedCustomer()
    const { data } = await apply(customer.personalNumber, { login: uuid() })
    const claim = (await portalAccess(db, COMPANY, customer.id)).claims[0]
    expect(await decide(claim.id, 'reject')).toMatchObject({ status: 'rejected' })
    await db.query('UPDATE public.website_customer_applications SET updated_at = now() WHERE id = $1', [data.application_id])
    expect(await portalAccess(db, COMPANY, customer.id)).toMatchObject({ accounts: [], identities: [], claims: [{ status: 'rejected' }] })
    expect((await portalAccess(db, COMPANY, customer.id)).claims).toHaveLength(1)
  })

  it('does not move a login that belongs to another customer or reopen a closed access', async () => {
    const [first, second] = [await storedCustomer(), await storedCustomer()]
    const login = uuid()
    await db.query(`INSERT INTO public.customer_portal_accounts(company_id, customer_id, portal_user_id) VALUES ($1, $2, $3)`, [COMPANY, first.id, login])
    await apply(second.personalNumber, { login })
    const claim = (await portalAccess(db, COMPANY, second.id)).claims[0]
    await expect(decide(claim.id, 'approve')).rejects.toThrow('portal_claim_login_linked_elsewhere')
    await db.query(`UPDATE public.customer_portal_accounts SET customer_id = $1, is_active = false, status = 'revoked' WHERE portal_user_id = $2`, [second.id, login])
    await expect(decide(claim.id, 'approve')).rejects.toThrow('portal_claim_access_closed')
    expect(await portalAccess(db, COMPANY, second.id)).toMatchObject({ accounts: [{ is_active: false }], identities: [], claims: [{ status: 'pending' }] })
  })

  it('approval without a login links the website account', async () => {
    const customer = await storedCustomer()
    const { payload } = await apply(customer.personalNumber)
    await decide((await portalAccess(db, COMPANY, customer.id)).claims[0].id, 'approve')
    expect(await portalAccess(db, COMPANY, customer.id)).toMatchObject({ accounts: [], identities: [{ external_customer_id: payload.external_customer_id, auth_user_id: null, status: 'active' }] })
  })
})

describe('mail about the application', () => {
  const customer = { id: 'c', customer_number: 'K-1', full_name: 'Sparad Kund', company_name: null, email: 'sparad@example.invalid' } as Parameters<typeof applicationMailRecipient>[0]['customer']
  const variables = (email: string, storedDetailsWithheld: boolean) => eventVariables({ companyName: 'Bolaget', rawCustomer: { customer_type: 'private', first_name: 'Annan', last_name: 'Person', email } as never,
    ...applicationMailRecipient({ customer, customerNumber: 'K-1', email, storedDetailsWithheld }) })

  it('shows an unproven applicant only what they wrote', () => {
    const shown = variables('annan@example.invalid', true)
    expect(shown).toMatchObject({ customer_name: 'Annan Person', customer_email: 'annan@example.invalid', customer_number: 'lämnas av kundservice' })
    expect(JSON.stringify(shown)).not.toMatch(/Sparad|sparad|K-1/)
  })
  it('is unchanged to the customer\'s own address and for a proven login', () => {
    expect(variables('sparad@example.invalid', true)).toMatchObject({ customer_name: 'Sparad Kund', customer_number: 'K-1' })
    expect(variables('annan@example.invalid', false)).toMatchObject({ customer_number: 'K-1' })
  })
})

describe('unchanged', () => {
  it('a new customer gets portal access at once, and keeps it on the next application', async () => {
    const login = uuid()
    const personalNumber = syntheticPersonnummer('19860606', String(serial))
    const first = await apply(personalNumber, { login, external: `web-${serial}` })
    expect(first.data).toMatchObject({ created_customer: true, customer_portal_linked: true })
    expect(publicWebsiteCustomerApplicationData(first.data, COMPANY)).toMatchObject({ customer_number: first.data.customer_number })
    const second = await apply(personalNumber, { login, external: `web-${serial}` })
    expect(second.data).toMatchObject({ created_customer: false, customer_id: first.data.customer_id, customer_portal_linked: true, customer_number: first.data.customer_number })
    expect(await portalAccess(db, COMPANY, first.data.customer_id)).toMatchObject({ accounts: [{ portal_user_id: login, is_active: true }], identities: [{ auth_user_id: login, status: 'active' }], claims: [] })
  })

  it('a login linked in another company proves nothing here', async () => {
    const login = uuid()
    const personalNumber = syntheticPersonnummer('19860606', String(serial))
    await db.query(`INSERT INTO public.customers(company_id, status, customer_type, full_name, personal_number, customer_number, created_at) VALUES ($1,'active','private','Sparad Kund',$2,$3, now() - interval '1 year')`, [COMPANY, personalNumber, `K2-${serial}`])
    const other = await apply(personalNumber, { login, company: OTHER_COMPANY })
    expect(other.data).toMatchObject({ created_customer: true, customer_portal_linked: true })
    const here = await apply(personalNumber, { login })
    expect(here.data).toMatchObject({ created_customer: false, customer_portal_linked: false })
    expect((await portalAccess(db, OTHER_COMPANY, other.data.customer_id)).claims).toEqual([])
  })
})
