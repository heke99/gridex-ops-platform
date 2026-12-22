// Lag 2005:59 2 kap. 15 § 4: vad kunden ska betala för el som levererats före en ånger.
// Databasen (20261222982000) prövar bevisen och beslutar; här finns bara texterna.

export type WithdrawalSettlementDecision = 'charge' | 'none' | 'released'

export type WithdrawalSettlementAssessment = {
  entitled: boolean
  reasons: string[]
  earlyStartRequestedAt: string | null
  informationVersion: string | null
  deliveredFrom: string | null
  deliveredTo: string | null
  deliveredKwh: string
  months: Array<{ month: string; kwh: string }>
  issuedInvoices: string[]
}

export type WithdrawalSettlement = {
  contractId: string
  status: 'open' | 'charge' | 'none' | 'released' | 'superseded'
  receivedOn: string
  reason: string | null
  /** After a change of contract staff first choose what applies to the supply. */
  choiceRequired: boolean
  /** The contract may still continue if the withdrawal does not apply. */
  releasable: boolean
  assessment: WithdrawalSettlementAssessment | null
}

/** Incl. VAT. exact: the agreed price is fixed. approximate: a spot price that is not final. null: not known yet. */
export type WithdrawalCompensationAmount = { incVat: number; approximate: boolean } | null

const REASONS: Record<string, string> = {
  early_start_not_requested: 'Det finns inget sparat bevis för att kunden före underskriften uttryckligen begärde att leveransen skulle börja under ångerfristen.',
  information_not_proven: 'Det finns inget bevis för att kunden fick fullständig information om ångerrätten och om betalning för levererad el före underskriften.',
  nothing_delivered: 'Ingen el har levererats enligt avtalet före dagen då kunden ångrade sig.',
}

const day = (value: string) => new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`))
const kronor = (value: number) => new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' }).format(value)
const energy = (value: string) => `${new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 3 }).format(Number(value))} kWh`

/** Why the customer does or does not pay, in full sentences for staff. */
export function withdrawalSettlementReasons(assessment: WithdrawalSettlementAssessment): string[] {
  if (!assessment.entitled) return assessment.reasons.map((code) => REASONS[code] ?? 'Underlaget för betalning är inte fullständigt.')
  return ['Kunden begärde uttryckligen före underskriften att leveransen skulle börja under ångerfristen.',
    'Kunden fick godkänd information om ångerrätten och om betalning för levererad el före underskriften.']
}

export function withdrawalSettlementSummary(settlement: WithdrawalSettlement, amount: WithdrawalCompensationAmount): string {
  const { assessment } = settlement
  if (settlement.status === 'released') return 'Ångern gäller inte. Avtalet fortsätter att gälla och faktureras som vanligt.'
  if (settlement.status === 'superseded') return 'Kunden ångrade avtalet och det tidigare avtalet gäller i stället.'
  if (settlement.status === 'none') return `Kunden ångrade avtalet den ${day(settlement.receivedOn)} och betalar inget för el enligt avtalet.`
  const delivered = assessment?.deliveredFrom && assessment.deliveredTo
    ? `${energy(assessment.deliveredKwh)} från och med ${day(assessment.deliveredFrom)} till och med ${day(assessment.deliveredTo)}` : null
  if (settlement.status === 'charge') return `Kunden ångrade avtalet den ${day(settlement.receivedOn)}. Kunden betalar avtalets elpris för leveransen före ångern${delivered ? ` (${delivered} när beslutet togs)` : ''}, utan andra avgifter.`
  const start = `Kunden ångrade avtalet den ${day(settlement.receivedOn)}. Faktureringen enligt avtalet är stoppad.`
  if (!assessment?.entitled) return `${start} Kunden ska betala 0 kr för den levererade elen.`
  const sum = amount ? ` Beloppet är ${amount.approximate ? 'ungefär ' : ''}${kronor(amount.incVat)} med moms.` : ' Beloppet räknas ut i fakturaförslaget.'
  return `${start} Kunden ska betala avtalets elpris för ${delivered ?? 'den levererade elen'}, utan andra avgifter.${sum}${Number(assessment.deliveredKwh) === 0 ? ' Inga ofakturerade mätvärden har kommit in ännu.' : ''}`
}

/** Whether staff can register a withdrawal here: the electricity is already supplied under the contract, and the longest
 *  possible period (14 days and one year, 12 §) has not passed long ago. The registration itself decides the right. */
export function canRegisterDeliveredWithdrawal(contract: { status: string; signed_at?: string | null; actual_start_date?: string | null; actual_start_at?: string | null }, today: string): boolean {
  return contract.status === 'active' && Boolean(contract.actual_start_at ?? contract.actual_start_date) && Boolean(contract.signed_at)
    && Date.parse(contract.signed_at!) >= Date.parse(`${today}T00:00:00Z`) - 400 * 86_400_000
}
