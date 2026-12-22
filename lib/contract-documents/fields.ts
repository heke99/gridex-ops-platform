/**
 * The one typed field registry for contract templates ({{group.field}}).
 *
 * Every field has a Swedish label, a type with a formatter, the group it
 * belongs to, the products and customer kinds it applies to, and the products
 * and kinds whose templates must contain it. An optional field names the
 * condition that holds exactly when it has a value; a template may use it only
 * inside that condition (owner decision 2026-12-20, point 3). A field with a
 * `fallback` text instead prints that text when it has no value, so it needs no
 * condition: anläggnings-ID, områdes-ID and elområde print "Uppgiften hämtas från
 * nätägaren med stöd av fullmakten." (owner decision 2026-12-20, plan §11.1).
 * A field may be required in the template and still have a fallback text: the
 * template must print it, but the contract may lack the value. The delivery start is
 * such a field (a contract may be signed before the start is known), and so is the end
 * date inside its condition, which cannot be known before the start.
 *
 * VAT: price fields are given excluding VAT. A private template shows them
 * including VAT at the contract's rate, a business template excluding VAT.
 * The caller gives one normalised `vatRatePercent` (25 means 25 %).
 */
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'
import { CONTRACT_START_DATE_PENDING_TEXT } from '@/lib/email/contractStartDate'
import { stockholmDateTimeInputValue, strictIsoDate } from '@/lib/time/stockholm'
import {
  addVat,
  compareRational,
  formatFixedSwedish,
  formatKronorSwedish,
  formatScaledSwedish,
  formatTrimmedSwedish,
  parseContractDecimal,
  rationalFromInteger,
  roundRational,
  subtractRational,
  type ContractDecimalInput,
  type Rational,
} from './numbers'
import type {
  ContractDocumentConditionKey,
  ContractDocumentCustomerKind,
  ContractDocumentProductKey,
} from './registry'

export type ContractFieldType =
  | 'text'
  | 'money_sek'
  | 'ore_per_kwh'
  | 'percent'
  | 'date'
  | 'months'
  | 'days'
  | 'notice'
  | 'kwh'
  | 'identity'

export const CONTRACT_FIELD_GROUPS = ['bolag', 'kund', 'anlaggning', 'avtal', 'pris', 'fullmakt', 'signering'] as const
export type ContractFieldGroup = (typeof CONTRACT_FIELD_GROUPS)[number]

export type ContractFieldDefinition = {
  key: string
  group: ContractFieldGroup
  name: string
  label: string
  type: ContractFieldType
  /** A price stored excluding VAT; shown including VAT in private templates. */
  vat?: boolean
  /** For identity fields: a personnummer or an organisationsnummer. */
  identityKind?: 'person' | 'organization'
  /** Optional field: only allowed inside this condition, which holds when it has a value. */
  condition?: ContractDocumentConditionKey
  /**
   * This text is printed when the field has no value. With `requiredIn` the template must
   * contain the field, but the contract may lack the value.
   */
  fallback?: string
  /** Applies only to these products / kinds; absent means all. */
  products?: readonly ContractDocumentProductKey[]
  kinds?: readonly ContractDocumentCustomerKind[]
  /** The template must contain the field for these products and kinds. */
  requiredIn?: { products?: readonly ContractDocumentProductKey[]; kinds?: readonly ContractDocumentCustomerKind[] }
  /** Computed by the renderer, never given by the caller. */
  derived?: boolean
  /** Filled only at signing, from the signing evidence (plan 2.3, signering). */
  signing?: boolean
}

const ALL: { products?: undefined; kinds?: undefined } = {}
/**
 * Owner decision 2026-12-20 (plan §11.1): a contract may be sent and signed without the
 * facility id, area id and price area. After signing they are requested from the grid
 * owner with the fullmakt; the facility address (with postnummer and ort) finds the grid owner.
 */
export const CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT = 'Uppgiften hämtas från nätägaren med stöd av fullmakten.'
/** The ordinary agreement's text for an unknown start (contractStartDate.ts), as a table cell. */
export const CONTRACT_DELIVERY_START_PENDING_TEXT =
  CONTRACT_START_DATE_PENDING_TEXT.charAt(0).toUpperCase() + CONTRACT_START_DATE_PENDING_TEXT.slice(1)
