// A website application binds the customer only when the website states that the customer saw the
// quote's pre-contract information and pressed the button with the required text. Otherwise the
// contract stays unsigned and the continuation sends the signing link. The website flow and its
// onboarding SQL are real (PGlite); ports as in helpers/websiteApplicationProcessHarness.ts.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { syntheticPersonnummer } from './helpers/customerMatchReviewDatabase'
import { installPortalAccess } from './helpers/portalAccessDatabase'
import { createWebsiteOnboardingDatabase, KEEP_CUSTOMER_MIGRATION, publishWebsiteOffer } from './helpers/websiteOnboardingDatabase'
import * as harness from './helpers/websiteApplicationProcessHarness'
import { ORDER_BUTTON_TEXT } from '@/lib/customer-contracts/preContractInformation'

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
  finalizeWebsiteContractSignature: async (input: { contract: Row }) => {
    harness.record('signature', input)
    return { contract: { ...input.contract, status: 'signed', signed_at: '2026-12-21T08:00:00Z' }, acceptanceIds: {} }
  } }))
vi.mock('@/lib/pricing/dynamicPriceConsent', async (original) => ({ ...await original<Record<string, unknown>>(), recordWebsiteDynamicPriceConsent: async () => 'not_required' }))
vi.mock('@/lib/customer-sites/addressIntake', () => ({ applyCustomerSiteAddressCandidate: async () => ({ status: 'updated' }) }))
vi.mock('@/lib/website/applicationWorkflow', () => ({ ensureCustomerApplicationWorkflow: async () => ({ operationId: 'o' }), transitionCustomerApplicationWorkflow: async () => undefined }))
vi.mock('@/lib/website/provisioningSaga', () => ({ failApplicationProvisioning: async () => undefined,
  commitApplicationProvisioning: async (input: Row) => { harness.record('commit', input); return { operationId: 'o', state: 'pending_review', workflowId: 'w', continuationJobId: 'job' } } }))

import { processWebsiteCustomerApplication } from '@/lib/website/customerApplicationProcess'

type Row = Record<string, unknown>
const COMPANY = '00000000-0000-4000-8000-0000000084b0'
let db: PGlite, person = 300

const INFORMATION = harness.PRE_CONTRACT_INFORMATION
const shown = harness.shownStatement

async function application(overrides: Row = {}, snapshot: Row = {}) {
  person += 1
  const payload = await harness.websitePayload(db, COMPANY, { first_name: 'Ny', last_name: 'Kund', email: `ny-${person}@example.invalid`, personal_number: syntheticPersonnummer('19820101', String(person)) }, overrides)
  await db.query(`update public.website_contract_quotes set quote_snapshot = quote_snapshot || $2::jsonb where quote_reference = $1`, [payload.quote_reference, JSON.stringify({
    contract_terms: { binding_months: 12, notice_months: 1, notice_days: null, automatic_renewal: true, renewal_term_months: 12 }, ...snapshot,
  })])
  return processWebsiteCustomerApplication({ client: harness.apiClient(COMPANY), rawBody: payload, idempotencyKey: harness.nextRequestKey(), portalIdentitySubmissionMode: 'post_auth_allowed' })
}
const contractOf = async (result: { body: unknown }) => {
  const id = ((result.body as { data: Row }).data).contract_id
  return (await db.query<Row>('select status, signed_at, binding_months, notice_months, auto_renew_enabled, auto_renew_term_months from public.customer_contracts where id = $1', [id])).rows[0]
}

beforeAll(async () => {
  db = await createWebsiteOnboardingDatabase([KEEP_CUSTOMER_MIGRATION])
  await installPortalAccess(db)
  harness.connect(db)
  await db.query(`INSERT INTO public.companies(id, name, slug, status, metadata) VALUES ($1, 'Synthetic A', 'process-b', 'active', '{"website_portal_identity_mode":"post_auth_allowed"}')`, [COMPANY])
  await publishWebsiteOffer(db, COMPANY)
}, 60000)
afterAll(async () => { await db?.close() })
beforeEach(() => harness.resetPorts())

