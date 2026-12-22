// finding: GDPR-ERASE-01 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Raderingsärendet i OPS: registrering i rätt bolag, inventering per kategori,
// dokumenterat beslut (instruktion när Gridex är personuppgiftsbiträde),
// verkställande enligt lagringsreglerna, kvittens av lagringsobjekt och
// raderingsloggen som stoppar återaktivering från säkerhetskopior.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import { ERASURE_FORWARDS, asServiceRole, createGdprDatabase } from './helpers/gdprErasureDatabase'

const id = (n: number) => `30000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), actor = id(3), outsider = id(4), reviewer = id(5)
const inactive = id(10), old = id(11), active = id(12), foreign = id(13)

type Category = { key: string; count: number; action: string; reason?: string; retainUntil?: string }
type Plan = { categories: Category[]; erasable: string[]; blockedReason?: string | null; retentionUntil: string }

let db: PGlite

// Every statement runs in its own savepoint so an expected refusal does not
// abort the per-test transaction that is rolled back afterwards.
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

async function seedCustomer(customer: string, companyId: string, number: string, status: string, archivedAt: string) {
  await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, first_name, last_name, customer_type,
      personal_number, email, invoice_email, phone, billing_street, billing_postal_code, billing_city, status, archived_at, created_at, metadata)
    values($1, $2, $3, 'Eva Ek', 'Eva Ek', 'Eva', 'Ek', 'private', '19800101-1234', 'eva@example.test', 'eva.faktura@example.test',
      '0707654321', 'Vägen 2', '22233', 'Lund', $4, $5::timestamptz, $5::timestamptz - interval '2 years', '{"source_channel":"ops"}')`,
  [customer, companyId, number, status, archivedAt])
  await db.query(`insert into public.customer_contacts(company_id, customer_id, type, name, email, phone)
    values($1, $2, 'primary', 'Eva Ek', 'eva@example.test', '0707654321')`, [companyId, customer])
  await db.query(`insert into public.customer_addresses(company_id, customer_id, type, street_1, postal_code, city)
    values($1, $2, 'billing', 'Vägen 2', '22233', 'Lund')`, [companyId, customer])
  await db.query(`insert into public.customer_portal_accounts(company_id, customer_id, email, user_email, match_method)
    values($1, $2, 'eva@example.test', 'eva@example.test', 'gridex_web_auth_user_auto_link')`, [companyId, customer])
  await db.query(`insert into public.customer_portal_identities(company_id, customer_id, email, status)
    values($1, $2, 'eva@example.test', 'active')`, [companyId, customer])
  await db.query(`insert into public.customer_internal_notes(company_id, customer_id, body) values($1, $2, 'Eva ringde')`, [companyId, customer])
  await db.query(`insert into public.customer_case_attachments(company_id, customer_id, customer_case_id, public_reference, file_name,
      byte_size, sha256, storage_path, visibility, uploaded_by_kind)
    values($1, $2, gen_random_uuid(), $3, 'id-kort.pdf', 10, repeat('a', 64), $4, 'internal', 'staff')`,
  [companyId, customer, `support_attachment_${customer.replaceAll('-', '')}`, `${companyId}/${customer}/id-kort.pdf`])
  await db.query(`insert into public.customer_documents(company_id, customer_id, document_type, file_path)
    values($1, $2, 'grid_invoice_suggested', $3), ($1, $2, 'power_of_attorney', $4)`,
  [companyId, customer, `uploads/${customer}/natfaktura.pdf`, `poa/${customer}/fullmakt.pdf`])
  // Egen fakturagrupp (invoice_group_v1) utan partnerexport: det enda tillstånd där partnerreferensen saknas.
  await db.query(`insert into public.customer_invoices(company_id, customer_id, invoice_reference, invoice_number, status, amount_ex_vat, issued_at, paid_at, source_system)
    values($1, $2, $3, $4, 'paid', 1234.50, $5::timestamptz, $5::timestamptz, 'invoice_group_v1')`, [companyId, customer, `INV-${number}`, `F-${number}`, archivedAt])
  await db.query(`insert into public.customer_readiness_snapshots(company_id, customer_id, source_payload)
    values($1, $2, '{"name":"Eva Ek"}')`, [companyId, customer])
}

