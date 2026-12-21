/**
 * Fixed registries for company contract templates (avtalsmallar): products,
 * customer kinds, checkboxes, conditions and signature blocks.
 *
 * Pure module: no server imports, usable in the editor, the signing page and
 * the server. The database (20261222730000, portfoljpris added by 20261222780000)
 * holds the same product keys and customer kinds as CHECK constraints; keep them in step.
 */

export const CONTRACT_DOCUMENT_PRODUCT_KEYS = [
  'kvartspris',
  'rorligt_manadspris',
  'mixpris_fast',
  'mixpris_forvaltat',
  'fastpris',
  'timpris',
  'portfoljpris',
] as const
export type ContractDocumentProductKey = (typeof CONTRACT_DOCUMENT_PRODUCT_KEYS)[number]

export const CONTRACT_DOCUMENT_PRODUCT_LABELS: Readonly<Record<ContractDocumentProductKey, string>> = Object.freeze({
  kvartspris: 'Kvartspris',
  rorligt_manadspris: 'Rörligt månadspris',
  mixpris_fast: 'Mixpris Fast',
  mixpris_forvaltat: 'Mixpris Förvaltat',
  fastpris: 'Fastpris',
  timpris: 'Timpris',
  // 100 % portfolio (förvaltat) price; the offer catalogue and portal call it Portföljpris.
  portfoljpris: 'Portföljpris',
})

export const CONTRACT_DOCUMENT_CUSTOMER_KINDS = ['private', 'business'] as const
export type ContractDocumentCustomerKind = (typeof CONTRACT_DOCUMENT_CUSTOMER_KINDS)[number]

export const CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS: Readonly<Record<ContractDocumentCustomerKind, string>> = Object.freeze({
  private: 'Privatperson',
  business: 'Företag',
})

export function isContractDocumentProductKey(value: unknown): value is ContractDocumentProductKey {
  return typeof value === 'string' && (CONTRACT_DOCUMENT_PRODUCT_KEYS as readonly string[]).includes(value)
}

export function isContractDocumentCustomerKind(value: unknown): value is ContractDocumentCustomerKind {
  return typeof value === 'string' && (CONTRACT_DOCUMENT_CUSTOMER_KINDS as readonly string[]).includes(value)
}

// ---------------------------------------------------------------------------
// Conditions: {{#om key}} … {{/om}}
// ---------------------------------------------------------------------------

export const CONTRACT_DOCUMENT_CONDITION_KEYS = [
  'tidsbestamt',
  'tillsvidare',
  'loper_vidare',
  'upphor_vid_slutdatum',
  'kampanj',
  'angerratt',
  'enskild_firma',
  'faktura_avvikande',
  'foretag',
  'privat',
  'bolag_telefon',
  'bolag_utan_telefon',
  'kund_telefon',
  'foretradare_personnummer',
  'arsforbrukning',
] as const
export type ContractDocumentConditionKey = (typeof CONTRACT_DOCUMENT_CONDITION_KEYS)[number]

/** How each condition is decided. The renderer derives every condition from the values; callers never set them. */
export const CONTRACT_DOCUMENT_CONDITIONS: Readonly<Record<ContractDocumentConditionKey, string>> = Object.freeze({
  tidsbestamt: 'Avtalet är tidsbestämt, eller ett avtal med fast pris som har en bindningstid: avtal.bindning_manader har ett värde.',
  tillsvidare: 'Avtalet gäller tills vidare: avtal.bindning_manader saknar värde.',
  loper_vidare: 'Avtalet har inget slutdatum: det gäller tills vidare, med eller utan bindningstid, och fortsätter efter en bindningstid.',
  upphor_vid_slutdatum: 'Avtalet upphör på avtal.slutdatum och förlängs inte automatiskt.',
  kampanj: 'Avtalet har en kampanj eller rabatt: pris.kampanj har ett värde.',
  angerratt: 'Kunden har ångerrätt: en privatperson, eller ett företag som är en enskild firma (enskild näringsidkare).',
  enskild_firma: 'Kunden är ett företag vars organisationsnummer är ägarens personnummer (enskild firma).',
  faktura_avvikande: 'Fakturaadressen skiljer sig från kundens adress: kund.fakturaadress har ett värde.',
  foretag: 'Mallen gäller företagskunder.',
  privat: 'Mallen gäller privatpersoner.',
  bolag_telefon: 'Bolaget har ett telefonnummer: bolag.telefon har ett värde.',
  bolag_utan_telefon: 'Bolaget har inget telefonnummer: bolag.telefon saknar värde.',
  kund_telefon: 'Kunden har ett telefonnummer: kund.telefon har ett värde.',
  foretradare_personnummer: 'Företrädarens personnummer är angivet: kund.foretradare_personnummer har ett värde.',
  arsforbrukning: 'Beräknad årsförbrukning är angiven: anlaggning.arsforbrukning har ett värde.',
})

export function isContractDocumentConditionKey(value: unknown): value is ContractDocumentConditionKey {
  return typeof value === 'string' && (CONTRACT_DOCUMENT_CONDITION_KEYS as readonly string[]).includes(value)
}

