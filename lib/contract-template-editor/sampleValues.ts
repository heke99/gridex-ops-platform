/**
 * Built-in sample values for previewing a company contract template in the
 * admin editor (avtalsmallar step B). Every value is invented: "Exempel"
 * names, the reserved `.example` mail domain, personnummer that are
 * Skatteverket's own test and example numbers, organisationsnummer of an
 * obviously fictitious pattern and a fictitious anläggnings-ID with a valid
 * GSRN check digit. No customer, company or contract data is read.
 *
 * The preview toggles (customer type, campaign, time-limited term, phone) are
 * resolved against the template: a campaign or a term is only shown when the
 * template has the section for it, because the renderer refuses agreed terms
 * that the document could not show (render.ts). Fastpris is always
 * time-limited.
 *
 * Pure module: usable on the server and in tests.
 */
import { paymentMethodsContractText } from '@/lib/billing/paymentMethods/catalog'
import { lastDayAfterMonths, addCalendarMonths, poaValidityPeriodText } from '@/lib/customers/poaValidity'
import { CONTRACT_DOCUMENT_FIELDS, contractFieldAppliesTo, type ContractDocumentValues } from '@/lib/contract-documents/fields'
import type { ContractSigningEvidence } from '@/lib/contract-documents/state'
import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from '@/lib/contract-documents/registry'

export const CONTRACT_TEMPLATE_SAMPLE_CUSTOMERS = ['private', 'sole_trader', 'company'] as const
export type ContractTemplateSampleCustomer = (typeof CONTRACT_TEMPLATE_SAMPLE_CUSTOMERS)[number]

export const CONTRACT_TEMPLATE_SAMPLE_CUSTOMER_LABELS: Readonly<Record<ContractTemplateSampleCustomer, string>> = Object.freeze({
  private: 'Privatperson',
  sole_trader: 'Enskild firma',
  company: 'Aktiebolag',
})

export type ContractTemplateSampleToggles = {
  customer: ContractTemplateSampleCustomer
  campaign: boolean
  timeLimited: boolean
  /** The time-limited contract ends on its last day instead of running on (templates with {{#om upphor_vid_slutdatum}}). */
  endsAtTerm: boolean
  /** The customer has given a phone number. The company's own number is mandatory and always shown. */
  phone: boolean
}

/** The customer types a template of this kind can be previewed for. */
export function contractTemplateSampleCustomers(customerKind: ContractDocumentCustomerKind): readonly ContractTemplateSampleCustomer[] {
  return customerKind === 'private' ? ['private'] : ['company', 'sole_trader']
}

export function defaultContractTemplateSampleToggles(
  productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind,
): ContractTemplateSampleToggles {
  return {
    customer: customerKind === 'private' ? 'private' : 'company',
    campaign: false,
    timeLimited: productKey === 'fastpris',
    endsAtTerm: false,
    phone: true,
  }
}

export type ResolvedContractTemplateSampleToggles = {
  toggles: ContractTemplateSampleToggles
  /** Swedish notes on toggles the template cannot show, for the editor. */
  notes: string[]
}

/**
 * The toggles that will actually be used: a customer type that fits the
 * template kind, a campaign or term only when the template has its section,
 * and always a term for fastpris.
 */
export function resolveContractTemplateSampleToggles(input: {
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  conditionKeys: readonly string[]
  requested?: Partial<ContractTemplateSampleToggles> | null
}): ResolvedContractTemplateSampleToggles {
  const defaults = defaultContractTemplateSampleToggles(input.productKey, input.customerKind)
  const requested = input.requested ?? {}
  const conditions = new Set(input.conditionKeys)
  const notes: string[] = []

  const allowedCustomers = contractTemplateSampleCustomers(input.customerKind)
  const customer = requested.customer && allowedCustomers.includes(requested.customer) ? requested.customer : defaults.customer

  let campaign = requested.campaign === true
  if (campaign && !conditions.has('kampanj')) {
    campaign = false
    notes.push('Mallen har inget {{#om kampanj}}-avsnitt, så kampanjen kan inte visas.')
  }

  let timeLimited = requested.timeLimited ?? defaults.timeLimited
  if (input.productKey === 'fastpris') {
    if (!timeLimited) notes.push('Fastpris har alltid en bindningstid och visas med den.')
    timeLimited = true
  }
  if (timeLimited && !conditions.has('tidsbestamt')) {
    timeLimited = false
    notes.push('Mallen har inget {{#om tidsbestamt}}-avsnitt, så avtalet visas som tills vidare.')
  }

  const describesEnd = conditions.has('upphor_vid_slutdatum')
  if (requested.endsAtTerm && timeLimited && !describesEnd) {
    notes.push('Mallen har inget {{#om upphor_vid_slutdatum}}-avsnitt, så avtalets upphörande kan inte visas.')
  }
  const endsAtTerm = requested.endsAtTerm === true && timeLimited && describesEnd

  const phone = typeof requested.phone === 'boolean' ? requested.phone : defaults.phone
  return { toggles: { customer, campaign, timeLimited, endsAtTerm, phone }, notes }
}