async function register(customer: string, gridexRole: 'controller' | 'processor' = 'controller', companyId = company, actorId = actor) {
  return call<{ caseId: string; caseReference: string; status: string; inventory: Plan }>(
    'gridex_register_customer_erasure_case_v1', companyId, customer, actorId,
    { requestChannel: 'customer', gridexRole, receivedAt: '2026-11-30', requestReference: 'Kundtjänst-123' })
}

const decide = (caseId: string, outcome: 'execute' | 'reject', companyId = company) =>
  call('gridex_decide_customer_erasure_v1', companyId, caseId, actor, { outcome, rationale: 'Kundens begäran enligt art. 17, prövad mot lagringsreglerna.' })
// Fyraögonsprincip (20261203020030): handläggaren föreslår, en annan behörig godkänner.
async function proposeAndApprove(caseId: string) {
  const proposal = await call<{ planHash: string }>('gridex_propose_customer_erasure_v1', company, caseId, actor,
    { rationale: 'Kundens begäran enligt art. 17, prövad mot lagringsreglerna.' })
  return call('gridex_approve_customer_erasure_v1', company, caseId, reviewer,
    { planHash: proposal.planHash, rationale: 'Granskat omfattning och bevarande.' })
}
const execute = (caseId: string) =>
  call<{ status: string; categories: string[]; storageObjects: Array<{ objectId: string; bucket: string; path: string }> }>(
    'gridex_execute_customer_erasure_v1', company, caseId, actor)
const auditActions = async (caseId: string) =>
  (await db.query<{ action: string }>(`select action from public.audit_logs where entity_type = 'customer_erasure_case'
    and entity_id = $1 order by created_at, action`, [caseId])).rows.map((row) => row.action)
const category = (plan: Plan, key: string) => plan.categories.find((entry) => entry.key === key)

beforeAll(async () => {
  db = await createGdprDatabase({ forwards: ERASURE_FORWARDS })
  await db.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await db.query(`insert into public.test_actor_grants values($1, $2, 'customers.erasure.execute'), ($3, $4, 'customers.erasure.execute'),
    ($5, $2, 'customers.erasure.execute')`, [actor, company, outsider, otherCompany, reviewer])
  await db.exec(asServiceRole)
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  const lastYear = `${new Date().getUTCFullYear() - 1}-06-30`
  await seedCustomer(inactive, company, 'GD-10', 'moved', lastYear)
  await seedCustomer(old, company, 'GD-11', 'archived', '2012-03-01')
  await seedCustomer(active, company, 'GD-12', 'active', lastYear)
  await seedCustomer(foreign, otherCompany, 'GD-13', 'moved', lastYear)
})
afterEach(async () => { await db.exec('rollback') })

describe('GDPR-ERASE-01: behörighet och tenant', () => {
  it('kräver tjänsteroll och customers.erasure.execute i kundens bolag', async () => {
    await expect(register(inactive, 'controller', company, outsider)).rejects.toMatchObject({ code: '42501', message: 'customer_erasure_permission_required' })
    await db.exec(`select set_config('request.jwt.claims', '{"role":"authenticated"}', false)`)
    await expect(register(inactive)).rejects.toMatchObject({ message: 'customer_erasure_service_role_required' })
    await db.exec(asServiceRole)
  })

  it('hittar inte ett annat bolags kund eller ärende', async () => {
    await expect(register(foreign)).rejects.toMatchObject({ code: 'P0002', message: 'customer_not_found_for_tenant' })
    const created = await register(inactive)
    await expect(call('gridex_decide_customer_erasure_v1', otherCompany, created.caseId, outsider,
      { outcome: 'reject', rationale: 'Försök från fel bolag att besluta.' }))
      .rejects.toMatchObject({ code: 'P0002', message: 'customer_erasure_case_not_found' })
    const foreignRow = await db.query('select email from public.customers where id = $1', [foreign])
    expect(foreignRow.rows).toEqual([{ email: 'eva@example.test' }])
  })
})

