// masterplan-free: ellagen 9 kap. 29 § / elmarknadslagen 12 kap. 30 § (the customer's choice of payment
// method). The one command, consent, provider acknowledgement and history, in PGlite.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPaymentMethodsDb, failure, IDS, uid } from './helpers/paymentMethodsDb'

const { A, B, OWNER_A, SUPPORT_A, READER_A, OWNER_B, CUSTOMER_A, CUSTOMER_A2, CUSTOMER_B, ARCHIVED_A, PORTAL_OWNER, PORTAL_VIEWER, CLIENT_A, CLIENT_B } = IDS
type Result = { change_id: string; method: string; status: string; valid_from: string | null; version: number; replayed: boolean; unchanged: boolean }
let db: PGlite
let n = 0
const q = async (sql: string, params: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, params)).rows
const request = async (method: string, version: number, over: Partial<{ company: string; customer: string; channel: string; actor: string; client: string | null; key: string }> = {}) =>
  (await q('select gridex_request_customer_payment_method_v1($1, $2, $3, $4, $5, $6, $7, $8) as r', [over.company ?? A, over.customer ?? CUSTOMER_A,
    method, version, over.channel ?? 'ops', over.actor ?? SUPPORT_A, over.client ?? null, over.key ?? `test-key-${++n}`]))[0].r as Result
const consent = async (change: string, version: number, outcome = 'confirmed', reference: string | null = '••••1234', form: string | null = 'electronic', actor = SUPPORT_A) =>
  (await q('select gridex_record_customer_payment_method_consent_v1($1, $2, $3, $4, $5, $6, $7, $8, $9) as r',
    [A, CUSTOMER_A, change, version, actor, outcome, form, '2026-12-01', reference]))[0].r as Result
const acknowledge = async (change: string, version: number, outcome = 'done', note: string | null = null, actor = SUPPORT_A) =>
  (await q('select gridex_acknowledge_customer_payment_method_sync_v1($1, $2, $3, $4, $5, $6, $7) as r', [A, CUSTOMER_A, change, version, actor, outcome, note]))[0].r as Result
const changes = () => q('select * from customer_payment_method_changes order by created_at, id')
const tasks = (status = 'open') => q('select task_type, priority, metadata from customer_operation_tasks where status = $1 order by created_at', [status])

beforeAll(async () => {
  db = await createPaymentMethodsDb()
  await db.exec('create table billing_underlays(id int, company_id uuid, payment_method text); insert into billing_underlays values (1, null, \'frozen\')')
  await q('select gridex_save_company_payment_methods_v1($1, $2, $3::text[], 0)', [A, OWNER_A, ['bankgiro_ocr', 'direct_debit', 'swish']])
  await q('select gridex_save_company_payment_methods_v1($1, $2, $3::text[], 0)', [B, OWNER_B, ['bankgiro_ocr', 'card']])
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`delete from customer_payment_method_syncs; delete from customer_payment_method_changes; delete from customer_operation_tasks;
    delete from audit_logs; delete from domain_events; delete from event_outbox;`)
})

