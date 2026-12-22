// Ånger genom brev efter leveransstarten, när dagarna före ångern redan har mätvärden eller är fakturerade.
// Samma motor, rättigheter och simuleringar som kundresan.e2e.test.ts (listan står överst där).
import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { openTasks, signedCustomer, staffDecides } from './helpers/kundresan/anger'
import { receiveDays, type Supply } from './helpers/kundresan/ediel'
import { connectInvoicing, deliverFile, invoiceMonth, invoices, invoiceUnderlays, lockSpotMonth, rebill } from './helpers/kundresan/faktura'
import { form, runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import { creditInvoice, sendQueuedMail, startSupply } from './helpers/kundresan/stationer'

type Signed = Awaited<ReturnType<typeof signedCustomer>>

/** Leverans från den 23 januari med mätvärden för hela månaden, och bolaget kan fakturera. */
async function supplied() {
  const j = await startJourney('2027-01-04T08:00:00Z')
  const signed = await signedCustomer(j, '2027-01-23', true)
  const supply = await startSupply(j, signed.company, 'private', '2027-01-23', '2027-01-09T10:00:00Z')
  await runCustomerCron(); await sendQueuedMail()
  await j.stack.setClock('2027-02-03T08:00:00Z'); await runCustomerCron()
  await receiveDays(supply, 2027, 1, [23, 24, 25, 26, 27, 28, 29, 30, 31])
  await connectInvoicing(j, signed.company, 'production')
  await lockSpotMonth(signed.company, '2027-01')
  return { j, signed, supply }
}

/** Brevet kom in den 25 januari men registrerades först i februari. Kunden ska betala den 23 och 24 januari. */
async function withdrawnByLetter(j: Journey, signed: Signed, supply: Supply) {
  await j.stack.query(`insert into public.customer_cases (company_id, customer_id, customer_contract_id, case_type, status, title, withdrawal_requested_at, metadata)
    values ($1, $2, $3, 'withdrawal', 'action_required', 'Ånger', '2027-01-25T10:00:00Z', '{}')`, [signed.company.companyId, supply.customerId, supply.contractId])
  expect(await staffDecides(j, signed, { intent: 'decide', decision: 'valid', reason: 'Ångern kom i tid' })).toMatchObject({ status: 'done' })
  expect(await staffDecides(j, signed, { intent: 'settle', decision: 'charge', reason: 'Kunden begärde tidig start' })).toMatchObject({ status: 'done', message: expect.stringContaining('till och med 2027-01-24') })
}

async function generate(j: Journey, signed: Signed, billingMonth: string) {
  await j.actAs(signed.company.staff, signed.company.companyId)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  return (await generateBillingUnderlaysForMonth({ companyId: signed.company.companyId, billingMonth, createdBy: signed.company.staff })).results.filter((row) => row.status === 'ready_for_pricing')
}

async function invoicedPaidAndWithdrawn() {
  const { j, signed, supply } = await supplied()
  const { fileId } = await invoiceMonth(j, signed.company, '2027-01')
  await deliverFile(j, signed.company, fileId)
  const [invoice] = await invoices(j, supply)
  // 9 dygn × 7,56 kWh × 55 öre = 37,42 kr och månadsavgiften 39 kr, med moms 95,53 kr.
  expect(invoice).toMatchObject({ amount_inc_vat: '95.53' })
  const { invoicePaymentAction } = await import('@/app/admin/billing/invoice-payment-actions')
  expect(await invoicePaymentAction({ status: 'idle', message: '' }, form({ invoice_id: invoice.id, request_key: randomUUID(), paid_on: '2027-02-03', amount: invoice.amount_inc_vat, reference: '' }))).toMatchObject({ status: 'success' })
  await withdrawnByLetter(j, signed, supply)
  return { j, signed, supply, invoice }
}
const refunds = (j: Journey, supply: Supply) => j.stack.query<{ a: string }>(`select amount_inc_vat::text a from public.customer_refunds where customer_id = $1 and status <> 'cancelled'`, [supply.customerId])

it('dagarna före ångern faktureras fast leveransen pågår och mätvärdena kom före beslutet', async () => {
  const { j, signed, supply } = await supplied()
  await withdrawnByLetter(j, signed, supply)
  const { processSupplyContractChanges } = await import('@/lib/customer-contracts/supplyContractChangeStore')
  expect(await processSupplyContractChanges({ limit: 100 })).toMatchObject({ regated: 9 * 24, failed: 0 })
  const { ready, xml } = await invoiceMonth(j, signed.company, '2027-01')
  expect(ready).toHaveLength(1)
  expect(xml).toContain('<ConsumptionKwh>15.120<')
  expect(await generate(j, signed, '2027-02')).toEqual([])
  await j.stack.close()
}, 400_000)

it('fakturan täcker dagar före och efter ångern: uppgiften och dialogen säger beloppet, och delkrediten lämnar bara elen före ångern', async () => {
  const { j, signed, supply, invoice } = await invoicedPaidAndWithdrawn()
  const tasks = await openTasks(j, signed.company.companyId)
  expect(tasks.find((task) => task.task_type === 'invoice_correction_manual')?.description).toContain('Gör en delkredit på 85,13 kr inkl. moms. Då återstår 10,40 kr för elen till och med 2027-01-24, som kunden ska betala.')

  const { readInvoiceCreditFlow } = await import('@/lib/billing/invoiceCreditFlow')
  const [row] = await j.stack.query<Record<string, unknown>>('select * from public.customer_invoices where id = $1', [invoice.id])
  const flow = await readInvoiceCreditFlow({ companyId: signed.company.companyId, invoice: row, provider: 'nordfin', underlayId: String(row.billing_underlay_id) })
  expect(flow.withdrawal).toMatchObject({ kind: 'partial', deliveredTo: '2027-01-24', creditIncVat: '85.13', keepIncVat: '10.40' })

  const { POST } = await import('@/app/api/internal/invoices/[id]/credit/route')
  const response = await POST(new NextRequest(`https://ops.example.invalid/api/internal/invoices/${invoice.id}/credit?mode=single_invoice_credit`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idempotency_key: 'delkredit-efter-anger', reason: 'Kunden har ångrat avtalet', lines: flow.withdrawal!.lines.map((line) => ({ line_id: line.lineId, amount_ex_vat: line.amountExVat })) }) }), { params: Promise.resolve({ id: invoice.id }) })
  expect(await response.json()).toMatchObject({ amount_inc_vat: '-85.13', remaining_amount_inc_vat: '10.40' })
  expect(await refunds(j, supply)).toEqual([{ a: '85.13' }])
  const after = await readInvoiceCreditFlow({ companyId: signed.company.companyId, invoice: row, provider: 'nordfin', underlayId: String(row.billing_underlay_id) })
  expect(after.withdrawal).toMatchObject({ kind: 'none', creditIncVat: '0.00', keepIncVat: '10.40' })
  expect(await generate(j, signed, '2027-01')).toEqual([])
  await j.stack.close()
}, 400_000)