/** The end date while the start is unknown; the renderer refuses a missing end date when the start is known. */
export const CONTRACT_END_DATE_PENDING_TEXT = 'Meddelas när leveransen är bekräftad. Tiden räknas från leveransstart.'
const MIX = ['mixpris_fast', 'mixpris_forvaltat'] as const
const WITH_MARKUP = ['kvartspris', 'rorligt_manadspris', 'mixpris_fast', 'mixpris_forvaltat', 'timpris', 'portfoljpris'] as const
/** Products priced through a managed purchase portfolio. Portföljpris has no variable or managed share. */
const WITH_PORTFOLIO = ['mixpris_forvaltat', 'portfoljpris'] as const

function field(definition: Omit<ContractFieldDefinition, 'group' | 'name'>): ContractFieldDefinition {
  if (definition.fallback !== undefined && (definition.derived || definition.signing)) {
    throw new Error(`${definition.key}: a derived or signing field has no fallback text.`)
  }
  const [group, name] = definition.key.split('.') as [ContractFieldGroup, string]
  return Object.freeze({ ...definition, group, name })
}

const DEFINITIONS: ContractFieldDefinition[] = [
  // Bolaget (from the company settings)
  field({ key: 'bolag.namn', label: 'Bolagets juridiska namn', type: 'text', requiredIn: ALL }),
  field({ key: 'bolag.kortnamn', label: 'Bolagets kortnamn i löptext', type: 'text' }),
  field({ key: 'bolag.orgnr', label: 'Bolagets organisationsnummer', type: 'identity', identityKind: 'organization', requiredIn: ALL }),
  field({ key: 'bolag.adress', label: 'Bolagets gatuadress', type: 'text', requiredIn: ALL }),
  field({ key: 'bolag.postnummer_ort', label: 'Bolagets postnummer och ort', type: 'text', requiredIn: ALL }),
  field({ key: 'bolag.epost', label: 'Bolagets e-postadress för kundservice', type: 'text', requiredIn: ALL }),
  // Ellagen 9 kap. 17 § 1 (elmarknadslagen 12 kap. 14 § 1): the contract states the phone number and the website.
  field({ key: 'bolag.webb', label: 'Bolagets webbplats', type: 'text', requiredIn: ALL }),
  field({ key: 'bolag.telefon', label: 'Bolagets telefonnummer', type: 'text', requiredIn: ALL }),
  field({ key: 'bolag.angerratt_webb', label: 'Webbadress till information om ångerrätt', type: 'text' }),
  field({ key: 'bolag.tingsratt', label: 'Tingsrätt som första instans vid tvist', type: 'text' }),
  // Kunden
  field({ key: 'kund.namn', label: 'Kundens namn eller företagsnamn', type: 'text', requiredIn: ALL }),
  field({ key: 'kund.personnummer', label: 'Kundens personnummer', type: 'identity', identityKind: 'person',
    kinds: ['private'], requiredIn: { kinds: ['private'] } }),
  field({ key: 'kund.orgnr', label: 'Kundens organisationsnummer', type: 'identity', identityKind: 'organization',
    kinds: ['business'], requiredIn: { kinds: ['business'] } }),
  field({ key: 'kund.adress', label: 'Kundens gatuadress', type: 'text', requiredIn: ALL }),
  field({ key: 'kund.postnummer_ort', label: 'Kundens postnummer och ort', type: 'text', requiredIn: ALL }),
  field({ key: 'kund.telefon', label: 'Kundens telefonnummer', type: 'text', condition: 'kund_telefon' }),
  field({ key: 'kund.epost', label: 'Kundens e-postadress', type: 'text', requiredIn: ALL }),
  field({ key: 'kund.fakturaadress', label: 'Avvikande fakturaadress', type: 'text', condition: 'faktura_avvikande' }),
  field({ key: 'kund.foretradare', label: 'Kundens företrädare', type: 'text', kinds: ['business'], requiredIn: { kinds: ['business'] } }),
  field({ key: 'kund.foretradare_personnummer', label: 'Företrädarens personnummer', type: 'identity', identityKind: 'person',
    kinds: ['business'], condition: 'foretradare_personnummer' }),
  // Anläggningen
  field({ key: 'anlaggning.adress', label: 'Anläggningsadress', type: 'text', requiredIn: ALL }),
  field({ key: 'anlaggning.id', label: 'Anläggnings-ID', type: 'text', fallback: CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT }),
  field({ key: 'anlaggning.omrades_id', label: 'Områdes-ID', type: 'text', fallback: CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT }),
  field({ key: 'anlaggning.elomrade', label: 'Elområde', type: 'text', fallback: CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT }),
  field({ key: 'anlaggning.arsforbrukning', label: 'Beräknad årsförbrukning (kWh)', type: 'kwh', condition: 'arsforbrukning' }),
  // Avtalet
  field({ key: 'avtal.nummer', label: 'Avtalsnummer', type: 'text' }),
  field({ key: 'avtal.avtalsdatum', label: 'Avtalsdatum', type: 'date' }),
  field({ key: 'avtal.leveransstart', label: 'Planerad leveransstart', type: 'date', requiredIn: ALL,
    fallback: CONTRACT_DELIVERY_START_PENDING_TEXT }),
  field({ key: 'avtal.bindning_manader', label: 'Avtalstid eller bindningstid i månader', type: 'months',
    condition: 'tidsbestamt', requiredIn: { products: ['fastpris', 'mixpris_fast'] } }),
  field({ key: 'avtal.slutdatum', label: 'Avtalstidens eller bindningstidens slutdatum', type: 'date', condition: 'tidsbestamt',
    fallback: CONTRACT_END_DATE_PENDING_TEXT,
    requiredIn: { products: ['fastpris', 'mixpris_fast'] } }),
  field({ key: 'avtal.uppsagningstid', label: 'Uppsägningstid', type: 'notice', requiredIn: ALL }),
  field({ key: 'avtal.betalningsvillkor', label: 'Betalningsvillkor (dagar)', type: 'days', requiredIn: ALL }),
  field({ key: 'avtal.betalningssatt', label: 'Betalningssätt', type: 'text' }),
  // Priset (excluding VAT)
  field({ key: 'pris.paslag', label: 'Fast påslag (öre/kWh)', type: 'ore_per_kwh', vat: true,
    products: WITH_MARKUP, requiredIn: { products: WITH_MARKUP } }),
  field({ key: 'pris.manadsavgift', label: 'Fast månadsavgift (kr/månad)', type: 'money_sek', vat: true, requiredIn: ALL }),
  field({ key: 'pris.fast_elpris', label: 'Fast elpris (öre/kWh)', type: 'ore_per_kwh', vat: true,
    products: ['mixpris_fast', 'fastpris'], requiredIn: { products: ['mixpris_fast', 'fastpris'] } }),
  field({ key: 'pris.fast_andel', label: 'Fast andel (%)', type: 'percent', products: ['mixpris_fast'],
    requiredIn: { products: ['mixpris_fast'] } }),
  field({ key: 'pris.forvaltad_andel', label: 'Förvaltad andel (%)', type: 'percent', products: ['mixpris_forvaltat'],
    requiredIn: { products: ['mixpris_forvaltat'] } }),
  field({ key: 'pris.rorlig_andel', label: 'Rörlig andel (%), 100 minus fast eller förvaltad andel', type: 'percent',
    products: MIX, derived: true }),
  field({ key: 'pris.inkopsportfolj', label: 'Inköpsportfölj', type: 'text', products: WITH_PORTFOLIO,
    requiredIn: { products: WITH_PORTFOLIO } }),
  field({ key: 'pris.kampanj', label: 'Kampanj och rabatt', type: 'text', condition: 'kampanj' }),
  field({ key: 'pris.kampanjperiod', label: 'Kampanjperiod', type: 'text', condition: 'kampanj' }),
  // Fullmakten
  field({ key: 'fullmakt.giltighet', label: 'Fullmaktens giltighet (samma frysta text som fullmakten)', type: 'text', requiredIn: ALL }),
  // Signeringen (filled only at signing)
  field({ key: 'signering.namn', label: 'Signerat av', type: 'text', signing: true }),
  field({ key: 'signering.tidpunkt', label: 'Signeringstidpunkt', type: 'text', signing: true }),
  field({ key: 'signering.metod', label: 'Signeringsmetod', type: 'text', signing: true }),
]

