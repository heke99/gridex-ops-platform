/**
 * The three company settings the contract templates print (20261224741000):
 * the withdrawal information web address (bolag.angerratt_webb), the district
 * court for disputes with business customers (bolag.tingsratt) and the payment
 * method (avtal.betalningssatt). The payment method text is derived from the
 * company's list of payment methods (20261224940000,
 * /admin/company-settings/betalsatt) and is not edited here. The checks are the column constraints'
 * conditions, so the editor can explain a refusal in Swedish before the
 * database is asked; the writer (gridex_update_company_contract_document_settings_v1)
 * checks again.
 *
 * Pure module: usable on the server, in client components and in tests.
 */
import { CONTRACT_DOCUMENT_FIELDS, contractFieldAppliesTo } from '@/lib/contract-documents/fields'
import {
  CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS,
  CONTRACT_DOCUMENT_CUSTOMER_KINDS,
  CONTRACT_DOCUMENT_PRODUCT_KEYS,
  CONTRACT_DOCUMENT_PRODUCT_LABELS,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from '@/lib/contract-documents/registry'

export const CONTRACT_DOCUMENT_COMPANY_SETTING_KEYS = ['withdrawalInfoUrl', 'districtCourt', 'paymentMethod'] as const
export type ContractDocumentCompanySettingKey = (typeof CONTRACT_DOCUMENT_COMPANY_SETTING_KEYS)[number]
export type ContractDocumentCompanySettings = Record<ContractDocumentCompanySettingKey, string | null>

export type ContractDocumentCompanySettingDefinition = {
  key: ContractDocumentCompanySettingKey
  /** The companies column. */
  column: 'contract_withdrawal_info_url' | 'contract_district_court' | 'contract_payment_method'
  /** The template field that prints the setting. */
  field: 'bolag.angerratt_webb' | 'bolag.tingsratt' | 'avtal.betalningssatt'
  label: string
  hint: string
  example: string
  maxLength: number
  inputType: 'url' | 'text'
  invalidMessage: string
  /** Derived from another company setting: shown here, changed on that page. */
  derivedFrom?: { href: string; linkLabel: string }
}

export const CONTRACT_DOCUMENT_COMPANY_SETTINGS: readonly ContractDocumentCompanySettingDefinition[] = Object.freeze([
  {
    key: 'withdrawalInfoUrl',
    column: 'contract_withdrawal_info_url',
    field: 'bolag.angerratt_webb',
    label: 'Webbadress till information om ångerrätt',
    hint: 'Sidan på bolagets webbplats där kunden läser om ångerrätten. Adressen börjar med https://.',
    example: 'https://www.bolaget.se/angerratt',
    maxLength: 500,
    inputType: 'url',
    invalidMessage:
      'Webbadressen måste vara en fullständig adress som börjar med https://, till exempel https://www.bolaget.se/angerratt (12–500 tecken, utan mellanslag).',
  },
  {
    key: 'districtCourt',
    column: 'contract_district_court',
    field: 'bolag.tingsratt',
    label: 'Tingsrätt vid tvist med företagskunder',
    hint: 'Domstolen som är första instans vid tvist med en företagskund. Skriv hela namnet.',
    example: 'Linköpings tingsrätt',
    maxLength: 120,
    inputType: 'text',
    invalidMessage: 'Skriv tingsrättens hela namn, till exempel Linköpings tingsrätt (12–120 tecken, slutar med ”tingsrätt”).',
  },
  {
    key: 'paymentMethod',
    column: 'contract_payment_method',
    field: 'avtal.betalningssatt',
    label: 'Betalningssätt',
    hint: 'Skrivs automatiskt från betalsätten som bolaget erbjuder.',
    example: 'Faktura via bankgiro med OCR-nummer eller autogiro (efter kundens medgivande)',
    maxLength: 120,
    inputType: 'text',
    invalidMessage: 'Betalningssättet ändras under Betalsätt i bolagsinställningarna.',
    derivedFrom: { href: '/admin/company-settings/betalsatt', linkLabel: 'Ändra bolagets betalsätt' },
  },
])

/** The settings the owner writes in the contract settings form. */
export const EDITABLE_CONTRACT_DOCUMENT_COMPANY_SETTINGS = CONTRACT_DOCUMENT_COMPANY_SETTINGS.filter((setting) => !setting.derivedFrom)

export function contractDocumentCompanySetting(key: ContractDocumentCompanySettingKey): ContractDocumentCompanySettingDefinition {
  return CONTRACT_DOCUMENT_COMPANY_SETTINGS.find((setting) => setting.key === key)!
}

export const EMPTY_CONTRACT_DOCUMENT_COMPANY_SETTINGS: ContractDocumentCompanySettings = Object.freeze({
  withdrawalInfoUrl: null,
  districtCourt: null,
  paymentMethod: null,
})

/** Length in characters (code points), as char_length counts in PostgreSQL. */
const characters = (value: string) => [...value].length
const CONTROL = /\p{Cc}/u
const HTTPS_URL = /^https:\/\/[^\s\p{Cc}/?#]+\.[^\s\p{Cc}/?#.]+([/?#][^\s\p{Cc}]*)?$/u
const DISTRICT_COURT = /^\S.* tingsrätt$/u

/** The column constraint of the setting (the same conditions as 20261224741000). */
export function isValidContractDocumentCompanySetting(key: ContractDocumentCompanySettingKey, value: string): boolean {
  const length = characters(value)
  if (key === 'withdrawalInfoUrl') return length >= 12 && length <= 500 && HTTPS_URL.test(value)
  if (key === 'districtCourt') {
    return length >= 12 && length <= 120 && value === value.trim() && !CONTROL.test(value) && DISTRICT_COURT.test(value)
  }
  return length >= 2 && length <= 120 && value === value.trim() && !CONTROL.test(value)
}

export type ContractDocumentCompanySettingsValidation = {
  values: ContractDocumentCompanySettings
  /** Swedish message per refused setting. */
  errors: Partial<Record<ContractDocumentCompanySettingKey, string>>
}

/**
 * Trims each value; an empty value clears the setting (null). Every other
 * value must pass the setting's column constraint. A derived setting is ignored.
 */
export function validateContractDocumentCompanySettings(
  input: Partial<Record<ContractDocumentCompanySettingKey, unknown>> | null | undefined,
): ContractDocumentCompanySettingsValidation {
  const values: ContractDocumentCompanySettings = { ...EMPTY_CONTRACT_DOCUMENT_COMPANY_SETTINGS }
  const errors: ContractDocumentCompanySettingsValidation['errors'] = {}
  for (const setting of EDITABLE_CONTRACT_DOCUMENT_COMPANY_SETTINGS) {
    const raw = input?.[setting.key]
    if (raw !== undefined && raw !== null && typeof raw !== 'string') {
      errors[setting.key] = setting.invalidMessage
      continue
    }
    const value = typeof raw === 'string' ? raw.trim() : ''
    if (!value) continue
    if (!isValidContractDocumentCompanySetting(setting.key, value)) errors[setting.key] = setting.invalidMessage
    values[setting.key] = value
  }
  return { values, errors }
}

/** The products and customer kinds whose templates may contain the setting's field. */
export function contractDocumentCompanySettingApplicability(
  key: ContractDocumentCompanySettingKey,
): { productKey: ContractDocumentProductKey; customerKind: ContractDocumentCustomerKind }[] {
  const definition = CONTRACT_DOCUMENT_FIELDS[contractDocumentCompanySetting(key).field]
  return CONTRACT_DOCUMENT_PRODUCT_KEYS.flatMap((productKey) => CONTRACT_DOCUMENT_CUSTOMER_KINDS
    .filter((customerKind) => contractFieldAppliesTo(definition, productKey, customerKind))
    .map((customerKind) => ({ productKey, customerKind })))
}

/** "alla mallar", "alla mallar för företag" or a list of the templates, for the settings section. */
export function contractDocumentCompanySettingApplicabilityText(key: ContractDocumentCompanySettingKey): string {
  const targets = contractDocumentCompanySettingApplicability(key)
  if (targets.length === CONTRACT_DOCUMENT_PRODUCT_KEYS.length * CONTRACT_DOCUMENT_CUSTOMER_KINDS.length) return 'alla mallar'
  for (const kind of CONTRACT_DOCUMENT_CUSTOMER_KINDS) {
    if (targets.length === CONTRACT_DOCUMENT_PRODUCT_KEYS.length && targets.every((target) => target.customerKind === kind)) {
      return `alla mallar för ${CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS[kind].toLowerCase()}`
    }
  }
  if (!targets.length) return 'inga mallar'
  return targets
    .map((target) => `${CONTRACT_DOCUMENT_PRODUCT_LABELS[target.productKey]} (${CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS[target.customerKind].toLowerCase()})`)
    .join(', ')
}
