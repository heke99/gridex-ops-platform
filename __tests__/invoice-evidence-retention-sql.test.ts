// Gallring: saved invoice copies and approved estimates leave when their time has passed, never before (20261224892100),
// and so does the free text of manual invoice lines (20261224998300).
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => `89210000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [A, B, customer, held, restricted, staff] = [1, 2, 3, 4, 5, 6].map(id)
const year = new Date().getUTCFullYear()
let db: PGlite
const rows = async <T,>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
async function insert(table: string, value: Record<string, unknown>) {
  const columns = Object.keys(value).map(key => `"${key}"`).join(',')
  await db.query(`insert into ${table}(${columns}) select ${columns} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(value)])
}
async function fixture(run: () => Promise<unknown>) {
  await db.exec('set session_replication_role = replica')
  try { await run() } finally { await db.exec('set session_replication_role = origin') }
}
const body = Buffer.from(`%PDF-1.4\n${'.'.repeat(200)}\n%%EOF`)
async function copy(n: number, company: string, owner: string, event: string, paid: string | null = null) {
  await insert('public.customer_invoices', { id: id(n), company_id: company, customer_id: owner, source_system: 'manual', status: 'paid', currency: 'SEK', invoice_number: `F-${n}`,
    invoice_reference: `R-${n}`, partner_invoice_reference: `P-${n}`, issued_at: event, paid_at: paid, due_date: event.slice(0, 10), metadata: {}, created_at: event, updated_at: event })
  await db.query(`insert into gridex_invoice_copies.copies(company_id, document_kind, document_id, invoice_id, body, body_sha256, created_at)
    values ($1, 'invoice', $2, $2, $3, encode(sha256($3), 'hex'), $4)`, [company, id(n), body, event])
}
async function estimate(n: number, periodEnd: string) {
  await db.query(`insert into gridex_consumption_estimates.approvals select (jsonb_populate_record(null::gridex_consumption_estimates.approvals, $1)).*`, [JSON.stringify({ id: id(n), company_id: A, customer_id: customer,
    period_end: periodEnd, approved_at: periodEnd })])
}
/** A manual line with free text about the customer; `run` is the calculation that used it. */
async function manualLine(n: number, at: string, status: string, run: string | null = null, owner = customer) {
  await insert('gridex_invoice_groups.manual_invoice_lines', { id: id(n), company_id: A, customer_id: owner, customer_contract_id: id(80), request_key: id(n), kind: 'compensation', description: 'Avbrott', amount_ex_vat: -100, vat_rate: 0,
    reason: 'Kunden ringde', status, created_by: staff, created_by_label: 'Test', created_at: at, decided_by: id(7), decided_by_label: 'Test 2', decided_at: at, applied_pricing_run_id: run, applied_at: run && at })
}
async function purge(company: string, dryRun: boolean, role = 'service_role') {
  await db.exec(`select set_config('request.jwt.claims', '{"role":"${role}"}', false); set role ${role}`)
  try { return (await rows<{ r: unknown }>('select public.gridex_purge_invoice_evidence_v1($1,$2,$3) r', [company, staff, dryRun]))[0].r }
  finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
const left = async (table: string, key: string) => (await rows<{ k: string }>(`select ${key} k from ${table} order by 1`)).map(row => row.k)

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies = on')
  // As on the platform: the retention objects have their own owner. The schema export does not carry it.
  await db.exec(`alter schema gridex_ediel_retention owner to gridex_ediel_retention_owner;
    alter function gridex_ediel_retention.finance_guard_v1_2a0dd5ac4e9330f1c07d8aae314f6f3b() owner to gridex_ediel_retention_owner;`)
  for (const file of ['20261224340000_store_preliminary_reconciliation_pair.sql', '20261224640000_meter_value_billed_once.sql', '20261224890200_final_invoice_watch_and_invoice_deadline_tasks.sql',
    '20261224891200_saved_invoice_and_credit_note_copies.sql', '20261224892000_estimated_consumption_invoicing.sql', '20261224892100_invoice_copy_and_estimate_retention.sql',
    '20261224965000_manual_invoice_lines.sql', '20261224998300_manual_invoice_line_retention.sql']) await db.exec(readMigration(file))
  for (const { sql } of await rows<{ sql: string }>(`select format('alter table %s alter column %I drop not null', a.attrelid::regclass, a.attname) as sql from pg_attribute a left join pg_index i on i.indrelid = a.attrelid and i.indisprimary and a.attnum = any(i.indkey)
    where a.attrelid = 'gridex_consumption_estimates.approvals'::regclass and a.attnum > 0 and a.attnotnull and i.indrelid is null`)) await db.exec(sql)
  for (const { sql } of await rows<{ sql: string }>(`select format('alter table %s drop constraint %I', conrelid::regclass, conname) as sql from pg_constraint
    where conrelid = 'gridex_consumption_estimates.approvals'::regclass and contype = 'c'`)) await db.exec(sql)
  await fixture(async () => {
    for (const company of [A, B]) await insert('public.companies', { id: company, name: 'Testel', status: 'active', is_active: true })
    for (const [owner, hold] of [[customer, false], [held, true], [restricted, false]] as const) await insert('public.customers', { id: owner, company_id: A, status: 'archived', legal_hold: hold, metadata: {} })
    await db.exec('alter table public.customer_processing_restrictions disable trigger all')
    await db.query(`insert into public.customer_processing_restrictions select (jsonb_populate_record(null::public.customer_processing_restrictions, $1)).*`, [JSON.stringify({ id: id(90), company_id: A, customer_id: restricted, status: 'active' })])
      .catch(async () => { // Only the columns that the hold reads matter here.
        for (const { sql } of await rows<{ sql: string }>(`select format('alter table public.customer_processing_restrictions alter column %I drop not null', attname) sql from pg_attribute where attrelid = 'public.customer_processing_restrictions'::regclass and attnum > 0 and attnotnull and attname <> 'id'`)) await db.exec(sql)
        for (const { sql } of await rows<{ sql: string }>(`select format('alter table public.customer_processing_restrictions drop constraint %I', conname) sql from pg_constraint where conrelid = 'public.customer_processing_restrictions'::regclass and contype = 'c'`)) await db.exec(sql)
        await insert('public.customer_processing_restrictions', { id: id(90), company_id: A, customer_id: restricted, status: 'active' })
      })
    await copy(20, A, customer, `${year - 10}-01-15T10:00:00Z`) // the fiscal year ends at the latest in year-9: kept through year-2
    await copy(21, A, customer, `${year - 8}-01-15T10:00:00Z`) // kept through the end of this year
    await copy(22, A, customer, `${year - 10}-01-15T10:00:00Z`, `${year - 7}-02-01T10:00:00Z`) // paid late
    await copy(23, A, held, `${year - 10}-01-15T10:00:00Z`)
    await copy(24, A, restricted, `${year - 10}-01-15T10:00:00Z`)
    await copy(25, B, customer, `${year - 10}-01-15T10:00:00Z`)
    await estimate(30, `${year - 5}-02-01T00:00:00Z`) // never invoiced
    await estimate(31, `${year - 5}-03-01T00:00:00Z`) // invoiced: bookkeeping time
    await estimate(32, `${year - 1}-02-01T00:00:00Z`)
    await db.exec(`alter table gridex_billing_source.underlay_bindings disable trigger all`)
    for (const { sql } of await rows<{ sql: string }>(`select format('alter table gridex_billing_source.underlay_bindings alter column %I drop not null', a.attname) sql from pg_attribute a left join pg_index i on i.indrelid = a.attrelid and i.indisprimary and a.attnum = any(i.indkey)
      where a.attrelid = 'gridex_billing_source.underlay_bindings'::regclass and a.attnum > 0 and a.attnotnull and i.indrelid is null`)) await db.exec(sql)
    await insert('gridex_billing_source.underlay_bindings', { company_id: A, underlay_id: id(40), source_basis: { estimate: { approvalId: id(31) } } })
    await manualLine(50, `${year - 5}-02-01T00:00:00Z`, 'rejected')
    await manualLine(51, `${year - 2}-02-01T00:00:00Z`, 'rejected')
    await manualLine(52, `${year - 5}-02-01T00:00:00Z`, 'applied', id(60)) // invoiced: bookkeeping time
    await manualLine(53, `${year - 10}-02-01T00:00:00Z`, 'applied', id(60))
    await manualLine(54, `${year - 10}-02-01T00:00:00Z`, 'applied', id(61)) // on a consolidated invoice that was paid late
    await manualLine(55, `${year - 5}-02-01T00:00:00Z`, 'rejected', null, held)
    await db.query(`insert into public.pricing_runs select (jsonb_populate_record(null::public.pricing_runs, $1)).*`, [JSON.stringify({ id: id(61), company_id: A, billing_underlay_id: id(41), customer_id: customer, status: 'locked',
      total_ex_vat: 0, vat_amount: 0, total_inc_vat: 0, metadata: {}, warnings: [], errors: [], created_at: `${year - 10}-02-01T00:00:00Z`, updated_at: `${year - 10}-02-01T00:00:00Z`, energy_direction: 'consumption', settlement_type: 'invoice' })])
    await insert('gridex_invoice_groups.sources', { company_id: A, invoice_id: id(22), billing_underlay_id: id(41), snapshot: {} })
  })
}, 300_000)
afterAll(() => db?.close())

