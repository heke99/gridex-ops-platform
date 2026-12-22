// N32, N26: the final invoice watch closes only when the invoice is issued; near invoice deadlines become staff tasks
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const port = vi.hoisted(() => ({ rpc: vi.fn(), roster: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: () => {
  const q = { in: () => q, lte: () => q, limit: async () => ({ data: [], error: null }) }
  return q
} }))
vi.mock('@/lib/analytics/cron', async original => ({ ...await original<object>(), listAnalyticsCompanyIds: port.roster }))
import { GET } from '@/app/api/cron/billing/invoice-deadlines/route'
import { alertOverdueMeterValues, invoiceCadenceDeadlines, runInvoiceDeadlineControl } from '@/lib/billing/invoiceDeadlineControl'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), customer = id(3), point = id(4), otherPoint = id(5), period = id(6), contract = id(7)
let db: PGlite
const rows = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.customers (id uuid primary key, company_id uuid, customer_type text);
    create table public.customer_supply_periods (id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, contract_id uuid, customer_contract_id uuid,
      start_date date, end_date date, actual_start_date date, actual_end_date date, status text);
    create table public.billing_underlays (id uuid primary key, company_id uuid, metering_point_id uuid, contract_id uuid);
    create schema gridex_billing_source; create schema gridex_invoice_groups;
    create table gridex_invoice_groups.drafts (company_id uuid, invoice_id uuid, environment text);
    create table gridex_invoice_groups.sources (company_id uuid, invoice_id uuid, billing_underlay_id uuid, snapshot jsonb);
    create table public.invoice_export_items (id uuid primary key, company_id uuid, environment text);
    create table public.customer_invoices (id uuid primary key default gen_random_uuid(), company_id uuid, customer_id uuid, contract_id uuid, customer_contract_id uuid, billing_underlay_id uuid,
      invoice_export_item_id uuid, period_start date, period_end date, issued_at timestamptz, status text);
    create table public.customer_legal_records (id uuid primary key default gen_random_uuid(), company_id uuid, customer_id uuid, contract_id uuid, metering_point_id uuid, kind text,
      occurred_on date, due_by date, closed_at timestamptz, details jsonb default '{}', legal_basis text);
    create table public.customer_operation_tasks (id uuid primary key default gen_random_uuid(), company_id uuid, customer_id uuid, metering_point_id uuid, task_type text, status text default 'open',
      priority text, title text, description text, due_at timestamptz, resolved_at timestamptz, updated_at timestamptz, metadata jsonb default '{}');
    create schema gridex_received_sources;
    create function gridex_received_sources.supply_end_retracted_v1(uuid, uuid, uuid, uuid, uuid, text, text) returns boolean language sql as $$ select $4 = '${id(99)}'::uuid $$;
    create function public.gridex_final_invoice_watch_from_task_v1() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger customer_operation_tasks_final_invoice_watch after insert or update of status on public.customer_operation_tasks for each row execute function public.gridex_final_invoice_watch_from_task_v1();
  `)
  await db.exec(readFileSync('supabase/migrations/20261222890200_final_invoice_watch_and_invoice_deadline_tasks.sql', 'utf8'))
  await db.exec('set check_function_bodies = on')
  await db.exec(readFileSync('supabase/migrations/20261222998200_consolidated_invoices_in_deadline_control.sql', 'utf8'))
  await db.exec(`insert into public.customers values ('${customer}','${A}','private');
    insert into public.billing_underlays values ('${id(10)}','${A}','${point}'), ('${id(11)}','${A}','${otherPoint}');
    insert into public.invoice_export_items values ('${id(20)}','${A}','test'), ('${id(21)}','${A}','production')`)
}, 60_000)
afterAll(() => db?.close())
beforeEach(async () => {
  await db.exec('delete from public.customer_operation_tasks; delete from public.customer_legal_records; delete from public.customer_invoices; delete from public.customer_supply_periods; delete from gridex_invoice_groups.drafts; delete from gridex_invoice_groups.sources')
  port.rpc.mockReset()
})

const openTask = async (extra: Record<string, unknown> = {}) => (await rows<{ id: string }>(`insert into public.customer_operation_tasks (company_id, customer_id, metering_point_id, task_type, metadata)
  values ($1,$2,$3,'final_invoice_pending',$4) returning id`, [A, customer, point, { supply_end_date: '2026-10-31', last_billing_day: '2026-10-30', ...extra }]))[0].id
const closed = async () => (await rows<{ c: boolean }>('select closed_at is not null c from public.customer_legal_records')).map(row => row.c)
const invoice = (values: Record<string, unknown> = {}) => {
  const row = { company_id: A, customer_id: customer, billing_underlay_id: id(10), invoice_export_item_id: id(21), period_start: '2026-10-01', period_end: '2026-10-30', status: 'sent', issued_at: '2026-11-10T10:00:00Z', ...values }
  return db.query(`insert into public.customer_invoices (${Object.keys(row).join(',')}) values (${Object.keys(row).map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
}

/** A consolidated invoice: no underlay, contract or export item of its own; two facilities in its sources. */
async function consolidated(environment = 'production', company = A) {
  const key = id(500 + (await rows('select from public.customer_invoices')).length)
  await invoice({ id: key, company_id: company, billing_underlay_id: null, invoice_export_item_id: null, status: 'draft' })
  await db.query('insert into gridex_invoice_groups.drafts values ($1,$2,$3)', [company, key, environment])
  for (const [underlay, end] of [[id(10), '2026-10-30'], [id(11), '2026-10-15']]) await db.query('insert into gridex_invoice_groups.sources values ($1,$2,$3,$4)',
    [company, key, underlay, { contractId: contract, periodStart: '2026-10-01', periodEnd: end }])
  await db.query(`update public.customer_invoices set status='issued' where id=$1`, [key])
}

describe('final invoice watch', () => {
  it('is closed by a consolidated invoice with the facility, not by one in the test environment or for another facility', async () => {
    await openTask()
    await consolidated('test')
    expect(await closed()).toEqual([false])
    await openTask({ last_billing_day: '2026-10-30' })
    await db.query('update public.customer_legal_records set metering_point_id=$1', [otherPoint])
    await consolidated()
    // The other facility was only billed until 15 October.
    expect(await closed()).toEqual([false])
    await db.query('update public.customer_legal_records set metering_point_id=$1', [point])
    expect(await rows('select public.gridex_open_invoice_deadline_tasks_v1($1,$2,$3) n', [A, '2026-12-01', '[]'])).toEqual([{ n: 0 }])
    await consolidated()
    expect(await closed()).toEqual([true])
  })
  it('stays open when the task is marked done without an issued invoice, and closes when it is issued', async () => {
    const task = await openTask()
    await db.query(`update public.customer_operation_tasks set status='done' where id=$1`, [task])
    expect(await closed()).toEqual([false])
    await invoice({ status: 'draft' })
    await invoice({ billing_underlay_id: id(11) })
    await invoice({ period_start: '2026-09-01', period_end: '2026-09-30' })
    await invoice({ invoice_export_item_id: id(20) })
    await invoice({ company_id: B })
    expect(await closed()).toEqual([false])
    await db.exec(`update public.customer_invoices set status='sent' where status='draft'`)
    expect(await closed()).toEqual([true])
  })
  it('closes with the task when the supply end has been retracted', async () => {
    const task = await openTask({ source_end_message_id: id(99), supply_period_id: period })
    await db.query(`update public.customer_operation_tasks set status='cancelled' where id=$1`, [task])
    expect(await closed()).toEqual([true])
  })
  it('uses the task\'s last billing day for a watch opened before the migration', async () => {
    await openTask()
    await db.exec(`update public.customer_legal_records set details = '{}'`)
    await invoice()
    expect(await closed()).toEqual([true])
    await db.exec('update public.customer_legal_records set closed_at = null')
    expect(await rows('select public.gridex_open_invoice_deadline_tasks_v1($1,$2,$3) n', [A, '2026-12-20', '[]'])).toEqual([{ n: 0 }])
  })
  it('opens one critical task fourteen days before the last day, once, and closes it with the invoice', async () => {
    await openTask()
    const run = async (company: string, today: string) => (await rows<{ n: number }>('select public.gridex_open_invoice_deadline_tasks_v1($1,$2,$3) n', [company, today, '[]']))[0].n
    expect(await run(A, '2026-11-27')).toBe(0)
    expect(await run(B, '2026-11-28')).toBe(0)
    expect(await run(A, '2026-11-28')).toBe(1)
    expect(await run(A, '2026-12-20')).toBe(0)
    const [task] = await rows<Record<string, unknown>>(`select status, priority, description, due_at::timestamptz at time zone 'Europe/Stockholm' = '2026-12-13'::timestamp due from public.customer_operation_tasks where task_type='invoice_deadline'`)
    expect(task).toMatchObject({ status: 'open', priority: 'critical', due: true, description: expect.stringContaining('senast 2026-12-12') })
    await invoice()
    expect(await rows(`select status from public.customer_operation_tasks where task_type='invoice_deadline'`)).toEqual([{ status: 'done' }])
  })
})

describe('invoice at least quarterly', () => {
  const supply = (start: string, company = A, end: string | null = null) => db.query('insert into public.customer_supply_periods (id,company_id,customer_id,metering_point_id,contract_id,start_date,end_date,status) values ($1,$2,$3,$4,$5,$6,$7,$8)',
    [period, company, customer, point, contract, start, end, 'active'])
  const candidates = async (company: string, today: string) => (await rows<{ c: never[] }>('select public.gridex_invoice_cadence_candidates_v1($1,$2) c', [company, today]))[0].c

  it('creates one task in time through the real functions, for the own company only', async () => {
    await supply('2026-06-01')
    await invoice({ issued_at: '2026-09-30T22:30:00Z' })
    port.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => ({ error: null, data: name === 'gridex_invoice_cadence_candidates_v1'
      ? await candidates(args.p_company_id as string, args.p_today as string)
      : (await rows<{ n: number }>('select public.gridex_open_invoice_deadline_tasks_v1($1,$2,$3) n', [args.p_company_id, args.p_today, JSON.stringify(args.p_cadence)]))[0].n }))
    // Latest invoice 2026-10-01 Swedish time: the next one is due by 2026-12-31.
    expect(await runInvoiceDeadlineControl({ companyId: A, now: new Date('2026-12-09T08:00:00Z') })).toEqual({ created: 0 })
    expect(await runInvoiceDeadlineControl({ companyId: B, now: new Date('2026-12-10T08:00:00Z') })).toEqual({ created: 0 })
    expect(await runInvoiceDeadlineControl({ companyId: A, now: new Date('2026-12-10T08:00:00Z') })).toEqual({ created: 1 })
    expect(await runInvoiceDeadlineControl({ companyId: A, now: new Date('2026-12-11T08:00:00Z') })).toEqual({ created: 0 })
    expect(await rows('select company_id, title, metadata->>\'last_day\' d from public.customer_operation_tasks')).toEqual([{ company_id: A, title: 'Fakturan dröjer', d: '2026-12-31' }])
    const foreign = JSON.stringify([{ supply_period_id: period, window_start: '2026-01-01', last_day: '2026-03-31' }])
    expect(await rows('select public.gridex_open_invoice_deadline_tasks_v1($1,$2,$3) n', [B, '2026-12-11', foreign])).toEqual([{ n: 0 }])
  })
  it('counts a consolidated invoice as the latest invoice', async () => {
    await supply('2026-06-01')
    expect(await candidates(A, '2026-12-10')).toMatchObject([{ last_issued_on: null }])
    await consolidated('test')
    expect(await candidates(A, '2026-12-10')).toMatchObject([{ last_issued_on: null }])
    await consolidated()
    await db.exec(`update public.customer_invoices set issued_at='2026-12-01T08:00:00Z'`)
    expect(await candidates(A, '2026-12-10')).toEqual([])
  })
  it('leaves an ended delivery to the final invoice', async () => {
    await supply('2026-06-01', A, '2026-10-31')
    expect(await candidates(A, '2026-12-10')).toEqual([])
  })
  it('counts from the delivery start when nothing has been invoiced', () => {
    const row = { supply_period_id: period, customer_id: customer, metering_point_id: point, contract_id: null, delivery_start: '2026-09-15', last_issued_on: null, consumer: true }
    expect(invoiceCadenceDeadlines(A, '2026-12-22', [row])).toEqual([{ supply_period_id: period, window_start: '2026-09-15', last_day: '2026-12-14' }])
  })
  it('refuses signed-in users', async () => {
    const grants = await rows<{ a: boolean; b: boolean }>(`select has_function_privilege('authenticated','public.gridex_open_invoice_deadline_tasks_v1(uuid,date,jsonb)','execute') a,
      has_function_privilege('anon','public.gridex_invoice_cadence_candidates_v1(uuid,date)','execute') b`)
    expect(grants).toEqual([{ a: false, b: false }])
  })
})

