// FK-06: the saved, unchangeable copy of an issued invoice and credit note (20261231891200), in the complete schema.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const io = vi.hoisted(() => ({ rpc: null as unknown as (name: string, args: Record<string, unknown>) => Promise<unknown> }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Record<string, unknown>) => io.rpc(name, args) } }))
import { listMissingInvoiceCopies, readSavedInvoiceCopy, saveInvoiceCopy } from '@/lib/billing/savedInvoiceCopy'
import { savedCreditNotePdf } from '@/lib/billing/creditNotePdf'

const id = (n: number) => `89120000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [companyA, companyB, customer, issued, draft, unnumbered, note] = [1, 2, 3, 4, 5, 6, 7].map(id)
const pdf = (content: string) => Buffer.from(`%PDF-1.4\n${content.padEnd(200, '.')}\n%%EOF`)
let db: PGlite
async function insert(table: string, value: Record<string, unknown>) {
  const columns = Object.keys(value).map(key => `"${key}"`).join(',')
  await db.query(`insert into ${table}(${columns}) select ${columns} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(value)])
}
const invoice = (invoiceId: string, more: Record<string, unknown>) => insert('public.customer_invoices', { id: invoiceId, company_id: companyA, customer_id: customer, source_system: 'manual', status: 'issued',
  currency: 'SEK', invoice_number: `F-${invoiceId.slice(-2)}`, invoice_reference: `R-${invoiceId.slice(-2)}`, partner_invoice_reference: `P-${invoiceId}`, issued_at: '2026-12-20T08:00:00Z', due_date: '2027-01-19', metadata: {}, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...more })

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies = on')
  await db.exec(readMigration('20261231891200_saved_invoice_and_credit_note_copies.sql'))
  io.rpc = async (name, args) => {
    const keys = Object.keys(args)
    await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role`)
    try {
      const result = await db.query<{ r: unknown }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')}) r`, Object.values(args))
      return { data: result.rows[0].r, error: null }
    } catch (error) { return { data: null, error } } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
  }
  await db.exec('set session_replication_role = replica')
  for (const company of [companyA, companyB]) await insert('public.companies', { id: company, name: 'Testel', status: 'active', is_active: true })
  await insert('public.customers', { id: customer, company_id: companyA, status: 'active', metadata: {} })
  await invoice(issued, {}); await invoice(draft, { status: 'draft' }); await invoice(unnumbered, { invoice_number: null })
  await insert('gridex_invoice_groups.single_credit_notes', { id: note, company_id: companyA, original_invoice_id: issued, original_invoice_number: 'F-04', credit_number: 'KR-000001', mode: 'full', idempotency_key: 'copy-key-1',
    request_sha256: 'a'.repeat(64), reason: 'Fel pris', currency: 'SEK', amount_ex_vat: -100, vat_amount: -25, amount_inc_vat: -125, issued_by: id(9), issued_at: '2026-12-21T08:00:00Z' })
  await db.exec('set session_replication_role = origin')
}, 300_000)
afterAll(() => db?.close())
beforeEach(() => vi.restoreAllMocks())

describe('the saved copy', () => {
  it('lists what is issued without a copy: invoice and credit note, never a draft or an invoice without a number', async () => {
    expect(await listMissingInvoiceCopies(companyA, new Date('2026-12-15T00:00:00Z'))).toEqual([
      { kind: 'invoice', documentId: issued, invoiceId: issued, customerId: customer }, { kind: 'credit_note', documentId: note, invoiceId: issued, customerId: customer }])
    expect(await listMissingInvoiceCopies(companyA, new Date('2026-12-22T00:00:00Z'))).toEqual([])
    expect(await listMissingInvoiceCopies(companyB, new Date('2026-12-15T00:00:00Z'))).toEqual([])
  })

  it('keeps the first document: a later one, with a new address, changes nothing', async () => {
    expect(await readSavedInvoiceCopy(companyA, 'invoice', issued)).toBeNull()
    expect(await saveInvoiceCopy(companyA, 'invoice', issued, pdf('Gamla gatan 1'))).toEqual(pdf('Gamla gatan 1'))
    expect(await saveInvoiceCopy(companyA, 'invoice', issued, pdf('Nya gatan 2'))).toEqual(pdf('Gamla gatan 1'))
    expect(await readSavedInvoiceCopy(companyA, 'invoice', issued)).toEqual(pdf('Gamla gatan 1'))
    expect(await readSavedInvoiceCopy(companyB, 'invoice', issued)).toBeNull()
    for (const sql of ['update gridex_invoice_copies.copies set created_at = now()', 'delete from gridex_invoice_copies.copies', 'truncate gridex_invoice_copies.copies'])
      await expect(db.exec(sql), sql).rejects.toThrow('invoice_copy_is_unchangeable')
  })

  it('refuses drafts, invoices without a number, another company and other content than a PDF', async () => {
    await expect(saveInvoiceCopy(companyA, 'invoice', draft, pdf('x'))).rejects.toThrow('invoice_copy_document_not_issued')
    await expect(saveInvoiceCopy(companyA, 'invoice', unnumbered, pdf('x'))).rejects.toThrow('invoice_copy_document_not_issued')
    await expect(saveInvoiceCopy(companyB, 'credit_note', note, pdf('x'))).rejects.toThrow('invoice_copy_document_not_issued')
    await expect(saveInvoiceCopy(companyA, 'credit_note', note, Buffer.from('<html>'.repeat(40)))).rejects.toThrow(/check constraint/)
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`)
      try { await expect(db.query('select public.gridex_read_invoice_copy_v1($1,$2,$3)', [companyA, 'invoice', issued])).rejects.toThrow(/permission denied/) } finally { await db.exec('reset role') }
    }
  })

  it('makes a credit note once: the seller as it was then is what the customer gets later', async () => {
    const input = (street: string) => ({ note: { creditNoteId: note, creditNumber: 'KR-000001', originalInvoiceNumber: 'F-04', issuedAt: '2026-12-21T08:00:00Z', reason: 'Fel pris', currency: 'SEK',
      amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00', lines: [{ originalLineId: null, label: 'Elhandel', vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00' }] },
      originalIssuedAt: '2026-12-20T08:00:00Z', labels: new Map(), customer: { full_name: 'Test Testkund' },
      seller: { legalName: 'Testel AB', orgNumber: '556000-0001', vatNumber: 'SE556000000101', addressLines: [street], fTaxApproved: true, supportEmail: null } }) as never
    const first = await savedCreditNotePdf(companyA, note, () => input('Gamla gatan 1'))
    expect(first!.subarray(0, 5).toString()).toBe('%PDF-')
    const again = vi.fn(() => input('Nya gatan 2'))
    expect(await savedCreditNotePdf(companyA, note, again)).toEqual(first)
    expect(again).not.toHaveBeenCalled()
    expect(await listMissingInvoiceCopies(companyA, new Date('2026-12-15T00:00:00Z'))).toEqual([])
  })
})
