// lib/partner-api/poaScope.ts
//
// What a fullmakt uploaded through the partner API covers (owner decision
// 2026-12-19): the same rights as every other fullmakt. A supplier-switch
// fullmakt covers the switch and getting information: customer and facility
// data from the grid owner, including requesting the anläggnings-id, and the
// current contract from the current supplier, including binding and notice end
// and when the customer can switch. When the partner states that the customer
// also allowed facility lookup, metering data is added. A move-out fullmakt
// keeps its own scope and gets no switch or information rights here.
//
// The partner's PDF is not Gridex's signed text. The scope list is therefore
// frozen as declared by the partner for its uploaded document, and the
// database records that basis (gridex_partner_poa_scope_snapshot_v1,
// 20261219570000). The coverage of the list is the shared rule in
// lib/customers/poaPurposes. Pure: no server or database access.

import { POA_PURPOSE_LABELS, poaPurposeKeysFromScopes, type PoaPurposeKey } from '@/lib/customers/poaPurposes'

export type PartnerPoaTransactionType = 'SWITCH' | 'MOVE_OUT'

/** Stored scope per partner transaction type; a move-out never grants switch scope (OPS-1811-25). */
export const PARTNER_POA_SCOPE_BY_TRANSACTION = { SWITCH: 'supplier_switch', MOVE_OUT: 'move_out' } as const

export class PartnerPoaScopeError extends Error {
  constructor(message: string, readonly code: string) {
    super(message)
    this.name = 'PartnerPoaScopeError'
  }
}

/** The optional `facility_information_lookup` flag: absent or null is false; anything but a boolean is refused. */
export function partnerPoaFacilityLookup(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'boolean') return value
  throw new PartnerPoaScopeError('facility_information_lookup must be true or false.', 'poa_facility_lookup_invalid')
}

/**
 * The frozen scope list of a partner fullmakt. Supplier switch: ['supplier_switch'],
 * plus 'facility_information_lookup' when the partner states it. Move-out: no list
 * (the row keeps scope 'move_out' and gives no information rights); facility lookup
 * is refused with a move-out.
 */
export function partnerPoaSignedScopes(transactionType: PartnerPoaTransactionType, facilityLookup: boolean): string[] {
  if (transactionType === 'MOVE_OUT') {
    if (facilityLookup) {
      throw new PartnerPoaScopeError('facility_information_lookup can only be sent with transaction_type SWITCH.', 'poa_facility_lookup_requires_switch')
    }
    return []
  }
  return facilityLookup ? ['supplier_switch', 'facility_information_lookup'] : ['supplier_switch']
}

/** The partner's declaration as stored in evidence_payload.scope_declaration; the database completes and checks it. */
export function partnerPoaScopeDeclaration(facilityLookup: boolean) {
  return { facility_information_lookup: facilityLookup }
}

export type PartnerPoaPurpose = { code: PoaPurposeKey; text: string }

/** What the stored scope list covers, in the fixed order and with the shared customer wording. */
export function partnerPoaPurposes(scopes: readonly unknown[]): PartnerPoaPurpose[] {
  return poaPurposeKeysFromScopes(scopes).map((code) => ({ code, text: POA_PURPOSE_LABELS[code] }))
}

/** True when a stored list holds exactly the expected scopes (order and duplicates ignored). */
export function sameScopeList(stored: unknown, expected: readonly string[]): boolean {
  if (!Array.isArray(stored)) return expected.length === 0
  const normalized = Array.from(new Set(stored.filter((scope): scope is string => typeof scope === 'string')
    .map((scope) => scope.trim().toLowerCase()).filter(Boolean))).sort()
  const wanted = Array.from(new Set(expected)).sort()
  return normalized.length === wanted.length && normalized.every((scope, index) => scope === wanted[index])
}

/** Staff wording for a fullmakt whose scope list the partner declared for its own uploaded document. */
export const PARTNER_DECLARED_SCOPE_NOTE = 'Omfattningen är angiven av partnern för partnerns uppladdade dokument, inte Gridex signerade fullmaktstext. Kontrollera dokumentet.'

/** True when the stored fullmakt's scope list is the partner's declaration (20261219570000). */
export function isPartnerDeclaredPoaScope(poa: Record<string, unknown> | null | undefined): boolean {
  const summary = poa?.scope_summary
  return Boolean(summary && typeof summary === 'object' && !Array.isArray(summary)
    && (summary as Record<string, unknown>).scope_basis === 'partner_declared')
}
