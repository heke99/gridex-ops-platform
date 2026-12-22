/**
 * Plan 20261219 avtalsmallar, step D: the raw facts a contract template needs.
 *
 * `loadContractDocumentFacts({ companyId, contractId })` reads one customer contract and
 * everything a template prints about it, all within `companyId`: another company's contract
 * is not found (null). The facts are typed values, not formatted text; the template step (C)
 * maps them onto template fields and formats them. A fact that is missing is null and
 * `missing[<path>]` says why; a missing optional fact never throws. A database error does.
 *
 * Price facts come from what was agreed: the contract's bound price snapshot
 * (contract_price_snapshot_id) first, then the snapshot frozen on the contract row, then the
 * contract's own columns, and only then the live offer.
 *
 * Product keys, customer kinds and the VAT check are the template step's own
 * (lib/contract-documents/registry.ts and fields.ts), so the facts always fit its fields.
 */
import { contractPaymentMethodText } from '@/lib/billing/paymentMethods/contractPaymentMethod'
import { contractCalendarDate, resolveContractStartDate } from '@/lib/customer-contracts/operationalDates'
import {
  contractNoticePeriod,
  contractTerm,
  effectiveAutomaticRenewal,
  type NoticePeriod,
} from '@/lib/customer-contracts/contractTerm'
import {
  contractDocumentMixShares,
  contractDocumentProductKey,
  type ContractDocumentProduct,
} from '@/lib/customer-contracts/documentProduct'
import { lastBindingDay } from '@/lib/customer-contracts/contractDocumentTerms'
import { customerWithdrawalRight } from '@/lib/customer-legal/portalWithdrawal'
import { loadCompanyBillingSettings } from '@/lib/billing/billingSettings'
import { resolveEffectiveInvoiceDelivery } from '@/lib/billing/effectiveInvoiceDelivery'
import { quarterHourPriceConsentRequirement, type QuarterHourPriceConsentRequirement } from '@/lib/pricing/quarterHourPriceConsent'
import { poaValidityCustomerText, poaValidityPeriodText, storedPoaValidityChoice, type PoaValidityChoice } from '@/lib/customers/poaValidity'
import { poaPurposeLabels, storedPoaScopes } from '@/lib/customers/poaPurposes'
import { normaliseVatRatePercent } from '@/lib/contract-documents/fields'
import type { ContractDocumentCustomerKind } from '@/lib/contract-documents/registry'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { companyEmailContext } from '@/lib/website/customerApplicationCommunication'

export type { ContractDocumentCustomerKind }
export type ContractDocumentBusinessKind = 'enskild_firma' | 'juridisk_person'
export type ContractDocumentAddress = { street: string; postalCode: string; city: string; country: string }
export type ContractDocumentAddressParts = { street: string | null; postalCode: string | null; city: string | null }
export type ContractDocumentPriceSource = 'contract_price_snapshot' | 'contract_snapshot' | 'contract' | 'offer'
export type ContractDocumentDiscountUnit = 'sek_month' | 'ore_per_kwh' | 'percent'

