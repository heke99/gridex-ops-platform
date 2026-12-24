import { createHash } from 'node:crypto'
import { z } from 'zod'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'
import { receivedZ04DConsumptionReference } from './receivedZ04DConsumptionReference'

type Source = Pick<EdielMessageRow, 'id' | 'company_id' | 'environment' | 'message_code' | 'direction' | 'message_family' | 'raw_payload'>
type Lookup = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown, error: unknown }>
const reply = z.object({
  companyId: z.string(), messageId: z.string(), environment: z.string(), payloadHash: z.string(),
  lines: z.array(z.object({ lineIndex: z.number().int().nonnegative(), result: z.enum(['known', 'unknown']) })),
})
const savedReply = reply.omit({ lines: true }).extend({ answered: z.boolean(),
  decision: reply.pick({ payloadHash: true, lines: true }).nullable() })
const unavailable = () => new Error('production_reference_unavailable')

/** The original was decided or answered before, but what was decided about field
 * 319 cannot be proven. A person must look: no new lookup and no other answer. */
export class Z04DReferenceDecisionHold extends Error {
  constructor() { super('production_reference_decision_unproven'); this.name = 'Z04DReferenceDecisionHold' }
}

/** Null when no facility carries a reference that the register can answer. */
function readReferences(message: Source) {
  if (message.direction !== 'inbound' || message.message_family !== 'PRODAT' || message.message_code !== 'Z04') return null
  if (!message.company_id || !message.raw_payload) throw unavailable()
  const { una, segments } = tokenizeEdifact(message.raw_payload)
  const input = { code: 'Z04', una, rawSegments: segments.map(token => token.raw) }
  if (!receivedZ04DConsumptionReference(input, []).undecided.length) return null
  return { input, hash: createHash('sha256').update(message.raw_payload).digest('hex') }
}

/** PM.13. The decision about field 319 is made once for each original. A saved
 * decision is repeated even if the register has changed since. Only an original
 * that was never decided or answered is looked up; `savedOnly` forbids that too. */
export async function decideZ04DReferences(message: Source, savedOnly = false) {
  const own = readReferences(message)
  if (!own) return { issues: [] }
  const { data, error } = await (supabaseService.rpc as unknown as Lookup)('ediel_read_production_reference_decision_v1',
    { p_company_id: message.company_id, p_message_id: message.id, p_environment: message.environment })
  const parsed = savedReply.safeParse(data)
  if (error || !parsed.success) throw unavailable()
  const saved = parsed.data
  if (saved.companyId !== message.company_id || saved.messageId !== message.id || saved.environment !== message.environment) throw unavailable()
  if (saved.payloadHash !== own.hash) throw new Z04DReferenceDecisionHold()
  if (!saved.decision) {
    if (savedOnly || saved.answered) throw new Z04DReferenceDecisionHold()
    return checkZ04DReferences(message)
  }
  if (saved.decision.payloadHash !== own.hash) throw new Z04DReferenceDecisionHold()
  const { issues, undecided } = receivedZ04DConsumptionReference(own.input, saved.decision.lines)
  if (undecided.length) throw new Z04DReferenceDecisionHold()
  return { issues }
}

/** PM.13. Only for the first assessment after syntax and tenant qualification.
 * A read failure must stop the decision. Replays use the stored assessment. */
export async function checkZ04DReferences(message: Source) {
  const own = readReferences(message)
  if (!own) return { issues: [] }
  const { input, hash } = own
  const { data, error } = await (supabaseService.rpc as unknown as Lookup)('ediel_match_production_reference_v1',
    { p_company_id: message.company_id, p_message_id: message.id })
  const parsed = reply.safeParse(data)
  if (error || !parsed.success) throw unavailable()
  const result = parsed.data
  if (result.companyId !== message.company_id || result.messageId !== message.id || result.environment !== message.environment ||
      result.payloadHash !== hash) throw unavailable()
  const { issues, undecided } = receivedZ04DConsumptionReference(input, result.lines)
  if (undecided.length) throw unavailable()
  return { issues }
}

/** Call after assessment, including a fully negative answer. Null means the
 * committed decision has no unknown or missing 319. Repeats return the same task id. */
export async function ensureZ04DReferenceTask(message: Pick<Source, 'company_id'|'id'|'environment'>): Promise<string|null> {
  if (!message.company_id) throw unavailable()
  const { data, error } = await (supabaseService.rpc as unknown as Lookup)('ediel_ensure_production_reference_task_v1',
    { p_company_id: message.company_id, p_message_id: message.id, p_environment: message.environment })
  if (error || (data !== null && typeof data !== 'string')) throw new Error('production_reference_task_unavailable')
  return data
}
