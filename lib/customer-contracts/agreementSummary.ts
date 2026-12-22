// The statutory agreement summary (N11): a short summary of the most important terms, kept apart
// from the full terms, before signing and during the whole contract.
//
// - ellagen (1997:857) 9 kap. 18 §: every electricity user, businesses included.
// - EIFS 2024:2 3 kap. 8 §: the supplier's name, phone and website, planned start, term, renewal,
//   termination and whether it is free of charge, and where prices are found.
// - förordning (2023:242) 19 a §: rights under 9 kap. ellagen, the total price and its parts,
//   fixed/variable/dynamic price, e-mail and customer service, one-off amounts and discounts.
// - ellagen 9 kap. 23 a §: possibilities, costs and risks of a fixed price and term.
//
// Pure: everything comes from the contract's frozen data. A fact the contract does not hold is
// said to be missing; nothing is assumed. Shared by the signing page and Mina sidor.
import { quarterHourPriceConsentRequirement } from '@/lib/pricing/quarterHourPriceConsent'
import {
  customerPriceRows,
  customerPriceSnapshot,
  frozenPriceLines,
  pricingFacts,
  snapshotVatPercent,
  type CustomerPriceRow,
  type PriceCustomerKind,
} from './customerPriceText'
import { lastBindingDay, swedishCalendarDate, swedishLongDate } from './contractDocumentTerms'
import { contractTerm, noticePeriodLabel, type ContractTerm } from './contractTerm'

export type AgreementSummaryInput = {
  customerKind: PriceCustomerKind
  company: {
    name: string | null
    organizationNumber: string | null
    address: string | null
    phone: string | null
    website: string | null
    email: string | null
  }
  contract: {
    contractType: string | null
    startsOn: string | null
    /** The confirmed supply start, when known. */
    actualStartOn?: string | null
    endsOn: string | null
    bindingMonths: number | null
    noticeDays: number | null
    noticeMonths: number | null
    automaticRenewal: boolean | null
    priceArea: string | null
    startFeeSek?: number | null
    adminFeeSek?: number | null
    breakFeeSek?: number | null
  }
  /** The price snapshot frozen on the contract. */
  pricingSnapshot: Record<string, unknown>
  paymentMethod: string | null
}

export type AgreementSummaryItem = { label: string; lines: string[] }

export type AgreementPriceType = 'fixed' | 'variable' | 'dynamic' | 'mixed' | 'unknown'

export type AgreementSummary = {
  customerKind: PriceCustomerKind
  priceType: AgreementPriceType
  /** Every item of the summary, in reading order. */
  items: AgreementSummaryItem[]
  /** What the customer must see right before the button that orders. */
  keyTerms: AgreementSummaryItem[]
  rights: string[]
  /** Possibilities, costs and risks of a fixed price and term; null when nothing is fixed. */
  fixedPriceInformation: string[] | null
}

export const AGREEMENT_SUMMARY_HEADING = 'Sammanfattning av avtalet'
export const FIXED_PRICE_INFORMATION_HEADING = 'Fast pris och fast tid – möjligheter, kostnader och risker'

const MISSING = 'Uppgiften saknas i avtalet. Fråga kundtjänst.'
const PHONE_MISSING = 'Telefonnummer saknas i avtalet.'

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function amount(value: number): string {
  return new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 4 }).format(value)
}

