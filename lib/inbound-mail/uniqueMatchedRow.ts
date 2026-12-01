import type { InboundEntityMatch } from '@/lib/inbound-mail/inboundMatcher'

/**
 * The business row of a match only when it is unambiguous: status 'matched' with exactly one
 * candidate. Ambiguous/missing matches keep their candidate list as evidence, but no customer,
 * site, grid owner or request key may be taken from the first candidate (OPS-1811-15).
 */
export function uniqueMatchedRow(match: InboundEntityMatch | null | undefined): Record<string, unknown> {
  if (match?.status !== 'matched' || !Array.isArray(match.candidates) || match.candidates.length !== 1) return {}
  const row = match.candidates[0]
  return row && typeof row === 'object' && !Array.isArray(row) ? row : {}
}
