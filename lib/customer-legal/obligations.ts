import { disclosureYearMatches } from '@/lib/customer-legal/disclosureYear'
// Kund- och lagkrav utanför Ediel (rättningsplanen 2026-12-07, steg 13).
// Rena funktioner: ingen klocka och ingen I/O; datum är svenska kalenderdatum
// (ÅÅÅÅ-MM-DD). Registreringen av utskick, samtycken, socialnämndsmeddelanden
// och dödsbo/konkursbo sker per bolag via gridex_record_customer_legal_event_v1
// (lib/customer-legal/records.ts) med revisionslogg och gallring.
import { instant } from '@/lib/ediel/rules/tid'
import { addMonthsIso } from '@/lib/customer-contracts/commitment'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'

const day = (value: string, field: string) => strictIsoDate(value, field)

// ---------------------------------------------------------------------------
// G2-ANGERFUNKTION. Lag (2005:59) om distansavtal 2 kap. 10 a § (ångerfunktion i
// onlinegränssnittet, med kvitto) och 15 § (proportionell ersättning när
// leveransen på konsumentens begäran börjat under ångerfristen).
// Ångerfristens sista dag beräknas av kundärendemotorn (LIFE-01); här tas den som indata.
// ---------------------------------------------------------------------------
export type WithdrawalCompensationInput = {
  /** Avtalets totala pris för hela avtalsperioden, i öre. */
  totalPriceOre: number
  /** Avtalsperiodens första och sista dag. */
  periodStart: string
  periodEnd: string
  /** Leveransstart och den dag ångermeddelandet togs emot. */
  deliveryStart: string | null
  withdrawalReceived: string
  /** Konsumenten begärde uttryckligen att leveransen skulle börja under ångerfristen. */
  earlyStartRequested: boolean
  /** Konsumenten informerades om skyldigheten att betala (2 kap. 15 § 1). */
  informedOfCompensationDuty: boolean
}

export function withdrawalCompensationOre(input: WithdrawalCompensationInput): number {
  if (!input.earlyStartRequested || !input.informedOfCompensationDuty || !input.deliveryStart) return 0
  const start = day(input.periodStart, 'periodStart')
  const end = day(input.periodEnd, 'periodEnd')
  const delivery = day(input.deliveryStart, 'deliveryStart')
  const received = day(input.withdrawalReceived, 'withdrawalReceived')
  if (end < start || !Number.isInteger(input.totalPriceOre) || input.totalPriceOre < 0) throw new Error('withdrawal_compensation_invalid_input')
  if (received <= delivery) return 0
  const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
  const total = days(start, end) + 1
  const delivered = Math.min(days(delivery, received), total)
  return Math.round((input.totalPriceOre * delivered) / total)
}

export type WithdrawalReceipt = { reference: string; contractId: string; receivedOn: string; withinDeadline: boolean; text: string }

/** Kvittot som ångerfunktionen visar och skickar (2 kap. 10 a § tredje stycket). */
export function withdrawalReceipt(input: { contractId: string; receivedOn: string; lastWithdrawalDay: string; reference: string }): WithdrawalReceipt {
  const receivedOn = day(input.receivedOn, 'receivedOn')
  const withinDeadline = receivedOn <= day(input.lastWithdrawalDay, 'lastWithdrawalDay')
  return {
    reference: input.reference, contractId: input.contractId, receivedOn, withinDeadline,
    text: `Vi har tagit emot ditt meddelande om att du ångrar avtalet ${receivedOn} (kvitto ${input.reference}).`
      + (withinDeadline ? '' : ' Meddelandet kom efter ångerfristens sista dag och prövas manuellt.'),
  }
}

// ---------------------------------------------------------------------------
// G2-AVTALSSLUT-INFO. SFS 2026:1281 12 kap. 11 §: information om tidpunkten för
// ett tidsbestämt avtals upphörande och följderna, tidigast 90 och senast 60 dagar före.
// ---------------------------------------------------------------------------
export function contractEndNoticeWindow(endsOn: string): { from: string; by: string } {
  const end = day(endsOn, 'endsOn')
  return { from: addCalendarDays(end, -90), by: addCalendarDays(end, -60) }
}

export function contractEndNoticeStatus(endsOn: string, today: string, sentOn: string | null): 'not_yet' | 'due' | 'sent' | 'sent_outside_window' | 'overdue' {
  const window = contractEndNoticeWindow(endsOn)
  if (sentOn) return sentOn >= window.from && sentOn <= window.by ? 'sent' : 'sent_outside_window'
  if (today < window.from) return 'not_yet'
  return today <= window.by ? 'due' : 'overdue'
}

