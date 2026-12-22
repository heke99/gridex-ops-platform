// Operator decision on a customer match review case (20261222120000). The review
// case is produced by the real public intake (lib/external-contracts/intake.ts,
// matching_policy create_only) running the real onboarding SQL in PGlite; the
// decision is the real SQL function. Synthetic ids, no personal data.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMatchReviewDatabase, createServiceClient, syntheticFacilityId, syntheticOfferView, syntheticPersonnummer as personnummer } from './helpers/customerMatchReviewDatabase'

type Row = Record<string, unknown>

const harness = vi.hoisted(() => ({ client: null as null | { from: (table: string) => unknown; rpc: (name: string, args?: Record<string, unknown>) => Promise<unknown> } }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/external-contracts/publicFormRateLimit', () => ({ assertExternalContractRateLimit: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => harness.client!.from(table),
    rpc: (name: string, args?: Record<string, unknown>) => harness.client!.rpc(name, args),
  },
}))
// The preflight matcher only adds audit metadata; the onboarding SQL decides.
vi.mock('@/lib/customers/matchingService', () => ({
  matchCustomerIdentity: async () => ({ customer: null, auditMetadata: { matcher: 'test' } }),
}))

import { AMBIGUOUS_MATCH_ISSUE_SINGLE, createExternalContractIntake } from '@/lib/external-contracts/intake'

const COMPANY = '00000000-0000-4000-8000-0000000004a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000004b0'
const EXISTING = '00000000-0000-4000-8000-0000000004c1'
const NEIGHBOUR = '00000000-0000-4000-8000-0000000004c2'
const FOREIGN = '00000000-0000-4000-8000-0000000004c3'
const ACTOR = '00000000-0000-4000-8000-0000000004d1'
const OFFER_ID = '00000000-0000-4000-8000-0000000004e1'
const PERSONAL_NUMBER = '19121212-1212'
const SIGNATURE = 'public.gridex_decide_customer_match_review_case_v1(uuid,uuid,text,uuid,uuid,text,boolean)'

let db: PGlite
let sequence = 0

/** A fresh facility id per call, so tests never share a facility. */
function facilityId(): string {
  sequence += 1
  return syntheticFacilityId(sequence)
}

async function insertCustomer(personalNumber: string): Promise<string> {
  sequence += 1
  const inserted = await db.query<{ id: string }>(`INSERT INTO public.customers(company_id, status, customer_type, full_name, personal_number, customer_number)
    VALUES ($1, 'active', 'private', 'Syntetisk Kund', $2, $3) RETURNING id`, [COMPANY, personalNumber, `C-${100 + sequence}`])
  return inserted.rows[0].id
}

async function submit(overrides: Row = {}) {
  sequence += 1
  return createExternalContractIntake({
    companySlug: 'synthetic-a', offerReference: 'OFFER-1', customerType: 'private',
    firstName: 'Formulär', lastName: 'Person', companyName: null, email: `formular-${sequence}@example.invalid`, phone: null,
    personalNumber: PERSONAL_NUMBER, orgNumber: null, facilityId: facilityId(), meterPointId: null,
    street: 'Formulärgatan 1', postalCode: '11111', city: 'Stad', moveInDate: null, priceAreaCode: 'SE3', startType: null, requestedStartDate: null,
    ...overrides,
  })
}

async function decide(input: { company?: string; caseId: string; decision: string; customer?: string | null; reason?: string; verified?: boolean }) {
  const result = await db.query<{ result: Row }>(`SELECT public.gridex_decide_customer_match_review_case_v1($1, $2, $3, $4, $5, $6, $7) AS result`, [
    input.company ?? COMPANY, input.caseId, input.decision, input.customer ?? null, ACTOR,
    input.reason ?? 'Kunden ringde och bekräftade sina uppgifter.', input.verified ?? false,
  ])
  return result.rows[0].result
}

const one = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows[0]
const reviewCase = (id: string) => one('SELECT status, resolution_type, resolved_customer_id, resolved_by, resolution_note FROM public.customer_match_review_cases WHERE id = $1', [id])
const intakeRow = (id: string) => one('SELECT * FROM public.external_contract_intakes WHERE id = $1', [id])
const customerRow = async (id: string) => (await one('SELECT to_jsonb(c) row FROM public.customers c WHERE id = $1', [id])).row
const counts = () => one(`SELECT
  (SELECT count(*) FROM public.customers)::int customers,
  (SELECT count(*) FROM public.customer_sites)::int sites,
  (SELECT count(*) FROM public.customer_contacts)::int contacts,
  (SELECT count(*) FROM public.customer_onboarding_applications)::int applications,
  (SELECT count(*) FROM public.customer_operation_tasks)::int tasks,
  (SELECT count(*) FROM public.customer_info_requests)::int info_requests,
  (SELECT count(*) FROM public.audit_logs)::int audit`)

