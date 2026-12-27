import { captureOwnedE66TechnicalSyntax } from '@/lib/ediel/ack/durableE66TechnicalRejection'
import { prepareSourceAckDraft } from '@/lib/ediel/ack/prepareSourceAckDraft'
import { technicalSyntaxAckQualification } from '@/lib/ediel/ack/technicalSyntaxAuthority'
import { readExistingAckBeforeDraft } from '@/lib/ediel/core/ackDraftSource'
import { withActiveInboundServiceRejections, type InboundServiceFinding } from '@/lib/ediel/core/inboundServiceChecks'
import { createCanonicalAckMessage } from '@/lib/ediel/core/kernel'
import { inboundServiceModesForSource } from '@/lib/ediel/core/savedSyntaxDecision'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { createAckTimersForMessage } from '@/lib/ediel/sla/createAckTimers'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { findInterchangeReferenceReuse, SAME_MAIL_DEADLINE } from '@/lib/inbound-mail/interchangeReferenceReuse'

export type DurableE66Contrl = {
  /** The one positive CONTRL, or null when it must not be written. */
  ack: EdielMessageRow | null
  withheld: 'scope' | 'syntax' | 'reused' | null
  /** The reused reference. It is answered with a negative CONTRL instead. */
  reuse?: readonly InboundServiceFinding[]
}

/** Without a saved technical decision no reply can exist yet. */
const readExistingContrl = (reply: Parameters<typeof prepareSourceAckDraft>[0]) =>
  readExistingAckBeforeDraft({ ...reply, outcome: undefined, ackScope: 'interchange' }).catch((error: unknown) => {
    const cause = error instanceof Error ? error.cause as { message?: unknown } | null | undefined : null
    if (String(cause?.message ?? '').includes('ediel_historical_technical_ack_basis_unavailable')) return null
    throw error
  })

/**
 * Draft the one positive CONTRL of a queued E66 before anything is matched,
 * stored or held. CONTRL only answers for the syntax, so it must not wait for a
 * person or for the values. The qualification never queues it: that belongs to
 * queueDraftedE66Replies. Nothing is drafted when the syntax is not proven or
 * the interchange reference is reused.
 */
export async function draftDurableE66Contrl(message: EdielMessageRow, actorUserId: string, checkTime?: () => void): Promise<DurableE66Contrl> {
  const companyId = message.company_id
  if (!companyId || !message.raw_payload || !message.inbound_email_message_id) return { ack: null, withheld: 'scope' }
  const reply = { actorUserId, sourceMessage: message, ackFamily: 'CONTRL' as const, outcome: 'positive' as const }
  checkTime?.()
  const baseSyntax = validateEdifactSyntax({
    ...message, status: 'received', syntax_check_status: 'not_checked', validation_report: {}, failure_reason: null,
  })
  checkTime?.()
  const modes = await inboundServiceModesForSource(message)
  checkTime?.()
  const syntax = withActiveInboundServiceRejections(baseSyntax, message.raw_payload, modes)
  if (!syntax.ok || syntax.grammarQualification === 'unavailable') return { ack: null, withheld: 'syntax' }
  checkTime?.()
  const retained = await readExistingContrl(reply)
  // A prior turn can have saved a negative CONTRL for UNB reuse without
  // finishing the claim. Prove the reuse again before replaying that answer.
  if (!retained || retained.ack_outcome !== 'positive') {
    checkTime?.()
    const wire = tokenizeEdifact(message.raw_payload)
    const unb = wire.segments.find(segment => segment.tag === 'UNB')
    if (!unb || segmentComposite(unb, 2, wire.una)[0] !== message.sender_ediel_id ||
        segmentComposite(unb, 5, wire.una)[0] !== message.interchange_reference) {
      if (retained) throw new Error('blocked_final_ack_exists')
      return { ack: null, withheld: 'scope' }
    }
    const reuse = await findInterchangeReferenceReuse({
      checkTime, requireOwnReception: true, inboundEmailMessageId: message.inbound_email_message_id, environment: message.environment,
      senderEdielId: message.sender_ediel_id, interchangeReference: message.interchange_reference,
    }).catch(cause => {
      if (cause === SAME_MAIL_DEADLINE) throw cause
      throw new Error('e66_peak_review_interchange_unproven', { cause })
    })
    checkTime?.()
    if (reuse.length) return { ack: null, withheld: 'reused', reuse }
    if (retained) throw new Error('blocked_final_ack_exists')
    const captured = await captureOwnedE66TechnicalSyntax(message, actorUserId, undefined, checkTime)
    const evidence = technicalSyntaxAckQualification({
      evidence: captured.evidence, companyId, environment: message.environment, sourceMessageId: message.id,
    })
    if (evidence?.syntaxDecision !== 'accepted' || evidence.sourceHash !== captured.hash) {
      throw new Error('e66_contrl_syntax_unqualified')
    }
  }
  // The queue bypasses the mail pipeline. The clocks make a late CONTRL visible
  // even when the content is held.
  await createAckTimersForMessage({ actorUserId, message, checkTime })
  if (retained) return { ack: retained, withheld: null }
  checkTime?.()
  const prepared = await prepareSourceAckDraft(reply)
  if (prepared.kind === 'existing') return { ack: prepared.message, withheld: null }
  checkTime?.()
  const ack = await createCanonicalAckMessage({ ...reply, draft: prepared.draft, checkTime })
  return { ack, withheld: null }
}
