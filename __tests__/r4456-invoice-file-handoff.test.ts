// r4456: PB.07, PF.17, NY.65
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PORTAL_PUBLISHED_INVOICE_STATUSES } from '@/lib/customer-portal/format'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { agreement, db, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { approveInvoice, balance, invoiceDraft, invoiceId, itemId, openInvoiceGates, plan, refused } from './helpers/productionInvoice'
import { invoiceFileHandoffMessage } from '@/lib/billing/invoiceFileHandoff'
import InvoiceFileHandoffControl from '@/app/admin/billing/InvoiceFileHandoffControl'

vi.mock('@/app/admin/billing/invoice-files/handoffActions', () => ({ changeInvoiceFileHandoffAction: async () => undefined }))
setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120664001_invoice_file_handoff', '20270120670101_partner_invoice_event_order', '20270120670311_partner_invoice_events_wait_for_earlier', '20270120676001_invoice_handoff_lock_order', '20270120676201_stopped_delivery_is_not_last_in_line'], ['billing_underlay.export', 'billing_adjustment.full_credit_decide'])
beforeEach(async () => { await openInvoiceGates(); await db.exec("update public.customers set customer_type='private'") })

const PROVIDERS = ['file_export', 'nordfin'] as const
/** En godkänd faktura med två prisrader. Kunden har 60 kr att få för sin el. */
async function approved(n = 1, provider = 'file_export', lines: Array<[string, number]> = [['Elhandel', 700], ['Månadsavgift', 100]], number: string | null = `F-${n}`, amount = 1000) {
  await vat(n); await agreement(n); await statement(n); await invoiceDraft({ n, provider, amount })
  await db.exec('set session_replication_role=replica')
  await db.query(`update public.companies set status='active',is_active=true,is_paused=false,invoice_export_enabled=true where id=$1`, [id(n)])
  await db.query(`insert into public.billing_provider_connections(company_id,provider,environment,settings) select $1,'nordfin','production','{"client_id":"KUND1"}' where not exists (select from public.billing_provider_connections where company_id=$1 and provider='nordfin')`, [id(n)])
  await db.query('update public.customer_invoices set invoice_number=$2 where id=$1', [invoiceId(n), number])
  for (const [k, [text, ex]] of lines.entries()) {
    await db.query(`insert into public.pricing_preview_lines(company_id,pricing_run_id,line_type,description,quantity,unit,unit_price_ex_vat,amount_ex_vat,vat_rate,vat_amount,amount_inc_vat,sort_order)
      select e.company_id,e.pricing_run_id,'energy',$2,1,'st',$3::numeric,$3::numeric,0.25,$3::numeric*0.25,$3::numeric*1.25,$4 from public.invoice_export_items e where e.id=$1`, [itemId(n), text, ex, k])
  }
  await db.exec('set session_replication_role=origin')
  await plan(n); await approveInvoice(n)
}
/** Ytterligare en godkänd faktura i samma bolag och månad, utan produktion. */
async function another(n = 1, k = 1, environment: 'test' | 'production' = 'production', ex = 400) {
  await invoiceDraft({ n, k, provider: 'file_export', amount: 500, environment })
  await db.exec('set session_replication_role=replica')
  await db.query(`update public.companies set status='active',is_active=true,is_paused=false,invoice_export_enabled=true where id=$1`, [id(n)])
  await db.query('update public.customer_invoices set invoice_number=$2 where id=$1', [invoiceId(n, k), `F-${n}-${k}`])
  await db.query(`insert into public.pricing_preview_lines(company_id,pricing_run_id,line_type,description,quantity,unit,unit_price_ex_vat,amount_ex_vat,vat_rate,vat_amount,amount_inc_vat,sort_order)
    select e.company_id,e.pricing_run_id,'energy','Elhandel',1,'st',$2::numeric,$2::numeric,0.25,$2::numeric*0.25,$2::numeric*1.25,0 from public.invoice_export_items e where e.id=$1`, [itemId(n, k), ex])
  await db.exec('set session_replication_role=origin')
  await approveInvoice(n, k)
}
const dates = { invoice_date: '2026-02-05', due_date: '2026-03-07' }
/** Samma två skrivningar som filskapandet gör: filen och kvittot. */
async function file(n = 1, provider = 'file_export', k = 0, environment = 'production') {
  const { approval, row } = (await db.query<{ approval: Record<string, string>; row: Record<string, unknown> }>(`select e.metadata->'approval' approval,jsonb_build_object('invoice_export_item_id',e.id,
    'invoice_number',i.invoice_number,'invoice_reference',i.invoice_reference,'amount_inc_vat',i.amount_inc_vat,'nordfin_client_id','KUND1',
    'production',case when i.amount_to_pay is not null then jsonb_build_object('amount_to_pay',i.amount_to_pay) end,'customer_name',i.metadata#>'{approval,customer_identity,name}','customer_number',i.metadata#>'{approval,customer_identity,number}') row
    from public.invoice_export_items e join public.customer_invoices i on i.invoice_export_item_id=e.id where e.id=$1`, [itemId(n, k)])).rows[0]
  const selection = JSON.stringify([{ itemId: itemId(n, k), reviewHash: approval.review_hash, approvedAt: approval.approved_at, approvedBy: approval.approved_by }])
  const fileId = await value<string>(`select gridex_invoice_file_archive.create_file($1,'2026-01',$7,$2,$3::jsonb,$4,null,null,$5,$6::jsonb)`,
    [id(n), id(n + 10), JSON.stringify([{ ...row, ...dates }]), String(k || 'f').repeat(64), provider, selection, environment])
  await db.query(`insert into gridex_invoice_file_archive.receipts values ($1,$2,gen_random_uuid(),$3,'2026-02-05T10:00:00.000Z',$4::jsonb,'[]')`, [id(n), id(n + 10), fileId, selection])
  return fileId
}
const fetch = (fileId: string, n = 1) => value<{ status: string }>('select public.gridex_begin_invoice_file_transfer_v1($1,$2,$3)', [id(n), fileId, id(n + 10)])
type Handoff = { existing: boolean; fetched: boolean; confirmable: boolean; confirmedAt: string | null; undoOpen: boolean }
const confirm = (fileId: string, n = 1, actor = id(n + 10)) => value<Handoff>('select public.gridex_confirm_invoice_file_handoff_v1($1,$2,$3)', [id(n), fileId, actor])
const undo = (fileId: string, n = 1, actor = id(n + 10)) => value<Handoff>('select public.gridex_undo_invoice_file_handoff_v1($1,$2,$3)', [id(n), fileId, actor])
const handed = async (n = 1, provider = 'file_export') => { await approved(n, provider); const f = await file(n, provider); await fetch(f, n); await confirm(f, n); return f }
const state = async (n = 1, k = 0) => (await db.query<Record<string, unknown>>(`select i.status,i.issued_at::date::text issued,i.due_date::text due,e.status item,e.provider_status provider,e.export_file_id is not null file,
  (select r.status from public.invoice_export_runs r where r.id=e.export_run_id) run,(select invoice_export_locked_at is not null from public.billing_underlays u where u.id=e.billing_underlay_id) locked,
  (select count(*)::int from public.domain_events d where d.company_id=i.company_id and d.event_type='invoice.sent') events,
  (select array_agg(o.status order by o.created_at) from public.event_outbox o where o.company_id=i.company_id and o.payload->>'event_type'='invoice.sent') outbox
  from public.customer_invoices i join public.invoice_export_items e on e.id=i.invoice_export_item_id where i.id=$1`, [invoiceId(n, k)])).rows[0]
const lines = async (n = 1) => (await db.query<{ d: string; inc: number }>('select description d,amount_inc_vat::float inc from public.customer_invoice_lines where company_id=$1 and invoice_id=$2 order by sort_order', [id(n), invoiceId(n)])).rows
const creditAll = (n = 1, amount: string | null = null) => value<{ remainingAmountIncVat: string }>(`select public.gridex_issue_single_invoice_credit_v1($1,$2,$3,'hel-kredit-1','Fel pris',$4::jsonb)`, [id(n), invoiceId(n), id(n + 10), amount])
const age = (fileId: string) => db.query(`update gridex_invoice_file_archive.handoffs set confirmed_at=now()-interval '16 minutes' where file_id=$1`, [fileId])
const due = async (kind: 'period' | 'legacy') => (await db.query<{ file_id: string }>(`select file_id from public.${kind === 'period' ? 'gridex_list_due_invoice_export_period_reconciliations_v1' : 'gridex_list_due_invoice_export_legacy_projections_v1'}(50)`)).rows.map(r => r.file_id)

const reconcile = (fileId: string, n = 1) => value<{ status: string; reason: string | null; currentPeriodStatus: string }>('select public.gridex_reconcile_invoice_export_period_v1($1,$2)', [id(n), fileId])
const tasks = async () => (await db.query<Record<string, unknown>>(`select company_id,customer_id,status,description,metadata->>'invoiceId' invoice from public.customer_operation_tasks where task_type='invoice_lines_mismatch' order by created_at`)).rows
/** De riktiga funktionerna bakom fakturans händelse till en partner. Schemabilden har bara tomma stubbar. */
async function partner(n = 1) {
  const body = (source: string, name: string) => source.slice(source.indexOf(`create or replace function private.${name}(`)).split('$function$;')[0] + '$function$;'
  await db.exec(body(readMigration('20261202060600_domain_events_public_event_id.sql'), 'gridex_emit_partner_resource_event_v2'))
  await db.exec(body(readMigration('20260816170000_partner_api_v1_canonical_surface_events.sql'), 'gridex_partner_invoice_event_v2'))
  await db.exec('set session_replication_role=replica')
  await db.query(`update public.companies set external_tenant_reference='tenant_'||md5($1::uuid::text)||'0000' where id=$1`, [id(n)])
  await db.query(`update public.customers set customer_reference='customer_'||id::text,metadata=coalesce(metadata,'{}')||'{"source_channel":"partner_api"}' where company_id=$1`, [id(n)])
  await db.query(`insert into public.webhook_subscriptions(company_id,name,endpoint_url,event_types) values ($1,'Partner','https://example.test/hook',array['invoice.updated'])`, [id(n)])
  await db.exec('set session_replication_role=origin')
}
const deliveries = async (n = 1) => (await db.query<{ status: string; wait: number; invoice: string }>(`select status,round(extract(epoch from next_attempt_at-now())/60)::int wait,payload#>>'{data,status}' invoice
  from public.webhook_deliveries where company_id=$1 and event_type='invoice.updated' order by created_at,id`, [id(n)])).rows
const pay = (n: number) => db.query(`update public.customer_invoices set status='paid',paid_at=now(),updated_at=now()+interval '1 second' where id=$1`, [invoiceId(n)])
/** Ordningen som partnern får händelserna i. */
const order = async (n = 1) => (await db.query<{ s: string }>(`select payload#>>'{data,status}' s from public.webhook_deliveries where company_id=$1 and event_type='invoice.updated' and status='queued' order by next_attempt_at`, [id(n)])).rows.map(r => r.s)

describe('two files in the same month', () => {
  const two = async () => {
    await approved(); await another()
    const a = await file(), b = await file(1, 'file_export', 1)
    for (const f of [a, b]) { await fetch(f); await confirm(f) }
    await age(a)
    return [a, b]
  }
  it('the month waits while any of them can be undone, and undo leaves it open', async () => {
    const [a, b] = await two()
    expect(await due('period')).toEqual([])
    expect(await reconcile(a)).toMatchObject({ status: 'pending', reason: 'awaiting_undo_window', currentPeriodStatus: 'open' })
    await undo(b)
    expect(await state(1, 1)).toMatchObject({ status: 'draft', item: 'pending' })
    expect(await reconcile(a)).toMatchObject({ currentPeriodStatus: 'open' })
    expect(await value(`select count(*)::int from public.billing_period_locks where company_id=$1 and status<>'open'`, [id(1)])).toBe(0)
  })
  it('the month is locked when neither can be undone', async () => {
    const [a, b] = await two()
    await age(b)
    expect((await due('period')).sort()).toEqual([a, b].sort())
    expect(await reconcile(a)).toMatchObject({ status: 'locked', currentPeriodStatus: 'exported' })
    expect(await reconcile(b)).toMatchObject({ status: 'already_locked' })
  })
  it('undo is refused when the month is locked, also by hand', async () => {
    const [, b] = await two(), before = await state(1, 1)
    await db.exec('savepoint start_point')
    await value(`select public.gridex_set_billing_period_lock_v1($1,'2026-01',true,'locked',$2,'Låst för hand','{}')`, [id(1), id(11)])
    expect(await refused(() => undo(b))).toBe('invoice_file_handoff_month_locked')
    await db.exec('rollback to savepoint start_point')
    await db.query(`insert into public.price_period_locks(company_id,billing_month,lock_scope,status) values ($1,'2026-01','invoice_export','locked')`, [id(1)])
    expect(await refused(() => undo(b))).toBe('invoice_file_handoff_month_locked')
    expect(await state(1, 1)).toEqual(before)
  })
  it('no other automatic lock closes the month in the meantime, and another company is not held', async () => {
    const [a, b] = await two()
    const auto = (n: number) => value(`select public.gridex_set_billing_period_lock_v1($1,'2026-01',true,'exported',$2,'Avstämd','{"locked_by_flow":"invoice_export"}')`, [id(n), id(n + 10)])
    expect(await refused(() => auto(1))).toBe('billing_period_lock_waits_for_invoice_file_undo')
    expect(await refused(() => auto(2))).toBe('no error')
    expect(await refused(() => undo(b))).toBe('no error')
    expect(await refused(() => undo(a))).toBe('invoice_file_handoff_undo_closed')
  })
})

// The month lock holds the items in SHARE mode and then needs the company row. Two sessions are proven on PostgreSQL 17.
it('confirm and undo take the tables before the company row', async () => {
  const body = await value<string>(`select prosrc from pg_proc where oid='gridex_invoice_file_archive.lock_handoff_v1(uuid,uuid,uuid)'::regprocedure`)
  const [tables, company] = [body.indexOf('LOCK TABLE public.customer_invoices, public.invoice_export_items'), body.indexOf('FROM public.companies')]
  expect(tables).toBeGreaterThan(0); expect(company).toBeGreaterThan(tables)
})

describe('a file in the test environment', () => {
  it('changes the invoice but tells nobody, and can be undone', async () => {
    await another(1, 1, 'test'); const f = await file(1, 'file_export', 1, 'test'); await partner()
    const told = async () => (await db.query(`select id,event_type from public.domain_events where company_id=$1 order by id`, [id(1)])).rows, before = await told()
    await fetch(f); await confirm(f)
    expect(await state(1, 1)).toMatchObject({ status: 'sent', item: 'sent', events: 0, outbox: null })
    expect(await deliveries()).toEqual([])
    expect(await told()).toEqual(before)
    expect(await value('select public.gridex_read_invoice_export_effects_v1($1,$2)', [id(1), f])).toMatchObject({ expectedEventCount: 0, eventCount: 0, missingFanoutCount: 0 })
    await undo(f)
    expect(await state(1, 1)).toMatchObject({ status: 'draft', item: 'pending', events: 0 })
    await confirm(f); await age(f)
    expect(await due('legacy')).toEqual((await value<string>('select status from gridex_invoice_file_archive.legacy_projection_jobs where file_id=$1', [f])) === 'pending' ? [f] : [])
  })
})

describe('the event to a partner', () => {
  it('waits as long as the undo time, only in its own company', async () => {
    await approved(); await approved(2)
    const f = await file(), other = await file(2); await partner(); await partner(2)
    expect(await deliveries()).toEqual([])
    await fetch(f); await confirm(f)
    expect(await deliveries()).toEqual([{ status: 'queued', wait: 15, invoice: 'sent' }])
    expect(await deliveries(2)).toEqual([])
    await fetch(other, 2); await confirm(other, 2)
    await undo(f)
    expect(await deliveries()).toEqual([{ status: 'skipped', wait: 15, invoice: 'sent' }])
    expect(await deliveries(2)).toEqual([{ status: 'queued', wait: 15, invoice: 'sent' }])
  })
  it('that has been delivered closes undo, and a change made while it waits comes after it', async () => {
    await approved(); const f = await file(); await partner(); await fetch(f); await confirm(f)
    await db.exec('savepoint start_point')
    await db.query(`update public.webhook_deliveries set status='sent',attempts=1 where company_id=$1`, [id(1)])
    expect(await refused(() => undo(f))).toBe('invoice_file_handoff_undo_closed')
    await db.exec('rollback to savepoint start_point')
    await pay(1)
    expect(await order()).toEqual(['sent', 'paid'])
    // Nästa ändring kommer sist, och en betalning efter ångertiden väntar inte.
    await db.query(`update public.customer_invoices set due_date='2026-04-01',updated_at=now()+interval '2 seconds' where id=$1`, [invoiceId(1)])
    expect((await order()).slice(0, 2)).toEqual(['sent', 'paid'])
    expect(await order()).toHaveLength(3)
    await db.exec('rollback to savepoint start_point')
    await db.query(`update public.webhook_deliveries set next_attempt_at=now()-interval '1 minute' where company_id=$1`, [id(1)])
    await pay(1)
    expect(await deliveries()).toContainEqual({ status: 'queued', wait: 0, invoice: 'paid' })
    expect(await order()).toEqual(['sent', 'paid'])
  })
  it('a payment in another company is not held by it', async () => {
    await approved(); await approved(2)
    const f = await file(), other = await file(2); await partner(); await partner(2)
    await fetch(f); await confirm(f); await fetch(other, 2); await confirm(other, 2)
    await db.query(`update public.webhook_deliveries set next_attempt_at=now()-interval '1 minute' where company_id=$1`, [id(2)])
    await pay(2)
    expect(await deliveries(2)).toContainEqual({ status: 'queued', wait: 0, invoice: 'paid' })
    expect(await deliveries()).toEqual([{ status: 'queued', wait: 15, invoice: 'sent' }])
  })
  it.each([['failed', 1, '5 minutes'], ['processing', 0, '-1 second'], ['blocked_tenant_state', 0, '-1 second'], ['queued', 0, '-1 second']])('a payment waits for one that is %s, only for the same receiver and company', async (status, attempts, due) => {
    await approved(); await approved(2)
    const f = await file(), other = await file(2); await partner(); await partner(2)
    await fetch(f); await confirm(f); await fetch(other, 2); await confirm(other, 2)
    await db.query(`update public.webhook_deliveries set status=$2,attempts=$3,next_attempt_at=now()+$4::interval where company_id=$1`, [id(1), status, attempts, due])
    await db.query(`update public.webhook_deliveries set status='sent',attempts=1 where company_id=$1`, [id(2)])
    await pay(1); await pay(2)
    const links = async (n: number) => (await db.query(`select w.payload#>>'{data,status}' s,e.payload#>>'{data,status}' after,e.company_id=w.company_id and e.webhook_subscription_id=w.webhook_subscription_id same,w.next_attempt_at>coalesce(e.next_attempt_at,'-infinity') later
      from public.webhook_deliveries w left join public.webhook_deliveries e on e.id=w.waits_for where w.company_id=$1 and w.payload#>>'{data,status}'='paid'`, [id(n)])).rows
    expect(await links(1)).toEqual([{ s: 'paid', after: 'sent', same: true, later: true }])
    expect(await links(2)).toEqual([{ s: 'paid', after: null, same: null, later: true }])
  })
  it.each(['sent', 'dead_letter', 'skipped', 'delivery_uncertain'])('a payment does not wait for one that is %s', async status => {
    await approved(); const f = await file(); await partner(); await fetch(f); await confirm(f)
    await db.query(`update public.webhook_deliveries set status=$2,attempts=1 where company_id=$1`, [id(1), status])
    await pay(1)
    expect((await db.query(`select waits_for from public.webhook_deliveries where payload#>>'{data,status}'='paid'`)).rows).toEqual([{ waits_for: null }])
  })
  it.each(['undo and a new confirmation', 'ignore and a payment'])('25.30c: the next one waits for the first when the one between is stopped by %s', async way => {
    await approved(); const f = await file(); await partner(); await fetch(f)
    await db.query(`update public.customer_invoices set due_date='2026-04-01',updated_at=now()-interval '1 minute' where id=$1`, [invoiceId(1)])
    await db.query(`update public.webhook_deliveries set status='failed',attempts=4,next_attempt_at=now()+interval '55 minutes' where company_id=$1`, [id(1)])
    const older = async () => { for (const t of ['webhook_deliveries', 'domain_events']) await db.query(`update public.${t} set created_at=created_at-interval '1 hour' where company_id=$1`, [id(1)]) }
    await older(); await confirm(f)
    if (way.startsWith('undo')) {
      await undo(f); await older()
      // Provet är en transaktion, så klockan står still. Den första bekräftelsens händelse får inte dela nyckel med den andra.
      await db.query(`update public.domain_events set idempotency_key=idempotency_key||':1' where company_id=$1 and payload->>'status'='sent'`, [id(1)])
      await confirm(f)
    } else {
      await older(); await db.query(`update public.webhook_deliveries set status='skipped' where company_id=$1 and status='queued'`, [id(1)])
      await pay(1)
    }
    expect((await db.query(`select w.payload#>>'{data,status}' s,e.status first,e.payload#>>'{data,due_date}' due from public.webhook_deliveries w left join public.webhook_deliveries e on e.id=w.waits_for
      where w.company_id=$1 and w.status='queued'`, [id(1)])).rows).toEqual([{ s: way.startsWith('undo') ? 'sent' : 'paid', first: 'failed', due: '2026-04-01' }])
  })
  it('undo stops a change whose transaction began before the confirmation', async () => {
    await approved(); const f = await file(); await partner(); await fetch(f); await confirm(f)
    await db.query(`update public.customer_invoices set due_date='2026-04-01',updated_at=now()+interval '1 second' where id=$1`, [invoiceId(1)])
    await db.query(`update public.domain_events set created_at=now()-interval '1 minute' where company_id=$1 and payload->>'due_date'='2026-04-01'`, [id(1)])
    await undo(f)
    expect((await deliveries()).map(d => d.status)).toEqual(['skipped', 'skipped'])
    // En ny bekräftelse kan också ångras, trots att de första är stoppade.
    await db.query(`update public.domain_events set created_at=now()-interval '1 minute' where company_id=$1`, [id(1)])
    await db.query(`update public.customer_invoices set updated_at=now()+interval '2 seconds' where id=$1`, [invoiceId(1)])
    await confirm(f)
    expect(await refused(() => undo(f))).toBe('no error')
  })
  it('undo also stops a change made while it waits', async () => {
    await approved(); const f = await file(); await partner(); await fetch(f); await confirm(f)
    await db.query(`update gridex_invoice_file_archive.handoffs set confirmed_at=now()-interval '1 second'`)
    await db.query(`update public.customer_invoices set due_date='2026-04-01',updated_at=now()+interval '1 second' where id=$1`, [invoiceId(1)])
    expect((await deliveries()).map(d => d.status)).toEqual(['queued', 'queued'])
    await undo(f)
    expect((await deliveries()).map(d => d.status)).toEqual(['skipped', 'skipped'])
  })
})

describe('the order of locks', () => {
  it('is company, item, invoice in both the credit and undo', async () => {
    const order = async (name: string, marks: string[]) => { const body = await value<string>('select prosrc from pg_proc where proname=$1', [name]); return marks.map(mark => body.indexOf(mark)) }
    const credit = await order('gridex_issue_single_invoice_credit_v1', ['FROM public.companies c WHERE c.id = p_company_id FOR SHARE', 'FROM public.invoice_export_items e WHERE', 'SELECT * INTO invoice FROM public.customer_invoices'])
    const back = await order('gridex_undo_invoice_file_handoff_v1', ['lock_handoff_v1', 'FROM public.invoice_export_items e WHERE', 'FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = ANY(invoices) ORDER BY'])
    for (const found of [credit, back]) { expect(Math.min(...found)).toBeGreaterThanOrEqual(0); expect(found).toEqual([...found].sort((x, y) => x - y)) }
  })
})

describe('the lines of the invoice', () => {
  it.each(PROVIDERS)('are written once at approval from the locked price, for %s', async provider => {
    await approved(1, provider)
    expect(await lines()).toEqual([{ d: 'Elhandel', inc: 875 }, { d: 'Månadsavgift', inc: 125 }])
    const f = await file(1, provider); await fetch(f); await confirm(f)
    expect(await lines()).toHaveLength(2)
    expect(await lines(2)).toEqual([])
  })
  it('are not written when they do not add up to the invoice', async () => {
    await approved(1, 'file_export', [['Elhandel', 700]])
    expect(await lines()).toEqual([])
    expect(await tasks()).toEqual([{ company_id: id(1), customer_id: id(21), status: 'open', invoice: invoiceId(1), description: expect.stringMatching(/875,00 kr\. Fakturan är på 1000,00 kr/) }])
    // Samma fråga en gång, och den stängs när raderna finns.
    await db.query(`update public.pricing_preview_lines set amount_ex_vat=800,vat_amount=200,amount_inc_vat=1000 where company_id=$1`, [id(1)])
    const f = await file(); await fetch(f); await confirm(f)
    expect(await lines()).toHaveLength(1)
    expect(await tasks()).toEqual([expect.objectContaining({ status: 'completed' })])
  })
  it('make no task when they add up', async () => {
    await approved(); await approved(2)
    expect(await tasks()).toEqual([])
  })
  it('are added at the confirmation for an invoice approved earlier', async () => {
    await approved(); await db.query('delete from public.customer_invoice_lines where invoice_id=$1', [invoiceId(1)])
    const f = await file(); await fetch(f); await confirm(f)
    expect(await lines()).toHaveLength(2)
  })
})

describe('the confirmation that the file has been handed over', () => {
  it.each(PROVIDERS)('makes the invoice sent with the dates of the file, for %s only in its own company', async provider => {
    await approved(1, provider); await approved(2, provider)
    const f = await file(1, provider), other = await file(2, provider)
    expect(await state()).toMatchObject({ status: 'draft', item: 'pending', provider: 'file_created', events: 0, outbox: null })
    expect(PORTAL_PUBLISHED_INVOICE_STATUSES).not.toContain('draft')
    await fetch(f)
    expect(await state()).toMatchObject({ status: 'draft' })
    expect(await confirm(f)).toMatchObject({ existing: false, undoOpen: true })
    expect(await state()).toEqual({ status: 'sent', issued: dates.invoice_date, due: dates.due_date, item: 'sent', provider: 'exported_to_file', file: true, run: 'sent', locked: expect.any(Boolean), events: 1, outbox: ['queued'] })
    expect(PORTAL_PUBLISHED_INVOICE_STATUSES).toContain('sent')
    expect(await state(2)).toMatchObject({ status: 'draft', events: 0 })
    expect(await value('select public.gridex_read_invoice_file_handoffs_v1($1,$2)', [id(1), [f, other]])).toEqual([expect.objectContaining({ fileId: f, fetched: true })])
  })
  it('settles an invoice with nothing to pay without a due date, and undo restores it', async () => {
    await approved(1, 'file_export', [['Elhandel', 32]], 'F-1', 40)
    const f = await file(); await fetch(f); const before = await state(); await confirm(f)
    expect(await state()).toMatchObject({ status: 'paid', issued: dates.invoice_date, due: null, item: 'sent' })
    await undo(f)
    expect(await state()).toMatchObject({ status: 'draft', issued: before.issued, item: 'pending' })
    await confirm(f); await creditAll()
    expect(await balance()).toBe(6000)
  })
  it('uses the recorded dates in a mixed file, and leaves the consolidated invoice to its own flow', async () => {
    await approved(); const f = await file(), group = id(1900)
    await db.exec('set session_replication_role=replica')
    await db.query(`update public.invoice_export_files set preparation_kind='mixed_neutral_v1',rows='[{"kind":"individual","invoice":{}},{"kind":"group","invoice":{}}]' where id=$1`, [f])
    await db.query('insert into gridex_invoice_file_archive.mixed_members(company_id,file_id,position,item_id,group_invoice_id) values ($1,$2,1,$3,null),($1,$2,2,null,$4)', [id(1), f, itemId(1), group])
    await db.query('delete from public.invoice_due_date_rule_records where invoice_id=$1', [invoiceId(1)])
    await db.query('insert into public.invoice_export_file_transfers(company_id,file_id,transferred_by) values ($1,$2,$3)', [id(1), f, id(11)])
    await db.exec('set session_replication_role=origin')
    expect(await refused(() => confirm(f))).toBe('invoice_file_dates_missing')
    await db.exec('set session_replication_role=replica')
    await db.query(`insert into public.invoice_due_date_rule_records(company_id,invoice_id,send_date,payment_days,consumer,due_date,rule) values ($1,$2,'2026-02-06',30,true,'2026-03-28','consumer_earliest_28th')`, [id(1), invoiceId(1)])
    await db.exec('set session_replication_role=origin')
    await confirm(f)
    expect(await state()).toMatchObject({ status: 'sent', issued: '2026-02-06', due: '2026-03-28', events: 1 })
    await undo(f)
    expect(await state()).toMatchObject({ status: 'draft', outbox: ['skipped'] })
    await db.exec('set session_replication_role=replica')
    await db.query('delete from gridex_invoice_file_archive.mixed_members where file_id=$1 and item_id is not null', [f])
    await db.exec('set session_replication_role=origin')
    expect(await refused(() => confirm(f))).toBe('invoice_file_handoff_only_groups')
  })
  it('changes nothing on a second click', async () => {
    const f = await handed(), before = await state()
    expect(await confirm(f)).toMatchObject({ existing: true })
    expect(await state()).toEqual(before)
    expect(await value('select count(*)::int from gridex_invoice_file_archive.handoffs')).toBe(1)
  })
  it('says so when the file has no receipt', async () => {
    await approved(); const f = await file(); await fetch(f)
    await db.exec('set session_replication_role=replica'); await db.query('delete from gridex_invoice_file_archive.receipts where file_id=$1', [f]); await db.exec('set session_replication_role=origin')
    expect(await refused(() => confirm(f))).toBe('invoice_file_receipt_missing')
    expect(await state()).toMatchObject({ status: 'draft' })
    for (const code of ['invoice_file_receipt_missing', 'invoice_file_handoff_month_locked']) expect(invoiceFileHandoffMessage(code)).not.toBe(invoiceFileHandoffMessage('okänd'))
  })
  it('needs a fetched file, the permission and the own company', async () => {
    await approved(); const f = await file()
    expect(await refused(() => confirm(f))).toBe('invoice_file_not_fetched')
    await fetch(f)
    expect(await refused(() => confirm(f, 1, id(12)))).toContain('invoice_export_hold_forbidden')
    expect(await refused(() => confirm(f, 2))).toBe('invoice_file_not_found')
    await db.exec(`set session_replication_role=replica; update public.companies set is_paused=true where id='${id(1)}'; set session_replication_role=origin`)
    expect(await refused(() => confirm(f))).toBe('invoice_file_handoff_company_not_operational')
    expect(await state()).toMatchObject({ status: 'draft', events: 0 })
  })
  it('refuses a stopped file and never puts a sent invoice in a new file', async () => {
    await approved(); const f = await file(); await fetch(f)
    await db.exec('savepoint start_point; set session_replication_role=replica')
    await db.query('insert into public.invoice_export_file_stops(company_id,file_id,stopped_by,held_item_ids,held_group_invoice_ids,released_item_ids,released_group_invoice_ids,mixed_members) values ($1,$2,$3,array[$4::uuid],array[]::uuid[],array[]::uuid[],array[]::uuid[],$5)', [id(1), f, id(11), itemId(1), '[]'])
    await db.exec('set session_replication_role=origin')
    expect(await refused(() => confirm(f))).toBe('invoice_file_handoff_not_possible')
    await db.exec('rollback to savepoint start_point')
    expect(await refused(() => file())).toMatch(/^invoice_file_/)
    await confirm(f)
    expect(await refused(() => file())).toMatch(/^invoice_file_/)
    await undo(f)
    expect(await refused(() => file())).toMatch(/^invoice_file_/)
  })
})

describe('undo', () => {
  it('puts everything back once, and the file can be confirmed again', async () => {
    await approved(); const f = await file(); await fetch(f); const before = await state()
    await confirm(f)
    expect(await undo(f)).toMatchObject({ existing: false, confirmedAt: null, confirmable: true })
    expect(await state()).toEqual({ ...before, events: 1, outbox: ['skipped'] })
    expect(await undo(f)).toMatchObject({ existing: true })
    await confirm(f)
    expect(await state()).toMatchObject({ status: 'sent', events: 2, outbox: expect.arrayContaining(['skipped', 'queued']) })
  })
  it('leaves the guard that a sent item never becomes sendable', async () => {
    const f = await handed(); await undo(f); await confirm(f)
    expect(await refused(() => db.query(`update public.invoice_export_items set status='pending' where id=$1`, [itemId(1)]))).not.toBe('no error')
  })
  it.each([
    ['the time is up', (f: string): Promise<unknown> => age(f)],
    ['the invoice is paid', () => db.query(`update public.customer_invoices set status='paid',paid_at=now() where id=$1`, [invoiceId(1)])],
    ['the invoice is credited in part', async () => creditAll(1, JSON.stringify([{ line_id: await value<string>('select id from public.customer_invoice_lines where invoice_id=$1 order by sort_order limit 1', [invoiceId(1)]), amount_ex_vat: '100' }]))],
    ['the event has been delivered', () => db.query(`update public.event_outbox set status='sent' where payload->>'event_type'='invoice.sent'`)],
  ])('is closed when %s', async (_reason, happen) => {
    const f = await handed()
    await happen(f)
    const before = await state()
    expect(await refused(() => undo(f))).toBe('invoice_file_handoff_undo_closed')
    expect(await state()).toEqual(before)
  })
  it('is only for the own company', async () => {
    const f = await handed()
    expect(await refused(() => undo(f, 2))).toBe('invoice_file_not_found')
    expect(await refused(() => undo(f, 1, id(12)))).toContain('invoice_export_hold_forbidden')
  })
})

describe('after the confirmation', () => {
  it.each(PROVIDERS)('the invoice can be credited and the production amount returns, for %s', async provider => {
    await handed(1, provider)
    expect(await balance()).toBe(0)
    expect((await creditAll()).remainingAmountIncVat).toBe('0.00')
    expect(await state()).toMatchObject({ status: 'credited' })
    expect(await balance()).toBe(6000)
  })
  it('an invoice without a number still cannot be credited', async () => {
    await approved(1, 'file_export', undefined, null); const f = await file(); await fetch(f); await confirm(f)
    expect(await refused(() => creditAll())).toMatch(/^single_invoice_credit_/)
    expect(await balance()).toBe(0)
  })
  it('the month lock and the older status wait until the undo time is over', async () => {
    const f = await handed()
    expect([await due('period'), await due('legacy')]).toEqual([[], []])
    await age(f)
    expect([await due('period'), (await due('legacy')).length]).toEqual([[f], (await value<string>('select status from gridex_invoice_file_archive.legacy_projection_jobs where file_id=$1', [f])) === 'pending' ? 1 : 0])
    expect(await value<{ status: string; reason: string | null }>('select public.gridex_reconcile_invoice_export_period_v1($1,$2)', [id(1), f])).not.toMatchObject({ reason: 'awaiting_verified_handoff' })
  })
  it('a file that nobody has confirmed keeps waiting', async () => {
    await approved(); const f = await file(); await fetch(f)
    expect(await due('period')).toEqual([])
    expect(await value<{ status: string; reason: string }>('select public.gridex_reconcile_invoice_export_period_v1($1,$2)', [id(1), f])).toMatchObject({ status: 'pending', reason: 'awaiting_verified_handoff' })
  })
})

describe('the button', () => {
  const base = { fileId: 'f', fetched: true, confirmable: true, confirmedAt: null, undoUntil: null, undoOpen: false }
  const html = (handoff: typeof base | (Omit<typeof base, 'confirmedAt' | 'undoUntil'> & { confirmedAt: string; undoUntil: string }) | null, canChange = true) =>
    renderToStaticMarkup(createElement(InvoiceFileHandoffControl, { fileId: 'f', billingMonth: '2026-01', handoff, canChange }))
  it('follows the state of the file and the permission', () => {
    expect(html(base)).toContain('>Bekräfta att filen är lämnad</button>')
    expect(html(base, false)).not.toContain('<button')
    expect(html({ ...base, fetched: false })).toContain('Hämta filen först')
    expect(html({ ...base, confirmable: false })).toBe('')
    const done = { ...base, confirmedAt: '2026-02-05T10:00:00Z', undoUntil: '2026-02-05T10:15:00Z', undoOpen: true }
    expect(html(done)).toContain('>Ångra</button>')
    expect(html({ ...done, undoOpen: false })).not.toContain('<button')
    expect(html(null)).toContain('kunde inte läsas')
  })
})
