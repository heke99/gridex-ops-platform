import 'server-only'
import { supabaseService } from '@/lib/supabase/service'

// 6A (samlad åtgärdsplan 2026-12-19, 4.2): revoking a fullmakt, for staff and
// for the customer, through one database command
// (gridex_revoke_power_of_attorney_v1, migration 20261219421000). The caller
// has verified the staff permission in the company, or the portal customer's
// binding to the customer, before calling. Replay-safe: an already revoked
// fullmakt returns its first revocation time.

export type PoaRevocationActor =
  | { kind: 'staff'; userId: string; reason: string }
  | { kind: 'customer'; portalUserId: string | null; reason?: string | null }

export type PoaRevocationResult = { powerOfAttorneyId: string; revokedAt: string; replayed: boolean }

export type PoaRevocationErrorCode =
  | 'poa_not_found'
  | 'power_of_attorney_ended'
  | 'poa_revocation_reason_required'
  | 'poa_revocation_reason_too_long'
  | 'poa_revocation_failed'

const KNOWN: ReadonlySet<string> = new Set(['poa_not_found', 'power_of_attorney_ended', 'poa_revocation_reason_required', 'poa_revocation_reason_too_long'])

export const POA_REVOCATION_MESSAGES: Record<PoaRevocationErrorCode, string> = {
  poa_not_found: 'Fullmakten hittades inte för kunden.',
  power_of_attorney_ended: 'Fullmakten har redan upphört på annat sätt (utgången, ersatt eller avslagen) och kan inte återkallas.',
  poa_revocation_reason_required: 'Ange ett skäl för återkallelsen (minst 10 tecken).',
  poa_revocation_reason_too_long: 'Skälet får vara högst 1000 tecken.',
  poa_revocation_failed: 'Fullmakten kunde inte återkallas. Läs om sidan och försök igen.',
}

export class PoaRevocationError extends Error {
  constructor(readonly code: PoaRevocationErrorCode) {
    super(POA_REVOCATION_MESSAGES[code])
    this.name = 'PoaRevocationError'
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

export async function revokePowerOfAttorney(input: {
  companyId: string
  customerId: string
  powerOfAttorneyId: string
  actor: PoaRevocationActor
  requestId?: string | null
}, rpc: Rpc = (name, args) => supabaseService.rpc(name, args)): Promise<PoaRevocationResult> {
  if (![input.companyId, input.customerId, input.powerOfAttorneyId].every((value) => UUID.test(value))) {
    throw new PoaRevocationError('poa_not_found')
  }
  const reason = input.actor.reason?.trim() || null
  if (input.actor.kind === 'staff' && (!reason || reason.length < 10)) throw new PoaRevocationError('poa_revocation_reason_required')
  if (reason && reason.length > 1000) throw new PoaRevocationError('poa_revocation_reason_too_long')
  const actorUserId = input.actor.kind === 'staff' ? input.actor.userId : input.actor.portalUserId
  const { data, error } = await rpc('gridex_revoke_power_of_attorney_v1', {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_power_of_attorney_id: input.powerOfAttorneyId,
    p_actor_kind: input.actor.kind,
    p_actor_user_id: actorUserId && UUID.test(actorUserId) ? actorUserId : null,
    p_reason: reason,
    p_request_id: input.requestId ?? null,
  })
  if (error) {
    const code = String(error.message ?? '')
    throw new PoaRevocationError(KNOWN.has(code) ? code as PoaRevocationErrorCode : 'poa_revocation_failed')
  }
  const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  if (row.power_of_attorney_id !== input.powerOfAttorneyId || row.status !== 'revoked' || typeof row.revoked_at !== 'string') {
    throw new PoaRevocationError('poa_revocation_failed')
  }
  return { powerOfAttorneyId: input.powerOfAttorneyId, revokedAt: row.revoked_at, replayed: row.replayed === true }
}
