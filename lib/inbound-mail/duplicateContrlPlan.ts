import { createHash } from 'node:crypto'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

type Report = Record<string, unknown>
function record(value: unknown): Report {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('inbound_reuse_source_changed')
  return value as Report
}

// PROV.A09. A retry of the same physical duplicate must not change UNB time
// under the same technical reference. Only the time is reused, never a stored
// decision, route or payload. Recheck the envelope before persisting a report.
// The first parse of this physical mail has one PK, shared by manual
// processing and workers. A collision never grants read access to that row.
function firstParseId(mail: string): string {
  const id = createHash('sha256').update('gridex/prodat/first-parse/v1:').update(mail).digest()
  id[6] = (id[6] & 15) | 0x80 // UUIDv8
  id[8] = (id[8] & 63) | 0x80
  const hex = id.subarray(0, 16).toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export async function persistProdatParse(input: {
  companyId: string
  inboundEmailMessageId: string
  current: Report
  observeAt: (at: Date) => Promise<Report>
  insert: (service: Report, firstId?: string) => Promise<string>
}): Promise<string> {
  const plan = record(input.current.ombudContrl)
  const duplicate = Array.isArray(plan.rejectingDefectIds) && plan.rejectingDefectIds.includes('A-UNB-DUBBLETT')
  const history = () => tenantSelect(input.companyId, 'inbound_ediel_parse_results',
    'id,company_id,inbound_email_message_id,validation_report')
    .eq('inbound_email_message_id', input.inboundEmailMessageId)
  const { data, error } = await history().order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1)
  if (error || !Array.isArray(data) || data.length > 1) throw new Error('interchange_reception_unproven')
  let prior: Report
  if (!data.length) {
    const id = firstParseId(input.inboundEmailMessageId)
    try {
      return await input.insert(input.current, id)
    } catch (conflict) {
      if (!conflict || typeof conflict !== 'object' || !('code' in conflict) || conflict.code !== '23505') throw conflict
      const winner = await history().eq('id', id).limit(1)
      if (winner.error || winner.data?.length !== 1 || record(winner.data[0]).id !== id) throw new Error('inbound_reuse_source_changed')
      prior = record(winner.data[0])
    }
  } else prior = record(data[0])
  if (prior.company_id !== input.companyId || prior.inbound_email_message_id !== input.inboundEmailMessageId) {
    throw new Error('inbound_reuse_source_changed')
  }
  const saved = record(record(record(prior.validation_report).interchangeService).ombudContrl)
  // The original may have been purged, or a duplicate may have arrived after
  // the first parse. Neither event authorizes changing a persisted decision.
  const wasDuplicate = Array.isArray(saved.rejectingDefectIds) && saved.rejectingDefectIds.includes('A-UNB-DUBBLETT')
  if (duplicate !== wasDuplicate) throw new Error('inbound_reuse_source_changed')
  if (!duplicate) return input.insert(input.current)
  const at = new Date(typeof saved.plannedAt === 'string' ? saved.plannedAt : NaN)
  if (saved.status !== 'planned' || saved.sent !== false || saved.outcome !== 'negative'
    || saved.dispatch !== 'technical_endpoint_contrl' || !Number.isFinite(at.getTime()) || at.toISOString() !== saved.plannedAt
    || !plan.mailboxId || saved.mailboxId !== plan.mailboxId || saved.environment !== plan.environment
    || !plan.sourceSha256 || saved.sourceSha256 !== plan.sourceSha256) throw new Error('inbound_reuse_source_changed')

  const checked = await input.observeAt(at)
  const verified = record(checked.ombudContrl)
  if (verified.status !== 'planned' || verified.outcome !== 'negative' || verified.plannedAt !== saved.plannedAt
    || !Array.isArray(verified.rejectingDefectIds) || !verified.rejectingDefectIds.includes('A-UNB-DUBBLETT')
    || verified.rawPayloadSha256 !== saved.rawPayloadSha256 || verified.rawPayload !== saved.rawPayload) {
    throw new Error('inbound_reuse_source_changed')
  }
  return input.insert(checked)
}