describe('GDPR-ERASE-01: registrering och inventering per kategori', () => {
  it('registrerar ett ärende med inventering och tillåter bara ett öppet ärende per kund', async () => {
    const created = await register(inactive)
    expect(created).toMatchObject({ status: 'assessed' })
    expect(created.caseReference).toMatch(/^GDPR-\d{8}-[0-9A-F]{8}$/)
    const plan = created.inventory
    expect(category(plan, 'identity_master')).toMatchObject({ action: 'retain', reason: 'accounting_retention' })
    expect(category(plan, 'identity_master')?.retainUntil).toBe(plan.retentionUntil)
    for (const key of ['contact_channels', 'portal_access', 'internal_notes', 'support_attachments', 'supporting_documents', 'projections']) {
      expect(category(plan, key)).toMatchObject({ action: 'erase' })
    }
    expect(category(plan, 'accounting_records')).toMatchObject({ action: 'retain', reason: 'bookkeeping_act_seven_years', count: 1 })
    expect(category(plan, 'legal_documents')).toMatchObject({ action: 'retain', count: 1 })
    expect(plan.erasable).toEqual(['contact_channels', 'portal_access', 'internal_notes', 'support_attachments', 'supporting_documents', 'projections'])
    await expect(register(inactive)).rejects.toMatchObject({ code: '23505', message: 'customer_erasure_case_already_open' })
    expect(await auditActions(created.caseId)).toEqual(['customer_erasure.registered'])
  })

  it('en aktiv kund har inget raderbart; beslutet blir avslag', async () => {
    const created = await register(active)
    expect(created.inventory.blockedReason).toBe('ongoing_relationship')
    expect(created.inventory.erasable).toEqual([])
    await expect(proposeAndApprove(created.caseId)).rejects.toMatchObject({ message: 'customer_erasure_nothing_erasable' })
    await expect(decide(created.caseId, 'reject')).resolves.toMatchObject({ status: 'rejected' })
    expect(await auditActions(created.caseId)).toEqual(['customer_erasure.registered', 'customer_erasure.rejected'])
  })
})

describe('GDPR-ERASE-01: personuppgiftsbiträde följer elbolagets instruktion', () => {
  it('kräver instruktion och att beslutet följer den', async () => {
    const created = await register(inactive, 'processor')
    await expect(proposeAndApprove(created.caseId)).rejects.toMatchObject({ message: 'customer_erasure_controller_instruction_required' })
    await call('gridex_record_customer_erasure_instruction_v1', company, created.caseId, actor,
      { reference: 'Elbolaget ärende 77', receivedAt: '2026-12-01', instructedAction: 'reject' })
    await expect(proposeAndApprove(created.caseId)).rejects.toMatchObject({ message: 'customer_erasure_decision_conflicts_with_instruction' })
    await call('gridex_record_customer_erasure_instruction_v1', company, created.caseId, actor,
      { reference: 'Elbolaget ärende 78', receivedAt: '2026-12-01', instructedAction: 'erase' })
    await expect(proposeAndApprove(created.caseId)).resolves.toMatchObject({ status: 'approved' })
    const row = await db.query('select instruction from public.customer_erasure_cases where id = $1', [created.caseId])
    expect(row.rows).toEqual([{ instruction: { reference: 'Elbolaget ärende 78', receivedAt: '2026-12-01', instructedAction: 'erase' } }])
    expect((await auditActions(created.caseId)).sort()).toEqual(['customer_erasure.approved', 'customer_erasure.instruction_recorded',
      'customer_erasure.instruction_recorded', 'customer_erasure.proposed', 'customer_erasure.registered'])
  })

  it('instruktion gäller inte när Gridex är personuppgiftsansvarig', async () => {
    const created = await register(inactive, 'controller')
    await expect(call('gridex_record_customer_erasure_instruction_v1', company, created.caseId, actor,
      { reference: 'X', receivedAt: '2026-12-01', instructedAction: 'erase' }))
      .rejects.toMatchObject({ message: 'customer_erasure_instruction_not_applicable' })
  })
})

