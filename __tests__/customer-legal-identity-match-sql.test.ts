// Samlad åtgärdsplan 2026-12-19: plan 4.3 punkt 4.2 (matching on
// customers.legal_identity_key in the onboarding RPC, 20261222451000) and
// avsnitt 13 delspår 4 (company-bound review case resolver, 20261222450000).
// The real public intake and the real onboarding/decision SQL run in PGlite.
// Two companies; synthetic identities, no personal data.
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMatchReviewDatabase, createServiceClient, syntheticFacilityId, syntheticOfferView, syntheticPersonnummer } from './helpers/customerMatchReviewDatabase'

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
vi.mock('@/lib/customers/matchingService', () => ({
  matchCustomerIdentity: async () => ({ customer: null, auditMetadata: { matcher: 'test' } }),
}))

import { createExternalContractIntake } from '@/lib/external-contracts/intake'

const RESOLVER_MIGRATION = '20261222450000_customer_match_review_company_bound_resolver.sql'
const CORE_MIGRATION = '20261222451000_onboarding_core_legal_identity_match.sql'
const COMPANY = '00000000-0000-4000-8000-0000000045a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000045b0'
const ACTOR = '00000000-0000-4000-8000-0000000045d1'
const OFFER_ID = '00000000-0000-4000-8000-0000000045e1'
// The same person in the two formats: 12 digits with century, and 10 digits.
const PERSON_12 = syntheticPersonnummer('19750505', '123')
const PERSON_10 = PERSON_12.slice(2)
const OLD_RESOLVER = 'public.gridex_resolve_customer_match_review_case(uuid,text,uuid,uuid,text)'
const NEW_RESOLVER = 'public.gridex_resolve_customer_match_review_case_v2(uuid,uuid,text,uuid,uuid,text)'

let db: PGlite
let sequence = 0

const one = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows[0]
const count = async (sql: string, params: unknown[] = []) => Number((await one(sql, params)).n)

async function insertCustomer(company: string, fields: { personal_number?: string; org_number?: string; customer_type?: string }): Promise<string> {
  sequence += 1
  const row = await one(`INSERT INTO public.customers(company_id, status, customer_type, full_name, personal_number, org_number, customer_number)
    VALUES ($1, 'active', $2, 'Syntetisk Kund', $3, $4, $5) RETURNING id`,
  [company, fields.customer_type ?? 'private', fields.personal_number ?? null, fields.org_number ?? null, `L-${sequence}`])
  return String(row.id)
}

async function submit(overrides: Row = {}) {
  sequence += 1
  return createExternalContractIntake({
    companySlug: 'legal-a', offerReference: 'OFFER-1', customerType: 'private',
    firstName: 'Formulär', lastName: 'Person', companyName: null, email: `legal-${sequence}@example.invalid`, phone: null,
    personalNumber: PERSON_12, orgNumber: null, facilityId: syntheticFacilityId(500 + sequence), meterPointId: null,
    street: 'Formulärgatan 1', postalCode: '11111', city: 'Stad', moveInDate: null, priceAreaCode: 'SE3', startType: null, requestedStartDate: null,
    ...overrides,
  })
}

async function decide(input: { company?: string; caseId: string; decision: string; customer?: string | null }) {
  return (await one(`SELECT public.gridex_decide_customer_match_review_case_v1($1, $2, $3, $4, $5, $6, $7) AS result`, [
    input.company ?? COMPANY, input.caseId, input.decision, input.customer ?? null, ACTOR, 'Kontrollerad mot legitimation.', input.decision === 'link_customer',
  ])).result as Row
}

beforeAll(async () => {
  db = await createMatchReviewDatabase({ laterMigrations: [RESOLVER_MIGRATION, CORE_MIGRATION] })
  harness.client = createServiceClient(db, syntheticOfferView(OFFER_ID)).client
  await db.query(`INSERT INTO public.companies(id, name, slug, status, production_status, live_approved_at)
    VALUES ($1, 'Legal A', 'legal-a', 'active', 'live', now()), ($2, 'Legal B', 'legal-b', 'active', 'live', now())`, [COMPANY, OTHER_COMPANY])
}, 60000)

afterAll(async () => { await db?.close() })

