// finding: row 4v (samlad åtgärdsplan 2026-12-19) — credit deduction in the neutral invoice file
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { companyA, companyB, customerA, foreignNext, id, item, laterInvoice, nextInvoice, setRole,
  setupCapwayCreditFixture } from './helpers/capwayCreditFixture'
import { invoiceFileCreditSection, renderInvoiceFile, type InvoiceFileRow } from '@/lib/billing/invoiceFileExport'

vi.mock('server-only', () => ({}))

// Owner decision 2026-12-19: the original keeps its full amount and a credit note is deducted on the next
// invoice. The neutral file now does what the Capway path does. Tables come from supabase/schema.sql and the
// migrations run unchanged; the fixture's invoices are moved to the neutral file provider.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const migrations = [
  'supabase/migrations/20261219331000_capway_credit_release_on_cancel.sql',
  'supabase/migrations/20261219332000_invoice_credit_deduction_amount_to_pay.sql',
  'supabase/migrations/20261219381000_customer_credit_balance_read.sql',
  'supabase/migrations/20261219641000_invoice_file_credit_deduction.sql',
].map(path => readFileSync(path, 'utf8'))
const filesTable = schema.match(/CREATE TABLE public\.invoice_export_files \([\s\S]*?\n\);/)![0]

let db: PGlite
afterEach(async () => { if (db && !db.closed) await db.close() })

async function setup(options: { provider?: string } = {}) {
  db = await setupCapwayCreditFixture()
  await db.exec(filesTable)
  // Every invoice of the fixture goes through the neutral file instead of Capway.
  await db.exec(`update public.invoice_export_items set provider = '${options.provider ?? 'file_export'}'`)
  for (const sql of migrations) await db.exec(sql)
  return db
}

async function deductions(invoice: string, company = companyA) {
  return (await db.query<{ value: unknown }>('select public.gridex_invoice_file_credit_deductions_v1($1,$2) as value',
    [company, invoice])).rows[0].value
}

let fileSeq = 500
// The file write: the file row first, then the export item is bound to it (as gridex_invoice_file_archive.create_file does).
async function file(invoice: string, section: Record<string, unknown> | null, company = companyA) {
  const fileId = id(fileSeq++)
  const row = { invoice_export_item_id: item(invoice), amount_inc_vat: 500, ...(section ?? {}) }
  await db.query(`insert into public.invoice_export_files(id, company_id, billing_month, environment, row_count, total_inc_vat,
    rows, rows_sha256, created_by) values ($1,$2,'2026-12','production',1,500,$3,$4,$5)`,
  [fileId, company, JSON.stringify([row]), 'c'.repeat(64), id(3)])
  await db.query('update public.invoice_export_items set export_file_id = $1 where id = $2', [fileId, item(invoice)])
  return fileId
}

async function active(invoice: string) {
  return (await db.query<{ ref: string }>(`select row_reference || ' ' || amount_inc_vat as ref
    from gridex_invoice_groups.single_credit_allocations where target_invoice_id = $1 and released_at is null
    order by row_reference`, [invoice])).rows.map(row => row.ref)
}

async function toPay(invoice: string) {
  return (await db.query<{ deducted: string | null; to_pay: string | null }>(`select credit_deducted_inc_vat::text as deducted,
    amount_to_pay_inc_vat::text as to_pay from public.customer_invoices where id = $1`, [invoice])).rows[0]
}

