// Ångerresan efter leveransstarten: kunden ångrar genom länken i mejlet, fram till det slutgiltiga saldot.
// Samma motor, rättigheter och simuleringar som kundresan.e2e.test.ts (listan står överst där).
import { describe, expect, it } from 'vitest'
import { contractStatus, openTasks, signedCustomer, staffDecides, subjects } from './helpers/kundresan/anger'
import { endByGridOwner, receiveDays, runSupplyDeadlines, supplyPeriods, type Supply } from './helpers/kundresan/ediel'
import { connectInvoicing, invoiceMonth, invoices, lockSpotMonth } from './helpers/kundresan/faktura'
import { runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import { sendQueuedMail, startSupply, withdrawByLink } from './helpers/kundresan/stationer'

describe('ånger efter leveransstarten', () => {
  let j: Journey, signed: Awaited<ReturnType<typeof signedCustomer>>, supply: Supply

  it('kunden som begärt tidig start får leverans inom ångerfristen och ångrar sista dagen', async () => {
    j = await startJourney('2027-01-04T08:00:00Z')
    signed = await signedCustomer(j, '2027-01-23', true)
    supply = await startSupply(j, signed.company, 'private', '2027-01-23', '2027-01-09T10:00:00Z')
    await runCustomerCron(); await sendQueuedMail()
    // F38: beskedet stannade för att nätägarens svar bara pekade ut anläggningen.
    expect(subjects(j)).toContain('Ditt leverantörsbyte är bekräftat')

    // Fristens fjortonde dag är en lördag, så ångern på måndagen är i tid.
    await j.stack.setClock('2027-01-25T10:00:00Z')
    expect(await withdrawByLink(j)).toContain('utfall=mottagen')
    expect((await openTasks(j, signed.company.companyId)).map((task) => task.task_type)).toEqual(expect.arrayContaining(['withdrawal_settlement', 'customer_withdrawal_followup']))
  }, 200_000)

  it('personalen beslutar att ångern gäller och att kunden betalar elen före ångern', async () => {
    expect(await staffDecides(j, signed, { intent: 'decide', decision: 'valid', reason: 'Ångern kom i tid' })).toMatchObject({ status: 'done' })
    const settled = await staffDecides(j, signed, { intent: 'settle', decision: 'charge', reason: 'Kunden begärde tidig start' })
    expect(settled).toMatchObject({ status: 'done', message: expect.stringContaining('till och med 2027-01-24') })
    expect(subjects(j)).toContain('Besked: ångern gäller')
    expect(await supplyPeriods(j, supply)).toMatchObject([{ status: 'ended', start_date: '2027-01-23', end_date: '2027-01-24' }, { status: 'active', start_date: '2027-01-25', end_date: null }])
  }, 60_000)

  it('leveransen upphör utan brytavgift, och uppgifterna säger vad som får faktureras', async () => {
    await j.stack.setClock('2027-01-29T08:00:00Z')
    await endByGridOwner(supply, '2027-02-01')
    await j.stack.setClock('2027-02-03T08:00:00Z')
    await runSupplyDeadlines(supply)
    expect(await contractStatus(j, supply.contractId)).toBe('terminated')
    const tasks = await openTasks(j, signed.company.companyId), types = tasks.map((task) => task.task_type)
    expect(types).not.toContain('break_fee_review')
    expect(types).not.toContain('withdrawal_supply_end')
    expect(tasks.find((task) => task.task_type === 'final_invoice_pending')?.description).toContain('Elen från och med 2027-01-25 faktureras inte.')
  }, 60_000)

  it('slutfakturan har bara elen före ångern, utan månadsavgift, och inget mer faktureras', async () => {
    await j.stack.failures()
    await receiveDays(supply, 2027, 1, [23, 24, 25, 31])
    // Timmarna från ångerdagen nekas som faktureringsunderlag av databasen. Det är meningen.
    const refused = await j.stack.failures()
    expect(refused).toHaveLength(2 * 24)
    expect(refused.every((call) => call.body.includes('billing_gate_qualified_supply_source_required'))).toBe(true)
    await connectInvoicing(j, signed.company)
    await lockSpotMonth(signed.company, '2027-01')
    const { ready, xml } = await invoiceMonth(j, signed.company, '2027-01')
    expect(ready).toHaveLength(1)
    // 2 dygn × 7,56 kWh × (50 öre spot + 5 öre påslag) = 8,32 kr och moms 2,08 kr.
    expect(xml).toContain('<ConsumptionKwh>15.120<')
    // Det ångrade avtalet binder inte kunden: fakturan nämner varken bindningstid, uppsägningstid eller förlängning.
    const [terms] = await j.stack.query<{ bound: boolean }>('select coalesce(binding_months, 0) > 0 or coalesce(notice_months, notice_days, 0) > 0 or auto_renew_enabled as bound from public.customer_contracts where id = $1', [supply.contractId])
    expect(terms.bound).toBe(true)
    for (const name of ['BindingMonths', 'BindingEndDate', 'BindingMonthsRemaining', 'NoticeMonths', 'AutoRenew']) expect(xml).toContain(`<${name} />`)
    expect([...xml.matchAll(/<LineType>([^<]+)</g)].map((line) => line[1])).toEqual(['base_price', 'spot_markup'])
    const all = await invoices(j, supply)
    expect(all.map((invoice) => [Number(invoice.amount_ex_vat), Number(invoice.vat_amount), Number(invoice.amount_inc_vat)])).toEqual([[8.32, 2.08, 10.4]])

    // Februari: ingen leverans, inget underlag, saldot är detsamma.
    await j.stack.setClock('2027-03-03T08:00:00Z')
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const february = await generateBillingUnderlaysForMonth({ companyId: signed.company.companyId, billingMonth: '2027-02', createdBy: signed.company.staff })
    expect(february.results.filter((row) => row.status === 'ready_for_pricing')).toEqual([])
    expect(await invoices(j, supply)).toHaveLength(1)
  }, 200_000)
})