beforeAll(async () => {
  db = await createMatchReviewDatabase()
  harness.client = createServiceClient(db, syntheticOfferView(OFFER_ID)).client
  await db.query(`INSERT INTO public.companies(id, name, slug, status, production_status, live_approved_at)
    VALUES ($1, 'Synthetic A', 'synthetic-a', 'active', 'live', now()), ($2, 'Synthetic B', 'synthetic-b', 'active', 'live', now())`, [COMPANY, OTHER_COMPANY])
  await db.query(`INSERT INTO public.customers(id, company_id, status, customer_type, full_name, email, personal_number, customer_number) VALUES
    ($1, $3, 'active', 'private', 'Befintlig Kund', 'befintlig@example.invalid', '191212121212', 'C-001'),
    ($2, $3, 'active', 'private', 'Granne Kund', 'granne@example.invalid', '197001011236', 'C-002'),
    ($4, $5, 'active', 'private', 'Annat Bolag', 'annat@example.invalid', '191212121212', 'C-900')`, [EXISTING, NEIGHBOUR, COMPANY, FOREIGN, OTHER_COMPANY])
}, 60000)

afterAll(async () => { await db?.close() })

describe('the public intake opens a review case and nothing is linked', () => {
  it('a matching personnummer leaves the intake waiting with a review case', async () => {
    const before = await counts()
    const intake = await submit()

    expect(intake).toMatchObject({ status: 'needs_review', customerId: null })
    expect(await reviewCase(String(intake.caseId))).toMatchObject({ status: 'open' })
    expect(await intakeRow(intake.intakeId)).toMatchObject({ status: 'needs_review', created_customer_id: null, created_case_id: intake.caseId })
    expect(await counts()).toEqual(before)
  })
})

describe('link to the verified existing customer', () => {
  it('attaches the application to the chosen customer, writes the audit entry and leaves the customer row unchanged', async () => {
    const intake = await submit()
    const caseId = String(intake.caseId)
    const customerBefore = await customerRow(EXISTING)
    const before = await counts()

    const result = await decide({ caseId, decision: 'link_customer', customer: EXISTING, verified: true })

    expect(result).toMatchObject({
      ok: true, case_id: caseId, decision: 'link_customer', case_status: 'resolved', replayed: false,
      intake_id: intake.intakeId, intake_status: 'needs_review', customer_id: EXISTING, created_new_customer: false,
    })
    expect(await reviewCase(caseId)).toEqual({
      status: 'resolved', resolution_type: 'link_customer', resolved_customer_id: EXISTING, resolved_by: ACTOR,
      resolution_note: 'Kunden ringde och bekräftade sina uppgifter.',
    })
    const operation = await one('SELECT status FROM public.customer_onboarding_operations WHERE id = $1', [result.operation_id])
    expect(operation.status).toBe('completed')
    const intakeAfter = await intakeRow(intake.intakeId)
    expect(intakeAfter).toMatchObject({ status: 'needs_review', created_customer_id: EXISTING, created_case_id: result.task_id })
    expect(intakeAfter.issues).not.toContain(AMBIGUOUS_MATCH_ISSUE_SINGLE)
    expect(await one('SELECT customer_id, source_record_id FROM public.customer_onboarding_applications WHERE id = $1', [result.application_id]))
      .toEqual({ customer_id: EXISTING, source_record_id: intake.intakeId })
    expect(await one('SELECT customer_id, task_type FROM public.customer_operation_tasks WHERE id = $1', [result.task_id]))
      .toEqual({ customer_id: EXISTING, task_type: 'external_contract_intake_review' })
    expect(await customerRow(EXISTING)).toEqual(customerBefore)
    expect(await counts()).toMatchObject({ customers: before.customers, applications: Number(before.applications) + 1 })
    expect((await db.query<Row>(`SELECT company_id, actor_user_id, action, new_values, metadata FROM public.audit_logs
      WHERE entity_type = 'customer_match_review_case' AND entity_id = $1`, [caseId])).rows).toEqual([{
      company_id: COMPANY, actor_user_id: ACTOR, action: 'customer_match_review_case.resolved',
      new_values: { status: 'resolved', resolution_type: 'link_customer', resolved_customer_id: EXISTING },
      metadata: expect.objectContaining({ resolution_note: 'Kunden ringde och bekräftade sina uppgifter.' }),
    }])
  })

  it('a second identical decision returns the stored outcome and changes nothing', async () => {
    const intake = await submit()
    const caseId = String(intake.caseId)
    const first = await decide({ caseId, decision: 'link_customer', customer: EXISTING, verified: true })
    const before = await counts()
    const intakeBefore = await intakeRow(intake.intakeId)

    const second = await decide({ caseId, decision: 'link_customer', customer: EXISTING, verified: true })

    expect(second).toEqual({ ...first, replayed: true })
    expect(await counts()).toEqual(before)
    expect(await intakeRow(intake.intakeId)).toEqual(intakeBefore)
  })

  it('refuses a different decision on a decided case', async () => {
    const intake = await submit()
    const caseId = String(intake.caseId)
    await decide({ caseId, decision: 'link_customer', customer: EXISTING, verified: true })
    const before = await counts()

    await expect(decide({ caseId, decision: 'reject' })).rejects.toMatchObject({ message: 'customer_match_review_case_already_decided' })
    await expect(decide({ caseId, decision: 'create_separate' })).rejects.toMatchObject({ message: 'customer_match_review_case_already_decided' })
    expect(await counts()).toEqual(before)
    expect(await reviewCase(caseId)).toMatchObject({ status: 'resolved', resolution_type: 'link_customer' })
  })

  it('requires the identity confirmation and a reason', async () => {
    const intake = await submit()
    const caseId = String(intake.caseId)

    await expect(decide({ caseId, decision: 'link_customer', customer: EXISTING, verified: false }))
      .rejects.toMatchObject({ message: 'match_review_identity_verification_required' })
    await expect(decide({ caseId, decision: 'link_customer', customer: EXISTING, verified: true, reason: '  ' }))
      .rejects.toMatchObject({ message: 'match_review_reason_required' })
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open' })
  })

  it('refuses a customer that is not a candidate of the case, also one of another company', async () => {
    const intake = await submit()
    const caseId = String(intake.caseId)

    for (const customer of [NEIGHBOUR, FOREIGN]) {
      await expect(decide({ caseId, decision: 'link_customer', customer, verified: true }))
        .rejects.toMatchObject({ message: 'selected_customer_not_in_tenant_candidate_set' })
    }
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open' })
    expect(await intakeRow(intake.intakeId)).toMatchObject({ status: 'needs_review', created_customer_id: null })
  })
})

