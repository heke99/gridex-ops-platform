// finding: QB6-5, owner decision 2026-12-19 (on top of FK-02 / B1d)
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { KR1, KR2, KR_FOREIGN, actor, carryForward, companyA, companyB, customerA, foreignNext, id, item, laterInvoice,
  nextInvoice, run, sentOriginal, setRole, setupCapwayCreditFixture as setup, thirdInvoice } from './helpers/capwayCreditFixture'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { parseCapwayCreditDeductions } from '@/lib/integrations/billing/capway/creditDeductions'

// QB6-5: kreditnotornas rader dras av tills det som återstår att betala är 0 kr. En rad som inte
// ryms dras delvis, och resten följer med till kundens nästa Capway-faktura. Varje del används en
// gång. Tabellerna läses ur supabase/schema.sql och migrationerna körs oförändrade; den kanoniska
// reservationen v1 är en inspelande port.
let db: PGlite

async function setupCapwayCreditFixture(options?: Parameters<typeof setup>[0]) {
  db = await setup(options)
  return db
}

async function as(role: string) { await setRole(db, role) }

async function deductions(invoice = nextInvoice, company = companyA) {
  const result = await db.query<{ value: Array<Record<string, unknown>> }>(
    'select public.gridex_capway_credit_deductions_v2($1,$2) as value', [company, invoice])
  return result.rows[0].value
}

function payloadFor(invoice: string, total: number, creditDeductions: ReturnType<typeof parseCapwayCreditDeductions>) {
  const net = Math.round(total * 80) / 100
  return buildCapwayInvoicePayload({
    config: { companyId: companyA, environment: 'production', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
      authMode: 'apikey', defaultService: 'synthetic-service', defaultFinancingMode: 'invoice_service' },
    seller: syntheticCapwaySeller, customer: { id: customerA }, underlay: { price_area: 'SE3' },
    pricingRun: { id: 'run-' + invoice.slice(-2), total_inc_vat: total },
    invoiceDate: '2026-12-19T12:00:00.000Z', dueDate: '2027-01-28T12:00:00.000Z',
    pricingLines: [{ id: 'energy-' + invoice.slice(-2), description: 'Energi', amount_ex_vat: net, vat_rate: 0.25,
      vat_amount: Math.round((total - net) * 100) / 100, amount_inc_vat: total }],
    delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122',
      city: 'Stockholm', country: 'SE', channelCode: 'Email' },
    creditDeductions,
  })
}

async function reserve(invoice: string, body: string, fn = 'gridex_reserve_direct_capway_invoice_v3') {
  const hash = createHash('sha256').update(body, 'utf8').digest('hex')
  const result = await db.query<{ entry: string }>(
    `select public.${fn}($1,$2,$3,$4,$5,$6,'production','2026-12-19T10:00:00Z',$7,'run-next',$8,$9,$10) as entry`,
    [companyA, item(invoice), invoice, run, actor, id(41), 'a'.repeat(64), 'provider-key', hash, body])
  return result.rows[0].entry
}

async function reserveBuilt(invoice: string, total = 500) {
  const body = JSON.stringify([payloadFor(invoice, total, parseCapwayCreditDeductions(await deductions(invoice)))])
  return reserve(invoice, body)
}

async function allocations() {
  const result = await db.query<Record<string, string | null>>(
    `select row_reference, target_invoice_id, amount_ex_vat::text, vat_amount::text, amount_inc_vat::text, released_at
       from gridex_invoice_groups.single_credit_allocations order by target_invoice_id, row_reference`)
  return result.rows
}

afterEach(async () => { await db?.close() })

