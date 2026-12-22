// A website application whose personnummer and organisationsnummer belong to
// different customers opens a review case and waits; an operator decides it in
// the database (20261224831000, 20261224832000). Real onboarding SQL in PGlite,
// two companies, synthetic identities.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { syntheticPersonnummer } from './helpers/customerMatchReviewDatabase'
import {
  AMBIGUOUS_CASE_MIGRATION, createWebsiteOnboardingDatabase, KEEP_CUSTOMER_MIGRATION, onboard, publishWebsiteOffer, reserveWebsiteApplication, syntheticOrgNumber, WEBSITE_DECISION_MIGRATION,
} from './helpers/websiteOnboardingDatabase'

type Row = Record<string, unknown>
const COMPANY = '00000000-0000-4000-8000-0000000086a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000086b0'
const ACTOR = '00000000-0000-4000-8000-0000000086d1'

let db: PGlite
let serial = 100
const one = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows[0]
const row = async (table: string, id: unknown) => (await one(`SELECT to_jsonb(t) AS row FROM public.${table} t WHERE id = $1`, [id])).row as Row
const totals = () => one(`SELECT (SELECT count(*) FROM public.customers)::int customers, (SELECT count(*) FROM public.customer_sites)::int sites,
  (SELECT count(*) FROM public.customer_contracts)::int contracts, (SELECT count(*) FROM public.customer_contacts)::int contacts, (SELECT count(*) FROM public.customer_addresses)::int addresses`)

async function twoCustomers(company = COMPANY) {
  serial += 1
  const personalNumber = syntheticPersonnummer('19850505', String(serial))
  const orgNumber = syntheticOrgNumber(serial)
  const insert = (type: string, name: string, personal: string | null, org: string | null) => db.query<{ id: string }>(
    `INSERT INTO public.customers(company_id, status, customer_type, full_name, email, phone, personal_number, org_number, customer_number)
     VALUES ($1, 'active', $2, $3, $4, '0701234567', $5, $6, $7) RETURNING id`, [company, type, name, `${type}-${serial}@example.invalid`, personal, org, `${type}-${serial}`])
  const person = (await insert('private', 'Sparad Person', personalNumber, null)).rows[0].id
  const business = (await insert('business', 'Sparat Bolag AB', null, orgNumber)).rows[0].id
  return { person, business, personalNumber, orgNumber }
}

async function waitingApplication(company = COMPANY) {
  const stored = await twoCustomers(company)
  const reserved = await reserveWebsiteApplication(db, company, { customer: {
    personal_number: stored.personalNumber, org_number: stored.orgNumber, first_name: 'Webb', last_name: 'Ansökan', email: `webb-${serial}@example.invalid`, billing_street: 'Nya gatan 9', billing_postal_code: '99999', billing_city: 'Annanstans',
  }, command: { update_existing: false } })
  const result = await onboard(db, reserved.command)
  expect(result).toMatchObject({ ok: false, code: 'ambiguous_customer_match' })
  const reviewCase = await one('SELECT id FROM public.customer_match_review_cases WHERE company_id = $1 AND onboarding_operation_id = $2', [company, result.operation_id])
  return { ...stored, ...reserved, caseId: String(reviewCase.id) }
}

async function decide(caseId: string, decision: string, options: { selected?: string | null; company?: string; reason?: string; verified?: boolean; actor?: string | null } = {}) {
  return (await one('SELECT public.gridex_decide_website_customer_match_review_case_v1($1,$2,$3,$4,$5,$6,$7) AS result', [
    options.company ?? COMPANY, caseId, decision, options.selected ?? null, options.actor === undefined ? ACTOR : options.actor, options.reason ?? 'Kontrollerat i telefon.', options.verified ?? decision === 'link_customer',
  ])).result as Row
}

beforeAll(async () => {
  db = await createWebsiteOnboardingDatabase([KEEP_CUSTOMER_MIGRATION, AMBIGUOUS_CASE_MIGRATION, WEBSITE_DECISION_MIGRATION])
  await db.query(`INSERT INTO public.companies(id, name, slug, status) VALUES ($1, 'Synthetic A', 'decide-a', 'active'), ($2, 'Synthetic B', 'decide-b', 'active')`, [COMPANY, OTHER_COMPANY])
  await publishWebsiteOffer(db, COMPANY)
  await publishWebsiteOffer(db, OTHER_COMPANY)
}, 60000)
afterAll(async () => { await db?.close() })

