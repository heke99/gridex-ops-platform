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
// The coverage rule is the database rule (gridex_protect_authorization_scope_
// coverage, 20260720110000, and the insert check 20261219520000): a purpose is
// named only when the signed scopes give it. Pure: no server or database access.

export type PoaCoverage = {
  coversGridOwnerData: boolean
  coversCurrentSupplierContract: boolean
  coversMeteringData: boolean
}

export type PoaPurposeKey = 'supplier_switch' | 'grid_owner_data' | 'current_supplier_contract' | 'metering_data'

export const POA_PURPOSE_ORDER: readonly PoaPurposeKey[] = ['supplier_switch', 'grid_owner_data', 'current_supplier_contract', 'metering_data']

/** Customer-facing wording, second person ("din"), the same in every channel. */
export const POA_PURPOSE_LABELS: Record<PoaPurposeKey, string> = {
  supplier_switch: 'Byta elleverantör för din räkning (leverantörsbyte).',
  grid_owner_data: 'Hämta dina kunduppgifter och uppgifter om anläggningen från nätägaren, inklusive att begära anläggnings-id.',
  current_supplier_contract: 'Hämta uppgifter om ditt nuvarande elavtal från din nuvarande elleverantör, inklusive när bindningstid '
    + 'och uppsägningstid slutar och när du tidigast kan byta elleverantör.',
  metering_data: 'Hämta mätvärden för anläggningen från nätägaren.',
}

export const POA_PURPOSE_INTRO = 'Fullmakten omfattar:'

function normalizedScopes(scopes: readonly unknown[]): Set<string> {
  return new Set(scopes.filter((scope): scope is string => typeof scope === 'string')
    .map((scope) => scope.trim().toLowerCase()).filter(Boolean))
}

/** The coverage the signed scopes give. Same rule as the database. */
export function poaCoverageFromScopes(scopes: readonly unknown[]): PoaCoverage {
  const normalized = normalizedScopes(scopes)
  const supplierSwitch = normalized.has('supplier_switch')
  const facilityLookup = normalized.has('facility_information_lookup')
  return {
    coversGridOwnerData: normalized.has('grid_owner_data') || facilityLookup || supplierSwitch,
    coversCurrentSupplierContract: normalized.has('current_supplier_contract') || supplierSwitch,
    coversMeteringData: normalized.has('metering_data') || facilityLookup,
  }
}

/** The purposes the signed scopes give, in a fixed order. */
export function poaPurposeKeysFromScopes(scopes: readonly unknown[]): PoaPurposeKey[] {
  const coverage = poaCoverageFromScopes(scopes)
  const given: Record<PoaPurposeKey, boolean> = {
    supplier_switch: normalizedScopes(scopes).has('supplier_switch'),
    grid_owner_data: coverage.coversGridOwnerData,
    current_supplier_contract: coverage.coversCurrentSupplierContract,
    metering_data: coverage.coversMeteringData,
  }
  return POA_PURPOSE_ORDER.filter((key) => given[key])
}

export function poaPurposeLabels(scopes: readonly unknown[]): string[] {
  return poaPurposeKeysFromScopes(scopes).map((key) => POA_PURPOSE_LABELS[key])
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
