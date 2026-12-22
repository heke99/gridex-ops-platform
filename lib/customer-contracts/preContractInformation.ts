// What a customer must see before ordering an electricity contract on a website or through a
// partner (N11), as structured data on the quote:
//   distansavtalslagen (2005:59) 2 kap. 2-4 §§ (information before the contract, the withdrawal
//   right and form, and the text on the button that binds the customer),
//   ellagen (1997:857) 9 kap. 18 § and EIFS 2024:2 (the agreement summary).
//
// The website or partner shows it and says so in the application (preContractInformationShown).
// The information is stored inside the quote, so what was shown can always be reproduced. Without
// that statement nothing is binding: the customer gets the ordinary signing link instead.
//
// Pure: the company's details and the price come from the caller. Nothing is invented; a missing
// company detail is listed in missing_company_details.
import { createHash } from 'node:crypto'
import {
  WITHDRAWAL_FORM_BODY,
  WITHDRAWAL_FORM_TITLE,
  WITHDRAWAL_INFORMATION_VERSION_LABEL,
  WITHDRAWAL_RIGHT_BODY,
  WITHDRAWAL_RIGHT_TITLE,
  renderWithdrawalInformationText,
} from '@/lib/customer-legal/withdrawalInformation'
import {
  AGREEMENT_SUMMARY_HEADING,
  FIXED_PRICE_INFORMATION_HEADING,
  buildAgreementSummary,
  type AgreementSummaryInput,
  type AgreementSummaryItem,
  type AgreementPriceType,
} from './agreementSummary'

export const PRE_CONTRACT_INFORMATION_VERSION = '2026-12-22'
/** The button that binds the customer, word for word; the signing page uses the same text. */
export const ORDER_BUTTON_TEXT = 'Teckna elavtal med betalningsskyldighet'

type TextBlock = { title: string; text: string }

export type PreContractInformation = {
  version: string
  /** Checksum of everything below; sent back as proof of which information was shown. */
  sha256: string
  language: 'sv'
  button_text: string
  company: {
    name: string | null
    organization_number: string | null
    address: string | null
    phone: string | null
    website: string | null
    email: string | null
  }
  missing_company_details: string[]
  /** True for a private customer: every price in the summary includes VAT. */
  prices_include_vat: boolean
  price_type: AgreementPriceType
  summary: {
    title: string
    items: AgreementSummaryItem[]
    /** Shown right before the button. */
    key_terms: AgreementSummaryItem[]
    rights: string[]
  }
  fixed_price_information: { title: string; lines: string[] } | null
  withdrawal: {
    /** 'consumer': the customer has the right. 'sole_trader_only': a business customer has it only as a sole trader. */
    applies_to: 'consumer' | 'sole_trader_only'
    version: string
    information: TextBlock
    form: TextBlock
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function checksum(information: Omit<PreContractInformation, 'sha256'>): string {
  return createHash('sha256').update(canonical(information)).digest('hex')
}

export function buildPreContractInformation(input: AgreementSummaryInput): PreContractInformation {
  const summary = buildAgreementSummary(input)
  const { company } = input
  const withdrawalCompany = { legalName: company.name ?? '', postalAddress: company.address, email: company.email }
  const information: Omit<PreContractInformation, 'sha256'> = {
    version: PRE_CONTRACT_INFORMATION_VERSION,
    language: 'sv',
    button_text: ORDER_BUTTON_TEXT,
    company: {
      name: company.name, organization_number: company.organizationNumber, address: company.address,
      phone: company.phone, website: company.website, email: company.email,
    },
    missing_company_details: ([
      ['name', company.name], ['organization_number', company.organizationNumber], ['address', company.address],
      ['phone', company.phone], ['website', company.website], ['email', company.email],
    ] as const).filter(([, value]) => !value?.trim()).map(([key]) => key),
    prices_include_vat: input.customerKind === 'private',
    price_type: summary.priceType,
    summary: { title: AGREEMENT_SUMMARY_HEADING, items: summary.items, key_terms: summary.keyTerms, rights: summary.rights },
    fixed_price_information: summary.fixedPriceInformation
      ? { title: FIXED_PRICE_INFORMATION_HEADING, lines: summary.fixedPriceInformation }
      : null,
    withdrawal: {
      applies_to: input.customerKind === 'private' ? 'consumer' : 'sole_trader_only',
      version: WITHDRAWAL_INFORMATION_VERSION_LABEL,
      information: { title: WITHDRAWAL_RIGHT_TITLE, text: renderWithdrawalInformationText(WITHDRAWAL_RIGHT_BODY, withdrawalCompany) },
      form: { title: WITHDRAWAL_FORM_TITLE, text: renderWithdrawalInformationText(WITHDRAWAL_FORM_BODY, withdrawalCompany) },
    },
  }
  // As JSON stores it, so the checksum is the same when the quote is read back.
  const stored = JSON.parse(JSON.stringify(information)) as Omit<PreContractInformation, 'sha256'>
  return { ...stored, sha256: checksum(stored) }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/** The information stored in a quote; null when the quote has none or it was changed afterwards. */
export function readPreContractInformation(value: unknown): PreContractInformation | null {
  const { sha256, ...rest } = record(value) ?? {}
  if (typeof sha256 !== 'string' || rest.version === undefined) return null
  return checksum(rest as Omit<PreContractInformation, 'sha256'>) === sha256 ? value as PreContractInformation : null
}

/** The website's own clock may be a little ahead of Ops. */
const CLOCK_TOLERANCE_MS = 5 * 60_000

export type PreContractInformationReceipt = { version: string; sha256: string; button_text: string; shown_at: string }

export type PreContractInformationCheck =
  | { shown: true; receipt: PreContractInformationReceipt }
  | { shown: false; reason: 'not_available' | 'not_stated' | 'other_information' | 'other_button' | 'invalid_time' }

/**
 * Whether the website or partner states that the customer saw exactly the information of the
 * accepted quote, on the button with the required text, before the acceptance.
 */
export function checkPreContractInformationShown(input: {
  /** pre_contract_information in the quote. */
  information: unknown
  /** pre_contract_information in the application or in the partner's agreement. */
  statement: unknown
  acceptedAt: string
}): PreContractInformationCheck {
  const statement = record(input.statement)
  if (statement?.shown !== true) return { shown: false, reason: 'not_stated' }
  const information = readPreContractInformation(input.information)
  if (!information) return { shown: false, reason: 'not_available' }
  if (statement.sha256 !== information.sha256) return { shown: false, reason: 'other_information' }
  if (typeof statement.button_text !== 'string' || statement.button_text.trim() !== information.button_text) {
    return { shown: false, reason: 'other_button' }
  }
  const shownAt = typeof statement.shown_at === 'string' ? Date.parse(statement.shown_at) : NaN
  if (!Number.isFinite(shownAt) || shownAt > Date.parse(input.acceptedAt) + CLOCK_TOLERANCE_MS) return { shown: false, reason: 'invalid_time' }
  return {
    shown: true,
    receipt: { version: information.version, sha256: information.sha256, button_text: information.button_text, shown_at: new Date(shownAt).toISOString() },
  }
}
