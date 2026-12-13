import type { CanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'

// Steg 8 (PR-F): the final canonical UTILTS decision of one invocation rides on
// that invocation's result object, keyed by identity. It is not a property of the
// result, so it never enters JSON, a spread copy, an event payload or the database:
// callers in the same invocation read the final result instead of evaluating
// again, and no later invocation can reuse it (owner decision M-06).
//
// The attached decision is informational only. It must never gate an ACK, a
// business effect, a persistence write or an authorization decision: those are
// owned by the flow that recorded it. Callers may only use it for notes and
// reporting. It is bound to the source's company and message id, and a read
// with any other scope returns null.
type Attached = { decision: CanonicalRuntimeDecision; companyId: string; messageId: string }
const finalDecisions = new WeakMap<object, Attached>()

export type UtiltsFinalDecisionScope = { companyId: string | null | undefined; messageId: string | null | undefined }

export function withUtiltsFinalDecision<T extends object>(result: T, decision: CanonicalRuntimeDecision | null | undefined, scope: UtiltsFinalDecisionScope): T {
  if (decision && scope.companyId && scope.messageId) finalDecisions.set(result, { decision, companyId: scope.companyId, messageId: scope.messageId })
  return result
}

/** The final decision attached to this exact result for this company and message. */
export function readUtiltsFinalDecision(result: unknown, scope: UtiltsFinalDecisionScope): CanonicalRuntimeDecision | null {
  if (result === null || typeof result !== 'object') return null
  const attached = finalDecisions.get(result)
  return attached && attached.companyId === scope.companyId && attached.messageId === scope.messageId ? attached.decision : null
}

/** Moves the attachment to the caller's own result object in the same invocation. */
export function passUtiltsFinalDecision<T extends object>(from: unknown, to: T): T {
  const attached = from !== null && typeof from === 'object' ? finalDecisions.get(from) : undefined
  if (attached) finalDecisions.set(to, attached)
  return to
}