// ---------------------------------------------------------------------------
// Checkboxes: [ ] key: text
// ---------------------------------------------------------------------------

/**
 * The existing evidence each checkbox maps to on signing (plan 2.4 step 5):
 * - poa_information / poa_switch: the fullmakt purposes (information, byte);
 * - dynamic_price_consent: customer_legal_records (quarter-hour and hourly price);
 * - early_start_request: signing_early_start_choice_v1;
 * - terms_acceptance / product_confirmation: the acceptance evidence.
 */
export type ContractDocumentCheckboxEvidence =
  | 'poa_information'
  | 'poa_switch'
  | 'dynamic_price_consent'
  | 'early_start_request'
  | 'terms_acceptance'
  | 'product_confirmation'

export type ContractDocumentCheckboxDefinition = {
  key: string
  label: string
  evidence: ContractDocumentCheckboxEvidence
  /** The customer must tick it to sign. */
  required: boolean
  /** Only for these products; absent means every product. */
  products?: readonly ContractDocumentProductKey[]
  /** The checkbox may only appear inside this condition. */
  condition?: ContractDocumentConditionKey
}

const checkbox = (definition: ContractDocumentCheckboxDefinition) => Object.freeze(definition)

export const CONTRACT_DOCUMENT_CHECKBOXES = Object.freeze({
  'fullmakt.information': checkbox({
    key: 'fullmakt.information', label: 'Informationsfullmakt', evidence: 'poa_information', required: false,
  }),
  'fullmakt.byte': checkbox({
    key: 'fullmakt.byte', label: 'Fullmakt för uppsägning och leverantörsbyte', evidence: 'poa_switch', required: false,
  }),
  'samtycke.kvartspris': checkbox({
    key: 'samtycke.kvartspris', label: 'Särskilt samtycke till dynamiskt elpris (kvartspris)',
    evidence: 'dynamic_price_consent', required: true, products: ['kvartspris'],
  }),
  'samtycke.timpris': checkbox({
    key: 'samtycke.timpris', label: 'Särskilt samtycke till dynamiskt elpris (timpris)',
    evidence: 'dynamic_price_consent', required: true, products: ['timpris'],
  }),
  'villkor.accept': checkbox({
    key: 'villkor.accept', label: 'Godkännande av avtalsvillkoren', evidence: 'terms_acceptance', required: true,
  }),
  'anger.tidig_start': checkbox({
    key: 'anger.tidig_start', label: 'Begäran om leverans under ångerfristen', evidence: 'early_start_request',
    required: false, condition: 'angerratt',
  }),
  'bekraftelse.fast_andel': checkbox({
    key: 'bekraftelse.fast_andel', label: 'Bekräftelse av avtalstid och fast prisandel', evidence: 'product_confirmation',
    required: true, products: ['mixpris_fast'],
  }),
  'bekraftelse.forvaltning': checkbox({
    key: 'bekraftelse.forvaltning', label: 'Bekräftelse av information om förvaltning', evidence: 'product_confirmation',
    required: true, products: ['mixpris_forvaltat', 'portfoljpris'],
  }),
  'bekraftelse.fast_pris': checkbox({
    key: 'bekraftelse.fast_pris', label: 'Bekräftelse av avtalstid, fast pris och förtida upphörande',
    evidence: 'product_confirmation', required: true, products: ['fastpris'],
  }),
} satisfies Record<string, ContractDocumentCheckboxDefinition>)

export type ContractDocumentCheckboxKey = keyof typeof CONTRACT_DOCUMENT_CHECKBOXES
export const CONTRACT_DOCUMENT_CHECKBOX_KEYS = Object.freeze(
  Object.keys(CONTRACT_DOCUMENT_CHECKBOXES) as ContractDocumentCheckboxKey[],
)

export function contractDocumentCheckbox(key: string): ContractDocumentCheckboxDefinition | null {
  return Object.prototype.hasOwnProperty.call(CONTRACT_DOCUMENT_CHECKBOXES, key)
    ? CONTRACT_DOCUMENT_CHECKBOXES[key as ContractDocumentCheckboxKey]
    : null
}

/** The dynamic-price consent a product needs, if any. Both map to `dynamic_price_consent`. */
export const CONTRACT_DOCUMENT_REQUIRED_CONSENT: Readonly<Partial<Record<ContractDocumentProductKey, ContractDocumentCheckboxKey>>> =
  Object.freeze({ kvartspris: 'samtycke.kvartspris', timpris: 'samtycke.timpris' })

// ---------------------------------------------------------------------------
// Signature blocks: [[underskrift:kund]] and [[underskrift:bolag]]
// ---------------------------------------------------------------------------

export const CONTRACT_DOCUMENT_SIGNATURE_ROLES = ['kund', 'bolag'] as const
export type ContractDocumentSignatureRole = (typeof CONTRACT_DOCUMENT_SIGNATURE_ROLES)[number]

export function isContractDocumentSignatureRole(value: unknown): value is ContractDocumentSignatureRole {
  return typeof value === 'string' && (CONTRACT_DOCUMENT_SIGNATURE_ROLES as readonly string[]).includes(value)
}
