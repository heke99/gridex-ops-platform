// A website application that matches several customers, from the website route's
// own flow to the operator's decision under "Kontrollera kund" and the finished
// application. The server action, guards, page, list and process are real and
// run against the real SQL in PGlite. Ports: see
// helpers/websiteApplicationProcessHarness.ts, plus Supabase auth, memberships
// and Next's request functions. Synthetic data.
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { syntheticPersonnummer } from './helpers/customerMatchReviewDatabase'
import { installPortalAccess, portalAccess } from './helpers/portalAccessDatabase'
import { AMBIGUOUS_CASE_MIGRATION, createWebsiteOnboardingDatabase, KEEP_CUSTOMER_MIGRATION, publishWebsiteOffer, syntheticOrgNumber, WEBSITE_DECISION_MIGRATION } from './helpers/websiteOnboardingDatabase'
import * as harness from './helpers/websiteApplicationProcessHarness'

const io = vi.hoisted(() => ({ company: '', role: 'operations_agent', permissions: [] as string[] }))
const USER = '00000000-0000-4000-8000-0000000087d1'
class RedirectSignal extends Error { readonly digest = 'NEXT_REDIRECT'; constructor(readonly url: string) { super(`redirect:${url}`) } }

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: io.company }), getAll: () => [] }), headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new RedirectSignal(url) }, notFound: () => { throw new Error('notFound') } }))
vi.mock('next/link', () => ({ default: ({ children }: { children: unknown }) => children }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: USER, email: 'staff@example.invalid' } }, error: null }) },
  rpc: async () => ({ error: null, data: { authorized: true, user_id: USER, user_email: 'staff@example.invalid', is_platform_admin: false, selected_company_id: io.company, roles: [io.role], permissions: io.permissions } }),
}) }))
vi.mock('@/lib/tenant/scope', async (original) => ({ ...await original<Record<string, unknown>>(),
  listOperationalCompaniesForUser: async () => [{ companyId: io.company, membershipRole: io.role, companyStatus: 'active', companyName: 'Synthetic', companySlug: null, orgNumber: null, status: 'active' }] }))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/websiteApplicationProcessHarness')).supabaseServicePort }))
vi.mock('@/lib/customer-numbers/customerNumbers', () => ({ reserveApplicationNumber: async () => { harness.record('application_number', {}); return 'ANS-1' } }))
vi.mock('@/lib/energy/canonicalEnergyEvents', () => ({ recordCanonicalEnergyEvent: async () => undefined }))
vi.mock('@/lib/website/publicContracts', async (original) => ({ ...await original<Record<string, unknown>>(),
  resolvePublicContractOffer: async (input: { client: { company_id: string } }) => harness.ports.offerAvailable ? harness.offer(input.client.company_id) : null }))
vi.mock('@/lib/pricing/websiteQuotes', async (original) => ({ ...await original<Record<string, unknown>>(),
  validateWebsiteQuote: async (input: Record<string, unknown>) => harness.loadQuote(db, input) }))
vi.mock('@/lib/website/customerApplicationCore', async (original) => ({ ...await original<Record<string, unknown>>(),
  runEnergyResolution: async (input: { body: unknown }) => ({ body: input.body, resolution: { resolutionId: null, resolutionStatus: 'grid_area_master_validated', confidence: 1, gridOwnerId: null } }) }))
vi.mock('@/lib/website/customerApplicationLegal', async (original) => ({ ...await original<Record<string, unknown>>(),
  assertWebsiteLegalAcceptances: async () => [], contractLegalMailEvidenceReady: () => true, readWebsitePortalReferences: async () => ({}),
  recordWebsiteGridAgreementDeclaration: async () => 'not_declared' }))
vi.mock('@/lib/website/customerApplicationCommunication', async (original) => ({ ...await original<Record<string, unknown>>(),
  loadExistingIdentity: async () => null,
  upsertPortalIdentity: async (input: Record<string, unknown>) => { harness.record('portal_identity', input); return { id: 'identity' } },
  finalizeWebsiteContractSignature: async (input: Record<string, unknown>) => {
    harness.record('signature', input)
    if (harness.ports.signatureError) throw harness.ports.signatureError
    return { contract: { ...input.contract as Record<string, unknown>, status: 'signed', signed_at: input.acceptedAt }, acceptanceIds: {} }
  } }))
