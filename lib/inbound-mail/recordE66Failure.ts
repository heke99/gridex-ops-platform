import type { DurableE66Scope } from '@/lib/inbound-mail/qualifyDurableE66'
import { supabaseService } from '@/lib/supabase/service'

/** Tells the caller which source and lease the step has taken. */
export type E66Claimed = (sourceId: string, leaseToken: string) => void

/** The database gave up waiting for a lock that another save holds. Nothing is wrong with the file, and nothing was saved. */
export function isLockWait(error: unknown) {
  const { code, message } = (typeof error === 'object' && error !== null ? error : {}) as { code?: unknown; message?: unknown }
  return code === '55P03' || /canceling statement due to lock timeout|could not obtain lock/.test(String(message))
}

/** The most specific database code in the error, never its free text. */
export function failureReason(error: unknown) {
  // The database client also throws plain objects with a message.
  const message = typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : ''
  const parts = message.split(':').map(part => part.trim())
  return parts.reverse().find(part => /^[a-z][a-z0-9_]{2,99}$/.test(part)) ?? 'e66_unexpected_error'
}

/**
 * Run one durable E66 step. A failure is counted on the claimed source, and
 * the database opens a case when it lasts. The caller still gets the error.
 * A wait for a lock is not counted: the file is taken again when its claim ends.
 */
export async function withE66FailureRecord<T>(scope: DurableE66Scope, step: (onClaim: E66Claimed) => Promise<T>): Promise<T> {
  const claim: { sourceId?: string; leaseToken?: string } = {}
  try {
    return await step((sourceId, leaseToken) => { Object.assign(claim, { sourceId, leaseToken }) })
  } catch (error) {
    if (claim.sourceId && claim.leaseToken && !isLockWait(error)) {
      try {
        const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
          name: 'gridex_record_e66_failure_v1',
          args: { p_company: string; p_environment: string; p_mailbox: string; p_source: string; p_actor: string; p_lease: string; p_reason: string },
        ) => PromiseLike<{ error: { message: string } | null }>
        const saved = await rpc('gridex_record_e66_failure_v1', {
          p_company: scope.companyId, p_environment: scope.environment, p_mailbox: scope.mailboxId,
          p_source: claim.sourceId, p_actor: scope.actorUserId, p_lease: claim.leaseToken, p_reason: failureReason(error),
        })
        if (saved.error) console.error('e66_failure_record_failed', saved.error.message)
      } catch {
        // The step's own error is the one to report.
        console.error('e66_failure_record_failed')
      }
    }
    throw error
  }
}