// ---------------------------------------------------------------------------
// G2-DYNPRIS-SAMTYCKE. SFS 2026:1281 12 kap. 23-24 §§; ellagen 9 kap. 23 b §:
// särskilt samtycke och information om risker före avtal med dynamiskt elpris.
// ---------------------------------------------------------------------------
const DYNAMIC = /(hourly|quarter|dynamic|timpris|kvartspris)/i

export function isDynamicPriceContract(contractType: string | null | undefined, priceResolution?: string | null): boolean {
  return DYNAMIC.test(String(contractType ?? '')) || ['PT15M', 'PT1H', '15min', 'hour'].includes(String(priceResolution ?? ''))
}

/**
 * Hur den rörliga delen räknas enligt avtalets sparade priser. Finns timme eller kvart någonstans gäller det,
 * så att kunden aldrig går miste om samtycket. Null när uppgiften saknas överallt.
 * Databasen läser samma sak (gridex_require_dynamic_price_consent_v1).
 */
export function mixedPriceInterval(...priceSnapshots: unknown[]): 'monthly' | 'hourly' | 'quarterly' | null {
  const fields = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
  const found = priceSnapshots.map(fields)
    .flatMap(snapshot => [snapshot, fields(snapshot.pricing), fields(snapshot.pricing_snapshot)])
    .map(price => String(price.interval_resolution ?? ''))
  if (found.some(value => /quarter/i.test(value))) return 'quarterly'
  if (found.some(value => /hour/i.test(value))) return 'hourly'
  return found.some(value => /month|day|daily/i.test(value)) ? 'monthly' : null
}

/**
 * Avtalstypen som samtycket prövas mot. Ett mixavtal vars rörliga del följer tim eller kvart
 * räknas som dynamiskt (ägarbeslut 2026-12-31). Saknas uppgiften räknas det också så, för mätningen
 * hämtar då kvartsvärden.
 */
export function dynamicPriceContractType(contractType: string | null | undefined, ...priceSnapshots: unknown[]): string | null {
  if (String(contractType ?? '').toLowerCase() !== 'mixed') return contractType ?? null
  const interval = mixedPriceInterval(...priceSnapshots)
  return interval === 'monthly' ? contractType ?? null : `mixed_${interval ?? 'quarterly'}`
}

export type DynamicPriceConsent = { consentedAt: string | null; riskInformationVersion: string | null; withdrawnAt: string | null }

export function dynamicPriceConsentGap(contractType: string | null | undefined, consent: DynamicPriceConsent | null, priceResolution?: string | null): string | null {
  if (!isDynamicPriceContract(contractType, priceResolution)) return null
  if (!consent?.consentedAt) return 'dynamic_price_consent_missing'
  if (!consent.riskInformationVersion) return 'dynamic_price_risk_information_missing'
  if (consent.withdrawnAt) return 'dynamic_price_consent_withdrawn'
  return null
}

// ---------------------------------------------------------------------------
// G2-FAKTURAINFO. EIFS 2024:2 7 §; elsystemförordningen 12 kap. 13, 19-20 §§;
// EIFS 2025:4: kostnad per timme/kvart vid dynamiskt pris, jämförelse med samma
// period året innan, energimix (ursprung) och historik för tre år.
// ---------------------------------------------------------------------------
export type InvoiceInformationInput = {
  dynamicPrice: boolean
  intervalPeriod?: { start: string; end: string; minutes: 15 | 60 }
  intervalCosts: ReadonlyArray<{ start: string; kwh: number; costOre: number }>
  consumptionKwh: number
  sameMonthLastYearKwh: number | null
  energyMix: ReadonlyArray<{ source: string; percent: number }> | null
  energyMixYear: number | null
  invoiceYear: number
  invoiceOn?: string
  history: ReadonlyArray<{ year: number; kwh: number }>
}

export type InvoiceInformation = {
  sections: { intervalCosts: boolean; yearComparison: { lastYearKwh: number; changePercent: number | null } | null; energyMix: boolean; historyYears: number[] }
  missing: string[]
}