describe('tenant isolation', () => {
  it('another company cannot see or decide the case, and nothing changes', async () => {
    const intake = await submit()
    const caseId = String(intake.caseId)
    const before = await counts()

    for (const decision of ['link_customer', 'create_separate', 'reject']) {
      await expect(decide({ company: OTHER_COMPANY, caseId, decision, customer: decision === 'link_customer' ? EXISTING : null, verified: true }))
        .rejects.toMatchObject({ message: 'customer_match_review_case_not_found' })
    }
    expect(await counts()).toEqual(before)
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open' })
  })

  it('only the service role may run the decision', async () => {
    const privileges = await one(`SELECT has_function_privilege('anon', $1, 'EXECUTE') anon,
      has_function_privilege('authenticated', $1, 'EXECUTE') authenticated,
      has_function_privilege('service_role', $1, 'EXECUTE') service_role`, [SIGNATURE])
    expect(privileges).toEqual({ anon: false, authenticated: false, service_role: true })
  })
})

describe('create a separate customer', () => {
  it('is refused while the personnummer belongs to a customer; the case stays open and nothing is written', async () => {
    const intake = await submit()
    const caseId = String(intake.caseId)
    const before = await counts()

    await expect(decide({ caseId, decision: 'create_separate' })).rejects.toMatchObject({ message: 'customer_legal_identity_already_registered' })
    expect(await counts()).toEqual(before)
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open', resolution_type: null })
  })

  it('creates a new customer once the matched customer turns out to hold the wrong identity', async () => {
    const wrongful = await insertCustomer(personnummer('19800101', '001'))
    const intake = await submit({ personalNumber: personnummer('19800101', '001') })
    const caseId = String(intake.caseId)
    expect(await one('SELECT candidate_customer_ids FROM public.customer_match_review_cases WHERE id = $1', [caseId]))
      .toEqual({ candidate_customer_ids: [wrongful] })
    // The operator corrects the wrongly registered personnummer on the matched customer.
    await db.query('UPDATE public.customers SET personal_number = $2 WHERE id = $1', [wrongful, personnummer('19800101', '002')])
    const before = await counts()

    const result = await decide({ caseId, decision: 'create_separate' })

    expect(result).toMatchObject({ ok: true, decision: 'create_separate', case_status: 'resolved', created_new_customer: true })
    expect(result.customer_id).not.toBe(wrongful)
    expect(await one('SELECT company_id, normalized_personal_number = public.gridex_normalize_personal_number($2) same_identity FROM public.customers WHERE id = $1',
      [result.customer_id, personnummer('19800101', '001')])).toEqual({ company_id: COMPANY, same_identity: true })
    expect(await counts()).toMatchObject({ customers: Number(before.customers) + 1 })
    expect(await intakeRow(intake.intakeId)).toMatchObject({ status: 'needs_review', created_customer_id: result.customer_id })
    expect(await reviewCase(caseId)).toMatchObject({ status: 'resolved', resolution_type: 'create_separate', resolved_customer_id: null })
  })

  it('a failing re-run rolls the whole decision back', async () => {
    // The identity becomes free, but the submitted facility belongs to another customer.
    const facility = facilityId()
    await db.query("INSERT INTO public.customer_sites(company_id, customer_id, facility_id, status) VALUES ($1, $2, $3, 'active')", [COMPANY, NEIGHBOUR, facility])
    const matched = await insertCustomer(personnummer('19750505', '003'))
    const intake = await submit({ personalNumber: personnummer('19750505', '003'), facilityId: facility })
    const caseId = String(intake.caseId)
    await db.query('UPDATE public.customers SET personal_number = NULL WHERE id = $1', [matched])
    const before = await counts()
    const intakeBefore = await intakeRow(intake.intakeId)

    await expect(decide({ caseId, decision: 'create_separate' })).rejects.toMatchObject({ message: 'facility_id_owned_by_another_customer' })
    expect(await counts()).toEqual(before)
    expect(await reviewCase(caseId)).toMatchObject({ status: 'open', resolution_type: null, resolved_by: null })
    expect(await intakeRow(intake.intakeId)).toEqual(intakeBefore)
  })
})

