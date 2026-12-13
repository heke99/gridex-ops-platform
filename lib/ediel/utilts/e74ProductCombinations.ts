// masterplan source: regelmatris v57, flik 'E74 typ- och produktvillkor'
// (V34-KOMB-001..384), plus R-E31-223-006, R-E31-254-006-SVAR and AGG-E74-E31/S03.
//
// The 384 rows are the cartesian product of 32 selectable products x F503
// {S03,E31} x F223 {Z01,E43,E44} x bilateral basis {True,False}. Their Resultat
// follows one ordered rule, so the table is derived rather than copied:
//
//  1. TYPE:      F503 differs from the selected product's message type
//                (Tidsserieprodukter ProductMessName; S04 products never match,
//                since E74 only requests E31 or S03, R-E31-311-006).
//  2. REASON:    F223 differs from the series reason (R-E31-223-006):
//                S03 -> Z01; E31 kind T (daily settlement) -> E44;
//                E31 kind S (final settlement/share) -> E43.
//  3. BILATERAL: no bilateral basis for the own E74 path (MSG-U-E74).
//  4. OK.
//
// Row identity: rows are ordered product-major in the matrix's product order,
// then F503 [S03,E31], F223 [Z01,E43,E44], bilateral [True,False]; the ids are
// V34-KOMB-001..570 with 384 used (18 id slots per product, 12 used).
// e74CombinationRowId reproduces the exact id so every outcome traces to its row.

import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'

export type E74RequestedType = 'E31' | 'S03'
export type E74Reason = 'Z01' | 'E43' | 'E44'
export type E74ProductKind = 'S' | 'T'
export type E74Phase = 'E02' | 'E03' | 'E04'

export const E74_RESULT = Object.freeze({
  TYPE_MISMATCH: 'Måltyp och den valda produktens typ skiljer. Bygg om med matchande egen produkt.',
  REASON_MISMATCH: 'F223 matchar inte den efterfrågade serien.',
  BILATERAL_MISSING: 'Bilateral grund saknas för den egna E74-vägen.',
  OK: 'Måltyp, anledning och bilateral grund stämmer. Kontrollera återstående profil, identitet och period före datasvar.',
})
export type E74CombinationCode = keyof typeof E74_RESULT

/** Selectable products in the matrix's row order (V34-KOMB product blocks). */
export const E74_SELECTABLE_PRODUCTS = Object.freeze([
  'K120Q', 'L120Q', 'L131', 'L132', 'L349',
  'L633Q', 'L634Q', 'L635Q', 'L636Q', 'L637Q', 'L638Q', 'L639Q', 'L640Q', 'L641Q', 'L642Q',
  'L651Q', 'L652Q', 'L653Q', 'L654Q',
  'L915', 'L916', 'L917', 'L918', 'L919Q', 'L920Q',
  'M350', 'M904Q', 'M908', 'U915', 'U916', 'U917', 'U918',
] as const)
export type E74SelectableProduct = (typeof E74_SELECTABLE_PRODUCTS)[number]

const F503_ORDER: readonly E74RequestedType[] = ['S03', 'E31']
const F223_ORDER: readonly E74Reason[] = ['Z01', 'E43', 'E44']
const BILATERAL_ORDER: readonly boolean[] = [true, false]
/** Each product block reserves 18 row ids in v57; the first 12 are used
 * (e.g. K120Q 001..012, L120Q 019..030, ..., U918 559..570). */
const KOMB_ID_STRIDE = 18

/** Products whose E31 use is settlement (E03) instead of metering report (E02). */
const E03_PRODUCTS: ReadonlySet<string> = new Set(['L920Q'])

export type E74ProductFacts = Readonly<{
  productCode: string
  /** Tidsserieprodukter ProductMessName (E31, S03 or S04). */
  messageCode: string
  /** S = month/year class (LOD Z58), T = quarter-hour class. */
  kind: E74ProductKind
  /** F502 for the selected product (U-F-062-1-14/E74). */
  phase: E74Phase
  tuple: readonly [string, string, string, string, string]
  identityFields: readonly string[]
}>