// A17. A complete series needs an independent, end-exclusive billing period.
function completeIntervalCosts({ intervalPeriod: period, intervalCosts: rows }: InvoiceInformationInput): boolean {
  if (!period || ![15, 60].includes(period.minutes) || !Array.isArray(rows) || !rows.length) return false
  const step = period.minutes * 60_000
  function boundary(value: string) {
    // instant() truncates microseconds. Reject any nonzero fraction before parsing.
    if (typeof value !== 'string' || /[.]0*[1-9]/.test(value)) return null
    try {
      const ms = instant(value).epochMs
      return ms % step === 0 ? ms : null
    } catch { return null }
  }
  const start = boundary(period.start)
  const end = boundary(period.end)
  if (start === null || end === null || end - start !== rows.length * step) return false
  const seen = new Set<number>()
  for (const row of rows) {
    if (!Number.isFinite(row?.kwh) || !Number.isFinite(row?.costOre)) return false
    const ms = boundary(row.start)
    if (ms === null || ms < start || ms >= end || seen.has(ms)) return false
    seen.add(ms)
  }
  return true
}

export function invoiceInformation(input: InvoiceInformationInput): InvoiceInformation {
  const missing: string[] = []
  const intervalCosts = completeIntervalCosts(input)
  if (input.dynamicPrice && !intervalCosts) missing.push('kostnad_per_intervall')
  const yearComparison = input.sameMonthLastYearKwh === null ? null : {
    lastYearKwh: input.sameMonthLastYearKwh,
    changePercent: input.sameMonthLastYearKwh > 0 ? Math.round(((input.consumptionKwh - input.sameMonthLastYearKwh) / input.sameMonthLastYearKwh) * 1000) / 10 : null,
  }
  const mixSum = (input.energyMix ?? []).reduce((sum, row) => sum + row.percent, 0)
  // A10. Föregående uppgiftsår krävs från första fakturan efter 1 juli.
  const mixOk = input.energyMix !== null && Math.abs(mixSum - 100) < 0.5 && input.energyMix.every(row =>
    typeof row.source === 'string' && row.source.trim().length > 0 && Number.isFinite(row.percent) && row.percent >= 0 && row.percent <= 100)
    && disclosureYearMatches(input.energyMixYear, input.invoiceYear, input.invoiceOn)
  if (!mixOk) missing.push('energimix')
  const historyYears = [...new Set(input.history.map((row) => row.year))].filter((year) => year >= input.invoiceYear - 3 && year < input.invoiceYear).sort()
  return { sections: { intervalCosts, yearComparison, energyMix: mixOk, historyYears }, missing }
}

// ---------------------------------------------------------------------------
// G2-PRELFAKT-8M. Internal review signal from the first estimated period.
// The percentage is conditional. This watch cannot determine entitlement.
export function preliminaryBillingAdjustment(firstPreliminaryPeriodStart: string, periodStart: string): { consecutiveMonths: number; reductionPercent: 0 | 15; exceeded: boolean } {
  const first = day(firstPreliminaryPeriodStart, 'firstPreliminaryPeriodStart')
  const current = day(periodStart, 'periodStart')
  let months = 0
  while (addMonthsIso(first, months + 1) <= current) months += 1
  const consecutiveMonths = months + 1
  const exceeded = consecutiveMonths > 8
  return { consecutiveMonths, reductionPercent: exceeded ? 15 : 0, exceeded }
}

// R44.3 A13 / EK 3.5. Inputs are already priced for the same agreement
// and scope, with the applicable price of each subperiod. No volume changes,
// rounding rule or actual posting is inferred here.
export function preliminarySettlementReview(input: {
  applicable: boolean | null
  lastMeasuredInvoiceOn: string | null
  reconciledOn: string
  periodsPriced: boolean
  directionVerified: boolean
  finalOre: number
  preliminaryOre: number
}) {
  const unknown = { status: 'unknown', post: false } as const
  if (input.applicable === false) return { ...unknown, status: 'not_applicable' }
  if (input.applicable !== true || !input.lastMeasuredInvoiceOn) return unknown
  let start: string
  let end: string
  try {
    start = day(input.lastMeasuredInvoiceOn, 'lastMeasuredInvoiceOn')
    end = day(input.reconciledOn, 'reconciledOn')
  } catch {
    return unknown
  }
  if (end < start) return unknown
  if (end <= addMonthsIso(start, 8)) return { ...unknown, status: 'threshold_not_exceeded' }
  if (input.periodsPriced !== true || input.directionVerified !== true ||
      ![input.finalOre, input.preliminaryOre].every(value => Number.isSafeInteger(value) && value >= 0)) return unknown
  const differenceOre = input.finalOre - input.preliminaryOre
  if (differenceOre <= 0) return unknown
  return {
    status: 'review', differenceOre, reductionHundredthsOfOre: (BigInt(differenceOre) * BigInt(15)).toString(),
    reviewInterestFreePlan: true, reviewFeeFreePlan: true, post: false,
  } as const
}