describe('the onboarding RPC matches on the legal identity key (4.2)', () => {
  it('the two test formats are the same legal identity', async () => {
    expect(await one(`SELECT public.gridex_swedish_legal_identity_v1(NULL, $1, '2026-12-19') a, public.gridex_swedish_legal_identity_v1(NULL, $2, '2026-12-19') b`, [PERSON_10, PERSON_12]))
      .toEqual({ a: PERSON_12.replace('-', ''), b: PERSON_12.replace('-', '') })
  })

  it('finds a customer stored with 10 digits when the form gives 12 digits, and opens a review case instead of a database error', async () => {
    const stored = await insertCustomer(COMPANY, { personal_number: PERSON_10 })
    const customersBefore = await count('SELECT count(*) n FROM public.customers WHERE company_id = $1', [COMPANY])

    const intake = await submit({ personalNumber: PERSON_12 })

    expect(intake).toMatchObject({ status: 'needs_review', customerId: null })
    expect(await one('SELECT candidate_customer_ids, status FROM public.customer_match_review_cases WHERE id = $1', [intake.caseId]))
      .toEqual({ candidate_customer_ids: [stored], status: 'open' })
    expect(await count('SELECT count(*) n FROM public.customers WHERE company_id = $1', [COMPANY])).toBe(customersBefore)
  })

  it('links the verified case to the customer stored in the other format and leaves the customer unchanged', async () => {
    const intake = await submit({ personalNumber: PERSON_12 })
    const candidate = String((await one('SELECT candidate_customer_ids[1] id FROM public.customer_match_review_cases WHERE id = $1', [intake.caseId])).id)
    const before = (await one('SELECT to_jsonb(c) row FROM public.customers c WHERE id = $1', [candidate])).row

    const result = await decide({ caseId: String(intake.caseId), decision: 'link_customer', customer: candidate })

    expect(result).toMatchObject({ ok: true, case_status: 'resolved', customer_id: candidate, created_new_customer: false })
    expect((await one('SELECT to_jsonb(c) row FROM public.customers c WHERE id = $1', [candidate])).row).toEqual(before)
  })

  it('refuses a separate customer for the same identity in another format; the case stays open', async () => {
    const intake = await submit({ personalNumber: PERSON_12 })

    await expect(decide({ caseId: String(intake.caseId), decision: 'create_separate' }))
      .rejects.toMatchObject({ message: 'customer_legal_identity_already_registered' })
    expect(await one('SELECT status FROM public.customer_match_review_cases WHERE id = $1', [intake.caseId])).toEqual({ status: 'open' })
  })

  it('links a staff registration (link_unique) to the customer instead of creating a second one', async () => {
    const stored = await insertCustomer(COMPANY, { personal_number: '197001011236' })
    const command = {
      company_id: COMPANY, channel: 'admin', idempotency_key: 'admin:legal-identity-link', matching_policy: 'link_unique',
      customer: { customer_type: 'private', status: 'draft', full_name: 'Admin Person', personal_number: '700101-1236' },
    }
    const result = (await one('SELECT public.canonical_onboard_customer_graph($1::jsonb) result', [JSON.stringify(command)])).result as Row

    expect(result).toMatchObject({ ok: true, customer_id: stored, created_new_customer: false })
    expect(await count('SELECT count(*) n FROM public.customers WHERE company_id = $1 AND legal_identity_key = $2', [COMPANY, '197001011236'])).toBe(1)
  })

  it('accepts a selected customer whose identity is stored in another format', async () => {
    const stored = await insertCustomer(COMPANY, { personal_number: '19650303-3337' })
    const command = {
      company_id: COMPANY, channel: 'admin', idempotency_key: 'admin:legal-identity-selected', matching_policy: 'link_selected',
      existing_customer_id: stored,
      customer: { customer_type: 'private', status: 'draft', full_name: 'Admin Person', personal_number: '6503033337' },
    }
    const result = (await one('SELECT public.canonical_onboard_customer_graph($1::jsonb) result', [JSON.stringify(command)])).result as Row
    expect(result).toMatchObject({ ok: true, customer_id: stored })
  })

  it('still refuses a selected customer with a different identity', async () => {
    const stored = await insertCustomer(COMPANY, { personal_number: '19650404-4440' })
    const command = {
      company_id: COMPANY, channel: 'admin', idempotency_key: 'admin:legal-identity-other', matching_policy: 'link_selected',
      existing_customer_id: stored,
      customer: { customer_type: 'private', status: 'draft', full_name: 'Admin Person', personal_number: PERSON_12 },
    }
    await expect(db.query('SELECT public.canonical_onboard_customer_graph($1::jsonb)', [JSON.stringify(command)]))
      .rejects.toMatchObject({ message: 'selected_customer_legal_identity_mismatch' })
  })

  it('finds an organisation stored without the 16 prefix', async () => {
    const stored = await insertCustomer(COMPANY, { customer_type: 'business', org_number: '556677-8899' })
    const command = {
      company_id: COMPANY, channel: 'admin', idempotency_key: 'admin:legal-identity-org', matching_policy: 'create_only',
      customer: { customer_type: 'business', status: 'draft', company_name: 'Bolaget AB', org_number: '16556677-8899' },
    }
    const result = (await one('SELECT public.canonical_onboard_customer_graph($1::jsonb) result', [JSON.stringify(command)])).result as Row
    expect(result).toMatchObject({ ok: false, code: 'ambiguous_customer_match', candidate_customer_ids: [stored] })
  })

  it('never matches the same identity in another company', async () => {
    await insertCustomer(OTHER_COMPANY, { personal_number: '195505055552' })
    const command = {
      company_id: COMPANY, channel: 'admin', idempotency_key: 'admin:legal-identity-tenant', matching_policy: 'create_only',
      customer: { customer_type: 'private', status: 'draft', full_name: 'Admin Person', personal_number: '550505-5552' },
    }
    const result = (await one('SELECT public.canonical_onboard_customer_graph($1::jsonb) result', [JSON.stringify(command)])).result as Row
    expect(result).toMatchObject({ ok: true, created_new_customer: true })
    expect(await one('SELECT company_id FROM public.customers WHERE id = $1', [result.customer_id])).toEqual({ company_id: COMPANY })
  })
})