export function e74ProductFacts(productCode: string): E74ProductFacts | null {
  if (!(E74_SELECTABLE_PRODUCTS as readonly string[]).includes(productCode)) return null
  const row = UTILTS_TIME_SERIES_PRODUCTS.find(entry => entry.productCode === productCode)
  if (!row) return null
  const lod = row.tuple[3]
  const kind: E74ProductKind = lod === 'Z58' ? 'S' : 'T'
  const phase: E74Phase = row.messageCode === 'E31' ? (E03_PRODUCTS.has(productCode) ? 'E03' : 'E02') : 'E04'
  return Object.freeze({
    productCode, messageCode: row.messageCode, kind, phase, tuple: row.tuple,
    identityFields: row.identityFields,
  })
}

/** R-E31-223-006: the requested series' own reason. */
export function e74ReasonFor(requested: E74RequestedType, kind: E74ProductKind): E74Reason {
  if (requested === 'S03') return 'Z01'
  return kind === 'T' ? 'E44' : 'E43'
}

/** R-E31-254-006-SVAR: E01 for S03 and E31 final shares, E02 for E31 daily settlement. */
export function e74SettlementMethodFor(requested: E74RequestedType, kind: E74ProductKind): 'E01' | 'E02' {
  return requested === 'E31' && kind === 'T' ? 'E02' : 'E01'
}

export type E74CombinationInput = Readonly<{
  product: string
  f503: string
  f223: string
  bilateralBasis: boolean
  f502: string
  kind: string
}>

export type E74CombinationOutcome = Readonly<{
  ok: boolean
  code: E74CombinationCode
  result: string
  rowId: string | null
}>

export function e74CombinationRowId(product: string, f503: string, f223: string, bilateral: boolean): string | null {
  const p = (E74_SELECTABLE_PRODUCTS as readonly string[]).indexOf(product)
  const t = F503_ORDER.indexOf(f503 as E74RequestedType)
  const r = F223_ORDER.indexOf(f223 as E74Reason)
  const b = BILATERAL_ORDER.indexOf(bilateral)
  if (p < 0 || t < 0 || r < 0 || b < 0) return null
  const within = (t * F223_ORDER.length + r) * BILATERAL_ORDER.length + b
  const index = p * KOMB_ID_STRIDE + within + 1
  return `V34-KOMB-${String(index).padStart(3, '0')}`
}

/**
 * Pure V34-KOMB decision. Inputs outside the table domain (unknown product,
 * F503 other than E31/S03, F223 outside Z01/E43/E44, F502/kind contradicting
 * the catalogue) throw: they are not a table outcome and must not be guessed.
 */
export function validateE74Combination(input: E74CombinationInput): E74CombinationOutcome {
  const facts = e74ProductFacts(input.product)
  if (!facts) throw new Error('utilts_e74_product_not_selectable')
  if (!F503_ORDER.includes(input.f503 as E74RequestedType)) throw new Error('utilts_e74_requested_type_unsupported')
  if (!F223_ORDER.includes(input.f223 as E74Reason)) throw new Error('utilts_e74_reason_code_unsupported')
  if (input.f502 !== facts.phase) throw new Error('utilts_e74_product_phase_mismatch')
  if (input.kind !== facts.kind) throw new Error('utilts_e74_product_kind_mismatch')
  const rowId = e74CombinationRowId(input.product, input.f503, input.f223, input.bilateralBasis)
  const requested = input.f503 as E74RequestedType
  let code: E74CombinationCode
  if (facts.messageCode !== requested) code = 'TYPE_MISMATCH'
  else if (input.f223 !== e74ReasonFor(requested, facts.kind)) code = 'REASON_MISMATCH'
  else if (!input.bilateralBasis) code = 'BILATERAL_MISSING'
  else code = 'OK'
  return Object.freeze({ ok: code === 'OK', code, result: E74_RESULT[code], rowId })
}