describe('retention of saved invoice copies and approved estimates', () => {
  it('counts without removing in a dry run, for this company only', async () => {
    expect(await purge(A, true)).toEqual({ mode: 'dry_run', invoiceCopies: 1, consumptionEstimates: 1, manualInvoiceLines: 2 })
    expect(await left('gridex_invoice_copies.copies', 'document_id')).toHaveLength(6)
  })
  it('removes only what has passed its time and is not held, and logs the numbers', async () => {
    expect(await purge(A, false)).toEqual({ mode: 'execute', invoiceCopies: 1, consumptionEstimates: 1, manualInvoiceLines: 2 })
    expect(await left('gridex_invoice_copies.copies', 'document_id')).toEqual([21, 22, 23, 24, 25].map(id))
    expect(await left('gridex_consumption_estimates.approvals', 'id')).toEqual([31, 32].map(id))
    expect(await left('gridex_invoice_groups.manual_invoice_lines', 'id')).toEqual([51, 52, 54, 55].map(id))
    expect(await rows('select company_id, actor_user_id, metadata from public.audit_logs where action = $1', ['invoice_evidence.purged']))
      .toEqual([{ company_id: A, actor_user_id: staff, metadata: expect.objectContaining({ invoiceCopies: 1, consumptionEstimates: 1, manualInvoiceLines: 2 }) }])
    expect(await rows('select id from public.customer_invoices')).toHaveLength(6)
    expect(await purge(A, false)).toEqual({ mode: 'execute', invoiceCopies: 0, consumptionEstimates: 0, manualInvoiceLines: 0 })
  })
  it('keeps the evidence unchangeable before its time, also for the database owner', async () => {
    for (const n of [21, 22, 23, 24]) await expect(db.query('delete from gridex_invoice_copies.copies where document_id = $1', [id(n)])).rejects.toThrow('invoice_copy_is_unchangeable')
    for (const n of [31, 32]) await expect(db.query('delete from gridex_consumption_estimates.approvals where id = $1', [id(n)])).rejects.toThrow('consumption_estimate_is_unchangeable')
    await expect(db.exec('update gridex_invoice_copies.copies set created_at = now()')).rejects.toThrow('invoice_copy_is_unchangeable')
  })
  it('does not save a purged copy again', async () => {
    await db.query(`insert into gridex_invoice_copies.copies(company_id, document_kind, document_id, invoice_id, body, body_sha256) values ($1, 'invoice', $2, $2, $3, encode(sha256($3), 'hex'))`, [A, id(20), body])
    expect(await left('gridex_invoice_copies.copies', 'document_id')).not.toContain(id(20))
  })
  it('removes what has passed its time when the customer is anonymized', async () => {
    await db.exec('alter table gridex_invoice_copies.copies disable trigger user')
    await db.query(`insert into gridex_invoice_copies.copies(company_id, document_kind, document_id, invoice_id, body, body_sha256, created_at) values ($1, 'invoice', $2, $2, $3, encode(sha256($3), 'hex'), $4)`, [A, id(20), body, `${year - 10}-01-15T10:00:00Z`])
    await db.exec('alter table gridex_invoice_copies.copies enable trigger user')
    await db.exec(`alter table public.customers disable trigger user; alter table public.customers enable trigger customers_invoice_evidence_anonymized`)
    await db.query('update public.customers set anonymized_at = now() where id = $1', [customer])
    expect(await left('gridex_invoice_copies.copies', 'document_id')).toEqual([21, 22, 23, 24, 25].map(id))
  })
  it('is closed to everyone but the job', async () => {
    for (const role of ['anon', 'authenticated']) await expect(purge(A, true, role)).rejects.toThrow(/permission denied/)
  })
})