describe('20261219641000 invoice file credit deduction', () => {
  it('derives the same deduction as the Capway path and allocates it when the file is created', async () => {
    await setup()
    const raw = await deductions(nextInvoice)
    const section = invoiceFileCreditSection(raw, 500)
    // KR-000001 (-145) whole, KR-000002 partly: 355 of 375, so 0 kr is left to pay.
    expect(section.credit_deducted_inc_vat).toBe(500)
    expect(section.amount_to_pay_inc_vat).toBe(0)
    expect(section.credit_deductions!.map(note => [note.creditNumber, note.amountIncVat])).toEqual([
      ['KR-000001', '-145.00'], ['KR-000002', '-355.00']])
    // The TS section is exactly what the database expects in the file row.
    const expected = (await db.query<{ v: unknown }>('select gridex_invoice_groups.invoice_file_credit_rows_v1($1) as v',
      [JSON.stringify(raw)])).rows[0].v
    expect(section.credit_deductions).toEqual(expected)

    const fileId = await file(nextInvoice, section)
    expect(await active(nextInvoice)).toEqual(['KR-000001-1 -20.00', 'KR-000001-2 -125.00', 'KR-000002-1 -355.00'])
    expect(await toPay(nextInvoice)).toEqual({ deducted: '500.00', to_pay: '0.00' })
    expect((await db.query<{ d: string }>(`select distinct dispatch_entry_id::text as d from gridex_invoice_groups.single_credit_allocations`))
      .rows).toEqual([{ d: fileId }])
    // The rest of KR-000002 waits for the next invoice in the file.
    expect(invoiceFileCreditSection(await deductions(laterInvoice), 500).credit_deducted_inc_vat).toBe(20)
  })

  it('refuses a file whose row does not carry exactly the derived deduction', async () => {
    await setup()
    const section = invoiceFileCreditSection(await deductions(nextInvoice), 500)
    await expect(file(nextInvoice, { ...section, credit_deductions: section.credit_deductions!.slice(0, 1) }))
      .rejects.toMatchObject({ message: 'invoice_file_credit_deduction_changed', code: '40001' })
    await expect(file(nextInvoice, { ...section, amount_to_pay_inc_vat: 10 }))
      .rejects.toMatchObject({ message: 'invoice_file_credit_deduction_changed' })
    await expect(file(nextInvoice, { credit_deductions: [] }))
      .rejects.toMatchObject({ message: 'invoice_file_credit_deduction_changed' })
    expect(await active(nextInvoice)).toEqual([])
  })

  it('allocates nothing for a row without a deduction section (older or mixed file); the credit waits', async () => {
    await setup()
    await file(nextInvoice, null)
    expect(await active(nextInvoice)).toEqual([])
    expect(await toPay(nextInvoice)).toEqual({ deducted: null, to_pay: null })
  })

  it('gives a file made again for the same invoice the same deduction, without a second allocation', async () => {
    await setup()
    const section = invoiceFileCreditSection(await deductions(nextInvoice), 500)
    await file(nextInvoice, section)
    // The file is stopped (GDPR hold) and made again.
    await db.query('update public.invoice_export_items set export_file_id = null where id = $1', [item(nextInvoice)])
    expect(invoiceFileCreditSection(await deductions(nextInvoice), 500)).toEqual(section)
    await file(nextInvoice, section)
    expect(await active(nextInvoice)).toHaveLength(3)
  })

  it('releases the allocation when the invoice is cancelled', async () => {
    await setup()
    await file(nextInvoice, invoiceFileCreditSection(await deductions(nextInvoice), 500))
    await db.exec(`update public.customer_invoices set status = 'cancelled' where id = '${nextInvoice}'`)
    expect(await active(nextInvoice)).toEqual([])
    expect(invoiceFileCreditSection(await deductions(laterInvoice), 500).credit_deducted_inc_vat).toBe(500)
  })

  it('keeps companies apart: company B never sees or uses company A credit notes', async () => {
    await setup()
    const foreign = invoiceFileCreditSection(await deductions(foreignNext, companyB), 500)
    expect(foreign.credit_deductions!.map(note => [note.creditNumber, note.amountIncVat])).toEqual([['KR-000003', '-25.00']])
    // Company A's invoice id asked for under company B gives nothing.
    expect(await deductions(nextInvoice, companyB)).toEqual([])
    await file(foreignNext, foreign, companyB)
    expect(await active(foreignNext)).toEqual(['KR-000003-1 -25.00'])
    expect(await active(nextInvoice)).toEqual([])
  })

  it('leaves Capway and Nordfin invoices alone', async () => {
    await setup({ provider: 'nordfin' })
    expect(await deductions(nextInvoice)).toEqual([])
    await db.query('update public.invoice_export_items set export_file_id = $1 where id = $2', [id(600), item(nextInvoice)])
    expect(await active(nextInvoice)).toEqual([])
  })

  it('is callable only by the service role', async () => {
    await setup()
    await setRole(db, 'authenticated')
    await expect(deductions(nextInvoice)).rejects.toMatchObject({ message: 'invoice_file_credit_deduction_forbidden' })
  })

  it('shows staff that credit notes on file invoices are deducted automatically', async () => {
    await setup()
    await db.exec(`update public.invoice_export_items set status = 'sent' where provider = 'file_export'`)
    const rows = (await db.query<{ credit_number: string; deductible: boolean }>(
      'select credit_number, deductible from public.gridex_customer_credit_balance_v1($1,$2) order by credit_number',
      [companyA, customerA])).rows
    expect(rows).toEqual([{ credit_number: 'KR-000001', deductible: true }, { credit_number: 'KR-000002', deductible: true }])
  })
})

describe('invoice file rendering with a deduction', () => {
  const row = (extra: Partial<InvoiceFileRow>): InvoiceFileRow => ({
    invoice_export_item_id: 'item-1', invoice_number: 'F-1', invoice_reference: 'REF-1', customer_number: 'K1',
    customer_name: 'Kund', customer_type: 'private', identity_number: null, recipient: null, email: null, reference: null,
    street: null, postal_code: null, city: null, country: null, billing_month: '2026-12', period_start: '2026-11-01',
    period_end: '2026-11-30', price_area: 'SE3', kwh: 0.0000001, amount_ex_vat: 400, vat_amount: 100, amount_inc_vat: 500,
    currency: 'SEK', invoice_date: '2026-12-19', due_date: '2027-01-28', lines: [], ...extra,
  })
  const file = (rows: InvoiceFileRow[]) => ({ id: '00000000-0000-4000-8000-000000000001', billing_month: '2026-12', rows,
    rows_sha256: 'a'.repeat(64), created_at: '2026-12-19T12:00:00.000Z' })

  it('adds the deduction columns to the neutral CSV and writes numbers as plain decimals', () => {
    const csv = renderInvoiceFile(file([row({ credit_deductions: [{ creditNumber: 'KR-000001', originalInvoiceNumber: 'F-0',
      amountIncVat: '-145.00', rows: [] }], credit_deducted_inc_vat: 145, amount_to_pay_inc_vat: 355 })]), 'csv',
    'gridex_neutral_invoice_file_bytes_v2').body as string
    const [header, line] = csv.replace('\ufeff', '').trim().split('\r\n')
    expect(header.endsWith(';Fakturareferens;Avdragna kreditnotor;Kreditnotor;Att betala')).toBe(true)
    expect(line.endsWith(';REF-1;145;KR-000001 (faktura F-0) -145.00;355')).toBe(true)
    expect(line).toContain(';0.0000001;')
    expect(line).not.toMatch(/e-7/)
  })

  it('renders files without a deduction exactly as before', () => {
    const csv = renderInvoiceFile(file([row({ credit_deductions: [] })]), 'csv', 'gridex_neutral_invoice_file_bytes_v2').body as string
    expect(csv).not.toContain('Att betala')
  })
})
