// finding: GDPR-RESTRICT-01 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Begränsning av behandling (art. 18) som egen instruktionstyp i GDPR-flödet:
// vilka kategorier och behandlingar som omfattas, skäl, gäller från, ansvarig
// för omprövning och omprövningsdatum (påminnelse i arbetskön). Handläggaren
// tillämpar direkt (inga fyra ögon). Kontrollfunktionen
// gridex_customer_processing_restricted_v1 stoppar behandling inom omfattningen
// om inte ett undantag enligt art. 18.2 är dokumenterat för behandlingen.
// Hävning kräver dokumenterat beslut och registrerad underrättelse (art. 18.3)
// innan hävningen får verkan.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, asServiceRole, createGdprDatabase } from './helpers/gdprErasureDatabase'

const id = (n: number) => `32000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2)
const handler = id(3), responsible = id(4), outsider = id(5), noGrant = id(6)
const customer = id(10), otherCustomer = id(11), foreignCustomer = id(12)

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

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

type Applied = { restrictionId: string; reference: string; status: string; reassessmentTaskId: string }

function apply(overrides: Record<string, unknown> = {}, customerId = customer, companyId = company, actor = handler) {
  return call<Applied>('gridex_apply_customer_processing_restriction_v1', companyId, customerId, actor, {
    gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'accuracy_contested',
    reason: 'Kunden bestrider att adressuppgiften är korrekt; utreds med nätägaren.',
    categories: ['identity_master', 'contact_channels'], operations: ['communications', 'customer_export', 'background_jobs'],
    reassessmentResponsible: responsible, reassessmentDue: inDays(30), ...overrides,
  })
}

const restricted = async (operation: string, customerId = customer, companyId = company, categories: string[] | null = null) =>
  (await run<{ r: boolean }>('select public.gridex_customer_processing_restricted_v1($1, $2, $3, $4) as r',
    [companyId, customerId, operation, categories])).rows[0].r

const audit = async (restrictionId: string) =>
  (await db.query<{ action: string; actor_user_id: string; metadata: Record<string, unknown> }>(
    `select action, actor_user_id, metadata from public.audit_logs where entity_type = 'customer_processing_restriction'
     and entity_id = $1 order by created_at, action`, [restrictionId])).rows

beforeAll(async () => {
  db = await createGdprDatabase({ forwards: [...ERASURE_FORWARDS, PROCESSING_RESTRICTIONS], extraTables: ['customer_operation_tasks'] })
  await db.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await db.query(`insert into public.test_actor_grants values ($1, $3, 'customers.erasure.execute'), ($2, $3, 'customers.erasure.execute'),
    ($4, $5, 'customers.erasure.execute')`, [handler, responsible, company, outsider, otherCompany])
  await db.exec(asServiceRole)
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  for (const [customerId, companyId, number] of [[customer, company, 'R-1'], [otherCustomer, company, 'R-2'], [foreignCustomer, otherCompany, 'R-3']]) {
    await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, customer_type, email, status)
      values($1, $2, $3, 'Eva Ek', 'Eva Ek', 'private', 'eva@example.test', 'active')`, [customerId, companyId, number])
  }
})
afterEach(async () => { await db.exec('rollback') })

describe('GDPR-RESTRICT-01: behörighet och tenant', () => {
  it('kräver customers.erasure.execute i kundens bolag och hittar inte andra bolags kunder', async () => {
    await expect(apply({}, customer, company, noGrant)).rejects.toMatchObject({ code: '42501', message: 'customer_erasure_permission_required' })
    await expect(apply({}, customer, company, outsider)).rejects.toMatchObject({ message: 'customer_erasure_permission_required' })
    await expect(apply({}, foreignCustomer)).rejects.toMatchObject({ code: 'P0002', message: 'customer_not_found_for_tenant' })
    const applied = await apply()
    await expect(call('gridex_decide_customer_restriction_lift_v1', otherCompany, applied.restrictionId, outsider,
      { rationale: 'Försök från fel bolag att häva.' })).rejects.toMatchObject({ code: 'P0002', message: 'customer_restriction_not_found' })
    await db.exec(`select set_config('request.jwt.claims', '{"role":"authenticated"}', false)`)
    await expect(apply()).rejects.toMatchObject({ message: 'customer_erasure_service_role_required' })
    await db.exec(asServiceRole)
  })

  it('ansvarig för omprövning måste vara behörig i samma bolag', async () => {
    await expect(apply({ reassessmentResponsible: outsider })).rejects.toMatchObject({ message: 'customer_restriction_responsible_invalid' })
    await expect(apply({ reassessmentDue: inDays(-1) })).rejects.toMatchObject({ message: 'customer_restriction_invalid' })
    await expect(apply({ operations: ['print_letters'] })).rejects.toMatchObject({ message: 'customer_restriction_invalid' })
    await expect(apply({ categories: [] })).rejects.toMatchObject({ message: 'customer_restriction_invalid' })
  })
})