export type ContractDocumentFacts = {
  companyId: string
  contractId: string
  company: {
    legalName: string | null
    /** The brand: the contract's frozen communication snapshot, else branding, else companies.name. */
    brandName: string | null
    /** bolag.kortnamn: the brand name, else the legal name. */
    kortnamn: string | null
    organizationNumber: string | null
    /** One line, as the existing contract e-mails print it. */
    postalAddress: string | null
    /** bolag.adress and bolag.postnummer_ort: the contract's frozen legal party snapshot, else the legal profile, else the company row. */
    address: ContractDocumentAddress | null
    supportEmail: string | null
    website: string | null
    /** Optional template field (owner decision); null for a company without a phone number. */
    phone: string | null
    /** billing_configuration payment_terms.due_days (20..90). */
    paymentTermsDays: number | null
    /** bolag.angerratt_webb: companies.contract_withdrawal_info_url. */
    angerrattWebb: string | null
    /** bolag.tingsratt: companies.contract_district_court. */
    tingsratt: string | null
    /** avtal.betalningssatt: Autogiro only with the customer's registered consent, else the company's list (companies.contract_payment_method). */
    betalningssatt: string | null
  }
  customer: {
    customerId: string
    /** private, or business (customer_type business or association). */
    kind: ContractDocumentCustomerKind | null
    /** Only for business: enskild firma (personal identity number as org number) or juridisk person. */
    businessKind: ContractDocumentBusinessKind | null
    /** The stored customers.customer_type. */
    customerType: string | null
    /** Who holds the statutory withdrawal right (customerWithdrawalRight): consumer, sole trader or nobody. */
    withdrawalRight: 'consumer' | 'sole_trader' | null
    name: string | null
    personalNumber: string | null
    organizationNumber: string | null
    address: ContractDocumentAddress | null
    phone: string | null
    email: string | null
    invoiceAddress: ContractDocumentAddress | null
    /** The faktura_avvikande condition: true only when both addresses are known and differ after normalisation. */
    invoiceAddressDiffers: boolean
    invoiceEmail: string | null
  }
  /** The person signing a business contract (no BankID or ID check: owner decision). */
  representative: {
    required: boolean
    name: string | null
    personalNumber: string | null
  }
  site: {
    siteId: string | null
    /** Complete facility address, or null when the street, postnummer or ort is missing. */
    address: ContractDocumentAddress | null
    /** The facility address parts as stored, so staff can see and complete the one that is missing (plan §11.1). */
    addressParts: ContractDocumentAddressParts
    facilityId: string | null
    gridAreaId: string | null
    priceArea: string | null
    annualConsumptionKwh: number | null
    annualConsumptionSource: 'site' | 'metering_point' | null
    /** The arsforbrukning condition: the templates print the annual consumption only when it is known. */
    hasEstimatedAnnualConsumption: boolean
  }
  contract: {
    contractNumber: string | null
    contractType: string | null
    status: string | null
    signed: boolean
    product: ContractDocumentProduct
    termKind: 'tills_vidare' | 'tidsbestamt'
    bindingMonths: number | null
    automaticRenewal: boolean
    plannedStartOn: string | null
    actualStartOn: string | null
    endsOn: string | null
    notice: NoticePeriod | null
    /** VAT in percent as exact decimal text ("25", "6.5"), checked with normaliseVatRatePercent. */
    vatRatePercent: string | null
    vatRateSource: ContractDocumentPriceSource | null
    /** The quarter-hour/hour price consent rule for this contract (lib/pricing/quarterHourPriceConsent). */
    quarterHourPriceConsent: QuarterHourPriceConsentRequirement
  }
  /** All amounts excluding VAT. */
  price: {
    source: ContractDocumentPriceSource | null
    snapshotId: string | null
    fixedPriceOrePerKwh: number | null
    markupOrePerKwh: number | null
    monthlyFeeSek: number | null
    fixedSharePercent: number | null
    managedSharePercent: number | null
    variableSharePercent: number | null
    portfolioId: string | null
    portfolioName: string | null
    campaign: {
      name: string | null
      value: number
      unit: ContractDocumentDiscountUnit
      months: number | null
      /** Stockholm calendar dates; the first and last day the discount is billed. */
      periodStartOn: string | null
      periodEndOn: string | null
    } | null
  }
  powerOfAttorney: {
    required: boolean | null
    /** The validity frozen on the latest signing request (null: signing day and 12 months). */
    validityChoice: PoaValidityChoice | null
    /** poaValidityCustomerText: the sentence the signing page and fullmakt PDF print. */
    validityText: string
    existing: {
      id: string
      status: string | null
      validFrom: string | null
      validTo: string | null
      scopes: string[]
      purposeLabels: string[]
      periodText: string
    } | null
  }
  /** Why a fact is null, keyed by its path (for example `customer.phone`). */
  missing: Record<string, string>
}

type Row = Record<string, unknown>

