import 'server-only'
import { companyInvoiceInformationGaps } from '@/lib/billing/invoiceLegalInformation'
import { loadCompanyInvoiceInformation } from '@/lib/billing/invoiceInformationStore'
import { readInvoiceNumberSeries, type InvoiceNumberSeries } from '@/lib/billing/invoiceNumberSeries'
import { MINIMUM_PAYMENT_METHODS } from '@/lib/billing/paymentMethods/catalog'
import { publishedTemplateErrorCount } from '@/lib/contract-documents/publishedStatus'
import { CONTRACT_DOCUMENT_PRODUCT_LABELS, type ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { contractDocumentProductKey } from '@/lib/customer-contracts/documentProduct'
import { hasVerifiedSenderIdentity, type CompanyEmailSenderConfiguration } from '@/lib/email/companyEmailSettings'
import { listPublishedOfferLegalStatus, type OfferLegalStatus } from '@/lib/legal/tenantLegalChoices'
import { withdrawalProblemMessage } from '@/lib/legal/withdrawalText'
import { offerSaleBlock } from '@/lib/pricing/offerSaleBlock'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmToday } from '@/lib/customers/poaReadiness'

export type OperationsGapArea = 'Ägare' | 'E-postdomän' | 'Telefon' | 'Webbplats' | 'E-post till kundtjänst' | 'Betalsätt'
  | 'Fakturainformation' | 'Fakturapartner' | 'Fakturanummer' | 'Avtalsmallar' | 'Publicerade avtal'
/** `href` opens the company itself; without it the page is opened after the company is chosen. */
export type OperationsGap = { area: OperationsGapArea; text: string; where: string; href?: string }
export type CompanyOperationsGaps = { companyId: string; companyName: string; gaps: OperationsGap[] }

type Offer = { id: string; name: string | null; contract_type: string | null; customer_type: string | null; snapshot: Record<string, unknown> }
type Facts = {
  company_id: string
  company_name: string | null
  phone: string | null
  website: string | null
  support_email: string | null
  has_owner: boolean
  email_settings: CompanyEmailSenderConfiguration | null
  payment_method_count: number
  templates: Array<{ product_key: ContractDocumentProductKey; customer_kind: 'private' | 'business'; version_id: string }>
  offers: Offer[]
}

const KIND_NAMES = { private: 'privatkund', business: 'företag' } as const

const templateName = (key: ContractDocumentProductKey, kind: 'private' | 'business') => `${CONTRACT_DOCUMENT_PRODUCT_LABELS[key]} för ${KIND_NAMES[kind]}`

function customerKinds(customerType: string | null): Array<'private' | 'business'> {
  if (customerType === 'private') return ['private']
  if (customerType === 'business' || customerType === 'association') return ['business']
  return ['private', 'business']
}