/** Reads toggles from query parameters or form fields; anything else falls back to the defaults. */
export function parseContractTemplateSampleToggles(
  read: (name: string) => string | null | undefined,
): Partial<ContractTemplateSampleToggles> {
  const flag = (name: string): boolean | undefined => {
    const value = read(name)
    if (value === '1' || value === 'true' || value === 'ja') return true
    if (value === '0' || value === 'false' || value === 'nej') return false
    return undefined
  }
  const customer = read('kund')
  const result: Partial<ContractTemplateSampleToggles> = {}
  if (customer && (CONTRACT_TEMPLATE_SAMPLE_CUSTOMERS as readonly string[]).includes(customer)) {
    result.customer = customer as ContractTemplateSampleCustomer
  }
  const campaign = flag('kampanj')
  const timeLimited = flag('tidsbestamt')
  const endsAtTerm = flag('upphor')
  const phone = flag('telefon')
  if (campaign !== undefined) result.campaign = campaign
  if (timeLimited !== undefined) result.timeLimited = timeLimited
  if (endsAtTerm !== undefined) result.endsAtTerm = endsAtTerm
  if (phone !== undefined) result.phone = phone
  return result
}

/** The same toggles as query parameters (for the PDF preview links). */
export function contractTemplateSampleToggleParams(toggles: ContractTemplateSampleToggles): Record<string, string> {
  return {
    kund: toggles.customer,
    kampanj: toggles.campaign ? '1' : '0',
    tidsbestamt: toggles.timeLimited ? '1' : '0',
    upphor: toggles.endsAtTerm ? '1' : '0',
    telefon: toggles.phone ? '1' : '0',
  }
}

/** Skatteverket's test personnummer, used for the private customer and the sole trader's owner. */
export const SAMPLE_CUSTOMER_PERSONAL_NUMBER = '19121212-1212'
/** Skatteverket's example personnummer, used for the business customer's representative. */
export const SAMPLE_REPRESENTATIVE_PERSONAL_NUMBER = '19640823-3234'
/** Fictitious anläggnings-ID: 18 digits, prefix 735999, valid GSRN check digit. */
export const SAMPLE_FACILITY_ID = '735999000000123453'
/** Fictitious organisationsnummer (valid check digits, an obviously invented pattern). */
export const SAMPLE_COMPANY_ORGANIZATION_NUMBER = '555555-5555'
export const SAMPLE_CUSTOMER_ORGANIZATION_NUMBER = '555555-5563'
/** Printed in the PDF footer, so every page says it is a preview. */
export const SAMPLE_CONTRACT_NUMBER = 'FÖRHANDSVISNING'

const SAMPLE_PRIVATE_NAME = 'Exempel Kund'
const SAMPLE_SOLE_TRADER_NAME = 'Exempel Kunds Firma'
const SAMPLE_COMPANY_CUSTOMER_NAME = 'Exempel Kund AB'
const SAMPLE_REPRESENTATIVE_NAME = 'Exempel Företrädare'

/**
 * Sample values for one product, kind and set of resolved toggles. `today` is
 * the Stockholm calendar date of the preview (YYYY-MM-DD); delivery starts on
 * the first day of the month after next, a term runs 24 months from it.
 */
