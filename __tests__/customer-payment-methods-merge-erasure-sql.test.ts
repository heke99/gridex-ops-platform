// masterplan-free: the customer's payment methods in the real customer merge and the real anonymization
// (newest definitions from supabase/schema.sql) with 20261231942000, in PGlite. Synthetic data only.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPaymentMethodsDb, failure, IDS, schemaFunction } from './helpers/paymentMethodsDb'

const { A, B, OWNER_A, OWNER_B, SUPPORT_A, CUSTOMER_A: KEPT, CUSTOMER_A2: MERGED, CUSTOMER_B } = IDS
type Result = { change_id: string; status: string; version: number }
let db: PGlite
let n = 0
const q = async (sql: string, params: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, params)).rows
const request = async (customer: string, method: string, company = A, actor = SUPPORT_A) => {
  const version = (await q('select gridex_customer_payment_method_version_v1($1, $2) as v', [company, customer]))[0].v
  return (await q('select gridex_request_customer_payment_method_v1($1, $2, $3, $4, $5, $6, null, $7) as r',
    [company, customer, method, version, 'ops', actor, `merge-key-${++n}`]))[0].r as Result
}
async function activate(customer: string, method: string, note: string | null = null) {
  let step = await request(customer, method)
  if (method === 'direct_debit') {
    step = (await q('select gridex_record_customer_payment_method_consent_v1($1, $2, $3, $4, $5, $6, $7, $8, $9) as r',
      [A, customer, step.change_id, step.version, SUPPORT_A, 'confirmed', 'electronic', '2026-12-01', '••••1234']))[0].r as Result
  }
  return (await q('select gridex_acknowledge_customer_payment_method_sync_v1($1, $2, $3, $4, $5, $6, $7) as r',
    [A, customer, step.change_id, step.version, SUPPORT_A, 'done', note]))[0].r as Result
}
const merge = () => q('select gridex_merge_customers_v1($1, $2, $3::uuid[], $4, $5)', [A, KEPT, [MERGED], OWNER_A, 'Samma person'])
const rows = async (customer: string) => (await q(`select method, status, previous_method from customer_payment_method_changes
  where customer_id = $1 order by created_at, id`, [customer])).map((row) => [row.method, row.status, row.previous_method])
const openTasks = () => q(`select customer_id, task_type, priority, description from customer_operation_tasks where status = 'open' order by task_type`)

beforeAll(async () => {
  db = await createPaymentMethodsDb()
  const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
  // The pinned bodies as they are in the database; only the deferral of foreign keys that this small
  // database does not have is taken out of the merge.
  const mergeSql = schemaFunction(schema, 'gridex_merge_customers_v1')
  const body = mergeSql.slice(mergeSql.indexOf('AS $_$') + 6, mergeSql.lastIndexOf('$_$;'))
  expect(createHash('sha256').update(body).digest('hex')).toMatch(/^bf466fd9/)
  await db.exec(mergeSql.replace(/^ {2}set constraints .*$/gm, ''))
  await db.exec(schemaFunction(schema, 'gridex_anonymize_customer_v1'))
  await db.exec(schemaFunction(schema, 'gridex_normalize_audit_context_v1'))
  await db.exec(`create trigger audit_logs_normalize_context_v1 before insert or update on public.audit_logs
    for each row execute function public.gridex_normalize_audit_context_v1()`)
  await db.exec(`create function public.gridex_customer_retention_until_v1(uuid) returns date language sql as $$select date '2020-01-01'$$`)
  await q('select gridex_save_company_payment_methods_v1($1, $2, $3::text[], 0)', [A, OWNER_A, ['bankgiro_ocr', 'direct_debit', 'swish', 'card']])
  await q('select gridex_save_company_payment_methods_v1($1, $2, $3::text[], 0)', [B, OWNER_B, ['bankgiro_ocr', 'card']])
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`delete from customer_payment_method_syncs; delete from customer_payment_method_changes; delete from customer_operation_tasks;
    delete from audit_logs; delete from domain_events; delete from event_outbox; delete from customer_merge_events;
    update customers set status = 'active', merged_into_customer_id = null, merge_status = null, merged_at = null, merged_by = null,
      anonymized_at = null, anonymized_by = null`)
})