/** What one company lacks, from its stored facts. */
export function companyOperationsGaps(facts: Facts, extra: {
  outdatedOffers: OfferLegalStatus[]
  /** Published templates that no longer meet the requirements; null when the version could not be read. */
  templateErrors: Array<{ product_key: ContractDocumentProductKey; customer_kind: 'private' | 'business'; errors: number | null }>
  /** Null when the invoice information could not be read. */
  invoice: Array<{ label: string; where: string }> | null
  /** Null when the provider choice and the number series could not be read. */
  numbers: InvoiceNumberSeries | null
}): OperationsGap[] {
  const company = `/admin/companies/${facts.company_id}`
  const gaps: OperationsGap[] = []
  if (!facts.has_owner) gaps.push({ area: 'Ägare', text: 'Bolaget har ingen aktiv ägare. Bara en ägare kan publicera avtalsmallar.', where: 'Bolagets användare', href: `${company}/users` })
  if (!hasVerifiedSenderIdentity(facts.email_settings)) {
    gaps.push({ area: 'E-postdomän', text: 'Bolaget har ingen verifierad och aktiv avsändardomän. Mejl till kunder väntar tills den finns.', where: 'E-post på bolagskortet', href: `${company}#email` })
  }
  if (!facts.phone) gaps.push({ area: 'Telefon', text: 'Telefonnummer till kundtjänst saknas.', where: 'Bolagsuppgifter', href: `${company}#company-profile` })
  if (!facts.website) gaps.push({ area: 'Webbplats', text: 'Webbplats saknas.', where: 'Bolagsuppgifter', href: `${company}#company-profile` })
  if (!facts.support_email) gaps.push({ area: 'E-post till kundtjänst', text: 'E-postadress till kundtjänst saknas.', where: 'Bolagsuppgifter', href: `${company}#company-profile` })
  if (facts.payment_method_count < MINIMUM_PAYMENT_METHODS) {
    gaps.push({ area: 'Betalsätt', text: `Bolaget har valt ${facts.payment_method_count} betalsätt. Minst ${MINIMUM_PAYMENT_METHODS} krävs.`, where: 'Bolagsinställningar, Betalsätt' })
  }
  if (extra.invoice === null) gaps.push({ area: 'Fakturainformation', text: 'Uppgifterna kunde inte läsas. Ladda om sidan.', where: 'Fakturering, Fakturainformation' })
  else if (extra.invoice.length) {
    for (const item of extra.invoice) gaps.push({ area: 'Fakturainformation', text: `${item.label} saknas.`, where: item.where })
  }
  if (extra.numbers === null) gaps.push({ area: 'Fakturanummer', text: 'Nummerserien kunde inte läsas. Ladda om sidan.', where: 'Fakturering, Faktureringsinställningar' })
  else if (!extra.numbers.provider || !extra.numbers.environment) {
    gaps.push({ area: 'Fakturapartner', text: 'Fakturaleverantör och miljö (test eller produktion) är inte vald. Inga fakturor kan beredas.', where: 'Fakturering, Integrationer' })
  } else if (!extra.numbers.series) {
    gaps.push({ area: 'Fakturanummer', text: `Nummerserie för fakturor saknas i ${extra.numbers.environment === 'production' ? 'produktion' : 'test'}.`, where: 'Fakturering, Faktureringsinställningar' })
  }

  const published = new Set(facts.templates.map((template) => `${template.product_key}:${template.customer_kind}`))
  const missing = new Map<string, string>()
  const republish = new Map<string, string>()
  for (const offer of facts.offers) {
    const name = offer.name?.trim() || 'Avtal utan namn'
    const block = offerSaleBlock({ contractType: offer.contract_type, snapshot: offer.snapshot })
    if (block) {
      republish.set(name, `${name}: ${block.message}`)
      continue
    }
    const product = contractDocumentProductKey({ contract_type: offer.contract_type }, offer.snapshot)
    if (!product.key) {
      missing.set(name, `${name}: ${product.reason}`)
      continue
    }
    for (const kind of customerKinds(offer.customer_type)) {
      const key = `${product.key}:${kind}`
      if (!published.has(key)) missing.set(key, `${templateName(product.key, kind)} har ingen publicerad avtalsmall men säljs.`)
    }
  }
  for (const text of missing.values()) gaps.push({ area: 'Avtalsmallar', text, where: 'Bolagsinställningar, Avtalsmallar' })
  for (const template of extra.templateErrors) {
    const name = templateName(template.product_key, template.customer_kind)
    if (template.errors === null) gaps.push({ area: 'Avtalsmallar', text: `${name} kunde inte kontrolleras. Ladda om sidan.`, where: 'Bolagsinställningar, Avtalsmallar' })
    else if (template.errors > 0) gaps.push({ area: 'Avtalsmallar', text: `${name} uppfyller inte dagens krav. Publicera en ny version.`, where: 'Bolagsinställningar, Avtalsmallar' })
  }
  for (const offer of extra.outdatedOffers) {
    const name = offer.offer_name?.trim() || 'Avtal utan namn'
    const problem = withdrawalProblemMessage(offer.withdrawal_problem)
    // Two offers may share a name, and each reason must be shown.
    if (problem) republish.set(`${name}:${offer.withdrawal_problem}`, `${name}: ${problem}`)
    else if (!republish.has(name)) republish.set(name, `${name}: villkoren har ändrats sedan avtalet publicerades. Avtalet måste publiceras om.`)
  }
  for (const text of republish.values()) gaps.push({ area: 'Publicerade avtal', text, where: 'Avtal' })
  return gaps
}

// Phone and e-mail have their own rows.
const OWN_ROWS = new Set(['customer_service_phone', 'customer_service_email'])

async function invoiceGaps(companyId: string): Promise<Array<{ label: string; where: string }> | null> {
  try {
    const { company, energyMix, salesYears } = await loadCompanyInvoiceInformation(companyId)
    return companyInvoiceInformationGaps({ company, energyMix, salesYears, invoiceDate: stockholmToday() })
      .filter((gap) => gap.blocking && !OWN_ROWS.has(gap.key)).map(({ label, where }) => ({ label, where }))
  } catch {
    return null
  }
}

const BATCH = 5

/** What every active or onboarding company lacks before it can be run. For platform administrators only. */
export async function listCompanyOperationsGaps(): Promise<CompanyOperationsGaps[]> {
  // The function is newer than the generated database types.
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string) => PromiseLike<{ data: Facts[] | null; error: unknown }>
  const [{ data, error }, offers] = await Promise.all([rpc('gridex_company_operations_facts_v1'), listPublishedOfferLegalStatus(null)])
  if (error) throw error
  const companies = data ?? []
  const result: CompanyOperationsGaps[] = []
  for (let index = 0; index < companies.length; index += BATCH) {
    result.push(...await Promise.all(companies.slice(index, index + BATCH).map(async (facts) => {
      const [invoice, numbers, templateErrors] = await Promise.all([
        invoiceGaps(facts.company_id),
        readInvoiceNumberSeries(facts.company_id).catch(() => null),
        Promise.all(facts.templates.map(async ({ product_key, customer_kind, version_id }) => ({
          product_key, customer_kind, errors: await publishedTemplateErrorCount(facts.company_id, version_id) }))),
      ])
      const outdatedOffers = offers.filter((offer) => offer.company_id === facts.company_id && (offer.outdated_modules.length > 0 || Boolean(offer.withdrawal_problem)))
      return { companyId: facts.company_id, companyName: facts.company_name?.trim() || 'Bolag utan namn', gaps: companyOperationsGaps(facts, { invoice, numbers, templateErrors, outdatedOffers }) }
    })))
  }
  return result
}