describe('reject', () => {
  it('cancels the intake, creates nothing, and a later re-run of the onboarding still creates nothing', async () => {
    const intake = await submit()
    const caseId = String(intake.caseId)
    const before = await counts()

    const result = await decide({ caseId, decision: 'reject', reason: 'Uppgifterna kunde inte bekräftas.' })

    expect(result).toMatchObject({ ok: true, decision: 'reject', case_status: 'rejected', replayed: false, intake_status: 'cancelled', customer_id: null })
    expect(await reviewCase(caseId)).toEqual({ status: 'rejected', resolution_type: null, resolved_customer_id: null, resolved_by: ACTOR, resolution_note: 'Uppgifterna kunde inte bekräftas.' })
    const intakeAfter = await intakeRow(intake.intakeId)
    expect(intakeAfter).toMatchObject({ status: 'cancelled', created_customer_id: null })
    expect(intakeAfter.issues).toContain('Ansökan avvisades vid kontroll av kunduppgifterna.')
    expect(intakeAfter.issues).not.toContain(AMBIGUOUS_MATCH_ISSUE_SINGLE)
    expect(await counts()).toEqual(before)

    const operation = await one('SELECT command_snapshot FROM public.customer_onboarding_operations WHERE id = $1', [result.operation_id])
    const rerun = (await one('SELECT public.canonical_onboard_customer_graph($1::jsonb) result', [JSON.stringify(operation.command_snapshot)])).result as Row
    expect(rerun).toMatchObject({ ok: false, code: 'ambiguous_customer_match' })
    expect(await counts()).toEqual(before)

    expect(await decide({ caseId, decision: 'reject', reason: 'Uppgifterna kunde inte bekräftas.' })).toEqual({ ...result, replayed: true })
  })
})

describe('other onboarding channels', () => {
  it('a review case that did not come from the public intake is not decided here', async () => {
    const command = {
      company_id: COMPANY, channel: 'admin', idempotency_key: 'admin:synthetic-review', matching_policy: 'create_only',
      customer: { customer_type: 'private', status: 'draft', full_name: 'Admin Person', personal_number: PERSONAL_NUMBER },
    }
    const opened = (await one('SELECT public.canonical_onboard_customer_graph($1::jsonb) result', [JSON.stringify(command)])).result as Row
    const caseRow = await one('SELECT id FROM public.customer_match_review_cases WHERE onboarding_operation_id = $1', [opened.operation_id])

    await expect(decide({ caseId: String(caseRow.id), decision: 'reject' })).rejects.toMatchObject({ message: 'customer_match_review_source_not_supported' })
    expect(await reviewCase(String(caseRow.id))).toMatchObject({ status: 'open' })
  })
})