describe('customer merge', () => {
  it('takes over the merged customer\'s method, history, sync and consent when the kept customer has none', async () => {
    await activate(MERGED, 'swish')
    const debit = await activate(MERGED, 'direct_debit')
    await merge()
    expect(await rows(MERGED)).toEqual([])
    expect(await rows(KEPT)).toEqual([['swish', 'replaced', null], ['direct_debit', 'active', 'swish']])
    expect(await q('select distinct customer_id from customer_payment_method_syncs')).toEqual([{ customer_id: KEPT }])
    expect((await q('select consent_status, consent_reference_masked from customer_payment_method_changes where id = $1', [debit.change_id]))[0])
      .toEqual({ consent_status: 'confirmed', consent_reference_masked: '••••1234' })
    expect(await openTasks()).toMatchObject([{ customer_id: KEPT, task_type: 'payment_method_merge_review', priority: 'high' }])
  })

  it('keeps the kept customer\'s method, ends the other one as history and asks staff to end the autogiro', async () => {
    await activate(KEPT, 'bankgiro_ocr')
    await activate(MERGED, 'direct_debit')
    await merge()
    expect((await rows(KEPT)).sort()).toEqual([['bankgiro_ocr', 'active', null], ['direct_debit', 'replaced', null]])
    const [task] = await openTasks()
    expect(task).toMatchObject({ task_type: 'payment_method_merge_review', priority: 'high' })
    expect(task.description).toContain('Avsluta det gamla autogirot hos leverantören')
    expect(await q(`select actor_user_id from audit_logs where action = 'customer.payment_method_replaced_by_merge'`)).toEqual([{ actor_user_id: OWNER_A }])
  })

  it('cancels the merged customer\'s open choice, its sync and its task when the kept customer has one', async () => {
    await request(KEPT, 'swish')
    const other = await request(MERGED, 'card')
    await merge()
    expect((await rows(KEPT)).map((row) => row.slice(0, 2)).sort()).toEqual([['card', 'cancelled'], ['swish', 'requested']])
    expect(await q('select status from customer_payment_method_syncs where change_id = $1', [other.change_id])).toEqual([{ status: 'cancelled' }])
    expect(await openTasks()).toMatchObject([{ customer_id: KEPT, task_type: 'payment_method_provider_change' }])
  })

  it('moves an open choice that the kept customer lacks, and it can be acknowledged there', async () => {
    await activate(KEPT, 'bankgiro_ocr')
    await activate(MERGED, 'card')
    const open = await request(MERGED, 'swish')
    await merge()
    const version = (await q('select gridex_customer_payment_method_version_v1($1, $2) as v', [A, KEPT]))[0].v
    await q('select gridex_acknowledge_customer_payment_method_sync_v1($1, $2, $3, $4, $5, $6, null)', [A, KEPT, open.change_id, version, SUPPORT_A, 'done'])
    expect((await rows(KEPT)).sort()).toEqual([['bankgiro_ocr', 'replaced', null], ['card', 'replaced', null], ['swish', 'active', 'bankgiro_ocr']])
  })

  it('makes an old form for the kept customer stale and closes the merged customer', async () => {
    await activate(KEPT, 'bankgiro_ocr')
    const before = (await q('select gridex_customer_payment_method_version_v1($1, $2) as v', [A, KEPT]))[0].v as number
    await activate(MERGED, 'card')
    await merge()
    expect((await q('select gridex_customer_payment_method_version_v1($1, $2) as v', [A, KEPT]))[0].v).toBeGreaterThan(before)
    expect(await failure(request(MERGED, 'swish'))).toBe('payment_method_customer_archived')
  })

  it('leaves other customers and companies alone', async () => {
    await request(CUSTOMER_B, 'card', B, OWNER_B)
    await activate(MERGED, 'card')
    await merge()
    expect(await rows(CUSTOMER_B)).toEqual([['card', 'requested', null]])
  })
})

describe('anonymization and erasure scope', () => {
  const scope = async (customer: string) => (await q(`select gridex_customer_erasure_scope_v1($1, $2, '{"erasable":["identity_master"]}', null) as s`,
    [A, customer]))[0].s as { objects: { identity_master: Record<string, string[]> } }
  const anonymize = () => q('select gridex_anonymize_customer_v1($1, $2, $3)', [A, KEPT, OWNER_A])

  it('shows the reviewer the rows, then removes reference and note, cancels the open choice and keeps the history', async () => {
    const debit = await activate(KEPT, 'direct_debit', 'Ringde kunden')
    await request(KEPT, 'swish')
    expect((await scope(KEPT)).objects.identity_master.customer_payment_method_changes).toContain(debit.change_id)
    expect((await scope(MERGED)).objects.identity_master).not.toHaveProperty('customer_payment_method_changes')
    await q(`update customers set status = 'archived' where id = $1`, [KEPT])
    await anonymize()
    expect(await q('select method, status, consent_status, consent_reference_masked, failure_reason from customer_payment_method_changes order by created_at, id')).toEqual([
      { method: 'direct_debit', status: 'active', consent_status: 'confirmed', consent_reference_masked: null, failure_reason: null },
      { method: 'swish', status: 'cancelled', consent_status: 'not_required', consent_reference_masked: null, failure_reason: null }])
    expect(await q('select 1 from customer_payment_method_syncs where note is not null')).toEqual([])
    expect(await openTasks()).toEqual([])
    expect((await scope(KEPT)).objects.identity_master).not.toHaveProperty('customer_payment_method_changes')
    await q(`update customers set status = 'active' where id = $1`, [KEPT])
    expect(await failure(request(KEPT, 'card'))).toBe('payment_method_customer_archived')
  })
})

it('no client role can run the new functions', async () => {
  const { rows: open } = await db.query(`select p.proname from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
    where p.proname in ('gridex_cancel_customer_payment_method_change_v1', 'gridex_customer_payment_methods_merged_v1',
      'gridex_customer_payment_method_has_personal_data_v1', 'gridex_customer_payment_methods_anonymized_v1', 'gridex_customer_payment_method_authorize_v1')
      and has_function_privilege(r, p.oid, 'execute')`)
  expect(open).toEqual([])
})
