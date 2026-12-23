// lib/customers/poaPurposes.ts
//
// What a fullmakt covers, in one place (owner decision 2026-12-19, AVT-026 and
// AVT-067). A fullmakt for the supplier switch also covers getting
// information: customer and facility data from the grid owner, including
// requesting the anläggnings-id, and the customer's current contract from the
// current supplier, including binding and notice end and when the customer can
// switch. The grants are unchanged; this module names them so that every text
// says it explicitly: the fullmakt PDF, the confirmation mails, the
// signing-link page, the contract PDF's fullmakt section and the staff
// register.
//
// A move-out fullmakt (scope move_out, owner decision 2026-12-19) gives the same
// information rights as a switch: grid-owner data including the anläggnings-id,
// and the current contract including binding and notice end and when the
// customer can move. It never gives the switch. Facility lookup adds metering
// data for both.
//
// The coverage rule is the database rule (gridex_protect_authorization_scope_
// coverage, 20260720110000, and the insert check 20261231520000, both extended
// with move_out by 20261231590000): a purpose is named only when the signed
// scopes give it. Pure: no server or database access.

export type PoaCoverage = {
  coversGridOwnerData: boolean
  coversCurrentSupplierContract: boolean
  coversMeteringData: boolean
}

export type PoaPurposeKey = 'supplier_switch' | 'move_out' | 'grid_owner_data' | 'current_supplier_contract' | 'metering_data'

export const POA_PURPOSE_ORDER: readonly PoaPurposeKey[] = ['supplier_switch', 'move_out', 'grid_owner_data', 'current_supplier_contract', 'metering_data']

/** Customer-facing wording, second person ("din"), the same in every channel. */
export const POA_PURPOSE_LABELS: Record<PoaPurposeKey, string> = {
  supplier_switch: 'Byta elleverantör för din räkning (leverantörsbyte).',
  move_out: 'Anmäla din flytt från anläggningen för din räkning (utflyttning).',
  grid_owner_data: 'Hämta dina kunduppgifter och uppgifter om anläggningen från nätägaren, inklusive att begära anläggnings-id.',
  current_supplier_contract: 'Hämta uppgifter om ditt nuvarande elavtal från din nuvarande elleverantör, inklusive när bindningstid '
    + 'och uppsägningstid slutar och när du tidigast kan byta elleverantör.',
  metering_data: 'Hämta mätvärden för anläggningen från nätägaren.',
}

/** The current-contract purpose of a move-out fullmakt: when the customer can move, not switch. */
export const POA_MOVE_OUT_CONTRACT_LABEL = 'Hämta uppgifter om ditt nuvarande elavtal från din nuvarande elleverantör, inklusive när bindningstid '
  + 'och uppsägningstid slutar och när du kan flytta.'

export const POA_PURPOSE_INTRO = 'Fullmakten omfattar:'

/**
 * The assignment a fullmakt gives (AVT-089/AVT-093, plan row 23v): a switch, a
 * move-out, or only getting information. One heading per assignment, in the
 * customer's language, shared by the portal and the legal document package.
 */
export type PoaAssignment = 'supplier_switch' | 'move_out' | 'information_only'

export const POA_ASSIGNMENT_HEADINGS = {
  supplier_switch: 'Fullmakt för leverantörsbyte',
  move_out: 'Fullmakt för utflyttning',
  information_only: 'Fullmakt för inhämtning av uppgifter',
} as const satisfies Record<PoaAssignment, string>

/** What an information-only fullmakt does not give. */
export const POA_INFORMATION_ONLY_EXCLUSION = 'Fullmakten ger inte rätt att byta elleverantör eller att ingå avtal för din räkning.'

/**
 * The assignment the scopes describe: a switch scope makes it a switch, a
 * move-out scope a move-out; information purposes alone an information
 * assignment. Null when the scopes name no purpose.
 */
export function poaAssignmentForScopes(scopes: readonly unknown[]): PoaAssignment | null {
  const purposes = poaPurposeKeysFromScopes(scopes)
  if (purposes.includes('supplier_switch')) return 'supplier_switch'
  if (purposes.includes('move_out')) return 'move_out'
  return purposes.length ? 'information_only' : null
}

/**
 * The signed-scope values a fullmakt may carry (plan row 21v). The portal shows
 * these and a posted scope list is checked against them; any other value is
 * refused rather than stored or shown.
 */
export const POA_SIGNED_SCOPE_VALUES = ['supplier_switch', 'facility_information_lookup', 'move_out'] as const
export type PoaSignedScope = (typeof POA_SIGNED_SCOPE_VALUES)[number]

export function isPoaSignedScope(value: unknown): value is PoaSignedScope {
  return typeof value === 'string' && (POA_SIGNED_SCOPE_VALUES as readonly string[]).includes(value)
}

/**
 * A posted scope list (form values): trimmed, empties dropped, duplicates
 * removed in order. Any value outside POA_SIGNED_SCOPE_VALUES makes the whole
 * list unknown; the caller refuses it instead of storing it.
 */
export function checkPostedPoaScopes(values: readonly unknown[]):
  | { ok: true; scopes: PoaSignedScope[] }
  | { ok: false; unknown: string[] } {
  const trimmed = values.map((value) => String(value ?? '').trim()).filter(Boolean)
  const unknown = [...new Set(trimmed.filter((value) => !isPoaSignedScope(value)))]
  if (unknown.length) return { ok: false, unknown }
  return { ok: true, scopes: [...new Set(trimmed as PoaSignedScope[])] }
}

