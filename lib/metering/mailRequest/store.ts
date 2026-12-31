import { supabaseService } from '@/lib/supabase/service'
import { tenantInsert, tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import type { Resolution } from './mailText'
import type { ProposalIssue, ProposalRow } from './fileProposal'

export type CaseStatus = 'pagar' | 'behover_atgard' | 'vantar_pa_svar' | 'lost'
export type CaseStep = 'begart' | 'nekat' | 'mejlat' | 'svar' | 'granska' | 'klart'
export type CaseRow = {
  id: string; company_id: string; customer_id: string; customer_site_id: string | null; metering_point_id: string; grid_owner_id: string | null
  data_request_id: string; environment: 'test' | 'production'; period_start: string; period_end: string; resolution: Resolution
  status: CaseStatus; step: CaseStep; decision: 'mejla' | 'ratta_forst' | 'oklart' | 'inget_svar' | 'handlaggare'
  reason_text: string | null; action_code: string | null; action_text: string | null; mail_requested_at: string | null; mail_requested_by: string | null
  information_request_id: string | null; created_at: string; updated_at: string; resolved_at: string | null; resolved_by: string | null
  resolution_note: string | null; reopened_at: string | null; supplement_requested_at: string | null
}
export type ProposalRecord = { id: string; case_id: string; inbound_message_id: string; mime_part: number | null; file_name: string | null; file_sha256: string
  status: 'forslag' | 'kan_inte_anvandas' | 'godkant' | 'avvisat'; value_rows: ProposalRow[]; rows_hash: string; issues: ProposalIssue[]; created_at: string; decided_at: string | null; decision_note: string | null }

/** Lägen där nätägaren har svarat men värden fortfarande saknas. */
export const SUPPLEMENT_ACTIONS: ReadonlySet<string> = new Set(['be_om_ny_fil', 'delar_saknas', 'las_svar', 'oppnat_igen'])

/** Nya funktioner finns i databastyperna först efter nästa ordinarie export. */
export async function meteringMailRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (fn: string, params: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>
  const { data, error } = await rpc(name, args)
  if (error) throw Object.assign(new Error(error.message), { code: error.code })
  return data as T
}

/** Som ovan, men null före databasuppdateringen när funktionen inte finns. */
export async function optionalMeteringMailRpc<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  try { return await meteringMailRpc<T>(name, args) } catch (error) {
    if (['PGRST202', '42883'].includes(String((error as { code?: string }).code))) return null
    throw error
  }
}

export async function readCase(companyId: string, caseId: string): Promise<CaseRow | null> {
  const { data, error } = await tenantSelect(companyId, 'metering_request_cases', '*').eq('id', caseId).maybeSingle()
  if (error) throw error
  return data as unknown as CaseRow | null
}

/** Sparar bara om ingen annan har ändrat ärendet sedan det lästes. */
export async function updateCase(row: CaseRow, values: Partial<CaseRow>): Promise<CaseRow> {
  if (Object.entries(values).every(([key, value]) => row[key as keyof CaseRow] === value)) return row
  const { data, error } = await tenantUpdate(row.company_id, 'metering_request_cases', { ...values, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('updated_at', row.updated_at).select('*').maybeSingle()
  if (error) throw error
  if (!data) throw new Error('metering_mail_case_changed')
  return data as unknown as CaseRow
}

export async function addCaseEvent(row: CaseRow, sourceKey: string, step: CaseStep, message: string, occurredAt?: string | null, actorUserId?: string | null): Promise<boolean> {
  const { error } = await tenantInsert(row.company_id, 'metering_request_case_events', { company_id: row.company_id, case_id: row.id, source_key: sourceKey, step, message,
    actor_user_id: actorUserId ?? null, occurred_at: occurredAt ?? new Date().toISOString() })
  if (!error) return true
  if (error.code === '23505') return false
  throw error
}

/** Prövas i databasen vid varje ändring. Före databasuppdateringen får ingen handlägga. */
export async function canHandleMeteringCases(actorUserId: string, companyId: string): Promise<boolean> {
  try { return await meteringMailRpc<boolean>('gridex_metering_mail_can_handle_v1', { p_actor_user_id: actorUserId, p_company_id: companyId }) === true } catch (error) {
    if (['PGRST202', '42883'].includes(String((error as { code?: string }).code))) return false
    throw error
  }
}

export async function meteringMailSendingEnabled(companyId: string): Promise<boolean> {
  const { data, error } = await tenantSelect(companyId, 'metering_mail_settings', 'sending_enabled').maybeSingle()
  if (error) throw error
  return (data as unknown as { sending_enabled?: boolean } | null)?.sending_enabled === true
}

/** Pågår redan ett ärende för mätpunkten och perioden, eller har värden från mejl godkänts? Då begärs de inte igen. Saknas tabellen (före databasuppdateringen) finns inget ärende. */
export async function hasOpenMeteringCase(companyId: string, meteringPointId: string, period: { start: string; end: string }): Promise<boolean> {
  const { data, error } = await tenantSelect(companyId, 'metering_request_cases', 'id,status').eq('metering_point_id', meteringPointId)
    .lt('period_start', period.end).gt('period_end', period.start).limit(50)
  if (error && ['42P01', 'PGRST205'].includes(error.code)) return false
  if (error) throw error
  const cases = (data ?? []) as unknown as Array<{ id: string; status: CaseStatus }>
  if (!cases.length || cases.some(row => row.status !== 'lost')) return cases.length > 0
  const approved = await tenantSelect(companyId, 'metering_mail_proposals', 'id').in('case_id', cases.map(row => row.id)).eq('status', 'godkant').limit(1)
  if (approved.error) throw approved.error
  return Boolean(approved.data?.length)
}