describe('several matching customers', () => {
  it('opens a case, creates nothing and leaves the quote unused and the application waiting', async () => {
    const before = await totals()
    const waiting = await waitingApplication()

    expect(await totals()).toEqual({ ...before, customers: Number(before.customers) + 2 })
    expect((await row('customer_match_review_cases', waiting.caseId))).toMatchObject({ company_id: COMPANY, status: 'open' })
    expect(((await row('customer_match_review_cases', waiting.caseId)).candidate_customer_ids as string[]).sort()).toEqual([waiting.person, waiting.business].sort())
    expect(await row('website_customer_applications', waiting.applicationId)).toMatchObject({ status: 'manual_review', error_code: 'ambiguous_customer_match', customer_id: null })
    expect(await one('SELECT status FROM public.website_contract_quotes WHERE quote_reference = $1', [waiting.quoteReference])).toEqual({ status: 'active' })
    // A retry of the same command changes nothing.
    expect(await onboard(db, waiting.command).catch((error: Error) => error.message)).toBe('website_application_reservation_invalid')
  })
})

describe('linking to one of the customers', () => {
  it('adds the site and the contract and keeps everything stored on the customer', async () => {
    const waiting = await waitingApplication()
    const before = { customer: await row('customers', waiting.person), totals: await totals() }

    const result = await decide(waiting.caseId, 'link_customer', { selected: waiting.person })

    expect(result).toMatchObject({ ok: true, case_status: 'resolved', replayed: false, website_application_id: waiting.applicationId, website_application_status: 'processing', customer_id: waiting.person, created_new_customer: false })
    expect(await row('customers', waiting.person)).toEqual(before.customer)
    expect(await totals()).toEqual({ ...before.totals, sites: Number(before.totals.sites) + 1, contracts: Number(before.totals.contracts) + 1 })
    expect(await row('customer_match_review_cases', waiting.caseId)).toMatchObject({ status: 'resolved', resolution_type: 'link_customer', resolved_customer_id: waiting.person, resolved_by: ACTOR, resolution_note: 'Kontrollerat i telefon.' })
    expect(await row('website_customer_applications', waiting.applicationId)).toMatchObject({ customer_id: waiting.person, contract_id: expect.any(String), error_code: null, reviewed_by: ACTOR })
    expect(await one('SELECT status, consumed_application_id FROM public.website_contract_quotes WHERE quote_reference = $1', [waiting.quoteReference])).toEqual({ status: 'consumed', consumed_application_id: waiting.applicationId })
  })

  it('returns the stored outcome for the same decision and refuses another one', async () => {
    const waiting = await waitingApplication()
    const first = await decide(waiting.caseId, 'link_customer', { selected: waiting.person })
    const after = await totals()

    expect(await decide(waiting.caseId, 'link_customer', { selected: waiting.person })).toMatchObject({ replayed: true, customer_id: first.customer_id, application_id: first.application_id })
    expect(await totals()).toEqual(after)
    for (const [decision, selected] of [['link_customer', waiting.business], ['create_separate', null], ['reject', null]] as const) {
      await expect(decide(waiting.caseId, decision, { selected })).rejects.toThrow('customer_match_review_case_already_decided')
    }
  })

  it('refuses a customer of another type, one outside the case, a merged one and an unconfirmed identity', async () => {
    const waiting = await waitingApplication()
    const outsider = (await twoCustomers()).person
    await expect(decide(waiting.caseId, 'link_customer', { selected: waiting.business })).rejects.toThrow('selected_customer_legal_identity_mismatch')
    await expect(decide(waiting.caseId, 'link_customer', { selected: outsider })).rejects.toThrow('selected_customer_not_in_tenant_candidate_set')
    await expect(decide(waiting.caseId, 'link_customer', { selected: waiting.person, verified: false })).rejects.toThrow('match_review_identity_verification_required')
    await db.query('UPDATE public.customers SET merged_into_customer_id = $2 WHERE id = $1', [waiting.person, outsider])
    await expect(decide(waiting.caseId, 'link_customer', { selected: waiting.person })).rejects.toThrow('selected_customer_merged')
    expect(await row('customer_match_review_cases', waiting.caseId)).toMatchObject({ status: 'open' })
    expect(await row('website_customer_applications', waiting.applicationId)).toMatchObject({ status: 'manual_review', customer_id: null })
  })

  it('refuses a customer whose stored second number differs from the application', async () => {
    const waiting = await waitingApplication()
    await db.query('UPDATE public.customers SET org_number = $2 WHERE id = $1', [waiting.person, syntheticOrgNumber(900)])
    await expect(decide(waiting.caseId, 'link_customer', { selected: waiting.person })).rejects.toThrow('selected_customer_legal_identity_mismatch')
    expect(await row('customer_match_review_cases', waiting.caseId)).toMatchObject({ status: 'open' })
  })
})