/**
 * The value of powers_of_attorney.scope for a signed scope list. The column says
 * what the fullmakt is for and must agree with the list: the switch rules read
 * both, so a move-out or information fullmakt never carries supplier_switch.
 * An empty list has no answer; the caller decides its default list first.
 */
export function poaStoredScope(scopes: readonly unknown[]): PoaSignedScope {
  const normalized = normalizedScopes(scopes)
  if (normalized.has('supplier_switch')) return 'supplier_switch'
  if (normalized.has('move_out')) return 'move_out'
  if (normalized.has('facility_information_lookup') || normalized.has('grid_owner_data')) return 'facility_information_lookup'
  throw new Error('Fullmaktens omfattning saknas och får inte antas.')
}

function normalizedScopes(scopes: readonly unknown[]): Set<string> {
  return new Set(scopes.filter((scope): scope is string => typeof scope === 'string')
    .map((scope) => scope.trim().toLowerCase()).filter(Boolean))
}

/** The coverage the signed scopes give. Same rule as the database. */
export function poaCoverageFromScopes(scopes: readonly unknown[]): PoaCoverage {
  const normalized = normalizedScopes(scopes)
  const supplierSwitch = normalized.has('supplier_switch')
  const moveOut = normalized.has('move_out')
  const facilityLookup = normalized.has('facility_information_lookup')
  return {
    coversGridOwnerData: normalized.has('grid_owner_data') || facilityLookup || supplierSwitch || moveOut,
    coversCurrentSupplierContract: normalized.has('current_supplier_contract') || supplierSwitch || moveOut,
    coversMeteringData: normalized.has('metering_data') || facilityLookup,
  }
}

/** The purposes the signed scopes give, in a fixed order. */
export function poaPurposeKeysFromScopes(scopes: readonly unknown[]): PoaPurposeKey[] {
  const coverage = poaCoverageFromScopes(scopes)
  const normalized = normalizedScopes(scopes)
  const given: Record<PoaPurposeKey, boolean> = {
    supplier_switch: normalized.has('supplier_switch'),
    move_out: normalized.has('move_out'),
    grid_owner_data: coverage.coversGridOwnerData,
    current_supplier_contract: coverage.coversCurrentSupplierContract,
    metering_data: coverage.coversMeteringData,
  }
  return POA_PURPOSE_ORDER.filter((key) => given[key])
}

/** The customer wording of one purpose for these scopes: a move-out fullmakt
 * without the switch says when the customer can move instead of switch. */
export function poaPurposeLabel(key: PoaPurposeKey, scopes: readonly unknown[]): string {
  if (key === 'current_supplier_contract') {
    const normalized = normalizedScopes(scopes)
    if (normalized.has('move_out') && !normalized.has('supplier_switch')) return POA_MOVE_OUT_CONTRACT_LABEL
  }
  return POA_PURPOSE_LABELS[key]
}

export function poaPurposeLabels(scopes: readonly unknown[]): string[] {
  return poaPurposeKeysFromScopes(scopes).map((key) => poaPurposeLabel(key, scopes))
}

/** "Fullmakten omfattar: 1) ... 2) ..." on one line, or null when nothing is known. */
export function poaPurposeSentence(scopes: readonly unknown[]): string | null {
  const labels = poaPurposeLabels(scopes)
  if (!labels.length) return null
  return `${POA_PURPOSE_INTRO} ${labels.map((label, index) => `${index + 1}) ${label}`).join(' ')}`
}

/** The scopes stored on a fullmakt: the immutable signed snapshot, else the legacy summary. */
export function storedPoaScopes(poa: Record<string, unknown> | null | undefined): string[] {
  if (!poa) return []
  const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())) : []
  const signed = strings(poa.signed_scope_snapshot)
  if (signed.length) return signed
  const summary = poa.scope_summary
  return summary && typeof summary === 'object' && !Array.isArray(summary) ? strings((summary as Record<string, unknown>).scopes) : []
}

/** Who the holder acts towards, given the coverage. */
export function poaCounterpartiesText(scopes: readonly unknown[]): string | null {
  const coverage = poaCoverageFromScopes(scopes)
  if (coverage.coversCurrentSupplierContract && (coverage.coversGridOwnerData || coverage.coversMeteringData)) {
    return 'nätägaren och kundens nuvarande elleverantör'
  }
  if (coverage.coversCurrentSupplierContract) return 'kundens nuvarande elleverantör'
  if (coverage.coversGridOwnerData || coverage.coversMeteringData) return 'nätägaren'
  return null
}

const CONTRADICTIONS: Array<{ code: string; pattern: RegExp }> = [
  // "endast/enbart/bara (för/rätt att) (genomföra) leverantörsbyte(t)/byte av elleverantör"
  { code: 'switch_only', pattern: /\b(?:endast|enbart|bara|uteslutande)\s+(?:för\s+|rätt\s+att\s+|till\s+)?(?:att\s+)?(?:genomföra\s+|hantera\s+)?(?:själva\s+)?(?:leverantörsbyte(?:t)?|bytet|byte\s+av\s+elleverantör)/iu },
  // "ger inte rätt att hämta/inhämta/begära ..." or "omfattar inte ... uppgifter"
  { code: 'information_excluded', pattern: /\b(?:ger|omfattar|innefattar)\s+inte\s+(?:rätt\s+att\s+)?(?:att\s+)?(?:hämta|inhämta|begära|få)\b/iu },
]

/** Phrases in a saved company text that say the fullmakt covers less than it does. */
export function poaPurposeTextContradictions(text: string | null | undefined): string[] {
  if (typeof text !== 'string' || !text.trim()) return []
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')
  return CONTRADICTIONS.filter(({ pattern }) => pattern.test(plain)).map(({ code }) => code)
}
