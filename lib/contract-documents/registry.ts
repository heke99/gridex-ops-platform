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
  upphor_vid_slutdatum: 'Avtalet är tecknat till och med avtal.slutdatum och förlängs inte automatiskt. Avsnittet säger också vad som gäller om leveransen fortsätter.',
  kampanj: 'Avtalet har en kampanj eller rabatt: pris.kampanj har ett värde.',
  angerratt: 'Kunden har ångerrätt: en privatperson, eller ett företag som är en enskild firma (enskild näringsidkare).',
  enskild_firma: 'Kunden är ett företag vars organisationsnummer är ägarens personnummer (enskild firma).',
  faktura_avvikande: 'Fakturaadressen skiljer sig från kundens adress: kund.fakturaadress har ett värde.',
  foretag: 'Mallen gäller företagskunder.',
  privat: 'Mallen gäller privatpersoner.',
  kund_telefon: 'Kunden har ett telefonnummer: kund.telefon har ett värde.',
  foretradare_personnummer: 'Företrädarens personnummer är angivet: kund.foretradare_personnummer har ett värde.',
  arsforbrukning: 'Beräknad årsförbrukning är angiven: anlaggning.arsforbrukning har ett värde.',
})

export function isContractDocumentConditionKey(value: unknown): value is ContractDocumentConditionKey {
  return typeof value === 'string' && (CONTRACT_DOCUMENT_CONDITION_KEYS as readonly string[]).includes(value)
}

/**
 * Conditions that older company templates may still contain. The company's phone number is
 * mandatory in the contract (ellagen 9 kap. 17 § 1, elmarknadslagen 12 kap. 14 § 1), so there is
 * no text for a company without one any more.
 */
export const CONTRACT_DOCUMENT_RETIRED_CONDITIONS: Readonly<Record<string, string>> = Object.freeze({
  bolag_telefon: 'Bolagets telefonnummer är obligatoriskt och finns alltid. Ta bort raderna {{#om bolag_telefon}} och {{/om}} och behåll texten mellan dem.',
  bolag_utan_telefon: 'Bolagets telefonnummer är obligatoriskt och finns alltid. Ta bort hela blocket {{#om bolag_utan_telefon}} … {{/om}}.',
})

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

// ---------------------------------------------------------------------------
// Sections the law requires: [[avsnitt:klagomal]]
// ---------------------------------------------------------------------------

const MARKET_LAW = 'ellagen 9 kap. 17 § och från 2027 elmarknadslagen 12 kap. 14 §'
const CHANGE_LAW = 'ellagen 9 kap. 18 b § och från 2027 elmarknadslagen 12 kap. 17 §'
const RISK_LAW = 'ellagen 9 kap. 23 a § och från 2027 elmarknadslagen 12 kap. 23 §'
const WITHDRAWAL_LAW = 'distansavtalslagen 2 kap. 2 §'

export type ContractDocumentLegalSectionDefinition = {
  key: string
  label: string
  /** The rule that requires the section, for the editor. */
  law: string
  /** What the section must say, in plain words. */
  content: string
  /** Only for these products; absent means every product. */
  products?: readonly ContractDocumentProductKey[]
  /** Required only in contracts where this condition holds; absent means every contract. */
  when?: 'tidsbestamt' | 'angerratt'
}

/**
 * Contents the law requires that no field, checkbox or signature block already guarantees.
 * The template marks where each one is with a line of its own, `[[avsnitt:key]]`, directly before
 * the section. The marker is never printed. The validation checks that the marked text is shown
 * in every contract that needs it; it does not search the text for words, so the company is free
 * in its wording and remains responsible for it.
 */
export const CONTRACT_DOCUMENT_LEGAL_SECTIONS: readonly ContractDocumentLegalSectionDefinition[] = Object.freeze([
  { key: 'leverans', label: 'vad bolaget levererar', law: MARKET_LAW, content: 'Vilka tjänster bolaget tillhandahåller och åtar sig.' },
  { key: 'avtalets_ingaende', label: 'när avtalet ingås', law: MARKET_LAW, content: 'När avtalet träffas.' },
  { key: 'avtalstid', label: 'avtalstid', law: MARKET_LAW, content: 'Hur länge avtalet gäller, eller att det gäller tills vidare.' },
  { key: 'forlangning', label: 'vad som händer när avtalstiden går ut', law: MARKET_LAW, when: 'tidsbestamt',
    content: 'Om avtalet förlängs eller upphör, vilket besked kunden får och vad som gäller därefter.' },
  { key: 'uppsagning', label: 'uppsägning', law: MARKET_LAW, content: 'Hur kunden säger upp avtalet och om det kan ske utan avgift.' },
  { key: 'fortida_uppsagning', label: 'ersättning vid förtida uppsägning', law: MARKET_LAW, when: 'tidsbestamt',
    content: 'Hur ersättningen beräknas om kunden säger upp i förtid, eller att ingen ersättning tas ut.' },
  { key: 'fakturering', label: 'fakturering och betalning', law: MARKET_LAW, content: 'Hur fakturering och betalning går till.' },
  { key: 'ersattning', label: 'ersättning till kunden', law: MARKET_LAW, content: 'Vilken ersättning kunden har rätt till om bolaget inte uppfyller avtalet.' },
  { key: 'information', label: 'var information finns', law: MARKET_LAW, content: 'Var kunden hittar priser, övriga tjänster, avtalsvillkor och sina rättigheter.' },
  { key: 'klagomal', label: 'klagomål', law: 'distansavtalslagen 2 kap. 2 § och ellagen 9 kap. 19 §, från 2027 elmarknadslagen 12 kap. 18 §', content: 'Hur och var kunden lämnar klagomål.' },
  { key: 'tvist', label: 'tvistlösning', law: MARKET_LAW, content: 'Hur kunden inleder ett förfarande för tvistlösning utanför domstol.' },
  { key: 'prisandring', label: 'ändring av pris och villkor', law: CHANGE_LAW,
    content: 'Särskilt meddelande om ändringen, i vilken tid det kommer, skälen och rätten att säga upp avtalet.' },
  { key: 'risker', label: 'möjligheter, kostnader och risker', law: RISK_LAW,
    products: ['kvartspris', 'timpris', 'fastpris', 'mixpris_fast'],
    content: 'Möjligheter, kostnader och risker med fast pris eller dynamiskt elpris.' },
  { key: 'angerfunktion', label: 'hur och var kunden ångrar avtalet', law: WITHDRAWAL_LAW, when: 'angerratt',
    content: 'Ångerfristen, hur kunden ångrar sig, var ångerfunktionen finns och vad som gäller om informationen har uteblivit.' },
  { key: 'angerblankett', label: 'ångerblanketten', law: WITHDRAWAL_LAW, when: 'angerratt', content: 'Standardformuläret för ånger.' },
] satisfies ContractDocumentLegalSectionDefinition[])

export function contractDocumentLegalSection(key: string): ContractDocumentLegalSectionDefinition | null {
  return CONTRACT_DOCUMENT_LEGAL_SECTIONS.find((section) => section.key === key) ?? null
}

/** The sections a template for the product must have. */
export function contractDocumentLegalSectionsFor(productKey: ContractDocumentProductKey): readonly ContractDocumentLegalSectionDefinition[] {
  return CONTRACT_DOCUMENT_LEGAL_SECTIONS.filter((section) => !section.products || section.products.includes(productKey))
}
