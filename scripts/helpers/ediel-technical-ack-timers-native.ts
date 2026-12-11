// A-KVITTENSKLOCKOR (steg 8 del 2): an inbound CONTRL-requiring source opens, beside
// the contrl_due/aperak_due watch from local ingress, the normal CONTRL clock
// (CONTRL-FRIST-3MIN from ingress) and the outer clock from the sender's UNB time.
import { expect } from 'vitest'
import { EDIEL_ACK_DEADLINE_MINUTES } from '@/lib/ediel/specRegistry'
import { contrlNormalDeadlineMinutesAt, unbSenderInstant } from '@/lib/ediel/sla/createAckTimers'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'

/** PRODAT-MOTT-313-KRAV (P 26.A r4 §2.6 s. 44, V2-313, active for received PRODAT):
 * an omitted 313 (kvittensbegäran) is no field error. The caller supplies the actual
 * selected policy, the complete wire, its 313 omission and its own effect probes. */
export function expectOmitted313Accepted(input: { policy: Parameters<typeof validateCanonicalPolicyFields>[0]['policy'] | null | undefined; complete: string; omitted: string; effects: () => unknown }) {
  const before = input.effects()
  expect(input.policy).toBeTruthy(); expect(input.omitted).not.toBe(input.complete)
  const issues = validateCanonicalPolicyFields({ policy: input.policy!, rawPayload: input.omitted, rawSegments: tokenizeEdifact(input.omitted).segments.map(s => s.raw) })
  expect(issues.filter(i => i.blocking || i.severity === 'error'), JSON.stringify(issues)).toEqual([])
  expect(issues.some(i => i.prodatDiagnostic?.kind === 'field' && i.prodatDiagnostic.fieldNumber === '313')).toBe(false)
  expect(input.effects()).toEqual(before)
}

export function expectTechnicalAckTimers(timers: Record<string, unknown>[], message: { message_received_at: string | null; raw_payload: string | null }, ingressMinutes: number) {
  expect(timers.map(t => t.timer_type).sort()).toEqual(['aperak_due', 'contrl_due', 'contrl_normal_due', 'contrl_sender_due'])
  const received = Date.parse(message.message_received_at!), sender = unbSenderInstant(message.raw_payload)
  expect(sender).not.toBeNull()
  const due: Record<string, number> = { aperak_due: received + ingressMinutes * 60000, contrl_due: received + ingressMinutes * 60000,
    contrl_normal_due: received + contrlNormalDeadlineMinutesAt(message.message_received_at!) * 60000,
    contrl_sender_due: Date.parse(sender!) + EDIEL_ACK_DEADLINE_MINUTES * 60000 }
  for (const timer of timers) expect(Date.parse(String(timer.due_at)), String(timer.timer_type)).toBe(due[String(timer.timer_type)])
}