vi.mock('@/lib/pricing/dynamicPriceConsent', async (original) => ({ ...await original<Record<string, unknown>>(), recordWebsiteDynamicPriceConsent: async () => 'not_required' }))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ applyCustomerSiteAddressCandidate: async () => ({ status: 'updated' }) }))
vi.mock('@/lib/website/applicationWorkflow', () => ({ ensureCustomerApplicationWorkflow: async () => ({ operationId: 'o' }), transitionCustomerApplicationWorkflow: async () => undefined }))
vi.mock('@/lib/website/provisioningSaga', () => ({ failApplicationProvisioning: async () => undefined,
  commitApplicationProvisioning: async (input: Record<string, unknown>) => { harness.record('provisioning', input); return { operationId: 'o', state: 'pending_review', workflowId: 'w', continuationJobId: 'job' } } }))

vi.mock('@/lib/tenant/governance', async (original) => ({ ...await original<Record<string, unknown>>(), requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/app/admin/customers/actions.part-3', () => ({ buildCustomerParamsFromImportRow: async () => ({}) }))
vi.mock('@/app/admin/customers/actions.part-2', () => ({ createCustomerGraph: async () => { harness.record('create_customer', {}); throw new Error('stop here') } }))

import { decideCustomerMatchReviewAction, decideWebsitePortalClaimAction } from '@/app/admin/customers/match-reviews/actions'
import { createCustomerFromWebsiteApplicationAction } from '@/app/admin/website-applications/actions'
import CustomerMatchReviewsPage from '@/app/admin/customers/match-reviews/page'
import { hasOpenWebsiteMatchReviewCase, listOpenCustomerMatchReviewCases } from '@/lib/customers/matchReviewCases'
import { processWebsiteCustomerApplication } from '@/lib/website/customerApplicationProcess'

type Row = Record<string, unknown>
const COMPANY = '00000000-0000-4000-8000-0000000087a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000087b0'
const PAGE = '/admin/customers/match-reviews'
let db: PGlite
let serial = 100
const row = async (table: string, id: unknown) => (await db.query<{ row: Row }>(`SELECT to_jsonb(t) AS row FROM public.${table} t WHERE id = $1`, [id])).rows[0]?.row
const decisionAudit = async (caseId: string) => (await db.query<Row>(`SELECT company_id, actor_user_id, metadata FROM public.audit_logs WHERE entity_id = $1 AND action = 'customer_match_review_case.decided' ORDER BY created_at, id`, [caseId])).rows

function actAs(role: string, company = COMPANY) { Object.assign(io, { role, company, permissions: getRoleProfilePermissions(role) }) }

async function apply(company = COMPANY, login?: string) {
  serial += 1
  const personalNumber = syntheticPersonnummer('19870707', String(serial))
  const orgNumber = syntheticOrgNumber(serial)
  const customer = async (type: string, personal: string | null, org: string | null) => String((await db.query<Row>(
    `INSERT INTO public.customers(company_id, status, customer_type, full_name, email, personal_number, org_number, customer_number) VALUES ($1,'active',$2,$3,$4,$5,$6,$7) RETURNING id`,
    [company, type, `Sparad ${type}`, `${type}-${serial}@example.invalid`, personal, org, `${type}-${serial}`])).rows[0].id)
  const person = await customer('private', personalNumber, null)
  const business = await customer('business', null, orgNumber)
  const payload = await harness.websitePayload(db, company, { first_name: 'Webb', last_name: 'Ansökan', email: `webb-${serial}@example.invalid`, personal_number: personalNumber, org_number: orgNumber },
    login ? { auth_user_id: login, customer_portal_user_id: login } : {})
  const request = { client: harness.apiClient(company), rawBody: payload, idempotencyKey: harness.nextRequestKey(), portalIdentitySubmissionMode: 'post_auth_allowed' as const,
    requestAudit: { ipAddress: '192.0.2.1', ipHash: 'hash', userAgent: 'synthetic', requestId: 'request', traceId: 'trace' } }
  const response = await processWebsiteCustomerApplication(request)
  const application = (await db.query<{ row: Row }>('SELECT to_jsonb(a) AS row FROM public.website_customer_applications a WHERE company_id = $1 AND idempotency_key = $2', [company, request.idempotencyKey])).rows[0].row
  const caseId = String((await db.query<Row>(`SELECT c.id FROM public.customer_match_review_cases c JOIN public.customer_onboarding_operations o ON o.id = c.onboarding_operation_id WHERE o.idempotency_key = $1`, [`website:${application.id}`])).rows[0]?.id)
  return { person, business, personalNumber, orgNumber, request, response, application, caseId }
}

async function decide(values: Row): Promise<string> {
  const data = new FormData()
  for (const [key, value] of Object.entries({ companyId: io.company, reason: 'Kontrollerat i telefon.', identityVerified: 'yes', ...values })) data.set(key, String(value))
  try { await decideCustomerMatchReviewAction(data) } catch (error) {
    if (error instanceof RedirectSignal) return error.url
    throw error
  }
  throw new Error('the action did not redirect')
}
const link = (waiting: { caseId: string; person: string }) => decide({ caseId: waiting.caseId, decision: 'link_customer', selectedCustomerId: waiting.person })
const page = async () => renderToStaticMarkup(await CustomerMatchReviewsPage({ searchParams: Promise.resolve({}) }))

beforeAll(async () => {
  db = await createWebsiteOnboardingDatabase([KEEP_CUSTOMER_MIGRATION, AMBIGUOUS_CASE_MIGRATION, WEBSITE_DECISION_MIGRATION])
  await installPortalAccess(db)
  harness.connect(db)
  await db.query(`INSERT INTO public.companies(id, name, slug, status, production_status, live_approved_at, metadata) VALUES ($1, 'Synthetic A', 'flow-a', 'active', 'live', now(), $3), ($2, 'Synthetic B', 'flow-b', 'active', 'live', now(), $3)`, [COMPANY, OTHER_COMPANY, '{"website_portal_identity_mode":"post_auth_allowed"}'])
  await db.query(`INSERT INTO public.integration_api_clients(id, company_id, name, status, key_prefix, secret_hash) VALUES ($1, $2, 'Synthetic integration', 'active', 'test', 'test-placeholder')`, [harness.apiClient(COMPANY).id, COMPANY])
  await publishWebsiteOffer(db, COMPANY)
  await publishWebsiteOffer(db, OTHER_COMPANY)
}, 60000)
afterAll(async () => { await db?.close() })
beforeEach(() => { harness.resetPorts(); actAs('operations_agent') })

describe('while the application waits', () => {
  it('answers 409, points staff to the page and is listed there with both customers', async () => {
    const waiting = await apply()

    expect(waiting.response).toMatchObject({ ok: false, status: 409, body: { code: 'ambiguous_customer_match' } })
    expect(waiting.application).toMatchObject({ status: 'manual_review', error_code: 'ambiguous_customer_match', customer_id: null, next_step: expect.stringContaining('Kontrollera kund') })
    expect(await hasOpenWebsiteMatchReviewCase(COMPANY, String(waiting.application.id))).toBe(true)
    expect(await hasOpenWebsiteMatchReviewCase(OTHER_COMPANY, String(waiting.application.id))).toBe(false)
    const listed = (await listOpenCustomerMatchReviewCases(COMPANY)).find((item) => item.id === waiting.caseId)
    expect(listed).toMatchObject({ source: 'website', decidable: true, rejectOnly: false, unfinished: null, application: { id: waiting.application.id, name: 'Webb Ansökan', address: 'Ansökansgatan 1, 11122 Stad' } })
    expect(listed!.candidates.map((candidate) => [candidate.id, candidate.sameIdentityAsApplication]).sort()).toEqual([[waiting.person, true], [waiting.business, true]].sort())
    expect(JSON.stringify(listed)).not.toContain(waiting.personalNumber.replace(/\D/g, ''))
    // The website's own retry neither creates a customer nor another case.
    expect(await processWebsiteCustomerApplication(waiting.request)).toMatchObject({ ok: false, status: 409 })
    expect((await listOpenCustomerMatchReviewCases(OTHER_COMPANY)).map((item) => item.id)).not.toContain(waiting.caseId)
  })
})

describe('"Skapa kund från ansökan" on the application page', () => {
  const create = async (id: unknown) => {
    const data = new FormData()
    data.set('application_id', String(id))
    return createCustomerFromWebsiteApplicationAction(data).then(() => '', (error: RedirectSignal) => decodeURIComponent(error.url))
  }

  it('is refused while the case is open and available again after it is rejected', async () => {
    const waiting = await apply()
    harness.resetPorts()
    expect(await create(waiting.application.id)).toContain('Kontrollera kund')
    expect(harness.portCalls('create_customer')).toEqual([])

    await decide({ caseId: waiting.caseId, decision: 'reject' })
    expect(await create(waiting.application.id)).toContain('stop here')
    expect(harness.portCalls('create_customer')).toHaveLength(1)
  })
})

describe('linking to an existing customer', () => {
  it('finishes the application with the original acceptance and changes nothing on the customer', async () => {
    const waiting = await apply()
    const before = await row('customers', waiting.person)
    const command = (await db.query<{ accepted: string }>(`SELECT command_snapshot #>> '{legal,accepted_at}' AS accepted FROM public.customer_onboarding_operations WHERE idempotency_key = $1`, [`website:${waiting.application.id}`])).rows[0]
    harness.resetPorts()

    expect(await link(waiting)).toBe(`${PAGE}?klart=link_customer`)

    expect(await row('customers', waiting.person)).toEqual(before)
    const application = await row('website_customer_applications', waiting.application.id)
    expect(application).toMatchObject({ status: 'processing', customer_id: waiting.person, contract_id: expect.any(String), error_code: null, next_step: 'automatic_processing', response_payload: { status: 'accepted', workflow_state: 'canonical_data_committed' } })
    expect(harness.portCalls('signature')).toEqual([expect.objectContaining({ acceptedAt: command.accepted, customerId: waiting.person, requestAudit: waiting.request.requestAudit })])
    expect(harness.portCalls('provisioning')).toHaveLength(1)
    expect(harness.portCalls('application_number')).toEqual([])
    expect(await decisionAudit(waiting.caseId)).toEqual([{ company_id: COMPANY, actor_user_id: USER, metadata: expect.objectContaining({ decision: 'link_customer', website_application_id: waiting.application.id, selected_customer_id: waiting.person, replayed: false }) }])
    expect((await listOpenCustomerMatchReviewCases(COMPANY)).map((item) => item.id)).not.toContain(waiting.caseId)

    // Submitted twice: the outcome is confirmed, nothing is done again.
    harness.resetPorts()
    expect(await link(waiting)).toBe(`${PAGE}?klart=link_customer`)
    expect(harness.ports.calls).toEqual([])
    // The website's retry now gets its accepted application.
    expect(await processWebsiteCustomerApplication(waiting.request)).toMatchObject({ ok: true, body: { data: { application_id: waiting.application.id, customer_id: waiting.person } } })
  })

  it('keeps the decision when the rest fails and lets staff finish it later', async () => {
    const waiting = await apply()
    harness.ports.signatureError = new Error('synthetic signature failure')

    expect(await link(waiting)).toBe(`${PAGE}?fel=website_application_not_finished`)
    expect(await row('website_customer_applications', waiting.application.id)).toMatchObject({ status: 'partial', customer_id: waiting.person })
    expect((await listOpenCustomerMatchReviewCases(COMPANY)).find((item) => item.id === waiting.caseId))
      .toMatchObject({ decidable: false, unfinished: { decision: 'link_customer', selectedCustomerId: waiting.person, reason: 'Kontrollerat i telefon.' } })
    expect(await page()).toContain('Slutför ansökan')

    harness.resetPorts()
    expect(await link(waiting)).toBe(`${PAGE}?klart=link_customer`)
    expect(harness.portCalls('provisioning')).toHaveLength(1)
    expect(await row('website_customer_applications', waiting.application.id)).toMatchObject({ status: 'processing', response_payload: { status: 'accepted' } })
    expect((await db.query(`SELECT 1 FROM public.customer_contracts WHERE customer_id = $1`, [waiting.person])).rows).toHaveLength(1)
    expect((await decisionAudit(waiting.caseId)).map((entry) => (entry.metadata as Row).replayed)).toEqual([false, true])
  })

  it('does not start a second run while the first may still be working', async () => {
    const waiting = await apply()
    harness.ports.signatureError = new Error('synthetic signature failure')
    await link(waiting)
    harness.resetPorts()
    await db.query(`UPDATE public.website_customer_applications SET status = 'processing', updated_at = now() WHERE id = $1`, [waiting.application.id])
    expect(await link(waiting)).toBe(`${PAGE}?fel=website_application_in_progress`)
    expect(harness.ports.calls).toEqual([])

    await db.query(`UPDATE public.website_customer_applications SET updated_at = now() - interval '10 minutes' WHERE id = $1`, [waiting.application.id])
    expect(await link(waiting)).toBe(`${PAGE}?klart=link_customer`)
  })
})

describe('the login of a linked application', () => {
  const LOGIN = '00000000-0000-4000-8000-0000000087e1'
  const decideLogin = async (values: Row) => {
    const data = new FormData()
    for (const [key, value] of Object.entries({ companyId: io.company, reason: 'Ringt kundens sparade nummer.', ...values })) data.set(key, String(value))
    return decideWebsitePortalClaimAction(data).then(() => '', (error: RedirectSignal) => { if (error instanceof RedirectSignal) return error.url; throw error })
  }

  it('waits for its own decision on the page and opens only when it is approved', async () => {
    const waiting = await apply(COMPANY, LOGIN)
    expect(await link(waiting)).toBe(`${PAGE}?klart=link_customer`)
    const before = await portalAccess(db, COMPANY, waiting.person)
    expect(before).toMatchObject({ accounts: [], identities: [], claims: [{ status: 'pending', user_id: LOGIN }] })
    const claimId = before.claims[0].id

    const html = await page()
    expect(html).toContain('Inloggningar att godkänna')
    expect(html).toContain('Webb Ansökan vill logga in som Sparad private')
    expect(html).not.toContain(waiting.personalNumber)

    actAs('operations_agent', OTHER_COMPANY)
    expect(await page()).not.toContain(`inloggning-${claimId}`)
    expect(await decideLogin({ claimId, decision: 'approve', identityChecked: 'yes' })).toBe(`${PAGE}?fel=portal_claim_not_found`)
    actAs('customer_service_agent')
    await expect(decideLogin({ claimId, decision: 'approve', identityChecked: 'yes' })).rejects.toThrow('Forbidden')
    actAs('operations_agent')
    expect(await decideLogin({ claimId, decision: 'approve' })).toBe(`${PAGE}?fel=portal_claim_identity_check_required`)
    expect((await portalAccess(db, COMPANY, waiting.person)).accounts).toEqual([])

    expect(await decideLogin({ claimId, decision: 'approve', identityChecked: 'yes' })).toBe(`${PAGE}?klart=portal_approve`)
    expect(await portalAccess(db, COMPANY, waiting.person)).toMatchObject({ accounts: [{ portal_user_id: LOGIN, is_active: true }], claims: [{ status: 'approved', reviewed_by: USER }] })
    expect(await page()).not.toContain(`inloggning-${claimId}`)
    expect((await db.query<Row>(`SELECT company_id, actor_user_id FROM public.audit_logs WHERE entity_id = $1 AND action = 'customer_portal_claim.decided'`, [claimId])).rows).toEqual([{ company_id: COMPANY, actor_user_id: USER }])
  })

  it('shows a login that came afterwards and approves the one that was shown', async () => {
    const waiting = await apply(COMPANY)
    await link(waiting)
    const claim = (await portalAccess(db, COMPANY, waiting.person)).claims[0]
    const later = '00000000-0000-4000-8000-0000000087e2'
    await db.query(`INSERT INTO public.customer_portal_identities(company_id, provider, external_customer_id, auth_user_id, customer_portal_user_id, email, status, match_strength, match_method)
      VALUES ($1, 'gridex_website', $2, $3, $3, 'senare@example.invalid', 'pending_review', 'weak', 'partial_match')`, [COMPANY, (claim.metadata as Row).external_customer_id, later])

    const html = await page()
    expect(html).toContain('En inloggning väntar på webbkontot')
    expect(html).toContain('senare@example.invalid')
    expect(html).toContain(later)

    expect(await decideLogin({ claimId: claim.id, decision: 'approve', identityChecked: 'yes' })).toBe(`${PAGE}?fel=portal_claim_login_changed`)
    expect((await portalAccess(db, COMPANY, waiting.person)).accounts).toEqual([])
    expect(await decideLogin({ claimId: claim.id, decision: 'approve', identityChecked: 'yes', loginUserId: later })).toBe(`${PAGE}?klart=portal_approve`)
    expect((await portalAccess(db, COMPANY, waiting.person)).accounts).toMatchObject([{ portal_user_id: later, is_active: true }])
  })
})

describe('the other decisions', () => {
  it('creates a new customer once the registered numbers are corrected', async () => {
    const waiting = await apply()
    expect(await decide({ caseId: waiting.caseId, decision: 'create_separate' })).toBe(`${PAGE}?fel=customer_legal_identity_already_registered`)
    await db.query('UPDATE public.customers SET personal_number = NULL, org_number = NULL WHERE id = ANY($1::uuid[])', [[waiting.person, waiting.business]])

    expect(await decide({ caseId: waiting.caseId, decision: 'create_separate' })).toBe(`${PAGE}?klart=create_separate`)
    const application = await row('website_customer_applications', waiting.application.id)
    expect(await row('customers', application.customer_id)).toMatchObject({ company_id: COMPANY, full_name: 'Webb Ansökan', status: 'active' })
    expect([waiting.person, waiting.business]).not.toContain(application.customer_id)
  })

  it('rejects without finishing anything, also when staff already closed the application', async () => {
    const waiting = await apply()
    await db.query(`UPDATE public.website_customer_applications SET status = 'cancelled' WHERE id = $1`, [waiting.application.id])
    expect((await listOpenCustomerMatchReviewCases(COMPANY)).find((item) => item.id === waiting.caseId)).toMatchObject({ decidable: true, rejectOnly: true })
    harness.resetPorts()

    expect(await decide({ caseId: waiting.caseId, decision: 'reject' })).toBe(`${PAGE}?klart=reject`)
    expect(harness.ports.calls).toEqual([])
    expect(await row('website_customer_applications', waiting.application.id)).toMatchObject({ status: 'cancelled', customer_id: null })
  })

  it('changes nothing when the integration that sent the application is gone', async () => {
    const waiting = await apply(OTHER_COMPANY)
    actAs('operations_agent', OTHER_COMPANY)
    expect(await link(waiting)).toBe(`${PAGE}?fel=website_application_submission_missing`)
    expect(await row('customer_match_review_cases', waiting.caseId)).toMatchObject({ status: 'open' })
  })
})

describe('company and permission', () => {
  it('refuses another company and a role without the permission', async () => {
    const waiting = await apply()
    actAs('operations_agent', OTHER_COMPANY)
    expect(await link(waiting)).toBe(`${PAGE}?fel=customer_match_review_case_not_found`)
    actAs('customer_service_agent')
    await expect(link(waiting)).rejects.toThrow('Forbidden')
    expect(await row('customer_match_review_cases', waiting.caseId)).toMatchObject({ status: 'open' })
    expect(await decisionAudit(waiting.caseId)).toEqual([])
  })
})