function months(value: number): string {
  return `${value} ${value === 1 ? 'månad' : 'månader'}`
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** Which parts of the energy price are fixed and which follow a market, from the frozen snapshot. */
function energyParts(input: AgreementSummaryInput): { fixed: boolean; variable: boolean } {
  const snapshot = input.pricingSnapshot
  const bases = [snapshot.base_price_components_snapshot, snapshot.base_price_components].find(Array.isArray) as unknown[] | undefined
  const sources = (bases ?? []).map(record).filter((row) => Number(row.weight_percent ?? 100) !== 0).map((row) => text(row.source_type))
  const type = input.contract.contractType ?? ''
  const fixed = sources.some((source) => source === 'fixed' || source === 'manual') || type === 'fixed'
    || (type !== 'mixed' && pricingFacts(snapshot).fixedPriceOrePerKwh !== null)
  const variable = sources.some((source) => source === 'spot' || source === 'portfolio')
    || /^(variable|spot|hourly|portfolio|mixed)/.test(type)
  return { fixed, variable }
}

function priceTypeOf(input: AgreementSummaryInput, parts: { fixed: boolean; variable: boolean }): AgreementPriceType {
  if (quarterHourPriceConsentRequirement({ contractType: input.contract.contractType, pricingSnapshots: [input.pricingSnapshot] }).required) return 'dynamic'
  if (parts.fixed && parts.variable) return 'mixed'
  if (parts.fixed) return 'fixed'
  return parts.variable ? 'variable' : 'unknown'
}

function priceTypeText(type: AgreementPriceType, parts: { fixed: boolean }, contractType: string | null): string {
  if (type === 'fixed') return 'Fast pris. Priset per kWh är detsamma under den tid det fasta priset gäller.'
  if (type === 'dynamic') return `Dynamiskt pris. Priset följer elbörsens pris för varje timme eller kvart.${parts.fixed ? ' En del av elen har fast pris.' : ''}`
  if (type === 'mixed') return 'Blandat pris. En del av elen har fast pris och resten har rörligt pris som ändras med marknaden.'
  if (type === 'variable') return contractType === 'portfolio'
    ? 'Rörligt pris. Priset följer kostnaden för den förvaltade elportföljen och ändras från månad till månad.'
    : 'Rörligt pris. Priset ändras med elmarknaden.'
  return MISSING
}

function termText(term: ContractTerm, confirmedStart: boolean): string {
  if (term.kind === 'fixed_term_until') {
    return `Bestämd tid, till och med ${swedishLongDate(term.lastDay)}.${term.bindingMonths ? ` Bindningstiden är ${months(term.bindingMonths)}.` : ''}`
  }
  if (term.kind === 'fixed_term_months') return `Bestämd tid, ${months(term.months)} från leveransstart.`
  if (!term.bindingMonths) return 'Tills vidare, utan bindningstid.'
  const last = lastBindingDay(term.bindingEndsOn)
  return `Tills vidare, med ${months(term.bindingMonths)} bindningstid från leveransstart${last ? ` (till och med ${swedishLongDate(last)}${confirmedStart ? '' : ' vid planerad start'})` : ''}.`
}

function renewalText(term: ContractTerm, fixedPrice: boolean): string {
  if (term.kind === 'fixed_term_months' && fixedPrice) {
    return 'Avtalet får ingen ny bindningstid. Fortsätter leveransen efter avtalstiden gäller det som avtalsvillkoren säger om priset därefter. Du får information innan avtalstiden går ut.'
  }
  if (term.kind !== 'open_ended') return 'Avtalet förlängs inte automatiskt. Du får information innan det löper ut.'
  if (!term.bindingMonths) return 'Avtalet löper tills vidare och behöver inte förlängas.'
  return fixedPrice
    ? 'Efter bindningstiden fortsätter avtalet tills vidare utan ny bindningstid, om du inte säger upp det. Det fasta priset gäller bara under bindningstiden. Du får information om vad som gäller därefter innan bindningstiden går ut.'
    : 'Efter bindningstiden fortsätter avtalet tills vidare utan ny bindningstid, om du inte säger upp det.'
}

function terminationLines(input: AgreementSummaryInput, term: ContractTerm, fixedPrice: boolean, breakFee: string | null): { notice: string; fee: string } {
  const { noticeDays, noticeMonths } = input.contract
  const period = noticeDays !== null ? { unit: 'days' as const, days: noticeDays }
    : noticeMonths !== null ? { unit: 'months' as const, months: noticeMonths } : null
  const none = period !== null && (period.unit === 'days' ? period.days === 0 : period.months === 0)
  const notice = !period ? `Uppsägningstid: ${MISSING.charAt(0).toLowerCase()}${MISSING.slice(1)}`
    : none ? 'Avtalet har ingen uppsägningstid.' : `Uppsägningstiden är ${noticePeriodLabel(period)}.`
  const bound = term.kind !== 'open_ended' || Boolean(term.bindingMonths)
  if (!bound) return { notice, fee: 'Uppsägningen är avgiftsfri.' }
  const termEnd = term.kind === 'open_ended' ? 'bindningstiden går ut' : 'avtalstiden går ut'
  // 9 kap. 12 §: consumers and small companies pay a fee only for a fixed price.
  if (!fixedPrice) {
    return { notice, fee: input.customerKind === 'business' && breakFee
      ? `Uppsägningen är inte alltid avgiftsfri. Säger du upp avtalet innan ${termEnd} kan en brytavgift tas ut enligt avtalsvillkoren (${breakFee}). Därefter är uppsägningen avgiftsfri.`
      : 'Uppsägningen är avgiftsfri.' }
  }
  const cap = input.customerKind === 'business'
    ? ' För små företag får avgiften aldrig vara högre än elhandlarens direkta ekonomiska förlust.'
    : ' Avgiften får aldrig vara högre än elhandlarens direkta ekonomiska förlust.'
  return { notice, fee: `Säger du upp avtalet innan ${termEnd} kan en brytavgift tas ut enligt avtalsvillkoren${breakFee ? ` (${breakFee})` : ''}.${cap} Därefter är uppsägningen avgiftsfri.` }
}

/** Fees stored on the contract row but not among the frozen price rows, in the same text. */
function columnFeeRows(input: AgreementSummaryInput, rows: CustomerPriceRow[]): CustomerPriceRow[] {
  const vat = { vat_rate: input.pricingSnapshot.vat_rate, vat_rate_percent: input.pricingSnapshot.vat_rate_percent }
  const fees: Array<[string[], string, number | null | undefined, string]> = [
    [['start_fee'], 'Startavgift', input.contract.startFeeSek, 'sek_contract'],
    [['administration_fee', 'admin_fee'], 'Administrationsavgift', input.contract.adminFeeSek, 'sek_contract'],
    [['break_fee'], 'Brytavgift', input.contract.breakFeeSek, 'sek_event'],
  ]
  return fees.flatMap(([codes, name, value, unit]) => {
    if (!value || rows.some((row) => codes.includes(row.code))) return []
    return customerPriceRows({ ...vat, price_components: [{ component_code: codes[0], component_type: codes[0], name, amount: value, unit, calculation_type: 'fixed_once' }] },
      { customerKind: input.customerKind })
  })
}

function totalPriceLines(input: AgreementSummaryInput, rows: CustomerPriceRow[], type: AgreementPriceType): string[] {
  const options = { customerKind: input.customerKind, priceArea: input.contract.priceArea }
  const shown = customerPriceSnapshot(input.pricingSnapshot, options)
  const facts = pricingFacts(input.pricingSnapshot, options)
  const vat = input.customerKind === 'business' ? 'exkl. moms' : 'inkl. moms'
  const recurring = rows.filter((row) => row.kind === 'recurring')
  const sum = (unit: string) => recurring.filter((row) => row.unit === unit).reduce((total, row) => total + row.amount, 0)
  const perKwh = rows.length
    ? sum('ore_per_kwh') + sum('sek_per_kwh') * 100
    : (facts.spotMarkupOrePerKwh ?? 0) + (facts.variableFeeOrePerKwh ?? 0)
  const monthly = rows.length ? sum('sek_month') : facts.monthlyFeeSek ?? 0
  const perSite = sum('sek_site_month')
  const fixedFees = [
    monthly > 0 ? `${amount(monthly)} kr/mån` : null,
    perSite > 0 ? `${amount(perSite)} kr/anläggning/mån` : null,
  ].filter(Boolean).join(' och ')
  const production = shown.energy_direction === 'production'
  if (production) return ['Avtalet gäller ersättning för el som du producerar. Beloppen framgår av prisets delar.']
  const lines: string[] = []
  const hasPercentage = recurring.some((row) => row.unit === 'percentage')
  if (type === 'fixed' && facts.fixedPriceOrePerKwh !== null) {
    // An explicit fixed_price row repeats the base price.
    const extra = perKwh - recurring.filter((row) => row.code === 'fixed_price').reduce((total, row) => total + row.amount, 0)
    lines.push(`Du betalar ${amount(facts.fixedPriceOrePerKwh + extra)} öre/kWh${fixedFees ? ` och ${fixedFees}` : ''} ${vat}. Totalpriset blir din förbrukning gånger priset per kWh${fixedFees ? ', plus den fasta avgiften' : ''}.`)
  } else if (type === 'unknown') {
    lines.push('Totalpriset kan inte räknas fram ur avtalet. Prisets delar visas nedan.')
  } else {
    const market = type === 'mixed' ? 'det fasta och det rörliga priset enligt prisets delar'
      : input.contract.contractType === 'portfolio' ? 'portföljens pris' : 'elbörsens pris'
    const parts = [perKwh > 0 ? `${amount(perKwh)} öre/kWh` : null, fixedFees || null].filter(Boolean).join(' och ')
    lines.push(`Du betalar ${market}${parts ? ` plus ${parts} ${vat}` : ''}. Totalpriset beror på marknadens pris och din förbrukning och kan därför inte anges i förväg.`)
    if (input.customerKind !== 'business') lines.push(`Moms på ${amount(snapshotVatPercent(input.pricingSnapshot))} % tillkommer på marknadens pris.`)
  }
  if (hasPercentage) lines.push('Dessutom tillkommer de procentuella delar som visas nedan.')
  if (rows.some((row) => row.kind === 'discount')) lines.push('Rabatter är inte avdragna här.')
  lines.push('Elnätsavgift och energiskatt betalar du till ditt nätföretag. De ingår inte i priset.')
  return lines
}

function rightsFor(kind: PriceCustomerKind): string[] {
  const rights = [
    kind === 'business'
      ? 'Du har rätt att byta elleverantör. Bytet ska kunna göras inom tre veckor och är kostnadsfritt för små företag.'
      : 'Du har rätt att byta elleverantör kostnadsfritt. Bytet ska kunna göras inom tre veckor.',
    'Du har rätt att få besked i förväg, i ett särskilt meddelande, om villkoren i ett avtal som löper tills vidare ändras, och då säga upp avtalet.',
    'Har avtalet en bestämd tid får du information om vad som händer 60–90 dagar innan det löper ut.',
    'Du kan klaga hos elhandlaren, som ska hantera klagomålet snabbt, enkelt och rättvist.',
  ]
  if (kind !== 'business') rights.push('Oberoende vägledning får du hos Konsumenternas energimarknadsbyrå, energimarknadsbyran.se.')
  return rights
}

function fixedPriceInformation(input: AgreementSummaryInput, term: ContractTerm, fee: string): string[] {
  const bound = term.kind !== 'open_ended' || Boolean(term.bindingMonths)
  return [
    'Möjlighet: du vet i förväg vad varje kWh med fast pris kostar och skyddas om marknadens pris stiger.',
    'Risk: sjunker marknadens pris sänks inte det fasta priset. Du kan då betala mer än med ett rörligt pris.',
    'Kostnad: vad du betalar totalt beror på hur mycket el du använder. Det fasta priset är ingen övre gräns för kostnaden.',
    ...(bound ? [`Bindning: ${fee}`] : []),
  ]
}

export function buildAgreementSummary(input: AgreementSummaryInput): AgreementSummary {
  const { company, contract } = input
  const options = { customerKind: input.customerKind, priceArea: contract.priceArea }
  const startOn = swedishCalendarDate(contract.startsOn)
  const actualStartOn = swedishCalendarDate(contract.actualStartOn ?? null)
  const term = contractTerm({
    endsAt: swedishCalendarDate(contract.endsOn), startsOn: actualStartOn ?? startOn, bindingMonths: contract.bindingMonths,
    noticeDays: contract.noticeDays, noticeMonths: contract.noticeMonths, automaticRenewal: contract.automaticRenewal,
  })
  const parts = energyParts(input)
  const priceType = priceTypeOf(input, parts)
  const frozenRows = customerPriceRows(input.pricingSnapshot, options)
  const rows = [...frozenRows, ...columnFeeRows(input, frozenRows)]
  const breakFee = rows.find((row) => row.kind === 'break_fee' && row.amount > 0)?.line ?? null
  const termination = terminationLines(input, term, parts.fixed, breakFee)
  const apart = new Set(rows.filter((row) => row.kind !== 'recurring').map((row) => row.line))
  const priceParts = frozenPriceLines(input.pricingSnapshot, options).filter((line) => !apart.has(line))
  const once = rows.filter((row) => row.kind === 'one_time' && row.amount !== 0).map((row) => row.line)
  const discounts = rows.filter((row) => row.kind === 'discount' && row.amount !== 0).map((row) => row.line)

  const supplier = [
    text(company.name) ?? 'Bolagets namn saknas i avtalet.',
    text(company.organizationNumber) ? `Organisationsnummer: ${text(company.organizationNumber)}` : null,
    text(company.address),
  ].filter((line): line is string => line !== null)
  const contact = [
    text(company.phone) ? `Telefon: ${text(company.phone)}` : PHONE_MISSING,
    text(company.email) ? `E-post: ${text(company.email)}` : 'E-postadress till kundtjänst saknas i avtalet.',
    text(company.website) ? `Webbplats: ${text(company.website)}` : 'Webbplats saknas i avtalet.',
  ]
  const start = actualStartOn
    ? `${swedishLongDate(actualStartOn)} (bekräftad).`
    : startOn ? `${swedishLongDate(startOn)} (planerad).` : 'Startdatum är inte bestämt i avtalet.'
  const termItem = { label: 'Avtalstid', lines: [termText(term, actualStartOn !== null)] }
  const terminationItem = { label: 'Uppsägning', lines: [termination.notice, termination.fee, 'Du säger upp avtalet genom att kontakta kundtjänst.'] }
  const total = { label: 'Totalpris', lines: totalPriceLines(input, rows, priceType) }
  const price = { label: 'Prisets delar', lines: priceParts.length ? priceParts : [MISSING] }
  const onceItem = { label: 'Rabatter och engångsbelopp', lines: [...discounts, ...once].length ? [...discounts, ...once] : ['Avtalet har inga rabatter eller engångsbelopp.'] }
  const payment = text(input.paymentMethod) ? [{ label: 'Betalningssätt', lines: [text(input.paymentMethod) as string] }] : []
  const renewal = { label: 'Förlängning', lines: [renewalText(term, parts.fixed)] }

  return {
    customerKind: input.customerKind,
    priceType,
    items: [
      { label: 'Elhandlare', lines: supplier },
      { label: 'Kundtjänst', lines: contact },
      { label: 'Leveransstart', lines: [start] },
      termItem,
      renewal,
      terminationItem,
      { label: 'Pristyp', lines: [priceTypeText(priceType, parts, contract.contractType)] },
      total,
      price,
      onceItem,
      ...payment,
      { label: 'Här hittar du våra priser', lines: [text(company.website)
        ? `På ${text(company.website)} och hos kundtjänst.`
        : 'Fråga kundtjänst. Någon webbplats är inte angiven i avtalet.'] },
    ],
    keyTerms: [
      { label: 'Elhandlare', lines: [...supplier, ...contact] },
      total,
      price,
      onceItem,
      termItem,
      renewal,
      terminationItem,
      ...payment,
    ],
    rights: rightsFor(input.customerKind),
    fixedPriceInformation: parts.fixed ? fixedPriceInformation(input, term, termination.fee) : null,
  }
}
