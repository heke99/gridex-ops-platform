import type { EdielMessageRow } from '@/lib/ediel/types'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { supabaseService } from '@/lib/supabase/service'
import { edielAckDeadlineMinutesAt } from '@/lib/ediel/ackDeadline'
import { param } from '@/lib/ediel/rules/registry'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'
import { canonicalAckRequirementsForFamilyCode } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { instant } from '@/lib/ediel/rules/tid'
import { type AckObservation, compareExchangeReceipt, matchesZ01Original, preserveFraction, reviewZ01 } from './ackFollowUp'

export type EdielAckTimerPlan = {
  receiptReview?: ReturnType<typeof compareExchangeReceipt>
  syntaxAction?: 'Omgående Direkt' | null
  z01Response?: ReturnType<typeof reviewZ01> | null
  receivedAt: string
  contrlDueAt: string
  aperakDueAt: string
  warningAt: string
  criticalAt: string
  expiredAt: string
  finalApprovalDeadline: string | null
  anchorKind: 'local_ingress_at' | 'local_record_created_at'
  anchorCertainty: 'observed' | 'uncertain'
  /** A-KVITTENSKLOCKOR: CONTRL normally within CONTRL-FRIST-3MIN from arrival at the EDI converter (local ingress). */
  contrlNormalDueAt: string
  contrlNormalMinutes: number
  /** A-KVITTENSKLOCKOR: CONTRL at the latest ACK-FRIST-30MIN from the sender's UNB/0017:0019 (Swedish local time); null when unreadable. */
  senderSentAt: string | null
  contrlSenderDueAt: string | null
}

export const CONTRL_NORMAL_DEADLINE_RULE_ID = 'CONTRL-FRIST-3MIN' as const

/** The normal CONTRL time in minutes at `at` (rule CONTRL-FRIST-3MIN). Fail closed. */
export function contrlNormalDeadlineMinutesAt(at: Date | string): number {
  const enhet: string = param(CONTRL_NORMAL_DEADLINE_RULE_ID, 'enhet', at)
  if (enhet !== 'minuter') throw new Error(`contrl_normal_deadline_unit_unsupported:${enhet}`)
  const langd: number = param(CONTRL_NORMAL_DEADLINE_RULE_ID, 'langd', at)
  if (!Number.isSafeInteger(langd) || langd <= 0) throw new Error(`contrl_normal_deadline_invalid:${String(langd)}`)
  return langd
}

/** The sender's interchange time (UNB/0017 YYMMDD and 0019 HHMM, Swedish local time). Null when absent or invalid. */
export function unbSenderInstant(rawPayload: string | null | undefined): string | null {
  try {
    const { segments, una } = tokenizeEdifact(rawPayload)
    const unb = segments.find(segment => segment.tag === 'UNB')
    if (!unb) return null
    const [date, time] = segmentComposite(unb, 4, una)
    if (!/^\d{6}$/.test(date ?? '') || !/^\d{4}$/.test(time ?? '')) return null
    return stockholmLocalToUtc({ year: 2000 + Number(date.slice(0, 2)), month: Number(date.slice(2, 4)), day: Number(date.slice(4, 6)),
      hour: Number(time.slice(0, 2)), minute: Number(time.slice(2, 4)) }).toISOString()
  } catch {
    return null
  }
}

function addMinutes(iso: string, minutes: number): string {
  try {
    return preserveFraction(new Date(instant(iso).epochMs + minutes * 60_000), iso)
  } catch {
    throw new Error('ack_timer_anchor_invalid')
  }
}

export function buildAckTimerPlan(message: EdielMessageRow, params?: { testRunStartedAt?: string | null }): EdielAckTimerPlan {
  const receivedAt = message.message_received_at ?? message.created_at
  if (!receivedAt) throw new Error('ack_timer_anchor_invalid')
  const anchor = new Date(receivedAt)
  if (!Number.isFinite(anchor.getTime())) throw new Error('ack_timer_anchor_invalid')
  const dueAt = addMinutes(receivedAt, edielAckDeadlineMinutesAt(anchor))
  const contrlNormalMinutes = contrlNormalDeadlineMinutesAt(anchor)
  const senderSentAt = unbSenderInstant(message.raw_payload)
  return {
    contrlNormalDueAt: addMinutes(receivedAt, contrlNormalMinutes),
    contrlNormalMinutes,
    senderSentAt,
    contrlSenderDueAt: senderSentAt ? addMinutes(senderSentAt, edielAckDeadlineMinutesAt(new Date(senderSentAt))) : null,
    receivedAt,
    anchorKind: message.message_received_at ? 'local_ingress_at' : 'local_record_created_at',
    anchorCertainty: message.message_received_at ? 'observed' : 'uncertain',
    contrlDueAt: dueAt,
    aperakDueAt: dueAt,
    warningAt: addMinutes(dueAt, -10),
    criticalAt: addMinutes(dueAt, -5),
    expiredAt: dueAt,
    finalApprovalDeadline: params?.testRunStartedAt ? addMinutes(params.testRunStartedAt, 24 * 60) : null,
  }
}