describe('company-bound review case resolver (delspår 4)', () => {
  async function openCase(personalNumber: string): Promise<string> {
    await insertCustomer(COMPANY, { personal_number: personalNumber })
    const intake = await submit({ personalNumber })
    return String(intake.caseId)
  }

  it('another company cannot resolve the case and it stays open', async () => {
    const caseId = await openCase(syntheticPersonnummer('19800808', '888'))
    await expect(db.query(`SELECT public.gridex_resolve_customer_match_review_case_v2($1, $2, 'create_separate', NULL, $3, 'x')`, [OTHER_COMPANY, caseId, ACTOR]))
      .rejects.toMatchObject({ message: 'customer_match_review_case_not_found' })
    expect(await one('SELECT status FROM public.customer_match_review_cases WHERE id = $1', [caseId])).toEqual({ status: 'open' })
    expect(await count("SELECT count(*) n FROM public.audit_logs WHERE entity_id = $1", [caseId])).toBe(0)
  })

  it('the own company resolves it with the audit entry in that company', async () => {
    const caseId = await openCase(syntheticPersonnummer('19810909', '989'))
    const candidate = String((await one('SELECT candidate_customer_ids[1] id FROM public.customer_match_review_cases WHERE id = $1', [caseId])).id)
    const result = (await one(`SELECT public.gridex_resolve_customer_match_review_case_v2($1, $2, 'link_customer', $3, $4, 'Kontrollerad') r`, [COMPANY, caseId, candidate, ACTOR])).r as Row
    expect(result).toMatchObject({ ok: true, company_id: COMPANY, resolution_type: 'link_customer', resolved_customer_id: candidate })
    expect(await one("SELECT company_id, action FROM public.audit_logs WHERE entity_id = $1", [caseId]))
      .toEqual({ company_id: COMPANY, action: 'customer_match_review_case.resolved' })
  })

  it('only the company-bound resolver is executable by the application role', async () => {
    const privileges = await one(`SELECT has_function_privilege('service_role', $1, 'EXECUTE') old_service,
      has_function_privilege('service_role', $2, 'EXECUTE') new_service,
      has_function_privilege('authenticated', $2, 'EXECUTE') new_authenticated,
      has_function_privilege('anon', $2, 'EXECUTE') new_anon`, [OLD_RESOLVER, NEW_RESOLVER])
    expect(privileges).toEqual({ old_service: false, new_service: true, new_authenticated: false, new_anon: false })
  })

  it('the operator decision goes through the company-bound resolver', async () => {
    const body = String((await one(`SELECT prosrc FROM pg_proc WHERE oid = 'public.gridex_decide_customer_match_review_case_v1(uuid,uuid,text,uuid,uuid,text,boolean)'::regprocedure`)).prosrc)
    expect(body).toContain('gridex_resolve_customer_match_review_case_v2(\n        p_company_id,')
    expect(body).not.toMatch(/gridex_resolve_customer_match_review_case\(/)
  })
})

describe('fail closed on an unexpected predecessor', () => {
  it('refuses to apply either migration twice and leaves the functions unchanged', async () => {
    const hashes = async () => one(`SELECT
      (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = 'public.gridex_onboard_customer_graph_core(jsonb)'::regprocedure) core,
      (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = 'public.gridex_decide_customer_match_review_case_v1(uuid,uuid,text,uuid,uuid,text,boolean)'::regprocedure) decide`)
    const before = await hashes()
    expect(before.core).toBe('75bbd130fb6e165fa1abbfcaafec7d05de24ceb7cd05a35934fa70ca0c693c8b')
    const read = (file: string) => fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', file), 'utf8')

    await expect(db.exec(read(CORE_MIGRATION))).rejects.toMatchObject({ message: 'onboarding_core_exact_predecessor_required' })
    await db.exec('ROLLBACK')
    await expect(db.exec(read(RESOLVER_MIGRATION))).rejects.toMatchObject({ message: 'customer_match_review_decision_exact_predecessor_required' })
    await db.exec('ROLLBACK')
    expect(await hashes()).toEqual(before)
  })
})