export const CONTRACT_DOCUMENT_FIELDS: Readonly<Record<string, ContractFieldDefinition>> = Object.freeze(
  Object.fromEntries(DEFINITIONS.map((definition) => [definition.key, definition])),
)
export const CONTRACT_DOCUMENT_FIELD_KEYS: readonly string[] = Object.freeze(DEFINITIONS.map((definition) => definition.key))

export function contractDocumentField(key: string): ContractFieldDefinition | null {
  return Object.prototype.hasOwnProperty.call(CONTRACT_DOCUMENT_FIELDS, key) ? CONTRACT_DOCUMENT_FIELDS[key] : null
}

export function contractFieldAppliesTo(
  definition: ContractFieldDefinition,
  productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind,
): boolean {
  return (!definition.products || definition.products.includes(productKey))
    && (!definition.kinds || definition.kinds.includes(customerKind))
}

export function contractFieldRequiredIn(
  definition: ContractFieldDefinition,
  productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind,
): boolean {
  const rule = definition.requiredIn
  if (!rule) return false
  return (!rule.products || rule.products.includes(productKey)) && (!rule.kinds || rule.kinds.includes(customerKind))
}

// ---------------------------------------------------------------------------
// Values supplied by the caller
// ---------------------------------------------------------------------------

type Text = string | null | undefined
type Decimal = ContractDecimalInput | null | undefined
type Whole = number | null | undefined
/** The contract's frozen notice period (NoticePeriod in lib/customer-contracts/contractTerm.ts). */
export type ContractNoticeValue = { unit: 'days'; days: number } | { unit: 'months'; months: number }

