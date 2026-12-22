import { supabaseService } from '@/lib/supabase/service'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `resourceId` is the id the caller asked for, or null when the request names no single object. */
export type AccessDenialResource = { resourceType: string; resourceId: string | null; operation: 'read' | 'queue' | 'execute' }
export type AccessDenial = AccessDenialResource & {
  actorUserId: string
  /** The company the session acts in. Never the company that owns the requested object. */
  companyId: string | null
  reason: string
}

/**
 * The stable code of a refusal: the database's own code word, else the SQLSTATE.
 * Free text is never kept, because a database message can quote the refused value.
 */
export function accessDenialReason(error: unknown): string {
  const { message, code } = (error ?? {}) as { message?: unknown; code?: unknown }
  if (typeof message === 'string' && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(message) && message.length <= 100) return message
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? `sqlstate_${code}` : 'access_not_verified'
}

/**
 * IN.16: one minimal audit row per refused access: who, acting for which company,
 * which object, what they tried and why it was refused. No name, address, query,
 * header or value from the object. The refusal stands even when the row cannot be
 * written, so this never throws.
 */
export async function logAccessDenied(input: AccessDenial): Promise<void> {
  try {
    const { error } = await supabaseService.from('audit_logs').insert({
      actor_user_id: input.actorUserId,
      company_id: input.companyId && UUID.test(input.companyId) ? input.companyId : null,
      entity_type: input.resourceType,
      entity_id: input.resourceId === null ? 'not_specified' : UUID.test(input.resourceId) ? input.resourceId.toLowerCase() : 'invalid_reference',
      action: 'access_denied',
      metadata: { operation: input.operation, reason: input.reason },
    })
    if (error) throw error
  } catch (error) {
    console.error('[access-denied] audit_row_not_written', { resourceType: input.resourceType, reason: input.reason, code: (error as { code?: unknown })?.code ?? null })
  }
}
