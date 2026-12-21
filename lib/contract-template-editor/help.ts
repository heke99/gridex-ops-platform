/**
 * Help texts for the template editor, built from the one field, condition and
 * checkbox registry (lib/contract-documents), so the help can never list a
 * field the validation does not know. Pure module.
 */
import {
  CONTRACT_DOCUMENT_FIELD_KEYS,
  contractDocumentField,
  contractFieldAppliesTo,
  contractFieldRequiredIn,
  type ContractFieldType,
} from '@/lib/contract-documents/fields'
import {
  CONTRACT_DOCUMENT_CHECKBOX_KEYS,
  CONTRACT_DOCUMENT_CONDITION_KEYS,
  CONTRACT_DOCUMENT_CONDITIONS,
  CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS,
  CONTRACT_DOCUMENT_CUSTOMER_KINDS,
  CONTRACT_DOCUMENT_PRODUCT_KEYS,
  CONTRACT_DOCUMENT_PRODUCT_LABELS,
  CONTRACT_DOCUMENT_REQUIRED_CONSENT,
  CONTRACT_DOCUMENT_CHECKBOXES,
  type ContractDocumentCheckboxEvidence,
  type ContractDocumentConditionKey,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from '@/lib/contract-documents/registry'

export const CONTRACT_FIELD_TYPE_LABELS: Readonly<Record<ContractFieldType, string>> = Object.freeze({
  text: 'Text',
  money_sek: 'Belopp i kronor',
  ore_per_kwh: 'Öre per kWh',
  percent: 'Procent',
  date: 'Datum',
  months: 'Antal månader',
  days: 'Antal dagar',
  notice: 'Uppsägningstid med enhet (kalenderdagar eller månader)',
  kwh: 'kWh',
  identity: 'Person- eller organisationsnummer',
})

export const CONTRACT_CHECKBOX_EVIDENCE_LABELS: Readonly<Record<ContractDocumentCheckboxEvidence, string>> = Object.freeze({
  poa_information: 'Fullmaktens informationsdel',
  poa_switch: 'Fullmaktens bytesdel',
  dynamic_price_consent: 'Samtycke till dynamiskt elpris',
  early_start_request: 'Begäran om tidig leveransstart',
  terms_acceptance: 'Godkännande av villkoren',
  product_confirmation: 'Bekräftelse av produktvillkor',
})

/** "Alla produkter" or "Kvartspris, Timpris". */
function productsText(products: readonly ContractDocumentProductKey[] | undefined): string {
  if (!products || products.length === CONTRACT_DOCUMENT_PRODUCT_KEYS.length) return 'Alla produkter'
  return products.map((key) => CONTRACT_DOCUMENT_PRODUCT_LABELS[key]).join(', ')
}

function kindsText(kinds: readonly ContractDocumentCustomerKind[] | undefined): string {
  if (!kinds || kinds.length === CONTRACT_DOCUMENT_CUSTOMER_KINDS.length) return 'Privatperson och företag'
  return kinds.map((key) => CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS[key]).join(', ')
}

export type ContractTemplateFieldHelp = {
  key: string
  token: string
  label: string
  type: string
  products: string
  kinds: string
  /** Applies to the template being edited. */
  applies: boolean
  /** "Krävs i mallen" or "Valfritt" (each with the fallback text, if any), "Beräknas", "Fylls i vid signering". */
  usage: string
  required: boolean
  /** The condition an optional field must stand inside. */
  condition: ContractDocumentConditionKey | null
  vatNote: string | null
}

export function contractTemplateFieldHelp(
  productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind,
): ContractTemplateFieldHelp[] {
  return CONTRACT_DOCUMENT_FIELD_KEYS.map((key) => {
    const definition = contractDocumentField(key)!
    const required = contractFieldRequiredIn(definition, productKey, customerKind)
    const usage = definition.signing ? 'Fylls i vid signering'
      : definition.derived ? 'Beräknas'
        : required ? definition.fallback ? `Krävs i mallen; utan värde skrivs "${definition.fallback}"` : 'Krävs i mallen'
          : definition.condition ? 'Valfritt, bara inom sitt villkor'
            : definition.fallback ? `Valfritt; utan värde skrivs "${definition.fallback}"`
              : 'Valfritt'
    return {
      key,
      token: `{{${key}}}`,
      label: definition.label,
      type: CONTRACT_FIELD_TYPE_LABELS[definition.type],
      products: productsText(definition.products),
      kinds: kindsText(definition.kinds),
      applies: contractFieldAppliesTo(definition, productKey, customerKind),
      usage,
      required,
      condition: definition.condition ?? null,
      vatNote: definition.vat ? 'Anges utan moms; visas med moms i privatmallar.' : null,
    }
  })
}

export type ContractTemplateConditionHelp = { key: ContractDocumentConditionKey; token: string; description: string }

export function contractTemplateConditionHelp(): ContractTemplateConditionHelp[] {
  return CONTRACT_DOCUMENT_CONDITION_KEYS.map((key) => ({ key, token: `{{#om ${key}}} … {{/om}}`, description: CONTRACT_DOCUMENT_CONDITIONS[key] }))
}

export type ContractTemplateCheckboxHelp = {
  key: string
  token: string
  label: string
  products: string
  applies: boolean
  /** Must the template contain it, for this product and kind. */
  requiredInTemplate: boolean
  /** Must the customer tick it to sign. */
  requiredToSign: boolean
  condition: ContractDocumentConditionKey | null
  evidence: string
}

export function contractTemplateCheckboxHelp(
  productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind,
): ContractTemplateCheckboxHelp[] {
  const requiredInTemplate = new Set<string>(['villkor.accept', 'anger.tidig_start'])
  const consent = CONTRACT_DOCUMENT_REQUIRED_CONSENT[productKey]
  if (consent) requiredInTemplate.add(consent)
  if (customerKind === 'business') {
    requiredInTemplate.add('fullmakt.information')
    requiredInTemplate.add('fullmakt.byte')
  }
  return CONTRACT_DOCUMENT_CHECKBOX_KEYS.map((key) => {
    const definition = CONTRACT_DOCUMENT_CHECKBOXES[key]
    const products: readonly ContractDocumentProductKey[] | undefined = definition.products
    return {
      key,
      token: `[ ] ${key}: …`,
      label: definition.label,
      products: productsText(products),
      applies: !products || products.includes(productKey),
      requiredInTemplate: requiredInTemplate.has(key),
      requiredToSign: definition.required,
      condition: definition.condition ?? null,
      evidence: CONTRACT_CHECKBOX_EVIDENCE_LABELS[definition.evidence],
    }
  })
}