/**
 * Field values for one contract document. Prices are excluding VAT; the
 * renderer converts them for private templates. Names match the field keys:
 * values.pris.paslag is {{pris.paslag}}. Derived and signing fields are absent.
 */
export type ContractDocumentValues = {
  /** VAT in percent (25 means 25 %). Contracts store a fraction (0.25), snapshots a percent (25): normalise first. */
  vatRatePercent: ContractDecimalInput
  bolag: {
    namn?: Text; kortnamn?: Text; orgnr?: Text; adress?: Text; postnummer_ort?: Text; epost?: Text; webb?: Text
    telefon?: Text; angerratt_webb?: Text; tingsratt?: Text
  }
  kund: {
    namn?: Text; personnummer?: Text; orgnr?: Text; adress?: Text; postnummer_ort?: Text; telefon?: Text; epost?: Text
    fakturaadress?: Text; foretradare?: Text; foretradare_personnummer?: Text
  }
  anlaggning: { adress?: Text; id?: Text; omrades_id?: Text; elomrade?: Text; arsforbrukning?: Decimal }
  avtal: {
    /** Contract number; also printed in the PDF footer. Required. */
    nummer: string
    avtalsdatum?: Text; leveransstart?: Text; bindning_manader?: Whole; slutdatum?: Text
    /** Not printed. With a term: true when the contract ends on slutdatum, false when it runs on after the binding. */
    upphor_vid_slut?: boolean | null
    uppsagningstid?: ContractNoticeValue | null; betalningsvillkor?: Whole; betalningssatt?: Text
  }
  pris: {
    paslag?: Decimal; manadsavgift?: Decimal; fast_elpris?: Decimal; fast_andel?: Decimal; forvaltad_andel?: Decimal
    inkopsportfolj?: Text; kampanj?: Text; kampanjperiod?: Text
  }
  fullmakt: {
    /** The frozen fullmakt validity sentence (poaValidityPeriodText), so contract and fullmakt say the same. */
    giltighet?: Text
  }
}

export type ContractFieldIssue = { code: string; message: string; key?: string }

export class ContractFieldValueError extends Error {
  constructor(readonly issues: readonly ContractFieldIssue[]) {
    super(issues.map((issue) => issue.message).join(' '))
    this.name = 'ContractFieldValueError'
  }
}

export type ResolvedContractField = {
  key: string
  /** The display string, with VAT applied for private templates. */
  text: string
  /** For a personnummer: the same with the last four digits hidden. */
  masked?: string
}

export type ContractFieldContext = {
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  vatRatePercent: Rational
  /** Fixes the century of a ten-digit personnummer (the issue date, for determinism). */
  identityToday: Date
}

const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober',
  'november', 'december']

