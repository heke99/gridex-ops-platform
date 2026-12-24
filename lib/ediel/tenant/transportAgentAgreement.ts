// Ombudets avtal (G2-D-OMBUD-AVTAL; EDI-avtal 2026 §2.2, AGT s. 9, beslut D7).
// Relationen ediel_transport_agent bär EDI-avtal, mandat per roll och
// Svk-godkännande. En ändring av ombudsstatus (aktivering, avaktivering eller
// ändrat mandat på ett aktivt ombud) kräver ny AGT: SQL-funktionerna sätter
// bolagets AGT-beredskap till omtest och registrerar en ombud_status_change i
// samma transaktion. Alla anrop kräver company_id.
import { supabaseService } from '@/lib/supabase/service'

export const EDIEL_TRANSPORT_AGENT_RELATION = 'ediel_transport_agent'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

export type TransportAgentAgreement = {
  edi_agreement_reference: string | null
  edi_agreement_signed_on: string | null
  mandate_roles: readonly string[] | null
  svk_approved_on: string | null
}

/** Det som saknas för att ombudet ska få vara aktivt. Tom lista = komplett. */
export function transportAgentAgreementGaps(relation: TransportAgentAgreement): string[] {
  const gaps: string[] = []
  if (!relation.edi_agreement_reference?.trim() || !relation.edi_agreement_signed_on) gaps.push('EDI-avtal')
  if (!relation.mandate_roles?.length) gaps.push('mandat per roll')
  if (!relation.svk_approved_on) gaps.push('Svk-godkännande')
  return gaps
}

function requireCompany(companyId: string) {
  if (!companyId) throw new Error('ediel_transport_agent_company_required')
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(name, args)
  if (error) throw new Error(error.message ?? `${name}_failed`)
  return data as T
}

export async function createTransportAgentRelation(input: {
  companyId: string
  environment: 'test' | 'production'
  counterpartyActorId: string
  validFrom: string
  actorUserId: string | null
}): Promise<string> {
  requireCompany(input.companyId)
  return call<string>('gridex_admin_create_ediel_transport_agent_v1', {
    p_company_id: input.companyId, p_environment: input.environment, p_counterparty_actor_id: input.counterpartyActorId,
    p_valid_from: input.validFrom, p_actor_user_id: input.actorUserId,
  })
}

export async function setTransportAgentAgreement(input: {
  companyId: string
  relationId: string
  ediAgreementReference: string | null
  ediAgreementSignedOn: string | null
  mandateRoles: string[]
  mandateScope: string | null
  svkApprovedOn: string | null
  svkApprovalReference: string | null
  actorUserId: string | null
}): Promise<{ relationId: string; mandateRoles: string[]; agtRequired: boolean }> {
  requireCompany(input.companyId)
  return call('gridex_admin_set_ediel_transport_agent_agreement_v1', {
    p_company_id: input.companyId, p_relation_id: input.relationId,
    p_edi_agreement_reference: input.ediAgreementReference, p_edi_agreement_signed_on: input.ediAgreementSignedOn,
    p_mandate_roles: input.mandateRoles, p_mandate_scope: input.mandateScope,
    p_svk_approved_on: input.svkApprovedOn, p_svk_approval_reference: input.svkApprovalReference,
    p_actor_user_id: input.actorUserId,
  })
}

/** Ändrar ombudsstatus. Varje faktisk ändring kräver ny AGT (ombud_status_change). */
export async function setTransportAgentStatus(input: {
  companyId: string
  relationId: string
  enabled: boolean
  reason: string
  actorUserId: string | null
}): Promise<{ relationId: string; enabled: boolean; changed: boolean; agtRequired: boolean }> {
  requireCompany(input.companyId)
  return call('gridex_admin_set_ediel_transport_agent_status_v1', {
    p_company_id: input.companyId, p_relation_id: input.relationId, p_enabled: input.enabled,
    p_reason: input.reason, p_actor_user_id: input.actorUserId,
  })
}

export type AgentMandate = TransportAgentAgreement & {
  processing_reference: string | null
  mandate_functions: string | null
  svk_approval_reference: string | null
}

export function agentMandateCurrent(mandate: { valid_from: string; valid_to: string | null }, now = Date.now()): boolean {
  return Date.parse(mandate.valid_from) <= now && (mandate.valid_to === null || Date.parse(mandate.valid_to) > now)
}

export function agentMandateGaps(relation: AgentMandate): string[] {
  const gaps = transportAgentAgreementGaps(relation)
  if (relation.svk_approved_on && !relation.svk_approval_reference?.trim()) gaps.push('Svk-referens')
  if (!relation.processing_reference?.trim()) gaps.push('biträdesavtal')
  if (!relation.mandate_functions?.trim()) gaps.push('funktioner')
  return gaps
}

export async function setAgentMandate(input: {
  companyId: string
  relationId: string
  processingReference: string | null
  functions: string | null
  validTo: string | null
  actorUserId: string
}): Promise<string> {
  requireCompany(input.companyId)
  return call<string>('gridex_admin_set_agent_mandate_v1', {
    p_company_id: input.companyId, p_relation_id: input.relationId,
    p_processing_reference: input.processingReference, p_functions: input.functions,
    p_valid_to: input.validTo, p_actor_user_id: input.actorUserId,
  })
}
