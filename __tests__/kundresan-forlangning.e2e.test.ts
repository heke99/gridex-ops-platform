// Kundresan, förlängning: aktivt avtal med fast pris → bolaget väljer nytt pris → förlängningsbeskedet når kunden i tid
// → det nya priset står på den nya fakturan. Allt som simuleras står överst i kundresan.e2e.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { form, go, startJourney, type Journey } from './helpers/kundresan/resa'
import { publishOffer, type Company } from './helpers/kundresan/bolag'
import { activeCompany, CUSTOMERS, registerSigned, runRenewalCron, sendQueuedMail, startSupply } from './helpers/kundresan/stationer'
import { receiveDays, type Supply } from './helpers/kundresan/ediel'
import { connectInvoicing, invoiceMonth } from './helpers/kundresan/faktura'

describe('kundresan: förlängning med nytt fast pris', () => {
  let j: Journey, company: Company, supply: Supply
  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z');
    ({ company } = await activeCompany(j))
    const offer = await publishOffer(j, company, { name: 'Fast hem', customerType: 'private', contractType: 'fixed', bindingMonths: 6, noticeMonths: 1, renewalMonths: 6, monthlyFee: 39, fixedPrice: 80 })
    await registerSigned(j, company, { private: offer }, 'private')
    supply = await startSupply(j, company, 'private')
    await j.stack.failures()
  }, 400_000)
  afterAll(async () => { await j?.stack.close() })

  it('beskedet skickas 60–90 dagar före bindningstidens slut, med det nya priset', async () => {
    await j.stack.setClock('2027-05-20T08:00:00Z')
    await j.actAs(company.pricing, company.companyId)
    const { chooseRenewalPriceAction } = await import('@/app/admin/contracts/forlangningar/priser/actions')
    const answer = await go(chooseRenewalPriceAction(form({ company_id: company.companyId, contract_id: supply.contractId, effective_on: '2027-08-26', choice: 'new_prices', fixed_price_ore_per_kwh: '95', monthly_fee_sek: '45', price_change_reason: 'Elpriset på marknaden har stigit sedan avtalet tecknades.' })))
    expect(answer).toContain('status=ok')
    j.mail.length = 0
    await j.stack.setClock('2027-05-26T05:00:00Z')
    expect(await runRenewalCron()).toMatchObject({ sent: 0 })
    await j.stack.setClock('2027-06-14T05:00:00Z')
    expect(await runRenewalCron()).toMatchObject({ ok: true, sent: 1, held: 0, notReached: 0, prices: { locked: 1 } })
    await sendQueuedMail()
    const letter = j.mail.find((mail) => mail.subject.startsWith('Bindningstiden'))!
    expect(letter.to).toEqual([CUSTOMERS.private.invoiceEmail])
    for (const part of ['löper ut 25 augusti 2027', '118,75 öre/kWh inkl. moms', '56,25 kr/mån inkl. moms', 'DIN RÄTT ATT SÄGA UPP AVTALET', 'AVTALSSAMMANFATTNING', 'energimarknadsbyran.se']) expect(letter.text).toContain(part)
    // Nästa körning skickar inte samma besked igen.
    expect(await runRenewalCron()).toMatchObject({ sent: 0 })
    expect(await j.stack.failures()).toEqual([])
  }, 60_000)

  it('månaden efter förlängningen faktureras med det nya priset', async () => {
    await connectInvoicing(j, company)
    await j.stack.setClock('2027-10-04T08:00:00Z')
    await runRenewalCron()
    await receiveDays(supply, 2027, 9, Array.from({ length: 30 }, (_, day) => day + 1))
    const { xml } = await invoiceMonth(j, company, '2027-09')
    expect(xml).toContain('<UnitPrice>0.95<')
    expect(xml).toMatch(/<Description>[^<]*Månadsavgift<\/Description>[\s\S]*?<UnitPrice>45</)
  }, 400_000)
})