/** 2027-02-03 → "3 februari 2027". */
export function formatSwedishDate(isoDate: string): string {
  const value = strictIsoDate(isoDate, 'Datum')
  const [year, month, day] = value.split('-').map(Number)
  return `${day} ${MONTHS[month - 1]} ${year}`
}

/** An instant in Stockholm time: "3 februari 2027 kl. 14:05". */
export function formatSwedishDateTime(instant: string | Date): string {
  const date = instant instanceof Date ? instant : new Date(instant)
  if (Number.isNaN(date.getTime())) throw new Error('Ogiltig tidpunkt.')
  const local = stockholmDateTimeInputValue(date)
  return `${formatSwedishDate(local.slice(0, 10))} kl. ${local.slice(11, 16)}`
}

function rawValue(values: ContractDocumentValues, definition: ContractFieldDefinition): unknown {
  const group = (values as unknown as Record<string, Record<string, unknown> | undefined>)[definition.group]
  return group && Object.prototype.hasOwnProperty.call(group, definition.name) ? group[definition.name] : undefined
}

/** True when the caller gave a value: not null, undefined or blank. */
export function hasContractFieldValue(values: ContractDocumentValues, key: string): boolean {
  const definition = contractDocumentField(key)
  if (!definition) return false
  const value = rawValue(values, definition)
  if (value === null || value === undefined) return false
  return typeof value !== 'string' || value.trim() !== ''
}

const CONTROL = /[\u0000-\u001f\u007f]/

function identityDisplay(definition: ContractFieldDefinition, raw: string, today: Date): ResolvedContractField {
  const expected = definition.identityKind ?? 'person'
  const identity = normalizeSwedishIdentityNumber(raw, expected, today)
  if (!identity || !identity.checksumValid) {
    throw new Error(`${definition.label} är inte ett giltigt svenskt ${expected === 'person' ? 'personnummer' : 'organisationsnummer'}.`)
  }
  const digits = identity.value
  if (identity.kind === 'organization_number') return { key: definition.key, text: `${digits.slice(0, 6)}-${digits.slice(6)}` }
  // A personnummer (12 digits), or a sole trader's organisation number (10 digits in personnummer form).
  const head = digits.length === 12 ? digits.slice(0, 8) : digits.slice(0, 6)
  return { key: definition.key, text: `${head}-${digits.slice(-4)}`, masked: `${head}-****` }
}

function wholeNumber(definition: ContractFieldDefinition, raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) {
    throw new Error(`${definition.label} ska vara ett heltal som inte är negativt.`)
  }
  return raw
}

function decimal(definition: ContractFieldDefinition, raw: unknown): Rational {
  try {
    return parseContractDecimal(raw as ContractDecimalInput)
  } catch (error) {
    throw new Error(`${definition.label}: ${(error as Error).message}`)
  }
}

function percentInRange(definition: ContractFieldDefinition, value: Rational): Rational {
  if (compareRational(value, rationalFromInteger(0)) < 0 || compareRational(value, rationalFromInteger(100)) > 0) {
    throw new Error(`${definition.label} måste ligga mellan 0 och 100 procent.`)
  }
  return value
}

