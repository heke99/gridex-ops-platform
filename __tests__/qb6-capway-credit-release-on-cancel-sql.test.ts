// finding: QB6-6, owner decision 2026-12-19
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { parseCapwayCreditDeductions } from '@/lib/integrations/billing/capway/creditDeductions'
import { actor, companyA, companyB, customerA, foreignNext, id, item, laterInvoice, nextInvoice, run,
  setupCapwayCreditFixture } from './helpers/capwayCreditFixture'

// QB6-6: när en faktura som kreditnotor drogs av på makuleras frigörs avräkningarna och delarna
// dras av på nästa faktura igen. Avräkningar tas aldrig bort och kan bara frigöras en gång.
const release = readFileSync('supabase/migrations/20261219331000_capway_credit_release_on_cancel.sql', 'utf8')

let db: PGlite

async function deductions(invoice: string, company = companyA) {
  const result = await db.query<{ value: Array<Record<string, unknown>> }>(
    'select public.gridex_capway_credit_deductions_v2($1,$2) as value', [company, invoice])
  return result.rows[0].value
}

async function reserve(invoice: string, company = companyA) {
  const notes = parseCapwayCreditDeductions(await deductions(invoice, company))
  const body = JSON.stringify([buildCapwayInvoicePayload({
    config: { companyId: company, environment: 'production', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
      authMode: 'apikey', defaultService: 'synthetic-service', defaultFinancingMode: 'invoice_service' },
    seller: syntheticCapwaySeller, customer: { id: customerA }, underlay: { price_area: 'SE3' },
    pricingRun: { id: 'run-' + invoice.slice(-2), total_inc_vat: 500 },
    invoiceDate: '2026-12-19T12:00:00.000Z', dueDate: '2027-01-28T12:00:00.000Z',
    pricingLines: [{ id: 'energy', description: 'Energi', amount_ex_vat: 400, vat_rate: 0.25, vat_amount: 100, amount_inc_vat: 500 }],
    delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122',
      city: 'Stockholm', country: 'SE', channelCode: 'Email' },
    creditDeductions: notes,
  })])
  const hash = createHash('sha256').update(body, 'utf8').digest('hex')
  await db.query(`select public.gridex_reserve_direct_capway_invoice_v3($1,$2,$3,$4,$5,$6,'production','2026-12-19T10:00:00Z',$7,
    'run-next',$8,$9,$10)`, [company, item(invoice), invoice, run, actor, id(41), 'a'.repeat(64), 'provider-key', hash, body])
}

async function active(target: string) {
  const result = await db.query<{ row_reference: string; amount_inc_vat: string }>(
    `select row_reference, amount_inc_vat::text from gridex_invoice_groups.single_credit_allocations
      where target_invoice_id = $1 and released_at is null order by row_reference`, [target])
  return result.rows.map(row => `${row.row_reference} ${row.amount_inc_vat}`)
}

async function released() {
  const result = await db.query<{ target_invoice_id: string; release_reason: string; company_id: string }>(
    `select target_invoice_id, release_reason, company_id from gridex_invoice_groups.single_credit_allocations
      where released_at is not null order by row_reference`)
  return result.rows
}

afterEach(async () => { await db?.close() })

describe('QB6-6 makulerad faktura frigör sina kreditavdrag', () => {
  it('frigör kreditnotorna och de använda delarna när kundfakturan makuleras; nästa faktura får dem igen', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release] })
    const before = await deductions(laterInvoice)
    await reserve(nextInvoice)
    expect(await active(nextInvoice)).toEqual(['KR-000001-1 -20.00', 'KR-000001-2 -125.00', 'KR-000002-1 -355.00'])
    // Bara resten av KR-000002 återstår för nästa faktura.
    expect((await deductions(laterInvoice)).map(note => note.amountIncVat)).toEqual(['-20.00'])

    await db.exec(`update public.customer_invoices set status = 'cancelled' where id = '${nextInvoice}'`)
    expect(await active(nextInvoice)).toEqual([])
    expect((await released()).map(row => row.release_reason)).toEqual(Array(3).fill('target_invoice_cancelled'))
    expect(await deductions(laterInvoice)).toEqual(before)
    await reserve(laterInvoice)
    expect(await active(laterInvoice)).toEqual(['KR-000001-1 -20.00', 'KR-000001-2 -125.00', 'KR-000002-1 -355.00'])
  })

  it('frigör också när fakturans exportpost makuleras, och bara en gång', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release] })
    await reserve(nextInvoice)
    await db.exec(`update public.invoice_export_items set status = 'cancelled' where id = '${item(nextInvoice)}'`)
    expect((await released()).map(row => row.release_reason)).toEqual(Array(3).fill('target_item_cancelled'))
    // Kundfakturans makulering därefter ändrar inte den redan frigjorda avräkningen.
    await db.exec(`update public.customer_invoices set status = 'cancelled' where id = '${nextInvoice}'`)
    expect((await released()).map(row => row.release_reason)).toEqual(Array(3).fill('target_item_cancelled'))
  })

  it('andra statusbyten frigör ingenting', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release] })
    await reserve(nextInvoice)
    for (const status of ['sent', 'paid', 'overdue', 'credited']) {
      await db.exec(`update public.customer_invoices set status = '${status}' where id = '${nextInvoice}'`)
    }
    await db.exec(`update public.invoice_export_items set status = 'sent' where id = '${item(nextInvoice)}'`)
    expect(await active(nextInvoice)).toHaveLength(3)
  })

  it('avräkningar kan inte tas bort, ändras eller frigöras två gånger', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release] })
    await reserve(nextInvoice)
    await expect(db.exec('delete from gridex_invoice_groups.single_credit_allocations')).rejects.toThrow(/capway_credit_allocation_immutable/)
    await expect(db.exec('update gridex_invoice_groups.single_credit_allocations set amount_ex_vat = amount_ex_vat')).rejects
      .toThrow(/capway_credit_allocation_immutable/)
    await db.exec(`update public.customer_invoices set status = 'cancelled' where id = '${nextInvoice}'`)
    await expect(db.exec(`update gridex_invoice_groups.single_credit_allocations set released_at = null, release_reason = null`))
      .rejects.toThrow(/capway_credit_allocation_immutable/)
    await expect(db.exec(`update gridex_invoice_groups.single_credit_allocations set release_reason = 'target_item_cancelled'`))
      .rejects.toThrow(/capway_credit_allocation_immutable/)
  })

  it('bolagsisolering: en makulering i bolag B frigör aldrig bolag A:s avräkningar', async () => {
    db = await setupCapwayCreditFixture({ extraMigrations: [release] })
    await reserve(nextInvoice)
    await reserve(foreignNext, companyB)
    await db.exec(`update public.customer_invoices set status = 'cancelled' where id = '${foreignNext}'`)
    expect(await active(nextInvoice)).toHaveLength(3)
    expect((await released()).map(row => row.company_id)).toEqual([companyB])
  })
})