// ---------------------------------------------------------------------------
// G2-SLUTFAKTURA. SFS 2026:1281 12 kap. 9 §: slutfaktura senast sex veckor
// efter att leveransen upphört.
// ---------------------------------------------------------------------------
export function finalInvoiceDueDate(supplyEndedOn: string): string {
  return addCalendarDays(day(supplyEndedOn, 'supplyEndedOn'), 42)
}

export function finalInvoiceStatus(supplyEndedOn: string, today: string, issuedOn: string | null): 'pending' | 'issued' | 'issued_late' | 'overdue' {
  const due = finalInvoiceDueDate(supplyEndedOn)
  if (issuedOn) return issuedOn <= due ? 'issued' : 'issued_late'
  return today <= due ? 'pending' : 'overdue'
}

// ---------------------------------------------------------------------------
// G2-VILLKORSANDRING. SFS 2026:1281 12 kap. 17 §: särskilt meddelande med skäl
// och rätt att säga upp avtalet, två månader (konsument) eller två veckor
// (annan kund) före ändringen.
// ---------------------------------------------------------------------------
export function earliestTermsChangeDate(noticeSentOn: string, consumer: boolean): string {
  const sent = day(noticeSentOn, 'noticeSentOn')
  return consumer ? addMonthsIso(sent, 2) : addCalendarDays(sent, 14)
}

export function termsChangeNoticeGaps(input: { noticeSentOn: string | null; effectiveOn: string; consumer: boolean; reason: string | null; terminationRightStated: boolean }): string[] {
  const gaps: string[] = []
  if (!input.noticeSentOn) gaps.push('sarskilt_meddelande_saknas')
  else if (earliestTermsChangeDate(input.noticeSentOn, input.consumer) > day(input.effectiveOn, 'effectiveOn')) gaps.push('for_kort_framforhallning')
  if (!input.reason?.trim()) gaps.push('skal_saknas')
  if (!input.terminationRightStated) gaps.push('uppsagningsratt_saknas')
  return gaps
}

// ---------------------------------------------------------------------------
// G2-NATAVTAL-ORDNING. SFS 2026:1281 12 kap. 2-3 §§: leveransavtal bara med den
// som har (eller samtidigt får) nätavtal för uttagspunkten.
// Ägarbeslut 2026-12-10: kravet är uppfyllt genom nätägarens prövning av Z03;
// ingen spärr före Z03. En avvisning för saknat nätavtal skapar kunduppgiften
// grid_agreement_missing (20261212530000). gridAgreementGap används bara som stöd.
// ---------------------------------------------------------------------------
export type GridAgreementEvidence = { source: 'z01_response' | 'customer_declaration' | 'grid_owner_confirmation' | null; confirmedOn: string | null }

export function gridAgreementGap(evidence: GridAgreementEvidence | null): string | null {
  if (!evidence?.source || !evidence.confirmedOn) return 'grid_agreement_unconfirmed'
  return null
}

// ---------------------------------------------------------------------------
// G2-HAVNING-SOCIALNAMND. SFS 2026:1281 16 kap. 3 §; H 26B: när en
// konsument uppmanas att betala med risk för avbrott ska socialnämnden
// underrättas samtidigt. Minsta data: kund, anläggning, kommun, datum och åtgärd.
// ---------------------------------------------------------------------------
export type SocialServicesNotice = { municipalityCode: string; paymentDemandSentOn: string; notifiedOn: string; protectedCustomer: boolean; chosenMeasure: 'avbrott' | 'avvaktan' | 'betalningsplan' | 'annan' }

export function socialServicesNoticeGaps(input: { consumer: boolean; notice: SocialServicesNotice | null }): string[] {
  if (!input.consumer) return []
  if (!input.notice) return ['socialnamnd_ej_underrattad']
  const gaps: string[] = []
  if (!/^\d{4}$/.test(input.notice.municipalityCode)) gaps.push('kommunkod_ogiltig')
  // Both source fields are calendar dates. Matching dates are necessary,
  // but do not by themselves attest to an exact simultaneous delivery.
  try {
    if (day(input.notice.notifiedOn, 'notifiedOn') !== day(input.notice.paymentDemandSentOn, 'paymentDemandSentOn')) {
      gaps.push('underrattelse_ej_samtidig')
    }
  } catch {
    gaps.push('underrattelse_ej_samtidig')
  }
  if (input.notice.protectedCustomer && input.notice.chosenMeasure === 'avbrott') gaps.push('avbrott_for_skyddad_kund')
  return gaps
}