describe('QB6-5 kreditnotor dras delvis och resten följer med till nästa faktura', () => {
  it('drar kreditnotornas rader tills 0 kr återstår, delar den sista raden och visar resten', async () => {
    await setupCapwayCreditFixture()
    expect(await deductions()).toEqual([
      {
        creditNoteId: KR1, creditNumber: 'KR-000001', originalInvoiceId: sentOriginal, originalInvoiceNumber: 'F-' + sentOriginal.slice(-4),
        amountExVat: '-120.00', vatAmount: '-25.00', amountIncVat: '-145.00', noteAmountIncVat: '-145.00', remainingAfterIncVat: '0.00',
        rows: [
          { rowReference: 'KR-000001-1', vatRate: '0', amountExVat: '-20.00', vatAmount: '0.00' },
          { rowReference: 'KR-000001-2', vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00' },
        ],
      },
      {
        creditNoteId: KR2, creditNumber: 'KR-000002', originalInvoiceId: sentOriginal, originalInvoiceNumber: 'F-' + sentOriginal.slice(-4),
        // 500 - 145 = 355 kr ryms av 375 kr; delas 80/20 på exkl. moms och moms.
        amountExVat: '-284.00', vatAmount: '-71.00', amountIncVat: '-355.00', noteAmountIncVat: '-375.00', remainingAfterIncVat: '-20.00',
        rows: [{ rowReference: 'KR-000002-1', vatRate: '0.25', amountExVat: '-284.00', vatAmount: '-71.00' }],
      },
    ])
  })

  it('skickar en faktura som blir 0 kr som besked och för resten vidare till nästa faktura, en gång', async () => {
    await setupCapwayCreditFixture()
    const payload = payloadFor(nextInvoice, 500, parseCapwayCreditDeductions(await deductions()))
    const [debt] = payload.debts
    expect(debt.originalPrincipal + debt.originalVat + (debt.rounding ?? 0)).toBe(0)
    await reserve(nextInvoice, JSON.stringify([payload]))
    expect(await allocations()).toEqual([
      { row_reference: 'KR-000001-1', target_invoice_id: nextInvoice, amount_ex_vat: '-20.00', vat_amount: '0.00', amount_inc_vat: '-20.00', released_at: null },
      { row_reference: 'KR-000001-2', target_invoice_id: nextInvoice, amount_ex_vat: '-100.00', vat_amount: '-25.00', amount_inc_vat: '-125.00', released_at: null },
      { row_reference: 'KR-000002-1', target_invoice_id: nextInvoice, amount_ex_vat: '-284.00', vat_amount: '-71.00', amount_inc_vat: '-355.00', released_at: null },
    ])
    // Resten av KR-000002 (20 kr) dras på nästa faktura och därefter ingenting mer.
    const later = await deductions(laterInvoice)
    expect(later).toEqual([expect.objectContaining({ creditNumber: 'KR-000002', amountIncVat: '-20.00', remainingAfterIncVat: '0.00',
      rows: [{ rowReference: 'KR-000002-1', vatRate: '0.25', amountExVat: '-16.00', vatAmount: '-4.00' }] })])
    await reserveBuilt(laterInvoice)
    expect(await deductions(thirdInvoice)).toEqual([])
  })

  it('ett nytt försök för samma faktura får samma avdrag och avräknar ingenting två gånger', async () => {
    await setupCapwayCreditFixture()
    const body = JSON.stringify([payloadFor(nextInvoice, 500, parseCapwayCreditDeductions(await deductions()))])
    await reserve(nextInvoice, body)
    expect(parseCapwayCreditDeductions(await deductions())).toEqual(parseCapwayCreditDeductions(JSON.parse(JSON.stringify(await deductions()))))
    await reserve(nextInvoice, body)
    expect(await allocations()).toHaveLength(3)
  })

  it('nekar en wire-kropp byggd före en annan fakturas avräkning (samma del används bara en gång)', async () => {
    await setupCapwayCreditFixture()
    const staleLater = JSON.stringify([payloadFor(laterInvoice, 500, parseCapwayCreditDeductions(await deductions(laterInvoice)))])
    await reserveBuilt(nextInvoice)
    await expect(reserve(laterInvoice, staleLater)).rejects.toThrow(/capway_credit_deduction_changed/)
    expect((await allocations()).filter(row => row.target_invoice_id === laterInvoice)).toEqual([])
  })

  it('databasen stoppar en avräkning som överstiger kreditnotans rad', async () => {
    await setupCapwayCreditFixture()
    await reserveBuilt(nextInvoice)
    await expect(db.exec(`insert into gridex_invoice_groups.single_credit_allocations(company_id, credit_note_id, original_invoice_id,
      vat_rate, row_reference, target_invoice_id, target_item_id, dispatch_entry_id, amount_ex_vat, vat_amount, amount_inc_vat)
      values ('${companyA}','${KR2}','${sentOriginal}',0.25,'KR-000002-1','${laterInvoice}','${item(laterInvoice)}','${id(90)}',-16.01,-4,-20.01)`))
      .rejects.toThrow(/capway_credit_allocation_exceeds_note/)
  })

  it('delar en udda rest på öret utan att någon del blir större än raden', async () => {
    await setupCapwayCreditFixture()
    await db.exec(`update public.customer_invoices set amount_inc_vat = 245.01 where id = '${nextInvoice}'`)
    const [, partial] = await deductions()
    expect(partial).toMatchObject({ creditNumber: 'KR-000002', amountIncVat: '-100.01', remainingAfterIncVat: '-274.99',
      rows: [{ rowReference: 'KR-000002-1', vatRate: '0.25', amountExVat: '-80.01', vatAmount: '-20.00' }] })
    await reserveBuilt(nextInvoice, 245.01)
    expect(await deductions(laterInvoice)).toEqual([expect.objectContaining({ creditNumber: 'KR-000002', amountIncVat: '-274.99',
      rows: [{ rowReference: 'KR-000002-1', vatRate: '0.25', amountExVat: '-219.99', vatAmount: '-55.00' }] })])
  })

  it('bolagsisolering: bolag B:s kreditnota med samma kund- och avtals-ID dras aldrig hos bolag A, och tvärtom', async () => {
    await setupCapwayCreditFixture()
    expect((await deductions()).map(note => note.creditNoteId)).not.toContain(KR_FOREIGN)
    expect((await deductions(foreignNext, companyB)).map(note => note.creditNoteId)).toEqual([KR_FOREIGN])
    expect(await deductions(nextInvoice, companyB)).toEqual([])
  })

  it('nekar andra roller', async () => {
    await setupCapwayCreditFixture()
    await as('authenticated')
    await expect(deductions()).rejects.toThrow(/capway_credit_deduction_forbidden/)
    await expect(reserveBuilt(nextInvoice)).rejects.toThrow(/capway_credit_deduction_forbidden|capway_direct_invoice_wire_unverified/)
  })

  it('flyttar över hela kreditnotor som redan avräknats och stänger den gamla vägen för service_role', async () => {
    await setupCapwayCreditFixture({ applyCarryForward: false })
    await db.exec(`update public.customer_invoices set amount_inc_vat = 1000 where id = '${nextInvoice}'`)
    const old = await db.query<{ value: unknown }>('select public.gridex_capway_credit_deductions_v1($1,$2) as value', [companyA, nextInvoice])
    expect((old.rows[0].value as unknown[]).length).toBe(2)
    const oldPayload = payloadFor(nextInvoice, 1000, parseCapwayCreditDeductions(old.rows[0].value))
    await reserve(nextInvoice, JSON.stringify([oldPayload]), 'gridex_reserve_direct_capway_invoice_v2')
    await db.exec(carryForward)
    expect((await allocations()).map(row => [row.row_reference, row.amount_inc_vat])).toEqual([
      ['KR-000001-1', '-20.00'], ['KR-000001-2', '-125.00'], ['KR-000002-1', '-375.00'],
    ])
    expect(await deductions(laterInvoice)).toEqual([])
    const privileges = await db.query<{ v1: boolean; v2: boolean; v3: boolean; read: boolean }>(`select
      has_function_privilege('service_role', 'public.gridex_capway_credit_deductions_v1(uuid,uuid)', 'execute') as v1,
      has_function_privilege('service_role', 'public.gridex_reserve_direct_capway_invoice_v2(uuid,uuid,uuid,uuid,uuid,uuid,text,timestamptz,text,text,text,text,text)', 'execute') as v2,
      has_function_privilege('service_role', 'public.gridex_reserve_direct_capway_invoice_v3(uuid,uuid,uuid,uuid,uuid,uuid,text,timestamptz,text,text,text,text,text)', 'execute') as v3,
      has_function_privilege('service_role', 'public.gridex_capway_credit_deductions_v2(uuid,uuid)', 'execute') as read`)
    expect(privileges.rows[0]).toEqual({ v1: false, v2: false, v3: true, read: true })
  })
})
