/**
 * Plan 20261219 avtalsmallar, step C: the facts of one contract (step D,
 * documentFacts.ts) as template field values (step A, lib/contract-documents/fields.ts).
 *
 * `buildContractDocumentValues(facts, { issuedAt })` is pure: it formats nothing
 * that the renderer formats itself. Prices stay excluding VAT with the contract's
 * `vatRatePercent`; a private template adds VAT when it prints them. Only the two
 * free-text fields the renderer cannot compute are written as Swedish text here:
 *   - pris.kampanj       "{value} {unit}", for example "10 kr/månad" or "2,50 öre/kWh"
 *                        (a private customer sees the amount including VAT, like every
 *                        other price in a private template; a percentage has no VAT)
 *   - pris.kampanjperiod "{start} – {end}" with Swedish dates, or
 *                        "{n} månader från leveransstart" while the dates are unknown
 * The term (tills vidare or a number of months) and the end date go into
 * avtal.bindning_manader and avtal.slutdatum; the template prints the words. A contract that
 * runs on after its binding has both only for products whose template must state the binding.
 *
 * The customer kind is facts.customer.kind. A business customer is a sole trader or a
 * company: the renderer decides angerratt/enskild_firma from the organisation number,
 * so both use the business template.
 *
 * Nothing here names a product: which fields a product needs comes from the field
 * registry (requiredIn/appliesTo), so a new product key in the registry works unchanged.
 * The notice period is passed on in the unit the contract froze (days or months); it is never
 * converted, because the printed text is binding.
 * The delivery start is optional too: an unknown start prints the ordinary agreement's text.
 * The facility id, area id and price area are optional (owner decision 2026-12-20, plan
 * §11.1): the template prints the registry's fallback text without them. The facility
 * address must have street, postnummer and ort (contractFacilityAddressReason).
 * Optional fields (a phone number, an invoice address, a campaign, mix shares, a portfolio)
 * are left empty when the facts have none; the renderer reports a field the template
 * needs but has no value for (see contractDocumentRenderMissing).
 */
import {
  CONTRACT_DOCUMENT_FIELDS,
  contractFieldAppliesTo,
  contractFieldRequiredIn,
  formatSwedishDate,
  hasContractFieldValue,
  normaliseVatRatePercent,
  type ContractDocumentValues,
} from '@/lib/contract-documents/fields'
import { addVat, formatKronorSwedish, formatFixedSwedish, formatTrimmedSwedish, parseContractDecimal } from '@/lib/contract-documents/numbers'
import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { ContractDocumentRenderError } from '@/lib/contract-documents/render'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { lastBindingDay } from './contractDocumentTerms'
import { contractBindingEnd } from './contractTerm'
import type { ContractDocumentAddress, ContractDocumentAddressParts, ContractDocumentFacts } from './documentFacts'

/** A value the document needs but the contract does not have, in Swedish for staff. */
export type ContractDocumentMissingValue = {
  /** The template field key ({{group.field}}), or a pseudo key for a contract fact (contract.product, customer.kind, vatRatePercent). */
  key: string
  /** The Swedish label staff see (the field registry's label). */
  label: string
  /** Why it is missing, in Swedish. */
  reason: string
}

export type ContractDocumentValueBuild = {
  /** The template product (contractDocumentProductKey); null when the contract has no template product. */
  productKey: ContractDocumentProductKey | null
  /** facts.customer.kind; null when the customer type is unknown. */
  customerKind: ContractDocumentCustomerKind | null
  values: ContractDocumentValues
  /** Values a template for this product and kind must have but the contract lacks. Empty: ready to render. */
  missing: ContractDocumentMissingValue[]
}

const PSEUDO_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'contract.product': 'Avtalsprodukt för avtalsmall',
  'customer.kind': 'Kundtyp (privatperson eller företag)',
  vatRatePercent: 'Momssats',
})