export function buildContractTemplateSampleValues(input: {
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  toggles: ContractTemplateSampleToggles
  today: string
}): ContractDocumentValues {
  const { productKey, customerKind, toggles, today } = input
  const business = customerKind === 'business'
  const firstOfMonth = `${today.slice(0, 7)}-01`
  const deliveryStart = addCalendarMonths(firstOfMonth, 2)
  const termMonths = 24
  const phone = toggles.phone
  const customerName = !business ? SAMPLE_PRIVATE_NAME
    : toggles.customer === 'sole_trader' ? SAMPLE_SOLE_TRADER_NAME : SAMPLE_COMPANY_CUSTOMER_NAME
  const customerOrganizationNumber = toggles.customer === 'sole_trader' ? SAMPLE_CUSTOMER_PERSONAL_NUMBER : SAMPLE_CUSTOMER_ORGANIZATION_NUMBER
  const applies = (key: string) => {
    const definition = CONTRACT_DOCUMENT_FIELDS[key]
    return Boolean(definition) && contractFieldAppliesTo(definition, productKey, customerKind)
  }

  return {
    vatRatePercent: 25,
    bolag: {
      namn: 'Exempel Elhandel AB',
      kortnamn: 'Exempel Elhandel',
      orgnr: SAMPLE_COMPANY_ORGANIZATION_NUMBER,
      adress: 'Exempelgatan 1',
      postnummer_ort: '123 45 Exempelstad',
      epost: 'kundservice@exempel-elhandel.example',
      webb: 'www.exempel-elhandel.example',
      telefon: '010-000 00 00',
      angerratt_webb: 'www.exempel-elhandel.example/angerratt',
      tingsratt: 'Exempelstads tingsrätt',
    },
    kund: business
      ? {
          namn: customerName,
          orgnr: customerOrganizationNumber,
          adress: 'Exempelvägen 2',
          postnummer_ort: '123 45 Exempelstad',
          telefon: phone ? '070-000 00 00' : null,
          epost: 'exempel.kund@exempel.example',
          fakturaadress: 'Box 1, 123 46 Exempelstad',
          foretradare: SAMPLE_REPRESENTATIVE_NAME,
          foretradare_personnummer: SAMPLE_REPRESENTATIVE_PERSONAL_NUMBER,
        }
      : {
          namn: customerName,
          personnummer: SAMPLE_CUSTOMER_PERSONAL_NUMBER,
          adress: 'Exempelvägen 2',
          postnummer_ort: '123 45 Exempelstad',
          telefon: phone ? '070-000 00 00' : null,
          epost: 'exempel.kund@exempel.example',
          fakturaadress: 'Box 1, 123 46 Exempelstad',
        },
    anlaggning: {
      adress: 'Exempelvägen 2, 123 45 Exempelstad',
      id: SAMPLE_FACILITY_ID,
      omrades_id: 'EXE',
      elomrade: 'SE3',
      arsforbrukning: 15000,
    },
    avtal: {
      nummer: SAMPLE_CONTRACT_NUMBER,
      avtalsdatum: today,
      leveransstart: deliveryStart,
      bindning_manader: toggles.timeLimited ? termMonths : null,
      slutdatum: toggles.timeLimited ? lastDayAfterMonths(deliveryStart, termMonths) : null,
      upphor_vid_slut: toggles.timeLimited ? toggles.endsAtTerm : null,
      uppsagningstid: { unit: 'days', days: 30 },
      betalningsvillkor: 30,
      betalningssatt: paymentMethodsContractText(['bankgiro_ocr', 'direct_debit', 'e_invoice_bank']),
    },
    pris: {
      // Each price is given only for the products its field applies to (the registry decides),
      // so a product added to the registry gets the right sample prices without a change here.
      paslag: applies('pris.paslag') ? '4.90' : null,
      manadsavgift: '39',
      fast_elpris: applies('pris.fast_elpris') ? '89.90' : null,
      fast_andel: applies('pris.fast_andel') ? 50 : null,
      forvaltad_andel: applies('pris.forvaltad_andel') ? 70 : null,
      inkopsportfolj: applies('pris.inkopsportfolj') ? 'Exempelportföljen' : null,
      kampanj: toggles.campaign ? 'Ingen månadsavgift under kampanjperioden' : null,
      kampanjperiod: toggles.campaign ? 'De tre första månaderna från leveransstart' : null,
    },
    fullmakt: {
      giltighet: poaValidityPeriodText({ validFrom: today, validTo: lastDayAfterMonths(today, 12), byDefaultRule: true }),
    },
  }
}

/**
 * Example signing evidence for the "signerad (exempel)" PDF: BankID with the
 * test personnummer for a private customer; the business representative
 * signs by personal link without personnummer (owner decision 2, 2026-12-20).
 */
export function contractTemplateSampleSignature(input: {
  customerKind: ContractDocumentCustomerKind
  issuedAt: Date
}): ContractSigningEvidence {
  const signedAt = new Date(input.issuedAt.getTime() + 10 * 60 * 1000).toISOString()
  return input.customerKind === 'private'
    ? { signerName: SAMPLE_PRIVATE_NAME, signedAt, method: 'bankid', personalNumber: SAMPLE_CUSTOMER_PERSONAL_NUMBER, verificationNumber: 'EXEMPEL-0001' }
    : { signerName: SAMPLE_REPRESENTATIVE_NAME, signedAt, method: 'email_link', personalNumber: null, verificationNumber: 'EXEMPEL-0001' }
}
