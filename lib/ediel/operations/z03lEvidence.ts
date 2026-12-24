// Underlaget för en skickad Z03L i ett bolag: vår sändtid, nätföretagets kvittenser och Z04L
// med samma ärendereferens. Läses av T25-, T05- och KQ7-bevakningen (z03lDeadlineWatch) och av
// T24-bevakningen (switchT24Watch), så att båda räknar från samma styrkta mottagning.
import { z } from 'zod'
import { reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'
import { unbSenderInstant } from '@/lib/ediel/sla/createAckTimers'
import { instantMicros } from '@/lib/time/instantMicros'

const receipt = z.object({ id: z.string().uuid(), family: z.enum(['CONTRL', 'APERAK']), outcome: z.string().nullable(),
  receivedAt: z.string(), rawPayload: z.string().nullable() })
const confirmation = z.object({ id: z.string().uuid(), receivedAt: z.string(), rawPayload: z.string().nullable() })
const evidence = z.object({
  sentAt: z.string().nullable(), withdrawn: z.boolean(), meteringPointId: z.string().uuid().nullable(),
  environment: z.enum(['test', 'production']).nullable(), originalMessageId: z.string().uuid().nullable(),
  receipts: z.array(receipt), confirmations: z.array(confirmation),
})
export type Z03lEvidence = z.infer<typeof evidence>
export type Z03lReception = { at: string, basis: 'receipt_declared' | 'receipt_arrival', messageId: string }

export const micros = (at: string) => {
  const value = instantMicros(at)
  if (value === null) throw new Error('z03l_deadline_time_invalid')
  return value
}

/** Senaste styrkta tidpunkt då nätföretaget hade tagit emot Z03L, enligt en kvittens. */
export function receptionFrom(sentAt: string, row: { id: string, receivedAt: string, rawPayload: string | null }): Z03lReception | null {
  if (micros(row.receivedAt) < micros(sentAt)) return null
  const declared = unbSenderInstant(row.rawPayload)
  // UNB har minutprecision. En minut som började före sändningen räknas från sändningen.
  if (declared && micros(declared) <= micros(row.receivedAt) && micros(declared) + BigInt(60_000_000) > micros(sentAt)) {
    return { at: micros(declared) < micros(sentAt) ? sentAt : declared, basis: 'receipt_declared', messageId: row.id }
  }
  return { at: row.receivedAt, basis: 'receipt_arrival', messageId: row.id }
}

export function provenReception(input: Z03lEvidence): Z03lReception | null {
  if (!input.sentAt) return null
  const found = input.receipts.map(row => receptionFrom(input.sentAt!, row)).filter(row => row !== null)
  return found.sort((a, b) => (micros(a.at) < micros(b.at) ? -1 : 1)).at(0) ?? null
}

export async function readZ03lEvidence(companyId: string, requestId: string): Promise<Z03lEvidence | null> {
  const { data, error } = await reviewRpc('gridex_z03l_reception_v1', { p_company_id: companyId, p_request_id: requestId })
  if (error) throw error
  return data === null || data === undefined ? null : evidence.parse(data)
}