describe('GDPR-ERASE-01: verkställande enligt lagringsreglerna', () => {
  it('raderar det som får raderas, behåller bokföring och avtal och köar lagringsobjekt', async () => {
    const created = await register(inactive)
    await proposeAndApprove(created.caseId)
    const result = await execute(created.caseId)
    expect(result.status).toBe('executing')
    expect(result.storageObjects.map((object) => [object.bucket, object.path]).sort()).toEqual([
      ['customer-documents', `uploads/${inactive}/natfaktura.pdf`],
      ['support-case-attachments', `${company}/${inactive}/id-kort.pdf`],
    ])

    const customer = await db.query(`select email, invoice_email, phone, personal_number, full_name, anonymized_at from public.customers where id = $1`, [inactive])
    expect(customer.rows).toEqual([{ email: null, invoice_email: null, phone: null, personal_number: '19800101-1234', full_name: 'Eva Ek', anonymized_at: null }])
    expect((await db.query(`select name, email from public.customer_contacts where customer_id = $1`, [inactive])).rows).toEqual([{ name: null, email: null }])
    expect((await db.query(`select email, status from public.customer_portal_identities where customer_id = $1`, [inactive])).rows)
      .toEqual([{ email: null, status: 'disabled' }])
    expect((await db.query(`select body from public.customer_internal_notes where customer_id = $1`, [inactive])).rows)
      .toEqual([{ body: '[Anteckning borttagen vid radering]' }])
    expect((await db.query(`select count(*)::int n from public.customer_case_attachments where customer_id = $1`, [inactive])).rows).toEqual([{ n: 0 }])
    expect((await db.query(`select document_type from public.customer_documents where customer_id = $1`, [inactive])).rows)
      .toEqual([{ document_type: 'power_of_attorney' }])
    expect((await db.query(`select invoice_number, amount_ex_vat::text, status from public.customer_invoices where customer_id = $1`, [inactive])).rows)
      .toEqual([{ invoice_number: 'F-GD-10', amount_ex_vat: '1234.50', status: 'paid' }])
    expect((await db.query(`select count(*)::int n from public.customer_readiness_snapshots where customer_id = $1`, [inactive])).rows).toEqual([{ n: 0 }])

    const ledger = await db.query(`select categories, source from public.customer_erasure_ledger where customer_id = $1`, [inactive])
    expect(ledger.rows).toEqual([{ categories: ['contact_channels', 'portal_access', 'internal_notes', 'support_attachments', 'supporting_documents', 'projections'], source: 'execution' }])
    const audit = await db.query<{ metadata: unknown }>(`select metadata from public.audit_logs where entity_id = $1`, [created.caseId])
    expect(JSON.stringify(audit.rows)).not.toMatch(/eva@example|19800101|id-kort|natfaktura/)
  })

  it('anonymiserar identiteten via gridex_anonymize_customer_v1 när lagringstiden gått ut', async () => {
    const created = await register(old)
    expect(category(created.inventory, 'identity_master')).toMatchObject({ action: 'anonymize' })
    await proposeAndApprove(created.caseId)
    await execute(created.caseId)
    const customer = await db.query(`select full_name, personal_number, email, anonymized_by from public.customers where id = $1`, [old])
    expect(customer.rows).toEqual([{ full_name: 'Anonymiserad kund', personal_number: null, email: null, anonymized_by: actor }])
    const anonymized = await db.query(`select action from public.audit_logs where entity_type = 'customer' and entity_id = $1`, [old])
    expect(anonymized.rows).toEqual([{ action: 'customer.anonymized' }])
  })

  it('kvitterar lagringsobjekten och avslutar ärendet först när alla är borta', async () => {
    const created = await register(inactive)
    await proposeAndApprove(created.caseId)
    const [first, second] = (await execute(created.caseId)).storageObjects
    await expect(call('gridex_confirm_customer_erasure_storage_v1', company, actor, [
      { objectId: first.objectId, outcome: 'removed' }, { objectId: second.objectId, outcome: 'failed', errorCode: 'storage_503' },
    ])).resolves.toMatchObject({ completedCases: [], outstanding: 1 })
    const objects = await db.query(`select status, storage_path is null as path_cleared, path_sha256 is not null as hashed
      from public.customer_erasure_storage_objects where case_id = $1 order by status`, [created.caseId])
    expect(objects.rows).toEqual([{ status: 'failed', path_cleared: false, hashed: true }, { status: 'removed', path_cleared: true, hashed: true }])
    await expect(call('gridex_confirm_customer_erasure_storage_v1', otherCompany, outsider, [{ objectId: second.objectId, outcome: 'missing' }]))
      .rejects.toMatchObject({ message: 'customer_erasure_storage_object_not_found' })
    await expect(call('gridex_confirm_customer_erasure_storage_v1', company, actor, [{ objectId: second.objectId, outcome: 'missing' }]))
      .resolves.toMatchObject({ completedCases: [created.caseId], outstanding: 0 })
    const done = await db.query(`select status from public.customer_erasure_cases where id = $1`, [created.caseId])
    expect(done.rows).toEqual([{ status: 'completed' }])
  })

  it('vägrar verkställa en inaktuell plan (ny legal hold efter beslutet)', async () => {
    const created = await register(inactive)
    await proposeAndApprove(created.caseId)
    await db.query(`update public.customers set legal_hold = true, legal_hold_reason = 'Tvist' where id = $1`, [inactive])
    await expect(execute(created.caseId)).rejects.toMatchObject({ message: 'customer_erasure_scope_changed' })
    expect((await db.query(`select email from public.customers where id = $1`, [inactive])).rows).toEqual([{ email: 'eva@example.test' }])
    await expect(call('gridex_reassess_customer_erasure_case_v1', company, created.caseId, actor)).resolves.toMatchObject({ status: 'assessed' })
  })
})