function isObject(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function finite(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() ? Number(value.replace(',', '.')) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : null
}

function wholeNumber(value: unknown, minimum: number): number | null {
  const number = finite(value)
  return number !== null && Number.isInteger(number) && number >= minimum ? number : null
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

const DECIMAL = /^(\d+)(?:\.(\d+))?$/

function decimalText(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  return typeof value === 'string' && value.trim() ? value.trim().replace(',', '.') : null
}

/** "025.50" → "25.5". */
function canonicalDecimal(whole: string, fraction: string): string {
  const trimmedFraction = fraction.replace(/0+$/, '')
  const trimmedWhole = whole.replace(/^0+(?=\d)/, '')
  return trimmedFraction ? `${trimmedWhole}.${trimmedFraction}` : trimmedWhole
}

/** "0.065" → "6.5": the decimal point moved two places, without floating-point arithmetic. */
function fractionToPercent(whole: string, fraction: string): string {
  const padded = fraction.padEnd(2, '0')
  return canonicalDecimal(`${whole}${padded.slice(0, 2)}`, padded.slice(2))
}

export type ContractVatRate = { present: boolean; percent: string | null; reason: string | null }

/**
 * The VAT rate stored on one price layer, as percent text for the template step. A catalog
 * snapshot stores both `vat_rate` (0.25) and `vat_rate_percent` (25); the percent is used.
 * customer_contracts.vat_rate defaults to a fraction (0.25) while the staff form and the
 * manual snapshot store percent (25), so a stored `vat_rate` between 0 and 1 is a fraction
 * and is converted explicitly; exactly 1 could be either and is refused. The result is then
 * checked with the template step's normaliseVatRatePercent; its refusal becomes the reason.
 */
export function contractVatRatePercent(row: Record<string, unknown> | null): ContractVatRate {
  const explicit = decimalText(row?.vat_rate_percent)
  const stored = explicit ?? decimalText(row?.vat_rate)
  if (stored === null) return { present: false, percent: null, reason: null }
  const negative = stored.startsWith('-')
  const match = DECIMAL.exec(negative ? stored.slice(1) : stored)
  if (!match) return { present: true, percent: null, reason: `Momssatsen ${stored} är inget tal.` }
  const [, whole, fraction = ''] = match
  const asStored = canonicalDecimal(whole, fraction)
  let percent: string
  if (explicit !== null || negative) {
    percent = `${negative ? '-' : ''}${asStored}`
  } else if (asStored === '1') {
    return { present: true, percent: null, reason: 'Momssatsen 1 kan vara 1 % eller 100 %; ange den i procent.' }
  } else {
    percent = whole.replace(/^0+(?=\d)/, '') === '0' && /[1-9]/.test(fraction) ? fractionToPercent(whole, fraction) : asStored
  }
  try {
    normaliseVatRatePercent(percent)
  } catch (error) {
    return { present: true, percent: null, reason: error instanceof Error ? error.message : 'Momssatsen är ogiltig.' }
  }
  return { present: true, percent, reason: null }
}

function lastDayOfMonth(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * The campaign period as billing applies it (campaignCoversPeriod in
 * lib/pricing/priceSourceResolver.ts): `months` whole calendar months from the month the
 * discount starts. `contract_start` (the default) starts on the delivery start; an explicit
 * `starts_on` is used otherwise; `calendar_month` starting mid-month starts the next month.
 * Dates are Stockholm calendar dates.
 */
export function contractCampaignPeriod(input: {
  startOn: string | null
  months: number | null
  startsOnMode?: string | null
  explicitStartOn?: string | null
}): { periodStartOn: string; periodEndOn: string } | null {
  const months = wholeNumber(input.months, 1)
  const explicit = contractCalendarDate(input.explicitStartOn ?? null)
  const start = input.startsOnMode === 'contract_start' || !explicit ? contractCalendarDate(input.startOn) : explicit
  if (!start || months === null) return null
  let year = Number(start.slice(0, 4))
  let month = Number(start.slice(5, 7))
  let periodStartOn = start
  if (input.startsOnMode === 'calendar_month' && start.slice(8, 10) !== '01') {
    month += 1
    if (month > 12) { month = 1; year += 1 }
    periodStartOn = `${year}-${String(month).padStart(2, '0')}-01`
  }
  const endIndex = year * 12 + (month - 1) + months - 1
  return { periodStartOn, periodEndOn: lastDayOfMonth(Math.floor(endIndex / 12), (endIndex % 12) + 1) }
}

function address(street: unknown, postalCode: unknown, city: unknown, country: unknown): ContractDocumentAddress | null {
  const s = text(street)
  const p = text(postalCode)
  const c = text(city)
  return s && p && c ? { street: s, postalCode: p, city: c, country: text(country) ?? 'SE' } : null
}

const COUNTRY_ALIASES: Readonly<Record<string, string>> = { se: 'se', sverige: 'se', sweden: 'se' }

function addressKey(part: string): string {
  return part.normalize('NFKC').toLocaleLowerCase('sv-SE').replace(/[^\p{L}\p{N}]+/gu, '')
}

/**
 * The same address written differently: case, spacing, punctuation and Unicode form are
 * ignored ("Storgatan 1 A, 111 22 Stockholm" equals "storgatan 1a, 11122 STOCKHOLM"), and
 * the country defaults to Sweden.
 */
export function sameContractDocumentAddress(a: ContractDocumentAddress, b: ContractDocumentAddress): boolean {
  const country = (value: string) => {
    const key = addressKey(value || 'SE')
    return COUNTRY_ALIASES[key] ?? key
  }
  return addressKey(a.street) === addressKey(b.street)
    && addressKey(a.postalCode) === addressKey(b.postalCode)
    && addressKey(a.city) === addressKey(b.city)
    && country(a.country) === country(b.country)
}

/** A canonical company address (gridex_build_canonical_address) or the company row's columns. */
function companyAddress(value: Row): ContractDocumentAddress | null {
  const street = [text(value.address_line_1) ?? text(value.address), text(value.address_line_2)].filter(Boolean).join(', ')
  return address(street, value.postal_code, value.city, value.country_code)
}

function hasCompanyAddress(value: unknown): value is Row {
  return isObject(value) && ['address_line_1', 'address', 'postal_code', 'city', 'formatted', 'text'].some((key) => text(value[key]) !== null)
}

async function one(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row | null> {
  const { data, error } = await query
  if (error) throw error
  if (Array.isArray(data)) return isObject(data[0]) ? data[0] : null
  return isObject(data) ? data : null
}

const DISCOUNT_UNITS: readonly ContractDocumentDiscountUnit[] = ['sek_month', 'ore_per_kwh', 'percent']

function discountUnit(value: unknown): ContractDocumentDiscountUnit | null {
  return DISCOUNT_UNITS.includes(value as ContractDocumentDiscountUnit) ? (value as ContractDocumentDiscountUnit) : null
}

function campaignComponent(snapshot: Row | null): Row | null {
  const components = snapshot?.price_components_snapshot ?? snapshot?.price_components
  if (!Array.isArray(components)) return null
  return components.find((component): component is Row => isObject(component) && component.component_type === 'campaign_discount') ?? null
}

function fixedOreForArea(snapshot: Row | null, priceArea: string | null): number | null {
  const components = snapshot?.base_price_components_snapshot ?? snapshot?.base_price_components
  if (!Array.isArray(components)) return null
  const fixed = components.filter((component): component is Row => isObject(component) && component.source_type === 'fixed')
  const match = fixed.find((component) => text(component.price_area) === priceArea) ?? (fixed.length === 1 ? fixed[0] : null)
  const sek = finite(match?.fixed_price_sek_per_kwh)
  return sek === null ? null : round(sek * 100)
}

/** The facts of one contract in `companyId`; null when the contract is not in that company. */
export async function loadContractDocumentFacts(input: { companyId: string; contractId: string }): Promise<ContractDocumentFacts | null> {
  const { companyId, contractId } = input
  const contract = await one(tenantSelect(companyId, 'customer_contracts', '*').eq('id', contractId).maybeSingle())
  if (!contract || contract.company_id !== companyId) return null
  const missing: Record<string, string> = {}
  const customerId = text(contract.customer_id) ?? ''

  const siteIds = [text(contract.customer_site_id), text(contract.site_id)].filter((id): id is string => Boolean(id))
  const siteId = siteIds[0] ?? null
  const siteAmbiguous = new Set(siteIds).size > 1

  const [customer, registeredAddress, site, meteringPoint, snapshotRow, offer, signatureRequest, poa, productVersion, companyContext, billingSettings, companyRow, legalProfile] = await Promise.all([
    customerId
      ? one(tenantSelect(companyId, 'customers', 'id,customer_type,first_name,last_name,full_name,company_name,personal_number,org_number,email,phone,invoice_email,billing_street,billing_postal_code,billing_city,billing_country')
        .eq('id', customerId).maybeSingle())
      : Promise.resolve(null),
    customerId
      ? one(tenantSelect(companyId, 'customer_addresses', 'street_1,postal_code,city,country')
        .eq('customer_id', customerId).eq('type', 'registered').eq('is_active', true).order('created_at', { ascending: false }).limit(1))
      : Promise.resolve(null),
    siteId && !siteAmbiguous
      ? one(tenantSelect(companyId, 'customer_sites', 'id,customer_id,street,postal_code,city,country,facility_id,grid_area_code,price_area_code,bidding_zone_code,annual_consumption_kwh')
        .eq('id', siteId).eq('customer_id', customerId).maybeSingle())
      : Promise.resolve(null),
    text(contract.metering_point_id)
      ? one(tenantSelect(companyId, 'metering_points', 'id,customer_id,meter_point_id,grid_area_code,price_area_code,estimated_annual_consumption_kwh')
        .eq('id', text(contract.metering_point_id) as string).eq('customer_id', customerId).maybeSingle())
      : Promise.resolve(null),
    text(contract.contract_price_snapshot_id)
      ? one(tenantSelect(companyId, 'contract_price_snapshots', 'id,contract_id,pricing_model,spot_weight_percent,portfolio_weight_percent,fixed_weight_percent,invoice_delivery_method,snapshot_json,base_price_components_snapshot,price_components_snapshot')
        .eq('id', text(contract.contract_price_snapshot_id) as string).eq('contract_id', contractId).maybeSingle())
      : Promise.resolve(null),
    text(contract.contract_offer_id)
      ? one(tenantSelect(companyId, 'contract_offers', '*').eq('id', text(contract.contract_offer_id) as string).maybeSingle())
      : Promise.resolve(null),
    one(tenantSelect(companyId, 'customer_contract_signature_requests', 'id,poa_validity_choice,created_at')
      .eq('customer_contract_id', contractId).order('created_at', { ascending: false }).limit(1)),
    one(tenantSelect(companyId, 'powers_of_attorney', '*')
      .eq('customer_contract_id', contractId).is('revoked_at', null).order('created_at', { ascending: false }).limit(1)),
    text(contract.contract_product_version_id)
      // A global immutable product version, reached only through this company's contract.
      ? one(tenantDb(companyId).unscoped().from('contract_product_versions').select('id,power_of_attorney_required')
        .eq('id', text(contract.contract_product_version_id) as string).maybeSingle())
      : Promise.resolve(null),
    companyEmailContext(companyId, contractId),
    loadCompanyBillingSettings(companyId).catch(() => null),
    // The company row itself (no company_id column): its template settings, brand and address.
    one(tenantDb(companyId).unscoped().from('companies').select('*').eq('id', companyId).maybeSingle()),
    one(tenantSelect(companyId, 'tenant_legal_profiles', 'company_id,postal_address').maybeSingle()),
  ])

  // Price layers, most authoritative first.
  const boundJson = isObject(snapshotRow?.snapshot_json) ? snapshotRow.snapshot_json : null
  const bound: Row | null = snapshotRow
    ? { ...(boundJson ?? {}), ...(Array.isArray(snapshotRow.base_price_components_snapshot) ? { base_price_components_snapshot: snapshotRow.base_price_components_snapshot } : {}), ...(Array.isArray(snapshotRow.price_components_snapshot) ? { price_components_snapshot: snapshotRow.price_components_snapshot } : {}) }
    : null
  const frozen = isObject(contract.price_snapshot) && Object.keys(contract.price_snapshot).length > 0 ? contract.price_snapshot : null
  const layers: Array<[ContractDocumentPriceSource, Row | null]> = [
    ['contract_price_snapshot', bound],
    ['contract_snapshot', frozen],
    ['contract', contract],
    ['offer', offer],
  ]
  const pick = (key: string, read: (value: unknown) => number | null = finite): { value: number | null; source: ContractDocumentPriceSource | null } => {
    for (const [source, layer] of layers) {
      const value = layer ? read(layer[key]) : null
      if (value !== null) return { value, source }
    }
    return { value: null, source: null }
  }
  const snapshotForShares = snapshotRow ?? frozen
  const priceSource: ContractDocumentPriceSource | null = bound ? 'contract_price_snapshot' : frozen ? 'contract_snapshot' : offer ? 'offer' : 'contract'

  // Company.
  const legalName = companyContext.legalName === 'din elhandlare' ? null : companyContext.legalName
  if (!legalName) missing['company.legalName'] = 'Bolagets juridiska namn saknas.'
  const communication = isObject(contract.tenant_communication_snapshot) ? contract.tenant_communication_snapshot : {}
  const branding = isObject(companyRow?.branding) ? companyRow.branding : {}
  const brandName = text(communication.brand_name) ?? text(branding.brand_name) ?? text(branding.display_name) ?? text(companyRow?.name)
  const kortnamn = brandName ?? legalName
  if (!kortnamn) missing['company.kortnamn'] = 'Bolaget saknar både varumärkesnamn och juridiskt namn.'
  const legalParty = isObject(contract.tenant_legal_party_snapshot) ? contract.tenant_legal_party_snapshot : {}
  const addressSource = [legalParty.postal_address, legalProfile?.postal_address, companyRow].find(hasCompanyAddress) ?? null
  const companyPostalAddress = addressSource ? companyAddress(addressSource) : null
  if (!companyPostalAddress) missing['company.address'] = 'Bolagets gatuadress, postnummer och ort saknas.'
  if (!companyContext.organizationNumber) missing['company.organizationNumber'] = 'Bolagets organisationsnummer saknas.'
  if (!companyContext.postalAddress) missing['company.postalAddress'] = 'Bolagets adress saknas.'
  if (!companyContext.supportEmail) missing['company.supportEmail'] = 'Bolagets kundtjänstadress saknas.'
  if (!companyContext.website) missing['company.website'] = 'Bolagets webbplats saknas. Lagen kräver att den står i avtalet. Fyll i fältet Webbplats under Bolagsinställningar.'
  if (!companyContext.phone) missing['company.phone'] = 'Bolagets telefonnummer saknas. Lagen kräver att det står i avtalet. Fyll i fältet Telefon under Bolagsinställningar.'
  const paymentTermsDays = billingSettings?.values?.paymentTermsDueDays ?? null
  if (paymentTermsDays === null) missing['company.paymentTermsDays'] = 'Betalvillkor saknas i bolagets fakturainställningar.'
  const angerrattWebb = text(companyRow?.contract_withdrawal_info_url)
  if (!angerrattWebb) missing['company.angerrattWebb'] = 'Bolaget har ingen webbadress till information om ångerrätt.'
  const tingsratt = text(companyRow?.contract_district_court)
  if (!tingsratt) missing['company.tingsratt'] = 'Bolaget har ingen tingsrätt för tvister med företagskunder.'
  const deliveryMethod = text(snapshotRow?.invoice_delivery_method) ?? text(bound?.invoice_delivery_method)
    ?? text(frozen?.invoice_delivery_method) ?? text(contract.invoice_delivery_method)
  const betalningssatt = await contractPaymentMethodText({
    companyId, customerId: text(contract.customer_id), deliveryMethod, companyText: companyRow?.contract_payment_method,
  })
  if (!betalningssatt) missing['company.betalningssatt'] = 'Bolaget har inget betalningssätt för avtalen.'

  // Customer.
  const customerType = text(customer?.customer_type)
  const withdrawalRight = customer
    ? customerWithdrawalRight({ customer_type: customerType as 'private' | 'business', org_number: text(customer.org_number) })
    : null
  const kind: ContractDocumentCustomerKind | null = customerType === 'private' ? 'private'
    : customerType === 'business' || customerType === 'association' ? 'business' : null
  const businessKind: ContractDocumentBusinessKind | null = kind !== 'business' ? null
    : withdrawalRight === 'sole_trader' ? 'enskild_firma' : 'juridisk_person'
  if (!customer) missing.customer = 'Kunden hittades inte i bolaget.'
  else if (!kind) missing['customer.kind'] = `Kundtypen ${customerType ?? 'saknas'} är okänd.`
  const customerName = kind === 'business'
    ? text(customer?.company_name) ?? text(customer?.full_name)
    : text(customer?.full_name) ?? ([text(customer?.first_name), text(customer?.last_name)].filter(Boolean).join(' ') || null)
  if (customer && !customerName) missing['customer.name'] = 'Kundens namn saknas.'
  const personalNumber = kind === 'private' ? text(customer?.personal_number) : null
  const organizationNumber = kind === 'business' ? text(customer?.org_number) : null
  if (kind === 'private' && !personalNumber) missing['customer.personalNumber'] = 'Kundens personnummer saknas.'
  if (kind === 'business' && !organizationNumber) missing['customer.organizationNumber'] = 'Kundens organisationsnummer saknas.'
  const customerAddress = address(registeredAddress?.street_1, registeredAddress?.postal_code, registeredAddress?.city, registeredAddress?.country)
    ?? address(customer?.billing_street, customer?.billing_postal_code, customer?.billing_city, customer?.billing_country)
  if (customer && !customerAddress) missing['customer.address'] = 'Kundens adress saknas.'
  const siteAddress = address(site?.street, site?.postal_code, site?.city, site?.country)
  const invoice = resolveEffectiveInvoiceDelivery({
    contract: contract as Parameters<typeof resolveEffectiveInvoiceDelivery>[0]['contract'],
    customer: customer as Parameters<typeof resolveEffectiveInvoiceDelivery>[0]['customer'],
    siteAddress: siteAddress ? { street: siteAddress.street, postalCode: siteAddress.postalCode, city: siteAddress.city, country: siteAddress.country } : null,
  })
  const invoiceAddress = invoice.postalAddress ?? customerAddress
  if (!invoiceAddress) missing['customer.invoiceAddress'] = 'Fakturaadress saknas.'
  const invoiceAddressDiffers = Boolean(invoiceAddress && customerAddress && !sameContractDocumentAddress(invoiceAddress, customerAddress))
  if (customer && !text(customer.phone)) missing['customer.phone'] = 'Kundens telefonnummer saknas.'
  if (customer && !text(customer.email)) missing['customer.email'] = 'Kundens e-postadress saknas.'

  // Business representative.
  const representativeName = text(contract.business_representative_name)
  const representativePersonalNumber = text(contract.business_representative_personal_number)
  if (kind === 'business' && !representativeName) missing['representative.name'] = 'Företrädarens namn krävs för ett företagsavtal.'
  if (kind === 'business' && !representativePersonalNumber) missing['representative.personalNumber'] = 'Företrädarens personnummer är inte angivet (valfritt).'

  // Site.
  if (siteAmbiguous) missing.site = 'Avtalet pekar på två olika anläggningar.'
  else if (!site) missing.site = 'Avtalet saknar anläggning i bolaget.'
  const siteConsumption = finite(site?.annual_consumption_kwh)
  const meterConsumption = finite(meteringPoint?.estimated_annual_consumption_kwh)
  const annualConsumptionKwh = siteConsumption !== null && siteConsumption > 0 ? siteConsumption
    : meterConsumption !== null && meterConsumption > 0 ? meterConsumption : null
  const facilityId = text(site?.facility_id) ?? text(meteringPoint?.meter_point_id)
  const gridAreaId = text(site?.grid_area_code) ?? text(meteringPoint?.grid_area_code)
  const priceArea = text(site?.price_area_code) ?? text(site?.bidding_zone_code) ?? text(meteringPoint?.price_area_code) ?? text(contract.price_area_used)
  if (!facilityId) missing['site.facilityId'] = 'Anläggnings-ID saknas.'
  if (!gridAreaId) missing['site.gridAreaId'] = 'Områdes-ID saknas.'
  if (!priceArea) missing['site.priceArea'] = 'Elområde saknas.'
  if (annualConsumptionKwh === null) missing['site.annualConsumptionKwh'] = 'Beräknad årsförbrukning saknas på anläggning och mätpunkt.'

  // Contract term.
  const contractType = text(contract.contract_type)
  const bindingMonths = wholeNumber(contract.binding_months, 1)
  const plannedStartOn = contractCalendarDate(contract.starts_at) ?? contractCalendarDate(contract.expected_start_at)
  const actualStartOn = resolveContractStartDate(contract, 'confirmed')
  const endsOn = contractCalendarDate(contract.ends_at)
  const automaticRenewal = effectiveAutomaticRenewal({
    autoRenewEnabled: typeof contract.auto_renew_enabled === 'boolean' ? contract.auto_renew_enabled : null,
    bindingMonths,
  })
  const notice = contractNoticePeriod({ noticeDays: finite(contract.notice_days), noticeMonths: finite(contract.notice_months) })
  const term = contractTerm({ endsAt: endsOn, startsOn: actualStartOn ?? plannedStartOn, bindingMonths, noticeDays: finite(contract.notice_days), noticeMonths: finite(contract.notice_months), automaticRenewal })
  if (!plannedStartOn) missing['contract.plannedStartOn'] = 'Planerat startdatum saknas.'
  if (!notice) missing['contract.notice'] = 'Uppsägningstid saknas.'
  if (!text(contract.contract_number)) missing['contract.contractNumber'] = 'Avtalsnummer saknas.'
  // The most authoritative layer that states a rate decides; a refused rate is never replaced by an older one.
  let vat: { value: string | null; source: ContractDocumentPriceSource | null } = { value: null, source: null }
  for (const [source, layer] of layers) {
    const rate = contractVatRatePercent(layer)
    if (!rate.present) continue
    vat = { value: rate.percent, source }
    if (rate.reason) missing['contract.vatRatePercent'] = rate.reason
    break
  }
  if (!vat.source) missing['contract.vatRatePercent'] = 'Momssats saknas.'
  const product = contractDocumentProductKey({ contract_type: contractType }, snapshotForShares)
  if (!product.key) missing['contract.product'] = product.reason
  const signed = ['signed', 'active', 'terminated', 'cancelled', 'expired'].includes(text(contract.status) ?? '') || Boolean(contract.signed_at) || Boolean(contract.locked_at)

  // Price.
  const fixedPrice = pick('fixed_price_ore_per_kwh')
  const fixedPriceOrePerKwh = fixedPrice.value ?? fixedOreForArea(bound, priceArea) ?? fixedOreForArea(frozen, priceArea)
  const markup = pick('spot_markup_ore_per_kwh').value ?? pick('markup_ore_per_kwh').value
  const monthlyFeeSek = pick('monthly_fee_sek').value
  const isMix = contractType === 'mixed' || contractType === 'portfolio'
  const shares = isMix ? contractDocumentMixShares(snapshotForShares) : null
  const fixedSharePercent = shares ? shares.fixedPercent ?? 0 : null
  const managedSharePercent = shares ? shares.portfolioPercent ?? 0 : null
  const variableSharePercent = shares ? shares.spotPercent ?? 0 : null
  if (shares && shares.source === null) missing['price.shares'] = 'Prissnapshoten saknar andelar för blandat pris.'
  const portfolioMethod = [bound, frozen].map((layer) => (isObject(layer?.portfolio_method) ? layer.portfolio_method : null)).find(Boolean) ?? null
  const portfolioId = text(portfolioMethod?.portfolio_id)
  const portfolio = portfolioId
    ? await one(tenantSelect(companyId, 'portfolios', 'id,name').eq('id', portfolioId).maybeSingle())
    : null
  const portfolioName = text(portfolio?.name)
  if (portfolioId && !portfolioName) missing['price.portfolioName'] = 'Portföljen finns inte i bolaget.'
  if (isMix && (managedSharePercent ?? 0) > 0 && !portfolioId) missing['price.portfolioId'] = 'Prissnapshoten anger ingen portfölj.'
  if (contractType === 'fixed' && fixedPriceOrePerKwh === null) missing['price.fixedPriceOrePerKwh'] = 'Fastpriset saknas.'

  const campaignRow = campaignComponent(bound) ?? campaignComponent(frozen)
  const campaignMeta = isObject(campaignRow?.metadata) ? campaignRow.metadata : {}
  const campaignValue = finite(campaignRow?.amount) ?? pick('discount_value').value
  const campaignUnit = discountUnit(campaignRow?.unit) ?? layers.map(([, layer]) => discountUnit(layer?.discount_unit)).find(Boolean) ?? null
  const campaignMonths = wholeNumber(campaignMeta.duration_months, 1) ?? pick('discount_months', (value) => wholeNumber(value, 1)).value
  let campaign: ContractDocumentFacts['price']['campaign'] = null
  if (campaignValue !== null && campaignValue > 0 && campaignUnit) {
    const period = contractCampaignPeriod({
      startOn: actualStartOn ?? plannedStartOn,
      months: campaignMonths,
      startsOnMode: text(campaignMeta.starts_on_mode),
      explicitStartOn: text(campaignMeta.starts_on),
    })
    campaign = {
      name: text(campaignMeta.campaign_name) ?? text(contract.campaign_name) ?? text(offer?.campaign_name),
      value: campaignValue,
      unit: campaignUnit,
      months: campaignMonths,
      periodStartOn: period?.periodStartOn ?? null,
      periodEndOn: period?.periodEndOn ?? null,
    }
    if (campaignMonths === null) missing['price.campaign.months'] = 'Rabattens längd i månader saknas.'
    else if (!period) missing['price.campaign.period'] = 'Rabattperioden kan inte beräknas utan startdatum.'
  } else if (campaignValue !== null && campaignValue > 0) {
    missing['price.campaign'] = 'Rabatten saknar enhet.'
  }

  // Fullmakt.
  const poaRequired = productVersion ? productVersion.power_of_attorney_required !== false
    : typeof offer?.power_of_attorney_required === 'boolean' ? offer.power_of_attorney_required : null
  if (poaRequired === null) missing['powerOfAttorney.required'] = 'Avtalsprodukten anger inte om fullmakt krävs.'
  const validityChoice = storedPoaValidityChoice(signatureRequest?.poa_validity_choice ?? null)
  if (signatureRequest?.poa_validity_choice != null && !validityChoice) missing['powerOfAttorney.validityChoice'] = 'Fullmaktens giltighet på signeringsbegäran går inte att läsa.'
  const poaScopes = poa ? storedPoaScopes(poa) : []
  const existingPoa = poa && text(poa.id)
    ? {
        id: text(poa.id) as string,
        status: text(poa.status),
        validFrom: contractCalendarDate(poa.valid_from),
        validTo: contractCalendarDate(poa.valid_to) ?? contractCalendarDate(poa.valid_until),
        scopes: poaScopes,
        purposeLabels: poaPurposeLabels(poaScopes),
        periodText: poaValidityPeriodText({
          validFrom: contractCalendarDate(poa.valid_from),
          validTo: contractCalendarDate(poa.valid_to) ?? contractCalendarDate(poa.valid_until),
          choice: validityChoice,
        }),
      }
    : null

  const quarterHourPriceConsent = quarterHourPriceConsentRequirement({
    contractType,
    pricingSnapshots: [frozen, boundJson],
  })

  return {
    companyId,
    contractId,
    company: {
      legalName,
      brandName,
      kortnamn,
      organizationNumber: companyContext.organizationNumber,
      postalAddress: companyContext.postalAddress,
      address: companyPostalAddress,
      supportEmail: companyContext.supportEmail,
      website: companyContext.website,
      phone: companyContext.phone,
      paymentTermsDays,
      angerrattWebb,
      tingsratt,
      betalningssatt,
    },
    customer: {
      customerId,
      kind,
      businessKind,
      customerType,
      withdrawalRight,
      name: customerName,
      personalNumber,
      organizationNumber,
      address: customerAddress,
      phone: text(customer?.phone),
      email: text(customer?.email),
      invoiceAddress,
      invoiceAddressDiffers,
      invoiceEmail: invoice.email,
    },
    representative: {
      required: kind === 'business',
      name: representativeName,
      personalNumber: representativePersonalNumber,
    },
    site: {
      siteId: siteAmbiguous ? null : text(site?.id),
      address: siteAddress,
      addressParts: { street: text(site?.street), postalCode: text(site?.postal_code), city: text(site?.city) },
      facilityId,
      gridAreaId,
      priceArea,
      annualConsumptionKwh,
      annualConsumptionSource: annualConsumptionKwh === null ? null : annualConsumptionKwh === siteConsumption ? 'site' : 'metering_point',
      hasEstimatedAnnualConsumption: annualConsumptionKwh !== null,
    },
    contract: {
      contractNumber: text(contract.contract_number),
      contractType,
      status: text(contract.status),
      signed,
      product,
      termKind: term.kind === 'open_ended' ? 'tills_vidare' : 'tidsbestamt',
      bindingMonths,
      automaticRenewal,
      plannedStartOn,
      actualStartOn,
      // Without a stored end date the last day is the last bound day, not the binding end after it.
      endsOn: term.kind === 'open_ended' ? null : term.kind === 'fixed_term_months' ? lastBindingDay(term.lastDay) : term.lastDay,
      notice,
      vatRatePercent: vat.value,
      vatRateSource: vat.source,
      quarterHourPriceConsent,
    },
    price: {
      source: priceSource,
      snapshotId: text(snapshotRow?.id),
      fixedPriceOrePerKwh,
      markupOrePerKwh: markup,
      monthlyFeeSek,
      fixedSharePercent,
      managedSharePercent,
      variableSharePercent,
      portfolioId,
      portfolioName,
      campaign,
    },
    powerOfAttorney: {
      required: poaRequired,
      validityChoice,
      validityText: poaValidityCustomerText(validityChoice),
      existing: existingPoa,
    },
    missing,
  }
}