/** Bedömer bara underrättelsen. Utskick kräver även ett styrkt mandat. */
export function rescissionMayProceed(input: { consumer: boolean; notice: SocialServicesNotice | null }): boolean {
  return socialServicesNoticeGaps(input).length === 0 && (!input.consumer || input.notice?.chosenMeasure === 'avbrott')
}

// ---------------------------------------------------------------------------
// G2-DODSBO-KONKURS. Elmarknadshandboken 26B s. 26, 112-115 (E34-ESTATE-CONTINUES):
// dödsbo eller konkursbo är juridisk mottagare; inget nytt avtal i en
// efterlevandes namn enbart av dödsfallet; utskick till behörig företrädare.
// ---------------------------------------------------------------------------
export type EstateCase = { kind: 'dodsbo' | 'konkursbo'; representativeRole: 'dodsbodelagare' | 'forvaltare' | 'konkursforvaltare' | 'annan' | null; representativeVerified: boolean; contractDecision: 'fortsatter' | 'sags_upp' | 'overtas' | null }

export function estateRecipient(estate: EstateCase | null): { recipient: 'kund' | 'dodsbo' | 'konkursbo'; mayCreateContractForSurvivor: boolean; nextAction: string | null } {
  if (!estate) return { recipient: 'kund', mayCreateContractForSurvivor: true, nextAction: null }
  const recipient = estate.kind
  if (!estate.representativeRole || !estate.representativeVerified) return { recipient, mayCreateContractForSurvivor: false, nextAction: 'verifiera_behorig_foretradare' }
  if (!estate.contractDecision) return { recipient, mayCreateContractForSurvivor: false, nextAction: 'begar_besked_om_avtalet' }
  return { recipient, mayCreateContractForSurvivor: estate.contractDecision === 'overtas', nextAction: null }
}

type FinalInvoiceScope = { company: string; customer: string; contract: string; invoice: string; meteringPoint: string }

// A05/A14. The caller establishes the applicable terms and supplies qualified
// evidence. Issuance and dispatch alone never prove receipt or authorize billing.
export function reviewFinalInvoiceReceipt(input: {
  scope: FinalInvoiceScope
  endedOn: string
  today: string
  issuedOn: string | null
  sentOn: string | null
  receipt: (FinalInvoiceScope & { endedOn: string; verified: boolean; receivedOn: string }) | null
  ekApplicable: boolean
  readings: 'collected' | 'exceptionVerified' | 'unverified'
}) {
  const { scope, receipt } = input
  const ended = day(input.endedOn, 'endedOn')
  const today = day(input.today, 'today')
  const issued = input.issuedOn === null ? null : day(input.issuedOn, 'issuedOn')
  const sent = input.sentOn === null ? null : day(input.sentOn, 'sentOn')
  const due = finalInvoiceDueDate(ended)
  const facts = {
    due, issueStatus: finalInvoiceStatus(ended, today, issued),
    blockFurtherEkBilling: input.ekApplicable && sent !== null && sent <= today,
    needsReadingReview: input.ekApplicable && !['collected', 'exceptionVerified'].includes(input.readings),
  }
  const keys = ['company', 'customer', 'contract', 'invoice', 'meteringPoint'] as const
  const investigate = { ...facts, receiptStatus: 'investigate' as const }
  if (!keys.every(k => typeof scope[k] === 'string' && scope[k].trim())
    || (issued && (issued < ended || issued > today)) || (sent && (!issued || sent < issued || sent > today))) return investigate
  if (!receipt) return { ...facts, receiptStatus: today > due ? 'overdue_unconfirmed' : 'pending' } as const
  if (!sent || receipt.endedOn !== ended || receipt.verified !== true || !keys.every(k => receipt[k] === scope[k])) return investigate
  let received: string
  try {
    received = day(receipt.receivedOn, 'receivedOn')
  } catch {
    return investigate
  }
  if (received < sent || received > today) return investigate
  return { ...facts, receiptStatus: received <= due ? 'on_time' : 'late' } as const
}
