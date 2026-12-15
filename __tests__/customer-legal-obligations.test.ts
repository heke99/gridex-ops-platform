// ediel-defect: G2-ANGERFUNKTION, G2-AVTALSSLUT-INFO, G2-DYNPRIS-SAMTYCKE, G2-FAKTURAINFO, G2-PRELFAKT-8M, G2-SLUTFAKTURA, G2-VILLKORSANDRING, G2-NATAVTAL-ORDNING, G2-HAVNING-SOCIALNAMND, G2-DODSBO-KONKURS
import { describe, expect, it } from 'vitest'
import {
  contractEndNoticeStatus, contractEndNoticeWindow, dynamicPriceConsentGap, earliestTermsChangeDate, estateRecipient,
  finalInvoiceDueDate, finalInvoiceStatus, reviewFinalInvoiceReceipt, gridAgreementGap, invoiceInformation, preliminaryBillingAdjustment, preliminarySettlementReview,
  rescissionMayProceed, socialServicesNoticeGaps, termsChangeNoticeGaps, withdrawalCompensationOre, withdrawalReceipt,
} from '@/lib/customer-legal/obligations'

describe('G2-ANGERFUNKTION', () => {
  const base = { totalPriceOre: 365_000, periodStart: '2027-01-01', periodEnd: '2027-12-31', deliveryStart: '2027-01-01', withdrawalReceived: '2027-01-11', earlyStartRequested: true, informedOfCompensationDuty: true }
  it('proportionell ersättning för levererade dagar', () => { expect(withdrawalCompensationOre(base)).toBe(10_000) })
  it('ingen ersättning utan begäran om tidig start eller information', () => {
    expect(withdrawalCompensationOre({ ...base, earlyStartRequested: false })).toBe(0)
    expect(withdrawalCompensationOre({ ...base, informedOfCompensationDuty: false })).toBe(0)
  })
  it('kvitto med prövning mot fristens sista dag', () => {
    expect(withdrawalReceipt({ contractId: 'k', receivedOn: '2027-01-14', lastWithdrawalDay: '2027-01-14', reference: 'R1' }).withinDeadline).toBe(true)
    expect(withdrawalReceipt({ contractId: 'k', receivedOn: '2027-01-15', lastWithdrawalDay: '2027-01-14', reference: 'R1' }).text).toContain('prövas manuellt')
  })
})

describe('G2-AVTALSSLUT-INFO', () => {
  it('fönstret är 90 till 60 dagar före slut', () => { expect(contractEndNoticeWindow('2027-12-31')).toEqual({ from: '2027-10-02', by: '2027-11-01' }) })
  it('status', () => {
    expect(contractEndNoticeStatus('2027-12-31', '2027-09-01', null)).toBe('not_yet')
    expect(contractEndNoticeStatus('2027-12-31', '2027-10-15', null)).toBe('due')
    expect(contractEndNoticeStatus('2027-12-31', '2027-11-02', null)).toBe('overdue')
    expect(contractEndNoticeStatus('2027-12-31', '2027-11-02', '2027-10-20')).toBe('sent')
    expect(contractEndNoticeStatus('2027-12-31', '2027-11-02', '2027-09-20')).toBe('sent_outside_window')
  })
})

describe('G2-DYNPRIS-SAMTYCKE', () => {
  it('kräver samtycke och riskinformation för dynamiskt pris', () => {
    expect(dynamicPriceConsentGap('spot_hourly', null)).toBe('dynamic_price_consent_missing')
    expect(dynamicPriceConsentGap('variable_monthly', null, 'PT15M')).toBe('dynamic_price_consent_missing')
    expect(dynamicPriceConsentGap('variable_quarterly', { consentedAt: '2027-01-01', riskInformationVersion: null, withdrawnAt: null })).toBe('dynamic_price_risk_information_missing')
    expect(dynamicPriceConsentGap('variable_quarterly', { consentedAt: '2027-01-01', riskInformationVersion: 'v1', withdrawnAt: null })).toBeNull()
    expect(dynamicPriceConsentGap('fixed', null)).toBeNull()
    expect(dynamicPriceConsentGap('variable_monthly', null)).toBeNull()
  })
})