it('alerts only when meter values became overdue', async () => {
  port.rpc.mockResolvedValue({ error: null })
  await alertOverdueMeterValues({ companyId: A, overdue: 0, measurementDay: '2026-12-21' })
  expect(port.rpc).not.toHaveBeenCalled()
  await alertOverdueMeterValues({ companyId: A, overdue: 2, measurementDay: '2026-12-21' })
  expect(port.rpc).toHaveBeenCalledWith('gridex_upsert_dashboard_alert_v1', expect.objectContaining({ p_company: A, p_alert_type: 'metering_values_overdue' }))
})

describe('the daily job', () => {
  beforeEach(() => { vi.stubEnv('CRON_SECRET', 'synthetic'); vi.useFakeTimers(); port.roster.mockResolvedValue([A, B]) })
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks() })
  const call = (authorization = 'Bearer synthetic') => GET(new NextRequest('https://example.test/api/cron/billing/invoice-deadlines', { headers: { authorization } }))
  const COUNTS = ['gridex_open_invoice_deadline_tasks_v1', 'gridex_settle_left_manual_invoice_lines_v1', 'gridex_open_credit_refund_tasks_v1']
  const companies = () => port.rpc.mock.calls.filter(([name]) => name === 'gridex_open_invoice_deadline_tasks_v1').map(([, args]) => args.p_company_id)

  it('runs every company once at nine Swedish time and refuses other callers', async () => {
    port.rpc.mockImplementation(async (name: string) => ({ error: null, data: ['gridex_invoice_cadence_candidates_v1', 'gridex_list_credit_notes_without_customer_email_v1', 'gridex_list_missing_invoice_copies_v1'].includes(name) ? [] : 0 }))
    expect((await call('Bearer wrong')).status).toBe(401)
    for (const [time, expected] of [['2026-12-10T07:12:00Z', []], ['2026-12-10T08:12:00Z', [A, B]], ['2026-07-10T07:12:00Z', [A, B]], ['2026-07-10T08:12:00Z', []]] as const) {
      port.rpc.mockClear()
      vi.setSystemTime(new Date(time))
      expect((await call()).status).toBe(200)
      expect(companies()).toEqual(expected)
      for (const list of ['gridex_list_credit_notes_without_customer_email_v1', 'gridex_list_missing_invoice_copies_v1'])
        expect(port.rpc.mock.calls.filter(([name]) => name === list).map(([, args]) => args.p_company_id).sort()).toEqual(expected)
    }
  })
  it('checks the deadlines of every company before any mail or copy, and a failed step stops no other step', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.setSystemTime(new Date('2026-12-10T08:12:00Z'))
    const order: string[] = []
    port.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      order.push(`${name}:${args.p_company_id === A ? 'A' : 'B'}`)
      if (args.p_company_id === A && name === 'gridex_invoice_cadence_candidates_v1') return { error: new Error('synthetic failure'), data: null }
      return { error: null, data: COUNTS.includes(name) ? 0 : [] }
    })
    const response = await call()
    expect(response.status).toBe(500)
    expect((await response.json()).failed).toHaveLength(1)
    expect(order.slice(0, 3)).toEqual(['gridex_invoice_cadence_candidates_v1:A', 'gridex_invoice_cadence_candidates_v1:B', 'gridex_open_invoice_deadline_tasks_v1:B'])
    for (const list of ['gridex_list_credit_notes_without_customer_email_v1', 'gridex_list_missing_invoice_copies_v1'])
      expect(order.filter(entry => entry.startsWith(list)).sort()).toEqual([`${list}:A`, `${list}:B`])
  })
  it('starts no mail or copy when the time is used, but has checked every deadline', async () => {
    vi.setSystemTime(new Date('2026-12-10T08:12:00Z'))
    port.rpc.mockImplementation(async (name: string) => {
      if (name === 'gridex_open_invoice_deadline_tasks_v1') vi.setSystemTime(Date.now() + 150_000)
      return { error: null, data: COUNTS.includes(name) ? 0 : [] }
    })
    const response = await call()
    expect(companies()).toEqual([A, B])
    expect(await response.json()).toMatchObject({ ok: true, postponed: 8 })
    expect(port.rpc.mock.calls.map(([name]) => name)).not.toContain('gridex_list_missing_invoice_copies_v1')
  })
  it('continues with the next company and reports the failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.setSystemTime(new Date('2026-12-10T08:12:00Z'))
    port.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => args.p_company_id === A ? { error: new Error('synthetic failure'), data: null }
      : { error: null, data: ['gridex_invoice_cadence_candidates_v1', 'gridex_list_credit_notes_without_customer_email_v1', 'gridex_list_missing_invoice_copies_v1'].includes(name) ? [] : 0 })
    expect((await call()).status).toBe(500)
    expect(companies()).toEqual([B])
  })
})
