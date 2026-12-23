// En kund med två anläggningar får en samlingsfaktura med egen fil, en annan kund en enskild faktura i filen till Nordfin. Samlingsfakturan
// krediteras helt och faktureras om genom Nordfins fil, en faktura per anläggning. Vad som simuleras står överst i kundresan.e2e.test.ts.
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import type { Company } from './helpers/kundresan/bolag'
import { activeCompany, closeDuplicateReview, creditInvoice, CUSTOMERS, registerSigned, startSupplies } from './helpers/kundresan/stationer'
import { pdf } from './helpers/kundresan/kund'
import { receiveDays, type Supply } from './helpers/kundresan/ediel'
import { approveUnderlays, connectInvoicing, createFile, creditConsolidated, deliverFile, invoices, invoiceUnderlays, issueConsolidated, lockSpotMonth, rebill } from './helpers/kundresan/faktura'

const SECOND = '735123456789000037'

describe('samlingsfaktura och enskild faktura i samma månad', () => {
  let j: Journey, company: Company, home: Supply, garage: Supply, business: Supply, group = ''
  const all = async () => [...await invoices(j, home), ...await invoices(j, business)]

  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z')
    const { company: active, offers } = await activeCompany(j)
    company = active
    const together = { billingLevel: 'consolidated', consolidatedInvoice: 'on' }
    await registerSigned(j, company, offers, 'private', undefined, together)
    // Kundjobbet efter varje kund: FYND (kundjobben, inte rättat här): bolagets allra första kunder i samma körning krockar när bolagets egen leverantörspost skapas.
    await runCustomerCron()
    const [{ id }] = await j.stack.query<{ id: string }>('select id from public.customers where company_id = $1', [company.companyId])
    await registerSigned(j, company, offers, 'private', undefined, { ...together, existingCustomerId: id, facilityId: SECOND, meterPointId: SECOND, street: 'Garagevägen 2', signedPowerOfAttorneyFile: pdf('Signerad fullmakt, garaget') })
    await registerSigned(j, company, offers, 'business', undefined, { phone: '0707654321' })
    await closeDuplicateReview(j, company);
    [home, garage, business] = await startSupplies(j, company, [{ kind: 'private', external: CUSTOMERS.private.facilityId }, { kind: 'private', external: SECOND }, { kind: 'business', external: CUSTOMERS.business.facilityId }])
    expect(garage.customerId).toBe(home.customerId)
    await j.stack.setClock('2027-03-03T08:00:00Z')
    for (const supply of [home, garage, business]) await receiveDays(supply, 2027, 2, [26, 27, 28])
    await connectInvoicing(j, company, 'production')
    await lockSpotMonth(company, '2027-02')
    await j.stack.failures()
  }, 600_000)
  afterAll(async () => { await j?.stack.close() })

  it('samlingsfakturan utfärdas för sig och den enskilda när Nordfins fil är bekräftad', async () => {
    await j.actAs(company.staff, company.companyId)
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const generated = await generateBillingUnderlaysForMonth({ companyId: company.companyId, billingMonth: '2027-02', createdBy: company.staff })
    const ready = generated.results.filter((row) => row.status === 'ready_for_pricing').map((row) => String(row.underlayId))
    expect(ready).toHaveLength(3)
    await approveUnderlays(j, company, '2027-02', ready, 1, 1)
    group = await issueConsolidated(j, company, '2027-02', home.customerId)
    const { fileId } = await createFile(j, company, '2027-02', 1)
    expect(await deliverFile(j, company, fileId)).toMatchObject({ status: 'success' })
    const [consolidated, single] = await all()
    expect(consolidated).toMatchObject({ id: group, status: 'issued', issued_at: expect.any(String) })
    expect(single).toMatchObject({ status: 'sent', issued_at: expect.any(String), due_date: expect.any(String), invoice_number: expect.stringMatching(/^FA-/) })
    expect(single.invoice_number).not.toBe(consolidated.invoice_number)
    expect(await j.stack.failures()).toEqual([])
  }, 120_000)

  it('samlingsfakturan krediteras helt och faktureras om via filen, en gång per anläggning', async () => {
    const [before, single] = await all()
    expect(await creditConsolidated(j, company, group)).toMatchObject({ credit_number: expect.stringMatching(/^KR-/) })
    const next = await rebill(j, company, group)
    expect(next.map(({ month }) => month)).toEqual(['2027-03', '2027-03'])
    const { fileId } = await invoiceUnderlays(j, company, '2027-03', next.map(({ underlayId }) => underlayId))
    expect(await deliverFile(j, company, fileId)).toMatchObject({ status: 'success', message: expect.stringContaining('2 fakturor') })
    const again = (await invoices(j, home)).filter(({ id }) => id !== group)
    expect(again).toHaveLength(2)
    expect(again.every(({ status, issued_at }) => status === 'sent' && issued_at)).toBe(true)
    expect(again.reduce((sum, { amount_inc_vat }) => sum + Number(amount_inc_vat), 0)).toBeCloseTo(Number(before.amount_inc_vat), 1)
    // Den enskilda kundens faktura är orörd.
    expect((await invoices(j, business))).toEqual([single])
    // Var och en av dem kan krediteras och faktureras om igen.
    expect(await creditInvoice(j, company, again[0].id)).toMatchObject({ status: 201 })
    expect(await rebill(j, company, again[0].id)).toHaveLength(1)
    expect(await j.stack.failures()).toEqual([])
  }, 120_000)

  // R19: samlingsfakturan har ingen exportpost, så spärren måste känna fakturans och kreditnotans egna id:n.
  it('skyddad kunds samlingsfaktura och dess kreditnota lämnas bara till behörig handläggare', async () => {
    const [note] = await j.stack.query<{ id: string }>('select id from gridex_invoice_groups.single_credit_notes where company_id = $1 and original_invoice_id = $2', [company.companyId, group])
    const invoicePdf = await import('@/app/api/internal/invoices/[id]/pdf/route'), creditPdf = await import('@/app/api/internal/invoices/[id]/credit/[noteId]/route')
    const request = () => new NextRequest('https://ops.example.invalid/x')
    const read = async () => {
      await j.actAs(company.staff, company.companyId)
      return [(await invoicePdf.GET(request(), { params: Promise.resolve({ id: group }) })).status, (await creditPdf.GET(request(), { params: Promise.resolve({ id: group, noteId: note.id }) })).status]
    }
    const gate = async () => (await j.stack.query<{ a: string }>(`select public.gridex_protected_file_access_v1($1, $2, id, 'invoice') ->> 'access' a from unnest(array[$3::uuid, $4::uuid]) with ordinality f(id, n) order by n`, [company.companyId, company.staff, group, note.id])).map(({ a }) => a)
    expect([await read(), await gate()]).toEqual([[200, 200], ['none', 'none']])
    await j.stack.query(`insert into public.customer_protected_identities(company_id, customer_id, evidence_reference, evidence_date, registered_by) values ($1, $2, 'intyg', '2027-01-01', $3)`, [company.companyId, home.customerId, company.admin])
    expect([await read(), await gate()]).toEqual([[403, 403], ['denied', 'denied']])
    await j.stack.query(`insert into public.user_permissions(company_id, user_id, permission_id, permission_key, effect, status, is_active) select $1, $2, id, key, 'allow', 'active', true from public.permissions where key = 'customers.protected_identity.manage'`, [company.companyId, company.staff])
    expect([await read(), await gate()]).toEqual([[200, 200], ['allowed', 'allowed']])
  }, 120_000)
})