it('efter en helkredit faktureras bara dagarna före ångern om, och bara en gång', async () => {
  const { j, signed, supply, invoice } = await invoicedPaidAndWithdrawn()
  expect((await creditInvoice(j, signed.company, invoice.id)).status).toBe(201)
  expect(await refunds(j, supply)).toEqual([{ a: '95.53' }])
  expect(await generate(j, signed, '2027-01')).toEqual([])

  const [underlay, ...more] = await rebill(j, signed.company, invoice.id)
  expect(more).toEqual([])
  // Varken månadens körning före fakturan eller en andra omfakturering ger dagarna en gång till, och de ångrade dagarna aldrig.
  expect(await generate(j, signed, '2027-01')).toEqual([])
  await expect(rebill(j, signed.company, invoice.id)).rejects.toThrow('Underlaget är redan ersatt av ett nytt.')
  const { xml, fileId } = await invoiceUnderlays(j, signed.company, underlay.month, [underlay.underlayId])
  expect(xml).toContain('<ConsumptionKwh>15.120<')
  expect([...xml.matchAll(/<LineType>([^<]+)</g)].map((line) => line[1])).toEqual(expect.arrayContaining(['base_price', 'spot_markup']))
  expect(xml).not.toContain('<LineType>monthly_fee<')
  await deliverFile(j, signed.company, fileId)
  expect((await invoices(j, supply)).map((row) => [row.status, Number(row.amount_inc_vat)])).toEqual([['credited', 95.53], ['sent', 10.4]])

  await runCustomerCron()
  expect(await refunds(j, supply)).toEqual([{ a: '95.53' }])
  for (const month of ['2027-01', '2027-02']) expect(await generate(j, signed, month)).toEqual([])
  const claims = await j.stack.query<{ n: number; last: string }>(`select count(*)::int n, max(v.period_end)::text as last from gridex_billing_source.billed_meter_values b join public.normalized_metering_values v on v.id = b.source_value_id where b.company_id = $1 and b.source_kind = 'normalized_metering_value'`, [signed.company.companyId])
  expect(claims[0].n).toBe(48)
  await j.stack.close()
}, 400_000)
