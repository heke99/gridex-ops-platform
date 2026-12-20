import { tenantSelect } from '@/lib/supabase/tenantQuery'

type Report = Record<string, unknown>
function record(value: unknown): Report {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('inbound_reuse_source_changed')
  return value as Report
}

// PROV.A09. A retry of the same physical duplicate must not change UNB time
// under the same technical reference. Only the time is reused, never a stored
// decision, route or payload. Recheck the envelope before persisting a report.
export async function qualifyDuplicateContrl(input: {
  companyId: string
  inboundEmailMessageId: string
  current: Report
  observeAt: (at: Date) => Promise<Report>
}): Promise<Report> {
  const plan = record(input.current.ombudContrl)
  const duplicate = Array.isArray(plan.rejectingDefectIds) && plan.rejectingDefectIds.includes('A-UNB-DUBBLETT')
  const { data, error } = await tenantSelect(input.companyId, 'inbound_ediel_parse_results',
    'company_id,inbound_email_message_id,validation_report')
    .eq('inbound_email_message_id', input.inboundEmailMessageId)
    .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1)
  if (error || !Array.isArray(data) || data.length > 1) throw new Error('interchange_reception_unproven')
  if (!data.length) return input.current
  const prior = record(data[0])
  if (prior.company_id !== input.companyId || prior.inbound_email_message_id !== input.inboundEmailMessageId) {
    throw new Error('inbound_reuse_source_changed')
  }
  const saved = record(record(record(prior.validation_report).interchangeService).ombudContrl)
  // The original may have been purged, or a duplicate may have arrived after
  // the first parse. Neither event authorizes changing a persisted decision.
  const wasDuplicate = Array.isArray(saved.rejectingDefectIds) && saved.rejectingDefectIds.includes('A-UNB-DUBBLETT')
  if (duplicate !== wasDuplicate) throw new Error('inbound_reuse_source_changed')
  if (!duplicate) return input.current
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
  return checked
}