describe('creating a new customer', () => {
  it('is refused while the numbers are registered and works after the existing customers are corrected', async () => {
    const waiting = await waitingApplication()
    await expect(decide(waiting.caseId, 'create_separate')).rejects.toThrow('customer_legal_identity_already_registered')
    expect(await row('customer_match_review_cases', waiting.caseId)).toMatchObject({ status: 'open' })

    await db.query('UPDATE public.customers SET personal_number = NULL, org_number = NULL WHERE id = ANY($1::uuid[])', [[waiting.person, waiting.business]])
    const result = await decide(waiting.caseId, 'create_separate')

    expect(result).toMatchObject({ created_new_customer: true, case_status: 'resolved' })
    expect([waiting.person, waiting.business]).not.toContain(result.customer_id)
    expect(await row('customers', result.customer_id)).toMatchObject({ company_id: COMPANY, email: expect.stringContaining('webb-') })
  })
})

describe('rejecting', () => {
  it('closes the case and the application without creating anything, and can be repeated', async () => {
    const waiting = await waitingApplication()
    const before = await totals()

    expect(await decide(waiting.caseId, 'reject')).toMatchObject({ case_status: 'rejected', website_application_status: 'rejected', customer_id: null, replayed: false })
    expect(await decide(waiting.caseId, 'reject')).toMatchObject({ case_status: 'rejected', replayed: true })
    await expect(decide(waiting.caseId, 'link_customer', { selected: waiting.person })).rejects.toThrow('customer_match_review_case_already_decided')
    expect(await totals()).toEqual(before)
    expect(await row('website_customer_applications', waiting.applicationId)).toMatchObject({ status: 'rejected', reviewed_by: ACTOR, customer_id: null })
  })
})

describe('when the decision cannot be carried out', () => {
  it('changes nothing if the offer has been withdrawn, and the case can still be rejected', async () => {
    const waiting = await waitingApplication(OTHER_COMPANY)
    await db.query(`UPDATE public.canonical_public_contract_offers_v SET publication_status = 'unpublished' WHERE company_id = $1`, [OTHER_COMPANY])

    await expect(decide(waiting.caseId, 'link_customer', { selected: waiting.person, company: OTHER_COMPANY })).rejects.toThrow('website_quote_offer_no_longer_available')
    expect(await row('customer_match_review_cases', waiting.caseId)).toMatchObject({ status: 'open', resolved_by: null })
    expect(await row('website_customer_applications', waiting.applicationId)).toMatchObject({ status: 'manual_review', customer_id: null })
    expect(await decide(waiting.caseId, 'reject', { company: OTHER_COMPANY })).toMatchObject({ case_status: 'rejected' })
    await db.query(`UPDATE public.canonical_public_contract_offers_v SET publication_status = 'published' WHERE company_id = $1`, [OTHER_COMPANY])
  })
})

describe('company, reason and access', () => {
  it('does not find another company\'s case', async () => {
    const waiting = await waitingApplication()
    for (const decision of ['link_customer', 'create_separate', 'reject']) {
      await expect(decide(waiting.caseId, decision, { company: OTHER_COMPANY, selected: decision === 'link_customer' ? waiting.person : null })).rejects.toThrow('customer_match_review_case_not_found')
    }
    expect(await row('customer_match_review_cases', waiting.caseId)).toMatchObject({ status: 'open' })
  })

  it('requires an operator, a reason and a known decision', async () => {
    const waiting = await waitingApplication()
    await expect(decide(waiting.caseId, 'reject', { actor: null })).rejects.toThrow('actor_user_id_required')
    await expect(decide(waiting.caseId, 'reject', { reason: '  ' })).rejects.toThrow('match_review_reason_required')
    await expect(decide(waiting.caseId, 'merge')).rejects.toThrow('unsupported_match_review_decision')
  })

  it('is executable by the service role only', async () => {
    const signature = 'public.gridex_decide_website_customer_match_review_case_v1(uuid,uuid,text,uuid,uuid,text,boolean)'
    expect(await one(`SELECT has_function_privilege('service_role', $1, 'EXECUTE') service, has_function_privilege('authenticated', $1, 'EXECUTE') signed_in, has_function_privilege('anon', $1, 'EXECUTE') anonymous`, [signature]))
      .toEqual({ service: true, signed_in: false, anonymous: false })
  })
})