/** Which facts.missing entries explain an empty field (the first present reason is shown). */
const FACT_SOURCES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'bolag.namn': ['company.legalName'],
  'bolag.kortnamn': ['company.kortnamn'],
  'bolag.orgnr': ['company.organizationNumber'],
  'bolag.adress': ['company.address'],
  'bolag.postnummer_ort': ['company.address'],
  'bolag.epost': ['company.supportEmail'],
  'bolag.webb': ['company.website'],
  'bolag.telefon': ['company.phone'],
  'bolag.angerratt_webb': ['company.angerrattWebb'],
  'bolag.tingsratt': ['company.tingsratt'],
  'kund.namn': ['customer.name'],
  'kund.personnummer': ['customer.personalNumber'],
  'kund.orgnr': ['customer.organizationNumber'],
  'kund.adress': ['customer.address'],
  'kund.postnummer_ort': ['customer.address'],
  'kund.telefon': ['customer.phone'],
  'kund.epost': ['customer.email'],
  'kund.fakturaadress': ['customer.invoiceAddress'],
  'kund.foretradare': ['representative.name'],
  'kund.foretradare_personnummer': ['representative.personalNumber'],
  'anlaggning.adress': ['site'],
  'anlaggning.id': ['site.facilityId'],
  'anlaggning.omrades_id': ['site.gridAreaId'],
  'anlaggning.elomrade': ['site.priceArea'],
  'anlaggning.arsforbrukning': ['site.annualConsumptionKwh'],
  'avtal.nummer': ['contract.contractNumber'],
  'avtal.leveransstart': ['contract.plannedStartOn'],
  'avtal.uppsagningstid': ['contract.notice'],
  'avtal.betalningsvillkor': ['company.paymentTermsDays'],
  'avtal.betalningssatt': ['company.betalningssatt'],
  'pris.fast_elpris': ['price.fixedPriceOrePerKwh'],
  'pris.fast_andel': ['price.shares'],
  'pris.forvaltad_andel': ['price.shares'],
  'pris.inkopsportfolj': ['price.portfolioName', 'price.portfolioId'],
  'pris.kampanj': ['price.campaign'],
  'pris.kampanjperiod': ['price.campaign.months', 'price.campaign.period'],
})

const CAMPAIGN_UNIT_TEXT: Readonly<Record<string, string>> = Object.freeze({
  sek_month: 'kr/månad',
  ore_per_kwh: 'öre/kWh',
  percent: '%',
})

function clean(value: string | null | undefined): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? text : null
}

function postalLine(address: ContractDocumentAddress | null): string | null {
  if (!address) return null
  return clean([clean(address.postalCode), clean(address.city)].filter(Boolean).join(' '))
}

/** "Gatan 1, 123 45 Orten": one line, as a table cell prints an address. */
export function contractDocumentAddressLine(address: ContractDocumentAddress | null): string | null {
  if (!address) return null
  return clean([clean(address.street), postalLine(address)].filter(Boolean).join(', '))
}

const FACILITY_ADDRESS_PARTS: readonly (readonly [keyof ContractDocumentAddressParts, string])[] = [
  ['street', 'gatuadress'], ['postalCode', 'postnummer'], ['city', 'ort'],
]