function formatValue(definition: ContractFieldDefinition, raw: unknown, context: ContractFieldContext): ResolvedContractField {
  const result = (text: string): ResolvedContractField => ({ key: definition.key, text })
  switch (definition.type) {
    case 'text': {
      if (typeof raw !== 'string') throw new Error(`${definition.label} ska vara text.`)
      const text = raw.trim()
      if (CONTROL.test(text)) throw new Error(`${definition.label} får inte innehålla radbrytningar eller styrtecken.`)
      return result(text)
    }
    case 'identity':
      if (typeof raw !== 'string') throw new Error(`${definition.label} ska vara text.`)
      return identityDisplay(definition, raw, context.identityToday)
    case 'date':
      if (typeof raw !== 'string') throw new Error(`${definition.label} ska vara ett datum (ÅÅÅÅ-MM-DD).`)
      try {
        return result(formatSwedishDate(raw.trim()))
      } catch {
        throw new Error(`${definition.label} ska vara ett giltigt datum (ÅÅÅÅ-MM-DD).`)
      }
    case 'months':
    case 'days':
      return result(String(wholeNumber(definition, raw)))
    case 'notice': {
      // Printed in the unit the contract froze. The text is binding: months are never converted to days.
      const notice = raw as { unit?: unknown; days?: unknown; months?: unknown }
      if (notice.unit !== 'days' && notice.unit !== 'months') throw new Error(`${definition.label} ska anges i dagar eller månader.`)
      const count = wholeNumber(definition, notice.unit === 'days' ? notice.days : notice.months)
      const unit = notice.unit === 'days' ? (count === 1 ? 'kalenderdag' : 'kalenderdagar') : (count === 1 ? 'månad' : 'månader')
      return result(`${count} ${unit}`)
    }
    case 'kwh': {
      const value = decimal(definition, raw)
      if (value.num < BigInt(0)) throw new Error(`${definition.label} får inte vara negativ.`)
      return result(formatScaledSwedish(roundRational(value, 0), 0))
    }
    case 'percent':
      return result(formatTrimmedSwedish(percentInRange(definition, decimal(definition, raw)), 2))
    case 'ore_per_kwh':
    case 'money_sek': {
      const net = decimal(definition, raw)
      const shown = definition.vat && context.customerKind === 'private' ? addVat(net, context.vatRatePercent) : net
      return result(definition.type === 'ore_per_kwh' ? formatFixedSwedish(shown, 2) : formatKronorSwedish(shown))
    }
  }
}

/** The normalised VAT rate. A fraction such as 0.25 is refused: give 25. */
export function normaliseVatRatePercent(value: ContractDecimalInput): Rational {
  const rate = parseContractDecimal(value)
  if (compareRational(rate, rationalFromInteger(0)) < 0 || compareRational(rate, rationalFromInteger(100)) > 0) {
    throw new Error('Momssatsen måste ligga mellan 0 och 100 procent.')
  }
  if (rate.num !== BigInt(0) && compareRational(rate, rationalFromInteger(1)) < 0) {
    throw new Error('Momssatsen ska anges i procent (till exempel 25), inte som andel (0,25).')
  }
  return rate
}

/** pris.rorlig_andel: 100 minus the fixed (Mixpris Fast) or managed (Mixpris Förvaltat) share. */
export function deriveVariableShare(values: ContractDocumentValues, productKey: ContractDocumentProductKey): Rational {
  const sourceKey = productKey === 'mixpris_forvaltat' ? 'pris.forvaltad_andel' : 'pris.fast_andel'
  const definition = contractDocumentField(sourceKey)!
  const raw = rawValue(values, definition)
  if (raw === null || raw === undefined || raw === '') throw new Error(`${definition.label} saknas, så den rörliga andelen kan inte beräknas.`)
  const share = percentInRange(definition, decimal(definition, raw))
  return subtractRational(rationalFromInteger(100), share)
}

/**
 * Resolves the given field keys to display strings. Every key must have a
 * value, except a field with a fallback text, which prints that text instead;
 * all missing or invalid values are reported together, in Swedish.
 */
export function resolveContractFields(
  keys: readonly string[],
  values: ContractDocumentValues,
  context: ContractFieldContext,
): Map<string, ResolvedContractField> {
  const resolved = new Map<string, ResolvedContractField>()
  const issues: ContractFieldIssue[] = []
  for (const key of keys) {
    const definition = contractDocumentField(key)
    if (!definition) {
      issues.push({ code: 'okant_falt', key, message: `Okänt fält {{${key}}}.` })
      continue
    }
    if (definition.signing) continue
    try {
      if (definition.derived) {
        resolved.set(key, { key, text: formatTrimmedSwedish(deriveVariableShare(values, context.productKey), 2) })
        continue
      }
      if (!hasContractFieldValue(values, key)) {
        if (definition.fallback !== undefined) {
          resolved.set(key, { key, text: definition.fallback })
          continue
        }
        issues.push({ code: 'falt_saknar_varde', key, message: `Fältet ${definition.label} ({{${key}}}) saknar värde.` })
        continue
      }
      resolved.set(key, formatValue(definition, rawValue(values, definition), context))
    } catch (error) {
      issues.push({ code: 'ogiltigt_varde', key, message: (error as Error).message })
    }
  }
  if (issues.length) throw new ContractFieldValueError(issues)
  return resolved
}