describe('GDPR-RESTRICT-01: tillämpning utan fyra ögon och kontrollfunktionen', () => {
  it('gäller direkt för omfattade behandlingar, kunder och kategorier', async () => {
    const applied = await apply()
    expect(applied).toMatchObject({ status: 'active' })
    expect(applied.reference).toMatch(/^GDPR18-\d{8}-[0-9A-F]{8}$/)
    expect(await restricted('communications')).toBe(true)
    expect(await restricted('background_jobs')).toBe(true)
    expect(await restricted('invoice_export')).toBe(false)
    expect(await restricted('communications', otherCustomer)).toBe(false)
    expect(await restricted('communications', customer, otherCompany)).toBe(false)
    expect(await restricted('communications', customer, company, ['contact_channels', 'portal_access'])).toBe(true)
    expect(await restricted('communications', customer, company, ['accounting_records'])).toBe(false)
    await expect(restricted('print_letters')).rejects.toMatchObject({ code: '22023', message: 'customer_processing_operation_unknown' })
    await expect(run('select public.gridex_assert_customer_processing_allowed_v1($1, $2, $3)', [company, customer, 'customer_export']))
      .rejects.toMatchObject({ code: '42501', message: 'customer_processing_restricted', detail: 'customer_export' })
    await expect(run('select public.gridex_assert_customer_processing_allowed_v1($1, $2, $3)', [company, customer, 'invoice_export'])).resolves.toBeTruthy()
    const batch = await run<{ r: string[] }>('select public.gridex_customers_processing_restricted_v1($1, $2, $3) as r',
      [company, [customer, otherCustomer, foreignCustomer], 'communications'])
    expect(batch.rows[0].r).toEqual([customer])
  })

  it('gäller från angiven tidpunkt', async () => {
    await apply({ effectiveFrom: new Date(Date.now() + 3_600_000).toISOString() })
    expect(await restricted('communications')).toBe(false)
  })

  it('personuppgiftsbiträde kräver elbolagets instruktion att begränsa', async () => {
    await expect(apply({ gridexRole: 'processor', requestChannel: 'controller' }))
      .rejects.toMatchObject({ message: 'customer_erasure_controller_instruction_required' })
    await expect(apply({ gridexRole: 'processor', instruction: { reference: 'Elbolag 3', receivedAt: '2026-12-01', instructedAction: 'erase' } }))
      .rejects.toMatchObject({ message: 'customer_erasure_decision_conflicts_with_instruction' })
    await expect(apply({ gridexRole: 'processor', instruction: { reference: 'Elbolag 4', receivedAt: '2026-12-01', instructedAction: 'restrict' } }))
      .resolves.toMatchObject({ status: 'active' })
  })

  it('omprövningsdatum skapar en påminnelse i arbetskön som följer nytt datum', async () => {
    const applied = await apply()
    const task = await db.query(`select company_id, customer_id, task_type, status, assigned_to, due_at::date::text as due, metadata
      from public.customer_operation_tasks where id = $1`, [applied.reassessmentTaskId])
    expect(task.rows).toEqual([{ company_id: company, customer_id: customer, task_type: 'gdpr_restriction_reassessment', status: 'open',
      assigned_to: responsible, due: inDays(30), metadata: { source: 'gdpr_restriction', restrictionId: applied.restrictionId, reference: applied.reference } }])
    await call('gridex_reassess_customer_processing_restriction_v1', company, applied.restrictionId, responsible,
      { reassessmentResponsible: handler, reassessmentDue: inDays(60), note: 'Utredningen pågår fortfarande.' })
    const moved = await db.query(`select assigned_to, due_at::date::text as due, status from public.customer_operation_tasks where id = $1`, [applied.reassessmentTaskId])
    expect(moved.rows).toEqual([{ assigned_to: handler, due: inDays(60), status: 'open' }])
  })
})