function swedishList(items: readonly string[]): string {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} och ${items[items.length - 1]}`
}

/**
 * Owner decision 2026-12-20 (plan §11.1): the facility address, postnummer and ort are
 * required, because they find the grid owner; the facility id, area id and price area are
 * then requested from the grid owner with the fullmakt.
 */
export function contractFacilityAddressReason(parts: ContractDocumentAddressParts | null | undefined): string {
  const missing = FACILITY_ADDRESS_PARTS.filter(([part]) => !clean(parts?.[part])).map(([, label]) => label)
  const lacking = missing.length ? swedishList(missing) : 'gatuadress, postnummer och ort'
  return `Anläggningens adress saknar ${lacking}. Gatuadress, postnummer och ort behövs för att hitta rätt nätägare; `
    + 'anläggnings-ID, områdes-ID och elområde hämtas sedan från nätägaren med stöd av fullmakten.'
}

function fieldLabel(key: string): string {
  return CONTRACT_DOCUMENT_FIELDS[key]?.label ?? PSEUDO_LABELS[key] ?? key
}

function vatRate(facts: ContractDocumentFacts): { percent: string | null; reason: string | null } {
  const raw = facts.contract.vatRatePercent
  if (raw === null) return { percent: null, reason: facts.missing['contract.vatRatePercent'] ?? 'Momssats saknas.' }
  try {
    normaliseVatRatePercent(raw)
    return { percent: raw, reason: null }
  } catch (error) {
    return { percent: null, reason: (error as Error).message }
  }
}

/** pris.kampanj: "{value} {unit}"; a private customer sees an amount including VAT. */
function campaignText(facts: ContractDocumentFacts, vatPercent: string | null): string | null {
  const campaign = facts.price.campaign
  if (!campaign || !(campaign.value > 0)) return null
  const unit = CAMPAIGN_UNIT_TEXT[campaign.unit]
  if (!unit) return null
  const net = parseContractDecimal(campaign.value)
  if (campaign.unit === 'percent') return `${formatTrimmedSwedish(net, 2)} ${unit}`
  const shown = facts.customer.kind === 'private' && vatPercent !== null ? addVat(net, normaliseVatRatePercent(vatPercent)) : net
  return campaign.unit === 'sek_month' ? `${formatKronorSwedish(shown)} ${unit}` : `${formatFixedSwedish(shown, 2)} ${unit}`
}

/** pris.kampanjperiod: "{start} – {end}", or "{n} månader från leveransstart" before the dates are known. */
function campaignPeriodText(facts: ContractDocumentFacts): string | null {
  const campaign = facts.price.campaign
  if (!campaign) return null
  if (campaign.periodStartOn && campaign.periodEndOn) {
    return `${formatSwedishDate(campaign.periodStartOn)} – ${formatSwedishDate(campaign.periodEndOn)}`
  }
  if (campaign.months && campaign.months > 0) {
    return `${campaign.months} ${campaign.months === 1 ? 'månad' : 'månader'} från leveransstart`
  }
  return null
}

/**
 * Maps the contract facts onto template field values. `issuedAt` (an ISO instant)
 * is the document's issue time; avtal.avtalsdatum is its Stockholm calendar date.
 */
export function buildContractDocumentValues(facts: ContractDocumentFacts, options: { issuedAt: string }): ContractDocumentValueBuild {
  const issuedAt = new Date(options.issuedAt)
  if (typeof options.issuedAt !== 'string' || Number.isNaN(issuedAt.getTime())) {
    throw new Error('Utfärdandetiden (issuedAt) är ingen giltig tidpunkt.')
  }
  const kind = facts.customer.kind
  const business = kind === 'business'
  const productKey = facts.contract.product.key
  const vat = vatRate(facts)
  const timeLimited = facts.contract.termKind === 'tidsbestamt'
  // Fixed-price products print the binding also when the contract runs on after it (no end date in
  // the contract store): the fixed price ends with the binding (owner decision 2026-12-20, §11.2.5).
  const { bindingMonths } = facts.contract
  const printsBinding = productKey !== null && kind !== null
    && contractFieldRequiredIn(CONTRACT_DOCUMENT_FIELDS['avtal.bindning_manader'], productKey, kind)
  const runsOnAfterBinding = !timeLimited && printsBinding && (bindingMonths ?? 0) > 0
  // The template says the price applies "till och med" this day, so it is the last bound day; the
  // new price applies from the day after (the binding end).
  const bindingLastDay = runsOnAfterBinding
    ? lastBindingDay(contractBindingEnd(facts.contract.actualStartOn ?? facts.contract.plannedStartOn, bindingMonths)) : null
  const company = facts.company
  const customer = facts.customer
  const site = facts.site
  const price = facts.price

  const values: ContractDocumentValues = {
    vatRatePercent: vat.percent ?? '',
    bolag: {
      namn: company.legalName,
      kortnamn: company.kortnamn,
      orgnr: company.organizationNumber,
      adress: clean(company.address?.street),
      postnummer_ort: postalLine(company.address),
      epost: company.supportEmail,
      webb: company.website,
      telefon: company.phone,
      angerratt_webb: company.angerrattWebb,
      tingsratt: company.tingsratt,
    },
    kund: {
      namn: customer.name,
      personnummer: kind === 'private' ? customer.personalNumber : null,
      orgnr: business ? customer.organizationNumber : null,
      adress: clean(customer.address?.street),
      postnummer_ort: postalLine(customer.address),
      telefon: customer.phone,
      epost: customer.email,
      fakturaadress: customer.invoiceAddressDiffers ? contractDocumentAddressLine(customer.invoiceAddress) : null,
      foretradare: business ? facts.representative.name : null,
      foretradare_personnummer: business ? facts.representative.personalNumber : null,
    },
    anlaggning: {
      adress: contractDocumentAddressLine(site.address),
      id: site.facilityId,
      omrades_id: site.gridAreaId,
      elomrade: site.priceArea,
      arsforbrukning: site.hasEstimatedAnnualConsumption ? site.annualConsumptionKwh : null,
    },
    avtal: {
      nummer: facts.contract.contractNumber ?? '',
      avtalsdatum: currentStockholmCalendarDate(issuedAt),
      leveransstart: facts.contract.plannedStartOn ?? facts.contract.actualStartOn,
      bindning_manader: timeLimited || runsOnAfterBinding ? bindingMonths : null,
      slutdatum: timeLimited ? facts.contract.endsOn : bindingLastDay,
      upphor_vid_slut: timeLimited ? true : runsOnAfterBinding ? false : null,
      uppsagningstid: facts.contract.notice,
      betalningsvillkor: company.paymentTermsDays,
      betalningssatt: company.betalningssatt,
    },
    pris: {
      paslag: price.markupOrePerKwh,
      manadsavgift: price.monthlyFeeSek,
      fast_elpris: price.fixedPriceOrePerKwh,
      fast_andel: price.fixedSharePercent,
      forvaltad_andel: price.managedSharePercent,
      inkopsportfolj: price.portfolioName,
      kampanj: campaignText(facts, vat.percent),
      kampanjperiod: campaignPeriodText(facts),
    },
    fullmakt: {
      giltighet: clean(facts.powerOfAttorney.validityText),
    },
  }

  const missing: ContractDocumentMissingValue[] = []
  const add = (key: string, reason: string) => {
    if (!missing.some((item) => item.key === key)) missing.push({ key, label: fieldLabel(key), reason })
  }
  if (!productKey) add('contract.product', facts.contract.product.reason ?? 'Avtalet har ingen avtalsprodukt med en avtalsmall.')
  if (!kind) add('customer.kind', facts.missing['customer.kind'] ?? 'Kundtypen är okänd.')
  if (vat.reason) add('vatRatePercent', vat.reason)
  if (productKey && kind) {
    for (const definition of Object.values(CONTRACT_DOCUMENT_FIELDS)) {
      // Derived and signing fields are the renderer's; a conditional field is optional
      // (the renderer checks the term and campaign rules it implies), and a field with a
      // fallback text prints that text (an unknown delivery start).
      if (definition.derived || definition.signing || definition.condition || definition.fallback !== undefined) continue
      if (!contractFieldAppliesTo(definition, productKey, kind) || !contractFieldRequiredIn(definition, productKey, kind)) continue
      if (hasContractFieldValue(values, definition.key)) continue
      const reason = definition.key === 'anlaggning.adress' && !facts.missing.site ? contractFacilityAddressReason(site.addressParts) : null
      add(definition.key, reason ?? firstFactReason(facts, definition.key) ?? `${definition.label} saknas.`)
    }
    // Without a known start the end date is unknown too: the template prints the fallback text.
    if (timeLimited && (values.avtal.bindning_manader == null || (!values.avtal.slutdatum && values.avtal.leveransstart))) {
      add(values.avtal.bindning_manader == null ? 'avtal.bindning_manader' : 'avtal.slutdatum',
        'Ett tidsbestämt avtal behöver både avtalstid i månader och slutdatum.')
    }
    if (price.campaign && (!values.pris.kampanj || !values.pris.kampanjperiod)) {
      add(values.pris.kampanj ? 'pris.kampanjperiod' : 'pris.kampanj',
        firstFactReason(facts, values.pris.kampanj ? 'pris.kampanjperiod' : 'pris.kampanj') ?? 'Kampanjen saknar värde eller period.')
    }
  }
  return Object.freeze({ productKey, customerKind: kind, values, missing: Object.freeze(missing) as ContractDocumentMissingValue[] })
}

function firstFactReason(facts: ContractDocumentFacts, key: string): string | null {
  for (const source of FACT_SOURCES[key] ?? []) {
    const reason = facts.missing[source]
    if (reason) return reason
  }
  return null
}

/**
 * The missing or invalid values of a render that was refused, with Swedish labels.
 * Returns null when `error` is not a ContractDocumentRenderError.
 */
export function contractDocumentRenderMissing(error: unknown): ContractDocumentMissingValue[] | null {
  if (!(error instanceof ContractDocumentRenderError)) return null
  const missing: ContractDocumentMissingValue[] = []
  for (const issue of error.issues) {
    const key = issue.key ?? issue.code
    if (missing.some((item) => item.key === key && item.reason === issue.message)) continue
    missing.push({ key, label: issue.key ? fieldLabel(issue.key) : 'Avtalsmall', reason: issue.message })
  }
  return missing
}
