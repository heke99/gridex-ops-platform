// En preliminär faktura (uppskattad förbrukning) som skickas i Nordfins fil stäms av när mätvärdena kommer.
// Vad som simuleras står överst i kundresan.e2e.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startJourney, type Journey } from './helpers/kundresan/resa'
import type { Company } from './helpers/kundresan/bolag'
import { activeCompany, registerSigned, startSupply } from './helpers/kundresan/stationer'
import { receiveDays, type Supply } from './helpers/kundresan/ediel'
import { approveUnderlays, connectInvoicing, createFile, deliverFile, invoices, invoiceUnderlays, lockSpotMonth } from './helpers/kundresan/faktura'

describe('preliminär faktura via fil', () => {
  let j: Journey, company: Company, supply: Supply
  const generate = async (month: string) => {
    await j.actAs(company.staff, company.companyId)
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    return generateBillingUnderlaysForMonth({ companyId: company.companyId, billingMonth: month, createdBy: company.staff })
  }
  const underlays = () => j.stack.query<{ id: string; month: string; role: string | null }>(`select id, underlay_year || '-' || lpad(underlay_month::text, 2, '0') as month, status, readiness_status, payload->>'reconciliation_role' as role from public.billing_underlays where company_id = $1 order by created_at`, [company.companyId])

  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z')
    const { company: active, offers } = await activeCompany(j)
    company = active
    await registerSigned(j, company, offers, 'private')
    supply = await startSupply(j, company, 'private')
    await connectInvoicing(j, company)
    await j.stack.setClock('2027-05-12T08:00:00Z')
    await lockSpotMonth(company, '2027-02')
    await j.stack.failures()
  }, 500_000)
  afterAll(async () => { await j?.stack.close() })

  it('utfärdas med filen och ersätts av den verkliga förbrukningen', async () => {
    const { listEstimateCandidates, proposeEstimatedInvoice, approveEstimatedInvoice } = await import('@/lib/billing/estimatedInvoicing')
    expect((await listEstimateCandidates(company.companyId)).map(({ month }) => month)).toContain('2027-02')
    const scope = { companyId: company.companyId, actorUserId: company.staff, customerId: supply.customerId, meteringPointId: supply.pointId, month: '2027-02' }
    const proposed = await proposeEstimatedInvoice(scope)
    if (proposed.kind !== 'proposal') throw new Error(JSON.stringify(proposed))
    expect(await approveEstimatedInvoice({ ...scope, shown: proposed.estimates.map(({ sha256 }) => sha256), reason: 'Nätägaren har inte skickat mätvärden' })).toMatchObject({ kind: 'ready' })
    const [estimated] = await underlays()
    const file = await invoiceUnderlays(j, company, estimated.month, [estimated.id])
    expect(await deliverFile(j, company, file.fileId)).toMatchObject({ status: 'success' })
    const [preliminary] = await invoices(j, supply)
    expect(preliminary).toMatchObject({ status: 'sent', issued_at: expect.any(String) })

    await receiveDays(supply, 2027, 2, [26, 27, 28])
    const again = await generate('2027-05')
    const pair = (await underlays()).filter(({ id }) => id !== estimated.id)
    expect(pair.map(({ month, role }) => [month, role]).sort(), JSON.stringify(again)).toEqual([['2027-05', 'charge_final'], ['2027-05', 'credit_preliminary']])
    await approveUnderlays(j, company, '2027-05', pair.map(({ id }) => id), 2)
    const next = await createFile(j, company, '2027-05', 2)
    expect(await deliverFile(j, company, next.fileId)).toMatchObject({ status: 'success' })
    const [first, ...settled] = await invoices(j, supply)
    expect(first).toEqual(preliminary)
    expect(settled.map(({ status, issued_at }) => [status, typeof issued_at])).toEqual([['sent', 'string'], ['sent', 'string']])
    const credit = settled.find(({ amount_inc_vat }) => Number(amount_inc_vat) < 0)!, final = settled.find(({ id }) => id !== credit.id)!
    expect(Number(credit.amount_inc_vat)).toBe(-Number(preliminary.amount_inc_vat))
    expect(Number(final.amount_inc_vat)).toBeGreaterThan(0)
    expect(final.amount_inc_vat).not.toBe(preliminary.amount_inc_vat)
    expect(await j.stack.failures()).toEqual([])
  }, 180_000)
})
