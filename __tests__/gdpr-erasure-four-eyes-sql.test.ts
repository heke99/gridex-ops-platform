// finding: GDPR-ERASE-02 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Fyraögonsprincip för radering och oåterkallelig anonymisering: förste
// handläggaren föreslår exakt omfattning (kategorier, objekt och vad som
// bevaras), en annan behörig person i samma bolag granskar och godkänner,
// och förslagsställaren verkställer det godkända beslutet. Ändras omfattningen
// efter godkännandet (planhash) krävs nytt godkännande. Självgodkännande
// stoppas i databasen, inte bara i gränssnittet.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ANONYMIZE_FIX, ERASURE_CASES, ERASURE_FORWARDS, ERASURE_FOUR_EYES, ERASURE_PERMISSION, asServiceRole, createGdprDatabase,
} from './helpers/gdprErasureDatabase'

const id = (n: number) => `31000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2)
const proposer = id(3), reviewer = id(4), outsider = id(5), noGrant = id(6)
const inactive = id(10), old = id(11)

type Scope = { categories: Array<{ key: string; action: string }>; objects: Record<string, Record<string, string[]>>; preserved: string[] }
type Proposal = { caseId: string; status: string; planHash: string; scope: Scope }

let db: PGlite

async function run<T>(sql: string, params: unknown[] = []) {
  await db.exec('savepoint step')
  try {
    const result = await db.query<T>(sql, params)
    await db.exec('release savepoint step')
    return result
  } catch (error) {
    await db.exec('rollback to savepoint step; release savepoint step')
    throw error
  }
}

async function call<T = Record<string, unknown>>(fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, index) => `$${index + 1}`).join(', ')
  const { rows } = await run<{ result: T }>(`select public.${fn}(${params}) as result`, args)
  return rows[0].result
}

async function seedCustomer(database: PGlite, customer: string, number: string, archivedAt: string) {
  await database.query(`insert into public.customers(id, company_id, customer_number, name, full_name, first_name, last_name, customer_type,
      personal_number, email, phone, billing_street, status, archived_at, created_at)
    values($1, $2, $3, 'Eva Ek', 'Eva Ek', 'Eva', 'Ek', 'private', '19800101-1234', 'eva@example.test', '0707654321', 'Vägen 2',
      'moved', $4::timestamptz, $4::timestamptz - interval '2 years')`, [customer, company, number, archivedAt])
  await database.query(`insert into public.customer_contacts(company_id, customer_id, type, name, email) values($1, $2, 'primary', 'Eva Ek', 'eva@example.test')`, [company, customer])
  await database.query(`insert into public.customer_portal_identities(company_id, customer_id, email, status) values($1, $2, 'eva@example.test', 'active')`, [company, customer])
  await database.query(`insert into public.customer_case_attachments(company_id, customer_id, customer_case_id, public_reference, file_name,
      byte_size, sha256, storage_path, visibility, uploaded_by_kind)
    values($1, $2, gen_random_uuid(), $3, 'id-kort.pdf', 10, repeat('a', 64), $4, 'internal', 'staff')`,
  [company, customer, `support_attachment_${customer.replaceAll('-', '')}`, `${company}/${customer}/id-kort.pdf`])
  await database.query(`insert into public.customer_invoices(company_id, customer_id, invoice_reference, invoice_number, status, amount_ex_vat, issued_at, paid_at, partner_invoice_reference)
    values($1, $2, $3, $4, 'paid', 100, $5::timestamptz, $5::timestamptz, $3)`, [company, customer, `INV-${number}`, `F-${number}`, archivedAt])
}

const lastYear = `${new Date().getUTCFullYear() - 1}-06-30`

async function register(customer: string, gridexRole: 'controller' | 'processor' = 'controller') {
  return call<{ caseId: string; caseReference: string }>('gridex_register_customer_erasure_case_v1', company, customer, proposer,
    { requestChannel: 'customer', gridexRole, receivedAt: '2026-11-30' })
}
const propose = (caseId: string, actor = proposer) =>
  call<Proposal>('gridex_propose_customer_erasure_v1', company, caseId, actor,
    { rationale: 'Kundens begäran enligt art. 17; omfattningen följer lagringsreglerna.' })
const approve = (caseId: string, planHash: string, actor = reviewer, companyId = company) =>
  call<{ status: string }>('gridex_approve_customer_erasure_v1', companyId, caseId, actor,
    { planHash, rationale: 'Granskat omfattning och bevarande; bokföring och avtal behålls.' })
const execute = (caseId: string, actor = proposer) =>
  call<{ status: string; categories: string[] }>('gridex_execute_customer_erasure_v1', company, caseId, actor)
const audit = async (caseId: string) =>
  (await db.query<{ action: string; actor_user_id: string; metadata: Record<string, unknown> }>(
    `select action, actor_user_id, metadata from public.audit_logs where entity_type = 'customer_erasure_case' and entity_id = $1
     order by created_at, action`, [caseId])).rows

async function grantAll(database: PGlite) {
  await database.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await database.query(`insert into public.test_actor_grants values
      ($1, $3, 'customers.erasure.execute'), ($2, $3, 'customers.erasure.execute'), ($4, $5, 'customers.erasure.execute')`,
  [proposer, reviewer, company, outsider, otherCompany])
}

beforeAll(async () => {
  db = await createGdprDatabase({ forwards: ERASURE_FORWARDS })
  await grantAll(db)
  await db.exec(asServiceRole)
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  await seedCustomer(db, inactive, 'FE-10', lastYear)
  await seedCustomer(db, old, 'FE-11', '2012-03-01')
})
afterEach(async () => { await db.exec('rollback') })

describe('GDPR-ERASE-02: förslag med exakt omfattning', () => {
  it('ett ensamt beslut att verkställa är inte längre möjligt', async () => {
    const created = await register(inactive)
    await expect(call('gridex_decide_customer_erasure_v1', company, created.caseId, proposer,
      { outcome: 'execute', rationale: 'Försök att besluta och verkställa ensam.' }))
      .rejects.toMatchObject({ code: '55000', message: 'customer_erasure_four_eyes_required' })
  })

  it('förslaget anger kategorier, berörda objekt och vad som bevaras, med planhash och utan personuppgifter', async () => {
    const created = await register(inactive)
    const proposal = await propose(created.caseId)
    expect(proposal.status).toBe('proposed')
    expect(proposal.planHash).toMatch(/^[0-9a-f]{64}$/)
    expect(Object.keys(proposal.scope.objects).sort()).toEqual(['contact_channels', 'portal_access', 'support_attachments'])
    const attachments = await db.query<{ id: string }>('select id from public.customer_case_attachments where customer_id = $1', [inactive])
    expect(proposal.scope.objects.support_attachments).toEqual({ customer_case_attachments: [attachments.rows[0].id] })
    expect(proposal.scope.preserved).toEqual(expect.arrayContaining(['identity_master', 'accounting_records']))
    expect(JSON.stringify(proposal)).not.toMatch(/eva@example|19800101|Eva|id-kort/)
    const row = await db.query('select status, proposed_by, proposal_plan_hash from public.customer_erasure_cases where id = $1', [created.caseId])
    expect(row.rows).toEqual([{ status: 'proposed', proposed_by: proposer, proposal_plan_hash: proposal.planHash }])
    expect((await audit(created.caseId)).map((entry) => entry.action)).toEqual(['customer_erasure.proposed', 'customer_erasure.registered'])
  })

  it('personuppgiftsbiträde: förslaget kräver elbolagets instruktion att radera och binder den i planhashen', async () => {
    const created = await register(inactive, 'processor')
    await expect(propose(created.caseId)).rejects.toMatchObject({ message: 'customer_erasure_controller_instruction_required' })
    await call('gridex_record_customer_erasure_instruction_v1', company, created.caseId, proposer,
      { reference: 'Elbolag 7', receivedAt: '2026-12-01', instructedAction: 'reject' })
    await expect(propose(created.caseId)).rejects.toMatchObject({ message: 'customer_erasure_decision_conflicts_with_instruction' })
    await call('gridex_record_customer_erasure_instruction_v1', company, created.caseId, proposer,
      { reference: 'Elbolag 8', receivedAt: '2026-12-01', instructedAction: 'erase' })
    const proposal = await propose(created.caseId)
    expect(proposal.scope).toMatchObject({ instruction: { reference: 'Elbolag 8', instructedAction: 'erase' } })
  })
})

describe('GDPR-ERASE-02: godkännande av en annan behörig person', () => {
  it('stoppar självgodkännande i kommandot och i tabellens constraint', async () => {
    const created = await register(inactive)
    const proposal = await propose(created.caseId)
    await expect(approve(created.caseId, proposal.planHash, proposer))
      .rejects.toMatchObject({ code: '42501', message: 'customer_erasure_self_approval_forbidden' })
    // Även en direkt skrivning förbi kommandona stoppas av databasen.
    await expect(run(`update public.customer_erasure_cases set status = 'approved', approved_by = proposed_by, approved_at = now(),
        approved_plan_hash = proposal_plan_hash, approval_rationale = 'Direkt skrivning förbi kommandot',
        decision_outcome = 'execute', decision_plan = proposal_plan, decision_rationale = proposal_rationale,
        decided_at = now(), decided_by = proposed_by where id = $1`, [created.caseId]))
      .rejects.toMatchObject({ code: '23514' })
  })

  it('godkännaren måste ha behörigheten i samma bolag', async () => {
    const created = await register(inactive)
    const proposal = await propose(created.caseId)
    await expect(approve(created.caseId, proposal.planHash, noGrant)).rejects.toMatchObject({ message: 'customer_erasure_permission_required' })
    await expect(approve(created.caseId, proposal.planHash, outsider)).rejects.toMatchObject({ message: 'customer_erasure_permission_required' })
    await expect(approve(created.caseId, proposal.planHash, outsider, otherCompany))
      .rejects.toMatchObject({ code: 'P0002', message: 'customer_erasure_case_not_found' })
  })

  it('godkännandet gäller den granskade planhashen', async () => {
    const created = await register(inactive)
    const proposal = await propose(created.caseId)
    await expect(approve(created.caseId, '0'.repeat(64))).rejects.toMatchObject({ message: 'customer_erasure_scope_changed' })
    await expect(approve(created.caseId, proposal.planHash)).resolves.toMatchObject({ status: 'approved' })
    const row = await db.query(`select status, approved_by, approved_plan_hash, decided_by, decision_outcome from public.customer_erasure_cases where id = $1`, [created.caseId])
    expect(row.rows).toEqual([{ status: 'approved', approved_by: reviewer, approved_plan_hash: proposal.planHash, decided_by: reviewer, decision_outcome: 'execute' }])
  })

  it('granskaren kan lämna tillbaka förslaget med motivering', async () => {
    const created = await register(inactive)
    await propose(created.caseId)
    await expect(call('gridex_return_customer_erasure_proposal_v1', company, created.caseId, reviewer, 'Bilagorna behöver utredas först.'))
      .resolves.toMatchObject({ status: 'assessed' })
    const row = await db.query('select status, proposed_by, proposal_plan_hash from public.customer_erasure_cases where id = $1', [created.caseId])
    expect(row.rows).toEqual([{ status: 'assessed', proposed_by: null, proposal_plan_hash: null }])
  })
})

describe('GDPR-ERASE-02: förslagsställaren verkställer det godkända beslutet', () => {
  it('bara förslagsställaren verkställer och loggen visar förslagsställare, godkännare och verkställare', async () => {
    const created = await register(inactive)
    const proposal = await propose(created.caseId)
    await expect(execute(created.caseId)).rejects.toMatchObject({ message: 'customer_erasure_case_state_invalid' })
    await approve(created.caseId, proposal.planHash)
    await expect(execute(created.caseId, reviewer)).rejects.toMatchObject({ code: '42501', message: 'customer_erasure_executor_must_be_proposer' })
    await expect(execute(created.caseId)).resolves.toMatchObject({ status: 'executing' })
    expect((await db.query('select email from public.customers where id = $1', [inactive])).rows).toEqual([{ email: null }])

    const entries = await audit(created.caseId)
    const executed = entries.find((entry) => entry.action === 'customer_erasure.executed')
    expect(executed).toMatchObject({ actor_user_id: proposer,
      metadata: expect.objectContaining({ proposed_by: proposer, approved_by: reviewer, executed_by: proposer, plan_hash: proposal.planHash }) })
    expect(entries.find((entry) => entry.action === 'customer_erasure.approved'))
      .toMatchObject({ actor_user_id: reviewer, metadata: expect.objectContaining({ proposed_by: proposer, approved_by: reviewer }) })
    expect(JSON.stringify(entries)).not.toMatch(/eva@example|19800101|id-kort/)
  })

  it('ändrad omfattning efter godkännandet kräver nytt förslag och nytt godkännande', async () => {
    const created = await register(inactive)
    const proposal = await propose(created.caseId)
    await approve(created.caseId, proposal.planHash)
    await db.query(`insert into public.customer_case_attachments(company_id, customer_id, customer_case_id, public_reference, file_name,
        byte_size, sha256, storage_path, visibility, uploaded_by_kind)
      values($1, $2, gen_random_uuid(), 'support_attachment_new_after_approval', 'ny.pdf', 10, repeat('b', 64), 'x/ny.pdf', 'internal', 'staff')`, [company, inactive])
    await expect(execute(created.caseId)).rejects.toMatchObject({ code: '55000', message: 'customer_erasure_scope_changed' })
    expect((await db.query('select email from public.customers where id = $1', [inactive])).rows).toEqual([{ email: 'eva@example.test' }])

    await call('gridex_reassess_customer_erasure_case_v1', company, created.caseId, proposer)
    const renewed = await propose(created.caseId)
    expect(renewed.planHash).not.toBe(proposal.planHash)
    await expect(approve(created.caseId, proposal.planHash)).rejects.toMatchObject({ message: 'customer_erasure_scope_changed' })
    await approve(created.caseId, renewed.planHash)
    await expect(execute(created.caseId)).resolves.toMatchObject({ status: 'executing' })
  })

  it('tabellens constraint stoppar verkställande av någon annan än förslagsställaren', async () => {
    const created = await register(inactive)
    const proposal = await propose(created.caseId)
    await approve(created.caseId, proposal.planHash)
    await expect(run(`update public.customer_erasure_cases set status = 'completed', executed_at = now(), executed_by = $2,
        closed_at = now(), closed_by = $2 where id = $1`, [created.caseId, reviewer])).rejects.toMatchObject({ code: '23514' })
    await expect(run(`update public.customer_erasure_cases set four_eyes_required = false where id = $1`, [created.caseId]))
      .rejects.toMatchObject({ message: 'customer_erasure_four_eyes_flag_immutable' })
  })

  it('anonymisering av identiteten går bara via det godkända ärendet', async () => {
    const privilege = await db.query<{ allowed: boolean }>(
      `select has_function_privilege('service_role', 'public.gridex_anonymize_customer_v1(uuid,uuid,uuid)', 'EXECUTE') as allowed`)
    expect(privilege.rows).toEqual([{ allowed: false }])
    const created = await register(old)
    const proposal = await propose(created.caseId)
    expect(proposal.scope.objects.identity_master).toMatchObject({ customers: [old] })
    await approve(created.caseId, proposal.planHash)
    await execute(created.caseId)
    expect((await db.query('select full_name, anonymized_by from public.customers where id = $1', [old])).rows)
      .toEqual([{ full_name: 'Anonymiserad kund', anonymized_by: proposer }])
  })
})

describe('GDPR-ERASE-02: återapplicering av en importerad logg', () => {
  it('den som importerade loggen kan inte själv återapplicera raderingen', async () => {
    const document = {
      format: 'gridex-customer-erasure-ledger/v1', companyId: company,
      entries: [{ customerId: inactive, caseId: id(90), caseReference: 'GDPR-20261201-ABCDEF12', categories: ['contact_channels'],
        executedAt: '2026-12-01T10:00:00Z', executedBy: proposer }],
    }
    await expect(call('gridex_customer_erasure_ledger_import_v1', company, proposer, document)).resolves.toMatchObject({ inserted: 1 })
    await db.exec('set session_replication_role = replica')
    await db.query(`update public.customers set email = 'eva@example.test' where id = $1`, [inactive])
    await db.exec('set session_replication_role = origin')
    await expect(call('gridex_reapply_customer_erasure_v1', company, inactive, proposer))
      .rejects.toMatchObject({ code: '42501', message: 'customer_erasure_reapply_requires_second_person' })
    await expect(call('gridex_reapply_customer_erasure_v1', company, inactive, reviewer))
      .resolves.toMatchObject({ reapplied: ['contact_channels'] })
  })
})

describe('GDPR-ERASE-02: övergång för ärenden beslutade av en handläggare', () => {
  it('ett beslutat men ej verkställt ärende dras tillbaka till bedömt med revisionsrad', async () => {
    const legacy = await createGdprDatabase({ forwards: [ANONYMIZE_FIX, ERASURE_PERMISSION, ERASURE_CASES] })
    try {
      await grantAll(legacy)
      await seedCustomer(legacy, inactive, 'FE-10', lastYear)
      await legacy.exec(asServiceRole)
      const registered = await legacy.query<{ r: { caseId: string } }>(`select public.gridex_register_customer_erasure_case_v1($1, $2, $3,
        '{"requestChannel":"customer","gridexRole":"controller","receivedAt":"2026-11-30"}') r`, [company, inactive, proposer])
      const caseId = registered.rows[0].r.caseId
      await legacy.query(`select public.gridex_decide_customer_erasure_v1($1, $2, $3, '{"outcome":"execute","rationale":"Beslut av en handläggare."}')`,
        [company, caseId, proposer])
      await legacy.exec(`select set_config('request.jwt.claims', '', false)`)
      const { readFileSync } = await import('node:fs')
      await legacy.exec(readFileSync(`supabase/migrations/${ERASURE_FOUR_EYES}`, 'utf8'))
      const row = await legacy.query('select status, decision_outcome, four_eyes_required from public.customer_erasure_cases where id = $1', [caseId])
      expect(row.rows).toEqual([{ status: 'assessed', decision_outcome: null, four_eyes_required: true }])
      const withdrawn = await legacy.query(`select action from public.audit_logs where entity_id = $1 and action = 'customer_erasure.decision_withdrawn'`, [caseId])
      expect(withdrawn.rows).toHaveLength(1)
    } finally {
      await legacy.close()
    }
  }, 60_000)
})
