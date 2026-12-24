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
const unavailable = () => new Error('production_reference_unavailable')

/** PM.13. Only for the first assessment after syntax and tenant qualification.
 * A read failure must stop the decision. Replays use the stored assessment. */
export async function checkZ04DReferences(message: Source) {
  const clean = { issues: [] }
  if (message.direction !== 'inbound' || message.message_family !== 'PRODAT' || message.message_code !== 'Z04') return clean
  if (!message.company_id || !message.raw_payload) throw unavailable()
  const { una, segments } = tokenizeEdifact(message.raw_payload)
  const input = { code: 'Z04', una, rawSegments: segments.map(token => token.raw) }
  const required = receivedZ04DConsumptionReference(input, []).undecided
  if (!required.length) return clean
  const hash = createHash('sha256').update(message.raw_payload).digest('hex')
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
 * committed decision has no unknown 319. Repeats return the same task id. */
export async function ensureZ04DReferenceTask(message: Pick<Source, 'company_id'|'id'|'environment'>): Promise<string|null> {
  if (!message.company_id) throw unavailable()
  const { data, error } = await (supabaseService.rpc as unknown as Lookup)('ediel_ensure_production_reference_task_v1',
    { p_company_id: message.company_id, p_message_id: message.id, p_environment: message.environment })
  if (error || (data !== null && typeof data !== 'string')) throw new Error('production_reference_task_unavailable')
  return data
}