describe('GDPR-ERASE-01: raderingsloggen skyddar mot återställda säkerhetskopior', () => {
  async function erase(customer: string) {
    const created = await register(customer)
    await proposeAndApprove(created.caseId)
    await execute(created.caseId)
    return created
  }

  it('skrivvägar kan inte återaktivera raderade uppgifter', async () => {
    await erase(inactive)
    await expect(run(`update public.customers set email = 'eva@example.test' where id = $1`, [inactive]))
      .rejects.toMatchObject({ code: '42501', message: 'customer_erasure_reactivation_blocked' })
    await expect(run(`insert into public.customer_contacts(company_id, customer_id, email) values($1, $2, 'eva@example.test')`, [company, inactive]))
      .rejects.toMatchObject({ message: 'customer_erasure_reactivation_blocked' })
    await expect(run(`update public.customer_portal_identities set status = 'active' where customer_id = $1`, [inactive]))
      .rejects.toMatchObject({ message: 'customer_erasure_reactivation_blocked' })
    await expect(run(`update public.customers set status = 'archived' where id = $1`, [inactive])).resolves.toBeTruthy()
  })

  it('en anonymiserad identitet kan inte få tillbaka namn eller personnummer', async () => {
    await erase(old)
    await expect(run(`update public.customers set full_name = 'Eva Ek' where id = $1`, [old]))
      .rejects.toMatchObject({ message: 'customer_erasure_reactivation_blocked', detail: 'identity_master' })
    await expect(run(`update public.customers set personal_number = '19800101-1234' where id = $1`, [old]))
      .rejects.toMatchObject({ message: 'customer_erasure_reactivation_blocked' })
    await expect(run(`update public.customers set legal_hold = true where id = $1`, [old])).resolves.toBeTruthy()
  })

  it('läsarens skanning hittar återställda personuppgifter och återapplicering tar bort dem', async () => {
    await erase(inactive)
    // pg_restore/replikering kör utan triggers: simulera en återställd rad.
    await db.exec(`set session_replication_role = replica`)
    await db.query(`update public.customers set email = 'eva@example.test', phone = '0707654321' where id = $1`, [inactive])
    await db.query(`update public.customer_portal_accounts set email = 'eva@example.test', is_active = true where customer_id = $1`, [inactive])
    await db.exec(`set session_replication_role = origin`)

    await expect(call('gridex_customer_erasure_reactivation_scan_v1', company, actor))
      .resolves.toEqual([{ customerId: inactive, customerNumber: 'GD-10', violations: ['contact_channels', 'portal_access'] }])
    await expect(call('gridex_customer_erasure_reactivation_scan_v1', otherCompany, outsider)).resolves.toEqual([])
    await expect(call('gridex_reapply_customer_erasure_v1', company, inactive, actor))
      .resolves.toMatchObject({ reapplied: ['contact_channels', 'portal_access'] })
    await expect(call('gridex_customer_erasure_reactivation_scan_v1', company, actor)).resolves.toEqual([])
    expect((await db.query(`select email, phone from public.customers where id = $1`, [inactive])).rows).toEqual([{ email: null, phone: null }])
  })

  it('loggen är append-only och kan exporteras och importeras idempotent efter full återställning', async () => {
    const created = await erase(inactive)
    await expect(run(`delete from public.customer_erasure_ledger where customer_id = $1`, [inactive]))
      .rejects.toMatchObject({ message: 'customer_erasure_ledger_append_only' })
    await expect(run(`update public.customer_erasure_ledger set categories = '{projections}'`))
      .rejects.toMatchObject({ message: 'customer_erasure_ledger_append_only' })

    const exported = await call<{ format: string; entries: Array<Record<string, unknown>> }>('gridex_customer_erasure_ledger_export_v1', company, actor)
    expect(exported.format).toBe('gridex-customer-erasure-ledger/v1')
    expect(exported.entries).toEqual([expect.objectContaining({ customerId: inactive, caseId: created.caseId, caseReference: created.caseReference })])
    expect(JSON.stringify(exported)).not.toMatch(/eva@example|19800101|Eva/)

    // Full återställning till en tidpunkt före raderingen: loggen saknas.
    await db.exec(`set session_replication_role = replica`)
    await db.query(`delete from public.customer_erasure_ledger`)
    await db.query(`update public.customers set email = 'eva@example.test' where id = $1`, [inactive])
    await db.exec(`set session_replication_role = origin`)

    await expect(call('gridex_customer_erasure_ledger_import_v1', otherCompany, outsider, exported))
      .rejects.toMatchObject({ message: 'customer_erasure_ledger_document_invalid' })
    await expect(call('gridex_customer_erasure_ledger_import_v1', company, actor, exported))
      .resolves.toEqual({ inserted: 1, alreadyPresent: 0, customerMissing: 0 })
    await expect(call('gridex_customer_erasure_ledger_import_v1', company, actor, exported))
      .resolves.toEqual({ inserted: 0, alreadyPresent: 1, customerMissing: 0 })
    await expect(run(`update public.customers set status = 'archived' where id = $1`, [inactive]))
      .rejects.toMatchObject({ message: 'customer_erasure_reactivation_blocked' })
    await expect(call('gridex_customer_erasure_reactivation_scan_v1', company, actor))
      .resolves.toEqual([expect.objectContaining({ customerId: inactive, violations: ['contact_channels'] })])
  })
})