describe('GDPR-RESTRICT-01: undantag enligt art. 18.2', () => {
  it('ett dokumenterat undantag gäller bara den behandling det avser och kan återkallas', async () => {
    const applied = await apply()
    const exception = await call<{ exceptionId: string }>('gridex_record_customer_restriction_exception_v1', company, applied.restrictionId, handler,
      { operation: 'communications', ground: 'legal_claims', documentation: 'Svar i pågående tvist kräver skriftlig kommunikation.', evidenceReference: 'Tvist T-12' })
    expect(await restricted('communications')).toBe(false)
    expect(await restricted('customer_export')).toBe(true)
    await expect(call('gridex_record_customer_restriction_exception_v1', company, applied.restrictionId, handler,
      { operation: 'invoice_export', ground: 'consent', documentation: 'Samtycke till fakturaexport inhämtat.', evidenceReference: 'S-1' }))
      .rejects.toMatchObject({ message: 'customer_restriction_exception_invalid' })
    await expect(call('gridex_record_customer_restriction_exception_v1', company, applied.restrictionId, handler,
      { operation: 'customer_export', ground: 'business_need', documentation: 'Behövs för rapport till ledningen.', evidenceReference: 'X' }))
      .rejects.toMatchObject({ message: 'customer_restriction_exception_invalid' })
    await call('gridex_revoke_customer_restriction_exception_v1', company, exception.exceptionId, handler, 'Tvisten är avslutad.')
    expect(await restricted('communications')).toBe(true)
    expect((await audit(applied.restrictionId)).map((row) => row.action)).toEqual(expect.arrayContaining([
      'customer_restriction.applied', 'customer_restriction.exception_recorded', 'customer_restriction.exception_revoked']))
  })
})

describe('GDPR-RESTRICT-01: hävning kräver beslut och underrättelse (art. 18.3)', () => {
  it('hävningen får verkan först efter dokumenterat beslut och registrerad underrättelse', async () => {
    const applied = await apply()
    await expect(call('gridex_lift_customer_processing_restriction_v1', company, applied.restrictionId, handler))
      .rejects.toMatchObject({ message: 'customer_restriction_lift_decision_required' })
    await call('gridex_decide_customer_restriction_lift_v1', company, applied.restrictionId, handler,
      { rationale: 'Adressuppgiften är kontrollerad mot nätägaren och korrekt.' })
    expect(await restricted('communications')).toBe(true)
    await expect(call('gridex_lift_customer_processing_restriction_v1', company, applied.restrictionId, handler))
      .rejects.toMatchObject({ message: 'customer_restriction_subject_notification_required' })
    await expect(call('gridex_record_customer_restriction_lift_notice_v1', company, applied.restrictionId, handler,
      { notifiedAt: new Date(Date.now() + 86_400_000).toISOString(), channel: 'letter', reference: 'Brev 2026-12-02' }))
      .rejects.toMatchObject({ message: 'customer_restriction_notification_invalid' })
    await call('gridex_record_customer_restriction_lift_notice_v1', company, applied.restrictionId, handler,
      { notifiedAt: new Date().toISOString(), channel: 'letter', reference: 'Brev 2026-12-02' })
    expect(await restricted('communications')).toBe(true)
    await expect(call('gridex_lift_customer_processing_restriction_v1', company, applied.restrictionId, handler))
      .resolves.toMatchObject({ status: 'lifted' })
    expect(await restricted('communications')).toBe(false)
    const task = await db.query(`select status, resolved_at is not null as resolved from public.customer_operation_tasks where id = $1`, [applied.reassessmentTaskId])
    expect(task.rows).toEqual([{ status: 'completed', resolved: true }])

    const entries = await audit(applied.restrictionId)
    // Alla steg körs i testets transaktion och får samma created_at; jämför som mängd.
    expect(entries.map((row) => row.action).sort()).toEqual(['customer_restriction.applied', 'customer_restriction.lift_decided',
      'customer_restriction.lifted', 'customer_restriction.subject_notified'])
    expect(entries.find((row) => row.action === 'customer_restriction.applied')).toMatchObject({ actor_user_id: handler, metadata: expect.objectContaining({
      categories: ['identity_master', 'contact_channels'], operations: ['communications', 'customer_export', 'background_jobs'],
      reason_code: 'accuracy_contested', reassessment_responsible: responsible }) })
    expect(JSON.stringify(entries)).not.toMatch(/bestrider|eva@example|Eva/)
  })

  it('tabellens constraint tillåter inte hävning utan underrättelse före hävningen', async () => {
    const applied = await apply()
    await call('gridex_decide_customer_restriction_lift_v1', company, applied.restrictionId, handler,
      { rationale: 'Adressuppgiften är kontrollerad mot nätägaren och korrekt.' })
    await expect(run(`update public.customer_processing_restrictions set status = 'lifted', lifted_at = now(), lifted_by = $2 where id = $1`,
      [applied.restrictionId, handler])).rejects.toMatchObject({ code: '23514' })
  })
})