describe('choosing a payment method', () => {
  it('queues the provider change and is never active or synced without an acknowledgement', async () => {
    const chosen = await request('swish', 0)
    expect(chosen).toMatchObject({ method: 'swish', status: 'requested', valid_from: null, version: 1, replayed: false })
    expect((await q('select * from customer_payment_method_syncs'))[0]).toMatchObject({ status: 'waiting_provider_field', provider: 'capway_aptic', provider_environment: 'test', acknowledged_at: null })
    expect(await tasks()).toMatchObject([{ task_type: 'payment_method_provider_change', priority: 'normal' }])

    const active = await acknowledge(chosen.change_id, 1, 'done', 'Ändrat i leverantörens portal')
    expect(active).toMatchObject({ status: 'active', version: 2 })
    expect(active.valid_from).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect((await q('select * from customer_payment_method_syncs'))[0]).toMatchObject({ status: 'acknowledged', acknowledged_by: SUPPORT_A })
    expect(await tasks()).toEqual([])
    expect(await acknowledge(chosen.change_id, 2)).toMatchObject({ replayed: true, version: 2 })
  })

  it('keeps the method in use until the new one is acknowledged, with history and events', async () => {
    const first = await request('swish', 0)
    await acknowledge(first.change_id, 1)
    const second = await request('bankgiro_ocr', 2, { channel: 'portal', actor: PORTAL_OWNER })
    expect((await changes()).map((row) => [row.method, row.status])).toEqual([['swish', 'active'], ['bankgiro_ocr', 'requested']])
    await acknowledge(second.change_id, second.version)
    const rows = await changes()
    expect(rows.map((row) => [row.method, row.status, row.actor_kind, row.channel])).toEqual([
      ['swish', 'replaced', 'staff', 'ops'], ['bankgiro_ocr', 'active', 'customer', 'portal']])
    expect(rows[0].valid_to).not.toBeNull()
    expect((await q(`select action from audit_logs order by created_at, id`)).map((row) => row.action).sort()).toEqual([
      'customer.payment_method_activated', 'customer.payment_method_activated', 'customer.payment_method_requested', 'customer.payment_method_requested'])
    expect(await q(`select distinct destination_key, status from event_outbox`)).toEqual([{ destination_key: 'webhook_fanout_v1', status: 'queued' }])
  })

  it('never activates autogiro without the customer’s consent, and stores only a masked reference', async () => {
    const chosen = await request('direct_debit', 0, { channel: 'portal', actor: PORTAL_OWNER })
    expect(chosen.status).toBe('awaiting_consent')
    expect(await q('select * from customer_payment_method_syncs')).toEqual([])
    expect(await tasks()).toMatchObject([{ task_type: 'payment_method_consent' }])
    expect(await failure(acknowledge(chosen.change_id, 1))).toBe('payment_method_change_not_found')
    expect(await failure(db.query(`update customer_payment_method_changes set status = 'active', valid_from = current_date`))).toMatch(/consent_check/)
    expect(await failure(consent(chosen.change_id, 1, 'confirmed', '8327-9 123 456 789'))).toBe('payment_method_reference_not_masked')
    expect(await failure(consent(chosen.change_id, 1, 'confirmed', null, null))).toBe('payment_method_consent_invalid')

    const confirmed = await consent(chosen.change_id, 1)
    expect(confirmed).toMatchObject({ status: 'requested', version: 2 })
    expect(await tasks()).toMatchObject([{ task_type: 'payment_method_provider_change' }])
    expect(await acknowledge(chosen.change_id, 2)).toMatchObject({ status: 'active' })
    expect(JSON.stringify(await q('select payload from domain_events'))).not.toContain('1234')
    // Leaving autogiro is urgent: nothing more may be debited.
    await request('swish', 3)
    expect(await tasks()).toMatchObject([{ task_type: 'payment_method_provider_change', priority: 'high' }])
  })

  it('fails the choice when the consent is refused or the provider cannot change it', async () => {
    const chosen = await request('direct_debit', 0)
    expect(await consent(chosen.change_id, 1, 'refused', null, null)).toMatchObject({ status: 'failed', version: 2 })
    const next = await request('swish', 2)
    expect(await failure(acknowledge(next.change_id, 3, 'failed'))).toBe('payment_method_acknowledgement_invalid')
    expect(await failure(acknowledge(next.change_id, 3, 'done', 'konto 8327 912 345'))).toBe('payment_method_note_contains_number')
    expect(await acknowledge(next.change_id, 3, 'failed', 'Leverantören stöder inte Swish.')).toMatchObject({ status: 'failed' })
    expect(await tasks()).toEqual([])
  })

  it('refuses a method the company does not offer, for every channel', async () => {
    expect(await failure(request('card', 0))).toBe('payment_method_not_offered')
    expect(await failure(request('card', 0, { channel: 'portal', actor: PORTAL_OWNER }))).toBe('payment_method_not_offered')
    expect(await failure(request('card', 0, { channel: 'staff_api', client: CLIENT_A }))).toBe('payment_method_not_offered')
    expect(await failure(request('swish', 0, { company: B, customer: CUSTOMER_B, actor: OWNER_B }))).toBe('payment_method_not_offered')
  })

  it('is idempotent and locks on the version', async () => {
    const chosen = await request('swish', 0, { key: 'same-key-1' })
    expect(await request('swish', 0, { key: 'same-key-1' })).toEqual({ ...chosen, replayed: true })
    expect(await failure(request('bankgiro_ocr', 0, { key: 'same-key-1' }))).toBe('payment_method_idempotency_conflict')
    expect(await failure(request('swish', 0, { key: 'same-key-1', customer: CUSTOMER_A2 }))).toBe('payment_method_idempotency_conflict')
    expect(await failure(request('bankgiro_ocr', 0))).toBe('payment_method_version_conflict')
    expect(await request('swish', 1)).toMatchObject({ unchanged: true, version: 1 })
    expect(await changes()).toHaveLength(1)
    expect(await failure(acknowledge(chosen.change_id, 7))).toBe('payment_method_version_conflict')
  })

  it('a new choice cancels the open one; going back to the method in use only cancels', async () => {
    const swish = await request('swish', 0)
    await acknowledge(swish.change_id, 1)
    await request('bankgiro_ocr', 2)
    const back = await request('swish', 3, { key: 'back-key-1' })
    expect(back).toMatchObject({ method: 'swish', status: 'active', version: 4, unchanged: false })
    expect(await request('swish', 3, { key: 'back-key-1' })).toMatchObject({ status: 'active', version: 4, replayed: true })
    expect(await tasks()).toEqual([])
    expect((await changes()).map((row) => row.status)).toEqual(['active', 'cancelled'])
    expect(await q('select status from customer_payment_method_syncs order by created_at')).toEqual([{ status: 'acknowledged' }, { status: 'cancelled' }])
  })

  it('checks the actor in the database for every channel, also on a replay', async () => {
    await request('swish', 0, { key: 'authorized-key' })
    expect(await failure(request('swish', 0, { key: 'authorized-key', actor: READER_A }))).toBe('payment_method_not_authorized')
    expect(await failure(request('swish', 1, { actor: OWNER_B }))).toBe('payment_method_not_authorized')
    expect(await failure(request('swish', 1, { channel: 'portal', actor: PORTAL_VIEWER }))).toBe('payment_method_not_authorized')
    expect(await failure(request('swish', 0, { channel: 'portal', actor: PORTAL_OWNER, customer: CUSTOMER_A2 }))).toBe('payment_method_not_authorized')
    expect(await failure(request('swish', 1, { channel: 'staff_api', client: CLIENT_B }))).toBe('staff_api_client_not_in_scope')
    expect(await failure(request('swish', 1, { channel: 'staff_api', client: CLIENT_A, actor: READER_A }))).toBe('staff_api_actor_not_authorized')
    expect(await failure(request('swish', 1, { client: CLIENT_A }))).toBe('payment_method_input_invalid')
    expect(await failure(request('swish', 0, { customer: CUSTOMER_B }))).toBe('payment_method_customer_not_found')
    expect(await failure(request('swish', 0, { customer: ARCHIVED_A }))).toBe('payment_method_customer_archived')
    expect(await failure(consent(uid(99), 1))).toBe('payment_method_change_not_found')
  })

  it('is closed to clients and to direct writes, and touches no invoice basis', async () => {
    await request('swish', 0)
    expect(await q('select payment_method from billing_underlays')).toEqual([{ payment_method: 'frozen' }])
    const source = await q(`select string_agg(prosrc, ' ') as s from pg_proc where proname like '%customer_payment_method%'`)
    expect(String(source[0].s)).not.toMatch(/billing_underlay|invoice_approval|customer_invoices|billing_export/)
    try {
      for (const role of ['authenticated', 'anon']) {
        await db.exec(`grant usage on schema public to ${role}; set role ${role}`)
        expect(await failure(q('select * from customer_payment_method_changes'))).toMatch(/permission denied/)
        expect(await failure(request('swish', 0))).toMatch(/permission denied/)
        await db.exec('reset role')
      }
      await db.exec('set role service_role')
      expect(await q('select status from customer_payment_method_changes')).toEqual([{ status: 'requested' }])
      expect(await failure(db.exec(`update customer_payment_method_syncs set status = 'acknowledged'`))).toMatch(/permission denied/)
    } finally { await db.exec('reset role') }
  })
})
