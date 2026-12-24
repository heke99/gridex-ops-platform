// r4456: SV.04. Read-only ordering of pending CONTRL work for one company.
// Both receipt times must come from the same original. Never use a later
// database insert as evidence that the mail arrived at that instant.
import type { EdielMessageRow } from '@/lib/ediel/types'
import { instant } from '@/lib/ediel/rules/tid'
import { instantMicros } from '@/lib/time/instantMicros'
import { addEdielAckDeadline } from '@/lib/ediel/ackDeadline'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { buildAckTimerPlan, unbSenderInstant } from './createAckTimers'

function earlier(a: string, b: string) {
  return instantMicros(a)! <= instantMicros(b)! ? a : b
}

export function previewContrlPriority(companyId: string, environment: 'test' | 'production',
  rows: readonly { message: EdielMessageRow; ediReceivedAt: string | null }[]) {
  const seen = new Set<string>()
  const pending = []
  for (const { message, ediReceivedAt } of rows) {
    if (!companyId.trim() || message.company_id !== companyId || message.environment !== environment ||
        message.direction !== 'inbound' || !message.id || seen.has(message.id)) throw new Error('Kontrollera kvittensens ursprung.')
    seen.add(message.id)
    if (!message.requires_contrl || message.contrl_status !== 'pending') continue

    const raw = message.raw_payload
    const singleEnvelope = raw && tokenizeEdifact(raw).segments.filter(s => s.tag === 'UNB').length === 1 ? raw : null
    const identity = { messageId: message.id, canSend: false as const }
    const receipts = [message.message_received_at, ediReceivedAt].filter((v): v is string => v != null)
    if (!receipts.length) {
      const sentAt = unbSenderInstant(singleEnvelope)
      const contrlDeadline = sentAt ? addEdielAckDeadline(new Date(sentAt)).toISOString() : null
      pending.push({ ...identity, targetAt: contrlDeadline, contrlDeadline, aperakDeadline: null, needsReview: true })
      continue
    }
    receipts.forEach(value => instant(value))
    const received = receipts.reduce(earlier)
    const plan = buildAckTimerPlan({ ...message, raw_payload: singleEnvelope, message_received_at: received })
    const contrlDeadline = plan.contrlSenderDueAt && earlier(plan.contrlSenderDueAt, plan.contrlDueAt)
    pending.push({ ...identity, contrlDeadline, aperakDeadline: plan.aperakDueAt,
      targetAt: contrlDeadline ? earlier(plan.contrlNormalDueAt, contrlDeadline) : plan.contrlNormalDueAt,
      needsReview: !contrlDeadline || !plan.senderSentAt || instantMicros(plan.senderSentAt)! > instantMicros(received)! })
  }
  // Missing times require immediate review. Keep input order for ties.
  return pending.sort((a, b) => {
    if (!a.targetAt || !b.targetAt) return Number(!!a.targetAt) - Number(!!b.targetAt)
    const x = instantMicros(a.targetAt)!, y = instantMicros(b.targetAt)!
    return x < y ? -1 : x > y ? 1 : 0
  })
}
