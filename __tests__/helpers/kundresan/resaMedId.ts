// Resan med anläggnings-ID, samma för privatkund och företag. Vad som simuleras står överst i kundresan.e2e.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startJourney, form, type Journey } from './resa'
import type { Company } from './bolag'
import { activeCompany, creditInvoice, CUSTOMERS, registerSigned, sendQueuedMail, startSupply, START, switches, type CustomerKind, type Offers } from './stationer'
import { endByGridOwner, receiveDays, runSupplyDeadlines, supplyPeriods, type Supply } from './ediel'
import { connectInvoicing, deliverFile, invoiceMonth, invoices, invoiceUnderlays, lockSpotMonth, rebill } from './faktura'

export const journeyWithFacilityId = (kind: CustomerKind, label: string) => describe(`kundresan med anläggnings-ID: ${label}`, () => {
  const customer = CUSTOMERS[kind]
  let j: Journey, company: Company, offers: Offers, supply: Supply, februaryFile = ''
  beforeAll(async () => { j = await startJourney('2027-01-04T08:00:00Z') }, 300_000)
  afterAll(async () => { await j?.stack.close() })

  it('bolaget är aktivt och erbjudandena publicerade', async () => {
    ({ company, offers } = await activeCompany(j))
    const [row] = await j.stack.query<{ status: string }>('select status from public.companies where id = $1', [company.companyId])
    expect(row.status).toBe('active')
    await j.stack.failures()
  }, 120_000)

  it('personalen registrerar kunden med signerat avtal, fullmakt och anläggnings-ID', async () => {
    const result = await registerSigned(j, company, offers, kind)
    expect(result.status, JSON.stringify(result)).toBe('success')
    const [contract] = await j.stack.query<Record<string, unknown>>(`select status, signed_version, contract_version, auto_renew_enabled, auto_renew_term_months, ends_at, snapshot_hash is not null as price_sealed, locked_at is not null as locked from public.customer_contracts where company_id = $1`, [company.companyId])
    // F15, F20, F21: versionen, prisbilagans kontrollsumma och erbjudandets automatiska förlängning följer med avtalet.
    expect(contract).toMatchObject({ status: 'signed', contract_version: contract.signed_version, price_sealed: true, locked: true, auto_renew_enabled: true, auto_renew_term_months: 6, ends_at: null })
    const [point] = await j.stack.query(`select ediel_metering_point_id, grid_owner_ediel_id from public.metering_points where company_id = $1`, [company.companyId])
    expect(point).toEqual({ ediel_metering_point_id: customer.facilityId, grid_owner_ediel_id: '61234' })
    expect(await j.stack.failures()).toEqual([])
  }, 60_000)

  it('leverantörsbytet skapas av kundjobben, Z03 skickas och leveransen blir aktiv på startdagen', async () => {
    supply = await startSupply(j, company, kind)
    expect(supply.originalZ03.raw_payload).toContain(`LIN+1++${customer.facilityId}`)
    expect(await switches(j, company)).toMatchObject([{ status: 'completed' }])
    const [contract] = await j.stack.query(`select status, actual_start_date::text from public.customer_contracts where id = $1`, [supply.contractId])
    expect(contract).toEqual({ status: 'active', actual_start_date: START })
    expect(await j.stack.failures()).toEqual([])
  }, 90_000)

  it('mätvärdena blir ett månadsunderlag och en godkänd faktura med de uppgifter lagen kräver', async () => {
    await j.stack.setClock('2027-03-03T08:00:00Z')
    await receiveDays(supply, 2027, 2, [26, 27, 28])
    await connectInvoicing(j, company)
    await lockSpotMonth(company, '2027-02')
    const { ready, xml, fileId } = await invoiceMonth(j, company, '2027-02')
    februaryFile = fileId
    expect(ready).toHaveLength(1)
    const [invoice] = await invoices(j, supply)
    expect(invoice.invoice_number).toMatch(/^FA-/)
    expect(Number(invoice.amount_inc_vat)).toBeCloseTo(Number(invoice.amount_ex_vat) + Number(invoice.vat_amount), 2)
    for (const part of [`<CustomerEmail>${customer.invoiceEmail}<`, '<ConsumptionBasis>MEASURED<', `<FacilityId>${customer.facilityId}<`, '<ConsumptionKwh>22.680<', '<NoticeMonths>1<', '<BindingEndDate>2027-08-26<', '<AutoRenew>true<', `<InvoiceAmount>${invoice.amount_inc_vat}<`]) expect(xml).toContain(part)
    const approval = (invoice.metadata as { approval: { invoice_snapshot: { legal_information?: { lines: Array<{ label: string; text: string }> } } } }).approval
    const legal = approval.invoice_snapshot.legal_information?.lines.map((line) => `${line.label}: ${line.text}`).join('\n') ?? ''
    for (const part of [customer.facilityId, 'SE3', 'Energimarknadsinspektionen']) expect(legal).toContain(part)
    expect(await j.stack.failures()).toEqual([])
  }, 120_000)

  it('filen är skickad till Nordfin: fakturan utfärdas, och kan krediteras och faktureras om', async () => {
    const [draft] = await invoices(j, supply)
    expect(draft).toMatchObject({ status: 'draft', issued_at: null })
    expect(await deliverFile(j, company, februaryFile)).toMatchObject({ status: 'success', message: expect.stringContaining('1 faktura är nu utfärdad') })
    const [issued] = await invoices(j, supply)
    expect(issued).toMatchObject({ id: draft.id, status: 'sent', issued_at: expect.stringMatching(/^2027-03-03/), due_date: expect.any(String), invoice_number: draft.invoice_number })
    expect(await creditInvoice(j, company, issued.id)).toMatchObject({ status: 201 })
    // Leveransen pågår: omfaktureringen läggs i innevarande månad men gäller februari.
    const [next] = await rebill(j, company, issued.id)
    expect(next.month).toBe('2027-03')
    const { xml, fileId } = await invoiceUnderlays(j, company, next.month, [next.underlayId])
    expect(xml).toContain('<Period>2027-02-26-2027-03-01<')
    expect(xml).toContain('<ConsumptionKwh>22.680<')
    expect(xml).toContain(issued.invoice_number)
    expect(await deliverFile(j, company, fileId)).toMatchObject({ status: 'success' })
    expect(await invoices(j, supply)).toMatchObject([{ status: 'credited' }, { status: 'sent', issued_at: expect.any(String) }])
    expect(await j.stack.failures()).toEqual([])
  }, 120_000)

  it('uppsägning, nätägarens Z05 och slutfaktura', async () => {
    await j.actAs(company.staff, company.companyId)
    const { updateContractAction } = await import('@/components/admin/customers/contracts/actions')
    await updateContractAction(form({ customer_id: supply.customerId, customer_contract_id: supply.contractId, termination_notice_date: '2027-03-03', termination_reason: 'other' }))
    await endByGridOwner(supply, '2027-03-05')
    await j.stack.setClock('2027-03-05T06:00:00Z')
    await runSupplyDeadlines(supply)
    expect(await supplyPeriods(j, supply)).toMatchObject([{ status: 'ended', end_date: '2027-03-05' }])
    await j.stack.setClock('2027-04-02T08:00:00Z')
    await receiveDays(supply, 2027, 3, [1, 2, 3, 4])
    await lockSpotMonth(company, '2027-03')
    const { xml, fileId } = await invoiceMonth(j, company, '2027-03')
    expect(xml).toContain('<Period>2027-03-01-2027-03-05<')
    expect(await invoices(j, supply)).toHaveLength(3)
    expect(await deliverFile(j, company, fileId)).toMatchObject({ status: 'success' })
    expect((await sendQueuedMail()).ok).toBe(true)
  }, 120_000)

  it('slutfakturan kan krediteras och faktureras om efter att leveransen har upphört', async () => {
    const final = (await invoices(j, supply)).at(-1)!
    expect(await creditInvoice(j, company, final.id)).toMatchObject({ status: 201 })
    const [next] = await rebill(j, company, final.id)
    expect(next.month).toBe('2027-04')
    const { xml, fileId } = await invoiceUnderlays(j, company, next.month, [next.underlayId])
    for (const part of ['<Period>2027-03-01-2027-03-05<', final.invoice_number!, `<FacilityId>${customer.facilityId}<`]) expect(xml).toContain(part)
    expect(await deliverFile(j, company, fileId)).toMatchObject({ status: 'success' })
    expect((await invoices(j, supply)).map((invoice) => invoice.status)).toEqual(['credited', 'sent', 'credited', 'sent'])
    expect(await j.stack.failures()).toEqual([])
  }, 120_000)
})
