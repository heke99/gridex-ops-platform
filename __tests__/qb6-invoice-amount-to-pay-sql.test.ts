// finding: QB6-4, owner decision 2026-12-19
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { parseCapwayCreditDeductions } from '@/lib/integrations/billing/capway/creditDeductions'
import { actor, companyA, companyB, customerA, id, item, laterInvoice, nextInvoice, run, sentOriginal,
  setupCapwayCreditFixture } from './helpers/capwayCreditFixture'

// QB6-4: avdraget och beloppet att betala sparas på kundfakturan i samma transaktion som avräkningen,
// utan att fakturans eget belopp ändras, och läsfunktionen ger de avdragna kreditnotorna.
const release = readFileSync('supabase/migrations/20261219331000_capway_credit_release_on_cancel.sql', 'utf8')
const amountToPay = readFileSync('supabase/migrations/20261219332000_invoice_credit_deduction_amount_to_pay.sql', 'utf8')

let db: PGlite

async function setup() {
  db = await setupCapwayCreditFixture({ extraMigrations: [release, amountToPay] })
}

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

async function stored(invoice: string) {
  const result = await db.query<Record<string, string | null>>(`select amount_inc_vat::numeric(14,2)::text as amount,
    credit_deducted_inc_vat::text as deducted, amount_to_pay_inc_vat::text as to_pay from public.customer_invoices where id = $1`, [invoice])
  return result.rows[0]
}

async function totals(invoices: string[], company = companyA) {
  const result = await db.query<Record<string, unknown>>(`select invoice_id, credited_amount_inc_vat::text as credited,
    remaining_amount_inc_vat::text as remaining, credit_deducted_inc_vat::text as deducted, amount_to_pay_inc_vat::text as to_pay,
    deducted_credit_notes as notes from public.gridex_invoice_credit_totals_v2($1, $2) order by invoice_id`, [company, invoices])
  return result.rows
}

afterEach(async () => { await db?.close() })

describe('QB6-4 avdrag och belopp att betala på fakturan', () => {
  it('sparar avdraget och beloppet att betala vid avräkningen utan att ändra fakturans eget belopp', async () => {
    await setup()
    expect(await stored(nextInvoice)).toEqual({ amount: '500.00', deducted: null, to_pay: null })
    await reserve(nextInvoice)
    expect(await stored(nextInvoice)).toEqual({ amount: '500.00', deducted: '500.00', to_pay: '0.00' })
    await reserve(laterInvoice)
    expect(await stored(laterInvoice)).toEqual({ amount: '500.00', deducted: '20.00', to_pay: '480.00' })
    // Ett nytt försök ändrar ingenting.
    await reserve(nextInvoice)
    expect(await stored(nextInvoice)).toEqual({ amount: '500.00', deducted: '500.00', to_pay: '0.00' })
  })

  it('läsfunktionen ger avdragna kreditnotor och belopp att betala per faktura, och originalets kredit som förut', async () => {
    await setup()
    await reserve(nextInvoice)
    expect(await totals([sentOriginal, nextInvoice, laterInvoice])).toEqual([
      { invoice_id: sentOriginal, credited: '520.00', remaining: '480.00', deducted: null, to_pay: null, notes: [] },
      { invoice_id: nextInvoice, credited: '0.00', remaining: '500.00', deducted: '500.00', to_pay: '0.00', notes: [
        { creditNumber: 'KR-000001', originalInvoiceNumber: 'F-' + sentOriginal.slice(-4), amountIncVat: '145.00', released: false },
        { creditNumber: 'KR-000002', originalInvoiceNumber: 'F-' + sentOriginal.slice(-4), amountIncVat: '355.00', released: false },
      ] },
      { invoice_id: laterInvoice, credited: '0.00', remaining: '500.00', deducted: null, to_pay: null, notes: [] },
    ])
  })

  it('en makulerad faktura behåller vad som stod på den och visar avdragen som frigjorda', async () => {
    await setup()
    await reserve(nextInvoice)
    await db.exec(`update public.customer_invoices set status = 'cancelled' where id = '${nextInvoice}'`)
    expect(await stored(nextInvoice)).toEqual({ amount: '500.00', deducted: '500.00', to_pay: '0.00' })
    const [row] = await totals([nextInvoice])
    expect((row.notes as Array<{ released: boolean }>).map(note => note.released)).toEqual([true, true])
    await reserve(laterInvoice)
    expect(await stored(laterInvoice)).toEqual({ amount: '500.00', deducted: '500.00', to_pay: '0.00' })
  })

  it('databasen nekar ett belopp att betala som inte är fakturans belopp minus avdraget', async () => {
    await setup()
    await reserve(laterInvoice)
    await expect(db.exec(`update public.customer_invoices set amount_to_pay_inc_vat = 500 where id = '${laterInvoice}'`))
      .rejects.toThrow(/customer_invoices_credit_deduction_check/)
    await expect(db.exec(`update public.customer_invoices set amount_inc_vat = 400 where id = '${laterInvoice}'`))
      .rejects.toThrow(/customer_invoices_credit_deduction_check/)
  })

  it('bolagsisolering: bolag B får aldrig bolag A:s fakturor eller avdrag', async () => {
    await setup()
    await reserve(nextInvoice)
    expect(await totals([sentOriginal, nextInvoice], companyB)).toEqual([])
  })

  it('fyller i fakturor som redan har aktiva avräkningar när migrationen körs', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release] })
    await reserve(nextInvoice)
    await db.exec(amountToPay)
    expect(await stored(nextInvoice)).toEqual({ amount: '500.00', deducted: '500.00', to_pay: '0.00' })
  })
})