describe('G2-FAKTURAINFO', () => {
  it('saknade delar listas och jämförelse räknas', () => {
    const info = invoiceInformation({ dynamicPrice: true, intervalCosts: [], consumptionKwh: 110, sameMonthLastYearKwh: 100, energyMix: null, energyMixYear: null, invoiceYear: 2027,
      history: [{ year: 2024, kwh: 1 }, { year: 2025, kwh: 1 }, { year: 2026, kwh: 1 }, { year: 2020, kwh: 1 }] })
    expect(info.missing).toEqual(['kostnad_per_intervall', 'energimix'])
    expect(info.sections.yearComparison).toEqual({ lastYearKwh: 100, changePercent: 10 })
    expect(info.sections.historyYears).toEqual([2024, 2025, 2026])
  })
  it('komplett faktura', () => {
    expect(invoiceInformation({ dynamicPrice: true, intervalCosts: [{ start: '2027-01-01T00:00:00Z', kwh: 1, costOre: 1 }], consumptionKwh: 1, sameMonthLastYearKwh: null,
      energyMix: [{ source: 'vatten', percent: 60 }, { source: 'vind', percent: 40 }], energyMixYear: 2026, invoiceYear: 2027, history: [] }).missing).toEqual([])
  })
})

describe('G2-PRELFAKT-8M', () => {
  it('bevakningssignal i nionde månaden kräver separat avtalsprövning', () => {
    expect(preliminaryBillingAdjustment('2027-01-01', '2027-08-01')).toEqual({ consecutiveMonths: 8, reductionPercent: 0, exceeded: false })
    expect(preliminaryBillingAdjustment('2027-01-01', '2027-09-01')).toEqual({ consecutiveMonths: 9, reductionPercent: 15, exceeded: true })
    expect(preliminarySettlementReview({ applicable: false, lastMeasuredInvoiceOn: '2027-01-01', reconciledOn: '2027-10-01',
      periodsPriced: true, directionVerified: true, finalOre: 1000, preliminaryOre: 500 })).toEqual({ status: 'not_applicable', post: false })
  })
})

describe('G2-SLUTFAKTURA', () => {
  it('sex veckor efter leveransens slut', () => {
    expect(finalInvoiceDueDate('2027-03-31')).toBe('2027-05-12')
    expect(finalInvoiceStatus('2027-03-31', '2027-05-13', null)).toBe('overdue')
    expect(finalInvoiceStatus('2027-03-31', '2027-05-13', '2027-05-12')).toBe('issued')
    expect(finalInvoiceStatus('2027-03-31', '2027-05-01', null)).toBe('pending')
  })
})

describe('G2-VILLKORSANDRING', () => {
  it('två månader för konsument, två veckor annars, med skäl och uppsägningsrätt', () => {
    expect(earliestTermsChangeDate('2027-01-15', true)).toBe('2027-03-15')
    expect(earliestTermsChangeDate('2027-01-15', false)).toBe('2027-01-29')
    expect(termsChangeNoticeGaps({ noticeSentOn: '2027-02-01', effectiveOn: '2027-03-15', consumer: true, reason: '', terminationRightStated: false }))
      .toEqual(['for_kort_framforhallning', 'skal_saknas', 'uppsagningsratt_saknas'])
    expect(termsChangeNoticeGaps({ noticeSentOn: '2027-01-01', effectiveOn: '2027-03-01', consumer: true, reason: 'Ökade kostnader', terminationRightStated: true })).toEqual([])
  })
})

describe('G2-NATAVTAL-ORDNING', () => {
  it('leveransavtal kräver bekräftat nätavtal', () => {
    expect(gridAgreementGap(null)).toBe('grid_agreement_unconfirmed')
    expect(gridAgreementGap({ source: 'z01_response', confirmedOn: '2027-01-01' })).toBeNull()
  })
})

describe('G2-HAVNING-SOCIALNAMND', () => {
  const notice = { municipalityCode: '0180', paymentDemandSentOn: '2027-02-01', notifiedOn: '2027-02-01', protectedCustomer: false, chosenMeasure: 'avbrott' as const }
  it('konsument kräver samtidig underrättelse före avbrott', () => {
    expect(socialServicesNoticeGaps({ consumer: true, notice: null })).toEqual(['socialnamnd_ej_underrattad'])
    expect(socialServicesNoticeGaps({ consumer: true, notice: { ...notice, notifiedOn: '2027-02-03' } })).toEqual(['underrattelse_ej_samtidig'])
    expect(rescissionMayProceed({ consumer: true, notice })).toBe(false)
    expect(rescissionMayProceed({ consumer: true, notice: { ...notice, protectedCustomer: true } })).toBe(false)
    expect(rescissionMayProceed({ consumer: true, notice: { ...notice, chosenMeasure: 'betalningsplan' } })).toBe(false)
    expect(rescissionMayProceed({ consumer: false, notice: null })).toBe(true)
  })
})

describe('G2-DODSBO-KONKURS', () => {
  it('boet är mottagare; inget avtal för efterlevande utan besked', () => {
    expect(estateRecipient(null)).toEqual({ recipient: 'kund', mayCreateContractForSurvivor: true, nextAction: null })
    expect(estateRecipient({ kind: 'dodsbo', representativeRole: null, representativeVerified: false, contractDecision: null }))
      .toEqual({ recipient: 'dodsbo', mayCreateContractForSurvivor: false, nextAction: 'verifiera_behorig_foretradare' })
    expect(estateRecipient({ kind: 'konkursbo', representativeRole: 'konkursforvaltare', representativeVerified: true, contractDecision: null }).nextAction).toBe('begar_besked_om_avtalet')
    expect(estateRecipient({ kind: 'dodsbo', representativeRole: 'dodsbodelagare', representativeVerified: true, contractDecision: 'overtas' }).mayCreateContractForSurvivor).toBe(true)
  })
})

