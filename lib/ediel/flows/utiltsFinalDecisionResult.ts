import type { CanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'

// Steg 8 (PR-F): the final canonical UTILTS decision of one invocation rides on
// that invocation's result object, keyed by identity. It is not a property of the
// result, so it never enters JSON, a spread copy, an event payload or the database:
// callers in the same invocation read the final result instead of evaluating
// again, and no later invocation can reuse it (owner decision M-06).
const finalDecisions = new WeakMap<object, CanonicalRuntimeDecision>()

export function withUtiltsFinalDecision<T extends object>(result: T, decision: CanonicalRuntimeDecision | null | undefined): T {
  if (decision) finalDecisions.set(result, decision)
  return result
}

export function readUtiltsFinalDecision(result: unknown): CanonicalRuntimeDecision | null {
  return result !== null && typeof result === 'object' ? finalDecisions.get(result) ?? null : null
}