describe('a website application and the pre-contract information', () => {
  it('signs directly when the website states exactly what was shown, and keeps that as evidence', async () => {
    const result = await application({ pre_contract_information: shown() })
    expect(result.status).toBe(200)
    expect(harness.portCalls('signature')).toEqual([expect.objectContaining({
      preContractInformation: { version: INFORMATION.version, sha256: INFORMATION.sha256, button_text: ORDER_BUTTON_TEXT, shown_at: expect.any(String) } })])
    // How it was sold: the customer's own order on the website, registered before the signature.
    expect(harness.portCalls('sale')).toEqual([expect.objectContaining({ p_method: 'api_agreement', p_registration: expect.objectContaining({
      order_source: 'web', withdrawal_information_confirmed: true, customer_signed_at: expect.any(String) }) })])
    expect((result.body as { data: Row }).data).toMatchObject({ contract_signature: { status: 'signed' }, next_step: 'automatic_processing' })
    expect(harness.portCalls('commit')).toEqual([expect.objectContaining({ snapshot: expect.objectContaining({ customer_signature_required: false }) })])
  })

  it.each([
    ['nothing is stated', undefined, {}, 'not_stated'],
    ['the customer was not shown it', { shown: false }, {}, 'not_stated'],
    ['other information was shown', { sha256: 'a'.repeat(64) }, {}, 'other_information'],
    ['the button said something else', { button_text: 'Beställ' }, {}, 'other_button'],
    ['the time is in the future', { shown_at: '2099-01-01T00:00:00Z' }, {}, 'invalid_time'],
    ['the quote has no information', {}, { pre_contract_information: null }, 'not_available'],
    ['the stored information was changed', {}, { pre_contract_information: { ...INFORMATION, button_text: 'Beställ' } }, 'not_available'],
  ])('binds nobody when %s: the contract waits for the signing link', async (_label, statement, snapshot, reason) => {
    const result = await application({ pre_contract_information: statement ? shown(statement) : undefined }, snapshot)
    expect(result.status).toBe(200)
    expect(harness.portCalls('signature')).toEqual([])
    expect(await contractOf(result)).toMatchObject({ status: 'pending_signature', signed_at: null })
    expect((result.body as { data: Row }).data).toMatchObject({
      status: 'accepted', contract_status: 'pending_signature', contract_signature: { status: 'customer_signature_required', reason },
      next_step: 'sign_contract', next_action: { code: 'sign_contract' }, can_send_agreement_confirmation: false })
    expect(harness.portCalls('commit')).toEqual([expect.objectContaining({ snapshot: expect.objectContaining({ customer_signature_required: true, agreement_confirmation_eligible: false }) })])
  })

  it('never binds a stored customer because the applicant wrote its personnummer: the link goes to the stored address', async () => {
    const personalNumber = syntheticPersonnummer('19790909', '901')
    const customer = String((await db.query<Row>(`INSERT INTO public.customers(company_id, status, customer_type, first_name, last_name, full_name, email, personal_number, customer_number)
      VALUES ($1, 'active', 'private', 'Sparad', 'Kund', 'Sparad Kund', 'sparad@example.invalid', $2, 'K-901') RETURNING id`, [COMPANY, personalNumber])).rows[0].id)
    const result = await application({ customer: { customer_type: 'private', first_name: 'Annan', last_name: 'Person', email: 'annan@example.invalid', personal_number: personalNumber }, pre_contract_information: shown() })
    expect(result.status).toBe(200)
    expect((result.body as { data: Row }).data).toMatchObject({ customer_id: customer, contract_status: 'pending_signature', next_step: 'sign_contract',
      contract_signature: { status: 'customer_signature_required', reason: 'identity_not_confirmed' }, can_send_agreement_confirmation: false })
    expect([harness.portCalls('signature'), harness.portCalls('sale')]).toEqual([[], []])
    expect(await contractOf(result)).toMatchObject({ status: 'pending_signature', signed_at: null })
    expect(harness.portCalls('commit')).toEqual([expect.objectContaining({ snapshot: expect.objectContaining({ customer_signature_required: true, customer_identity_confirmed: false }) })])
  })

  it('a website account without a login is no proof either; the customer\'s own linked login is', async () => {
    const personalNumber = syntheticPersonnummer('19790909', '902'), login = '00000000-0000-4000-8000-0000000084f1'
    const customer = String((await db.query<Row>(`INSERT INTO public.customers(company_id, status, customer_type, full_name, email, personal_number, customer_number, created_at)
      VALUES ($1, 'active', 'private', 'Sparad Kund', 'sparad2@example.invalid', $2, 'K-902', now() - interval '1 year') RETURNING id`, [COMPANY, personalNumber])).rows[0].id)
    await db.query(`INSERT INTO public.customer_portal_identities(company_id, customer_id, provider, external_customer_id, status) VALUES ($1, $2, 'gridex_website', 'account-902', 'active')`, [COMPANY, customer])
    const applicant = { external_customer_id: 'account-902', customer: { customer_type: 'private', first_name: 'Sparad', last_name: 'Kund', email: 'sparad2@example.invalid', personal_number: personalNumber } }
    const account = await application({ ...applicant, pre_contract_information: shown() })
    expect((account.body as { data: Row }).data).toMatchObject({ customer_id: customer, contract_signature: { reason: 'identity_not_confirmed' } })
    expect(harness.portCalls('signature')).toEqual([])

    await db.query(`INSERT INTO public.customer_portal_accounts(company_id, customer_id, portal_user_id, user_id, match_method, is_active, status) VALUES ($1, $2, $3, $3, 'test', true, 'active')`, [COMPANY, customer, login])
    await db.query(`UPDATE public.customer_portal_identities SET auth_user_id = $2, customer_portal_user_id = $2 WHERE customer_id = $1`, [customer, login])
    const loggedIn = await application({ ...applicant, auth_user_id: login, customer_portal_user_id: login, pre_contract_information: shown() })
    expect(loggedIn.body).toMatchObject({ data: { customer_id: customer, contract_signature: { status: 'signed', reason: null } } })
    expect(harness.portCalls('signature')).toHaveLength(1)
  })

  it('stores the terms of the quoted price option on the contract, not what the browser sends', async () => {
    const result = await application({ pre_contract_information: shown(), contract: { binding_months: 0, notice_months: 0 } })
    expect(await contractOf(result)).toMatchObject({ binding_months: 12, notice_months: 1, auto_renew_enabled: true, auto_renew_term_months: 12 })
  })
})

describe('the facility id is optional', () => {
  const site = { street: 'Ansökansgatan 1', postal_code: '11122', city: 'Stad' }

  it('but then the fullmakt is required', async () => {
    const result = await application({ pre_contract_information: shown(), site })
    expect(result).toMatchObject({ status: 422, body: { code: 'power_of_attorney_missing', field: 'powerOfAttorney' } })
    expect(harness.portCalls('commit')).toEqual([])
  })

  it('and with the fullmakt the application goes on to the customer', async () => {
    const result = await application({ pre_contract_information: shown(), site, powerOfAttorney: {
      accepted: true, signerName: 'Ny Kund', signerIdentityNumber: syntheticPersonnummer('19820101', String(person + 1)), method: 'web_checkbox', scope: ['supplier_switch', 'facility_information_lookup'] } })
    // The fullmakt tables are outside this harness, so the flow stops in the onboarding command itself.
    expect((result.body as Row).code).not.toBe('power_of_attorney_missing')
    expect((result.body as Row).error_stage).toBe('customer_create')
  })
})