export async function createAckTimersForMessage(params: {
  actorUserId: string
  message: EdielMessageRow
  checkTime?: () => void
  testRunStartedAt?: string | null
  /** Optional independently verified observations for a single transaction. */
  z01Evidence?: (NonNullable<Parameters<typeof reviewZ01>[0]> & { exchangeLog?: AckObservation }) | null
}): Promise<EdielAckTimerPlan | null> {
  const shouldCreateTimers = params.message.direction === 'inbound' && params.message.message_standard === 'edifact'

  if (!shouldCreateTimers) return null
  params.checkTime?.()
  const requirements = canonicalAckRequirementsForFamilyCode({ family: params.message.message_family, code: params.message.message_code })
  // The local timer event records a requirement, never proof of a send.
  // Local ingress is not a verified K02 for the legal recipient.
  const evidence = params.z01Evidence
  const original = params.message
  const matches = evidence && evidence.scope.company === original.company_id
    && evidence.scope.original === original.id && evidence.scope.environment === original.environment
    && evidence.scope.transaction === original.transaction_reference
    && matchesZ01Original(original.raw_payload, evidence.scope, evidence.subtype)
  const plan: EdielAckTimerPlan = {
    ...buildAckTimerPlan(params.message, { testRunStartedAt: params.testRunStartedAt }),
    receiptReview: matches && original.message_family === 'PRODAT' && original.message_code === 'Z01'
      ? compareExchangeReceipt(evidence) : null,
    syntaxAction: requirements.requiresContrl ? 'Omgående Direkt' : null,
    z01Response: params.message.message_family === 'PRODAT' && params.message.message_code === 'Z01'
      ? reviewZ01(matches ? evidence : null) : null,
  }
  const anchor = { receivedAt: plan.receivedAt, anchorKind: plan.anchorKind, anchorCertainty: plan.anchorCertainty }

  const rows = [
    requirements.requiresContrl
      ? {
          company_id: params.message.company_id ?? null,
          ediel_message_id: params.message.id,
          timer_type: 'contrl_due',
          due_at: plan.contrlDueAt,
          warning_at: plan.warningAt,
          critical_at: plan.criticalAt,
          status: 'open',
          payload: anchor,
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    // A-KVITTENSKLOCKOR: the normal 3-minute CONTRL clock from the EDI converter
    // (only with an observed ingress) and the outer clock from the sender's UNB time.
    requirements.requiresContrl && plan.anchorCertainty === 'observed'
      ? {
          company_id: params.message.company_id ?? null,
          ediel_message_id: params.message.id,
          timer_type: 'contrl_normal_due',
          due_at: plan.contrlNormalDueAt,
          warning_at: addMinutes(plan.contrlNormalDueAt, -1),
          critical_at: plan.contrlNormalDueAt,
          status: 'open',
          payload: { ...anchor, ruleId: CONTRL_NORMAL_DEADLINE_RULE_ID, minutes: plan.contrlNormalMinutes },
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    requirements.requiresContrl && plan.contrlSenderDueAt
      ? {
          company_id: params.message.company_id ?? null,
          ediel_message_id: params.message.id,
          timer_type: 'contrl_sender_due',
          due_at: plan.contrlSenderDueAt,
          warning_at: addMinutes(plan.contrlSenderDueAt, -10),
          critical_at: addMinutes(plan.contrlSenderDueAt, -5),
          status: 'open',
          payload: { senderSentAt: plan.senderSentAt, anchorKind: 'sender_unb_0017_0019', anchorCertainty: 'declared' },
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    requirements.requiresAperak || (requirements.supportsNegativeAperak && params.message.requires_aperak === true)
      ? {
          company_id: params.message.company_id ?? null,
          ediel_message_id: params.message.id,
          timer_type: 'aperak_due',
          due_at: plan.aperakDueAt,
          warning_at: plan.warningAt,
          critical_at: plan.criticalAt,
          status: 'open',
          payload: anchor,
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    plan.finalApprovalDeadline
      ? {
          company_id: params.message.company_id ?? null,
          ediel_message_id: params.message.id,
          timer_type: 'final_approval_deadline',
          due_at: plan.finalApprovalDeadline,
          warning_at: addMinutes(plan.finalApprovalDeadline, -60),
          critical_at: addMinutes(plan.finalApprovalDeadline, -15),
          status: 'open',
          payload: anchor,
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
  ].filter((row): row is NonNullable<typeof row> => Boolean(row))

  if (rows.length > 0) {
    params.checkTime?.()
    const { error } = await supabaseService
      .from('ediel_sla_timers')
      .upsert(rows, { onConflict: 'ediel_message_id,timer_type', ignoreDuplicates: true })
    if (error) throw error
  }

  // The next turn can safely repeat both writes if interrupted between them.
  params.checkTime?.()
  await createEdielMessageEvent({
    checkTime: params.checkTime,
    ...(params.checkTime && original.company_id ? { eventCompanyId: original.company_id, onceKey: 'CONTRL_TIMERS' } : {}),
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    eventType: 'manual_note',
    eventStatus: 'info',
    message: 'SLA-timers prepared for inbound Ediel automation.',
    payload: plan,
  })

  return plan
}
