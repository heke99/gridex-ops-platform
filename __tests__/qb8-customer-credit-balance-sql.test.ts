// finding: QB8-2, owner decision 2026-12-19
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { parseCapwayCreditDeductions } from '@/lib/integrations/billing/capway/creditDeductions'
import { actor, companyA, companyB, customerA, id, item, KR1, KR2, KR_FOREIGN, laterInvoice, nextInvoice, run, sentOriginal,
  foreignOriginal, setRole, setupCapwayCreditFixture } from './helpers/capwayCreditFixture'

// QB8-2: staff see, per customer, the credit notes still to be deducted on the next invoice (remaining amount,
// credit note and original invoice number, date) and on which invoice each part was deducted.
const release = readFileSync('supabase/migrations/20261219331000_capway_credit_release_on_cancel.sql', 'utf8')
const amountToPay = readFileSync('supabase/migrations/20261219332000_invoice_credit_deduction_amount_to_pay.sql', 'utf8')
const balanceRead = readFileSync('supabase/migrations/20261219381000_customer_credit_balance_read.sql', 'utf8')

let db: PGlite

async function reserve(invoice: string) {
  const deductions = await db.query<{ value: unknown }>('select public.gridex_capway_credit_deductions_v2($1,$2) as value', [companyA, invoice])
  const body = JSON.stringify([buildCapwayInvoicePayload({
    config: { companyId: companyA, environment: 'production', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
      authMode: 'apikey', defaultService: 'synthetic-service', defaultFinancingMode: 'invoice_service' },
    seller: syntheticCapwaySeller, customer: { id: customerA }, underlay: { price_area: 'SE3' },
    pricingRun: { id: 'run-' + invoice.slice(-2), total_inc_vat: 500 },
    invoiceDate: '2026-12-19T12:00:00.000Z', dueDate: '2027-01-28T12:00:00.000Z',
    pricingLines: [{ id: 'energy', description: 'Energi', amount_ex_vat: 400, vat_rate: 0.25, vat_amount: 100, amount_inc_vat: 500 }],
    delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122',
      city: 'Stockholm', country: 'SE', channelCode: 'Email' },
    creditDeductions: parseCapwayCreditDeductions(deductions.rows[0].value),
  })])
  const hash = createHash('sha256').update(body, 'utf8').digest('hex')
  await db.query(`select public.gridex_reserve_direct_capway_invoice_v3($1,$2,$3,$4,$5,$6,'production','2026-12-19T10:00:00Z',$7,
    'run-next',$8,$9,$10)`, [companyA, item(invoice), invoice, run, actor, id(41), 'a'.repeat(64), 'provider-key', hash, body])
}

type BalanceRow = { credit_note_id: string; credit_number: string; original_invoice_id: string; original_invoice_number: string;
  note: string; deducted: string; remaining: string; deductible: boolean; allocations: Array<Record<string, unknown>> }

async function balance(company: string, customer = customerA) {
  const result = await db.query<BalanceRow>(`select credit_note_id, credit_number, original_invoice_id, original_invoice_number,
      note_amount_inc_vat::text as note, deducted_inc_vat::text as deducted, remaining_inc_vat::text as remaining, deductible, allocations
    from public.gridex_customer_credit_balance_v1($1, $2)`, [company, customer])
  return result.rows.map(row => ({ ...row, allocations: row.allocations.map(({ allocatedAt, releasedAt, ...rest }) =>
    ({ ...rest, allocated: typeof allocatedAt === 'string', released: releasedAt !== null })) }))
}

const number = (invoice: string) => 'F-' + invoice.slice(-4)

afterEach(async () => { await db?.close() })

describe('QB8-2 kundens kredit som dras på nästa faktura', () => {
  it('visar kvar att dra av per kreditnota och på vilken faktura delarna drogs', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release, amountToPay, balanceRead] })
    // Före avdrag: båda kreditnotorna väntar på nästa faktura, nyaste först.
    expect((await balance(companyA)).map(row => [row.credit_number, row.note, row.deducted, row.remaining, row.deductible])).toEqual([
      ['KR-000002', '375.00', '0.00', '375.00', true],
      ['KR-000001', '145.00', '0.00', '145.00', true],
    ])
    await reserve(nextInvoice)
    expect(await balance(companyA)).toEqual([
      { credit_note_id: KR2, credit_number: 'KR-000002', original_invoice_id: sentOriginal, original_invoice_number: number(sentOriginal),
        note: '375.00', deducted: '355.00', remaining: '20.00', deductible: true,
        allocations: [{ targetInvoiceId: nextInvoice, targetInvoiceNumber: number(nextInvoice), amountIncVat: '355.00',
          allocated: true, released: false }] },
      { credit_note_id: KR1, credit_number: 'KR-000001', original_invoice_id: sentOriginal, original_invoice_number: number(sentOriginal),
        note: '145.00', deducted: '145.00', remaining: '0.00', deductible: true,
        allocations: [{ targetInvoiceId: nextInvoice, targetInvoiceNumber: number(nextInvoice), amountIncVat: '145.00',
          allocated: true, released: false }] },
    ])
    await reserve(laterInvoice)
    // Allt avdraget: inget väntar, nyaste kreditnotan först, med båda fakturorna den drogs på.
    const done = await balance(companyA)
    expect(done.map(row => [row.credit_number, row.remaining])).toEqual([['KR-000002', '0.00'], ['KR-000001', '0.00']])
    expect(done[0]).toMatchObject({ deducted: '375.00', remaining: '0.00',
      allocations: [
        { targetInvoiceNumber: number(nextInvoice), amountIncVat: '355.00', released: false },
        { targetInvoiceNumber: number(laterInvoice), amountIncVat: '20.00', released: false },
      ] })
  })

  it('en makulerad faktura frigör avdraget: krediten väntar igen och avräkningen visas som frigjord', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release, amountToPay, balanceRead] })
    await reserve(nextInvoice)
    await db.exec(`update public.customer_invoices set status = 'cancelled' where id = '${nextInvoice}'`)
    const rows = await balance(companyA)
    expect(rows.map(row => [row.credit_number, row.deducted, row.remaining])).toEqual([
      ['KR-000002', '0.00', '375.00'], ['KR-000001', '0.00', '145.00'],
    ])
    expect(rows[0].allocations).toEqual([{ targetInvoiceId: nextInvoice, targetInvoiceNumber: number(nextInvoice),
      amountIncVat: '355.00', allocated: true, released: true }])
  })

  it('två bolag: samma kund-ID i bolag B ger bara bolag B:s kreditnota, och fel kund ger ingenting', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release, amountToPay, balanceRead] })
    await reserve(nextInvoice)
    expect(await balance(companyB)).toEqual([
      { credit_note_id: KR_FOREIGN, credit_number: 'KR-000003', original_invoice_id: foreignOriginal,
        original_invoice_number: number(foreignOriginal), note: '25.00', deducted: '0.00', remaining: '25.00', deductible: true,
        allocations: [] },
    ])
    expect(await balance(companyA, id(99))).toEqual([])
  })

  it('bara service_role får läsa, och bolag och kund krävs', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release, amountToPay, balanceRead] })
    await expect(db.query('select * from public.gridex_customer_credit_balance_v1($1, null)', [companyA]))
      .rejects.toThrow('customer_credit_balance_forbidden')
    await setRole(db, 'authenticated')
    await expect(balance(companyA)).rejects.toThrow('customer_credit_balance_forbidden')
  })
})