it('A10 rejects future years and expired disclosures after the July boundary', () => {
  const input = { dynamicPrice: false, intervalCosts: [], consumptionKwh: 10, sameMonthLastYearKwh: null,
    energyMix: [{ source: 'vind', percent: 100 }], energyMixYear: 2025, invoiceYear: 2027, history: [] }
  expect(invoiceInformation({ ...input, invoiceOn: '2027-06-30' }).sections.energyMix).toBe(true)
  expect(invoiceInformation({ ...input, invoiceOn: '2027-07-02' }).sections.energyMix).toBe(false)
  expect(invoiceInformation({ ...input, invoiceOn: '2027-07-02', energyMixYear: 2026 }).sections.energyMix).toBe(true)
  expect(invoiceInformation({ ...input, energyMixYear: 2028 }).sections.energyMix).toBe(false)
  expect(invoiceInformation({ ...input, invoiceOn: '2026-06-30' }).sections.energyMix).toBe(false)
  expect(invoiceInformation(input).sections.energyMix).toBe(false)
})

it('A17 rejects invalid, duplicated and non-finite interval data while accepting distinct autumn hours', () => {
  const a = { start: '2027-10-31T02:00:00+02:00', kwh: 1, costOre: -1 }
  const b = { ...a, start: '2027-10-31T02:00:00+01:00' }
  const review = (intervalCosts: typeof a[]) => invoiceInformation({ dynamicPrice: true, intervalCosts,
    consumptionKwh: 2, sameMonthLastYearKwh: null, energyMix: null, energyMixYear: null, invoiceYear: 2027, history: [] })
  expect(review(new Array<typeof a>(1)).sections.intervalCosts).toBe(false)
  expect(review([a, b]).sections.intervalCosts).toBe(true)
  for (const row of [{ ...a, start: '2027-10-31T02:07:00+02:00' }, { ...a, start: 'x' }, { ...a, start: '2027-10-31T00:00:00Z' },
    { ...b, kwh: NaN }, { ...b, costOre: Infinity }]) {
    expect(review([a, row]).sections.intervalCosts).toBe(false)
    expect(review([a, row]).missing).toContain('kostnad_per_intervall')
  }
})

it('A05 A14 distinguishes customer receipt from issue and blocks subsequent EK billing after send', () => {
  const scope = { company: 'A', customer: 'C', contract: 'K', invoice: 'I' }
  const facts = { scope, endedOn: '2027-03-31', today: '2027-05-13', issuedOn: '2027-05-10',
    sentOn: '2027-05-11', ekApplicable: true, readings: 'collected' as const }
  const proof = { ...scope, verified: true, receivedOn: '2027-05-12' }
  const run = (change: Partial<typeof proof>) => reviewFinalInvoiceReceipt({ ...facts, receipt: { ...proof, ...change } })
  expect(reviewFinalInvoiceReceipt({ ...facts, receipt: null })).toMatchObject({
    receiptStatus: 'overdue_unconfirmed', issueStatus: 'issued', blockFurtherEkBilling: true,
  })
  expect(reviewFinalInvoiceReceipt({ ...facts, sentOn: '2027-05-14', receipt: null }))
    .toMatchObject({ receiptStatus: 'investigate', blockFurtherEkBilling: false })
  expect(reviewFinalInvoiceReceipt({ ...facts, issuedOn: '2027-03-01', sentOn: '2027-03-01',
    receipt: { ...proof, receivedOn: '2027-03-01' } }).receiptStatus).toBe('investigate')
  expect(run({}).receiptStatus).toBe('on_time')
  expect(run({ receivedOn: '2027-05-13' }).receiptStatus).toBe('late')
  for (const change of [{ company: 'B' }, { invoice: 'X' }, { customer: 'X' }, { contract: 'X' },
    { verified: false }, { receivedOn: '2027-05-09' }, { receivedOn: '2027-05-14' }]) {
    expect(run(change).receiptStatus).toBe('investigate')
  }
  expect(reviewFinalInvoiceReceipt({ ...facts, sentOn: null, receipt: null, readings: 'unverified' }))
    .toMatchObject({ blockFurtherEkBilling: false, needsReadingReview: true })
  expect(reviewFinalInvoiceReceipt({ ...facts, receipt: proof, readings: 'exceptionVerified' }).needsReadingReview).toBe(false)
})
