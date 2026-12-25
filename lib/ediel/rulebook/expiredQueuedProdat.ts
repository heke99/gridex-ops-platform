// r4456: V03, J10, J11. Diagnostic only, after the attempt was refused.
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { AUTHORITATIVE_EDIEL_GUIDES } from '@/lib/ediel/rulebook/guideRegistry'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import type { EdielMessageRow } from '@/lib/ediel/types'

/** A mismatch can also mean corrupt evidence. Only label a known, expired
 * physical UNH. The stored profile and untrusted error text are insufficient. */
export function expiredQueuedProdat(message: EdielMessageRow | null, error: unknown): string | null {
  if (
    !(error instanceof Error) ||
    error.message !== 'ediel_send_original_rule_pack_mismatch' ||
    message?.direction !== 'outbound' ||
    message.message_family !== 'PRODAT' ||
    !message.raw_payload
  )
    return null
  try {
    const { segments, una } = tokenizeEdifact(message.raw_payload)
    const headers = segments.filter((segment) => segment.tag === 'UNH')
    if (headers.length !== 1) return null
    const type = segmentComposite(headers[0], 2, una)
    const current = selectRulebookVersion({ family: 'PRODAT', asOf: new Date() })
    const expected = current.messageTypeToken.split(':')
    if (type.length !== expected.length || type.slice(0, 4).some((part, i) => part !== expected[i])) return null
    const prior = AUTHORITATIVE_EDIEL_GUIDES.find((g) => g.family === 'PRODAT' && g.associationAssignedCode === type[4])
    if (!prior?.effectiveTo || prior.effectiveTo >= current.effectiveFrom) return null
    return 'Meddelandet är skrivet med en PRODAT-utgåva som inte gäller i dag. Gör ett nytt underlag.'
  } catch {
    // Diagnostic failure must never replace a refusal.
    return null
  }
}
