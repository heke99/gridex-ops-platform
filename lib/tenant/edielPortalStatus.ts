// NY.68: portalens status med bevis, och spärren för nya affärer. Reglerna ägs av databasen
// (20261226400000). Här anropas bara dess funktioner, och felkoderna får svensk text.
import type { NewBusinessDecision } from '@/lib/tenant/newBusinessGate'
import { supabaseService } from '@/lib/supabase/service'

export type MessageFamily = 'PRODAT' | 'UTILTS'
export type PortalStatus = 'approved' | 'under_test' | 'not_approved'
export type PortalIdentity = {
  legalEdielId?: string | null; unbEdielId?: string | null; unbEdielIds?: string[]; transportAgentEdielId?: string | null
  edielAddress?: string | null; edielAddresses?: string[]; systemName?: string | null; systemVersion?: string | null
}
export type NewBusinessFamily = {
  decision: NewBusinessDecision & { differs: string[]; unresolved: string[] }
  portalStatus: PortalStatus | null; portalStatusAt: string | null; evidenceReference: string | null; evidence: PortalIdentity | null
  registeredBy: string | null; registeredByName: string | null; registeredAt: string | null
  approvedBy: string | null; approvedByName: string | null; approvedAt: string | null
}
export type NewBusinessCompany = {
  companyId: string; companyName: string | null; actorRole: 'supplier' | 'esco'; current: PortalIdentity; families: NewBusinessFamily[]
}
export type NewBusinessOverview = {
  /** Sant bara för en superadmin, som får godkänna beviset. */
  mayApprove: boolean
  settings: {
    enforcementEnabled: boolean; changedAt: string | null; reason: string | null
    /** Intyg som är bundna till systemet. En ändring avslutar dem. */
    attested?: Record<MessageFamily, number>
    systems: Record<MessageFamily, { name: string | null; version: string | null }>
  }
  companies: NewBusinessCompany[]
}

/** En markering som testbolag. Avslutade markeringar finns kvar som historik. */
export type TestCompanyMark = {
  id: string; companyId: string; companyName: string | null; reason: string; markedByName: string | null; markedAt: string; removedByName: string | null; removedAt: string | null
  /** Falskt när markeringen är avslutad eller när bolaget har fått ett spår av produktion. Då stoppas bolaget. */
  exempt: boolean
}
export type TestCompanies = { mayMark: boolean; marks: TestCompanyMark[]; candidates: Array<{ companyId: string; companyName: string | null }> }

type PortalRpc = 'ediel_test_companies_v1' | 'ediel_mark_test_company_v1' | 'ediel_unmark_test_company_v1' | 'ediel_new_business_overview_v1' | 'ediel_register_portal_status_v1' | 'ediel_approve_portal_status_v1' | 'ediel_save_portal_system_v1' | 'ediel_set_new_business_gate_v1'
type RpcResult = { data: unknown; error: { code?: string; message?: string } | null }
function rpc(name: PortalRpc, args: Record<string, unknown>): PromiseLike<RpcResult> {
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: PortalRpc, args: Record<string, unknown>) => PromiseLike<RpcResult>
  return call(name, args)
}

/** Fasta svar till adminvyn. Okända fel visas aldrig som text från databasen. */
export const PORTAL_FEEDBACK: Readonly<Record<string, string>> = {
  registered: 'Portalens status är registrerad.',
  approved: 'Beviset är godkänt.',
  system_saved: 'System och version är sparade.',
  gate_enabled: 'Spärren är på.',
  gate_disabled: 'Spärren är av.',
  ediel_portal_status_forbidden: 'Du saknar behörighet för det här bolaget.',
  ediel_new_business_gate_forbidden: 'Bara en plattformsadministratör får göra det här.',
  ediel_portal_status_input_invalid: 'Fyll i bolag, meddelandetyp, status och datum.',
  ediel_portal_status_date_in_future: 'Datumet får inte ligga i framtiden.',
  ediel_portal_evidence_required: 'Lägg till en länk till skärmbilden eller filen.',
  ediel_portal_evidence_belongs_to_other_company: 'Beviset är redan registrerat för ett annat bolag.',
  ediel_portal_evidence_identity_mismatch: 'Uppgifterna från portalen stämmer inte med driften. Jämför dem med listan.',
  ediel_portal_identity_unresolved: 'Bolagets uppgifter i drift går inte att avgöra. Kontrollera Ediel-id, ombud, brevlåda och registrerat system.',
  ediel_portal_evidence_older_than_change: 'Beviset är äldre än den senaste ändringen. Ett nytt bevis krävs.',
  ediel_portal_evidence_already_used: 'Bevislänken är redan använd. Ta en ny skärmbild i portalen och registrera länken till den.',
  ediel_portal_status_older_than_registered: 'En nyare status är redan registrerad.',
  ediel_portal_status_already_approved: 'Bolaget är redan godkänt.',
  ediel_portal_approval_requires_super_admin: 'Bara en superadmin får godkänna beviset.',
  ediel_portal_status_nothing_to_approve: 'Beviset har ändrats eller är redan godkänt. Läs sidan på nytt.',
  ediel_portal_system_invalid: 'Fyll i både system och version.',
  ediel_new_business_gate_reason_required: 'Skriv varför, med minst fem tecken.',
  ediel_new_business_gate_unacknowledged_companies: 'Spärren slogs inte på. Bekräfta varje bolag som stoppas.',
  test_company_marked: 'Bolaget är markerat som testbolag.',
  test_company_unmarked: 'Markeringen är borttagen. Bolaget stoppas när spärren är på, tills det är godkänt.',
  ediel_test_company_requires_super_admin: 'Bara en superadmin får markera testbolag.',
  ediel_test_company_reason_required: 'Skriv varför bolaget är ett testbolag, med minst fem tecken.',
  ediel_test_company_has_production: 'Bolaget har uppgifter för produktion och kan inte vara testbolag.',
  ediel_test_company_already_marked: 'Bolaget är redan markerat.',
  ediel_test_company_mark_missing: 'Markeringen är redan borttagen. Läs sidan på nytt.',
  ediel_test_company_missing: 'Välj ett bolag.',
  failed: 'Det gick inte att spara. Läs sidan på nytt innan du försöker igen.',
}
async function outcome(success: string, name: PortalRpc, args: Record<string, unknown>): Promise<string> {
  const { error } = await rpc(name, args)
  if (!error) return success
  return error.message && Object.hasOwn(PORTAL_FEEDBACK, error.message) ? error.message : 'failed'
}

export async function readNewBusinessOverview(actorUserId: string): Promise<NewBusinessOverview | null> {
  const { data, error } = await rpc('ediel_new_business_overview_v1', { p_actor_user_id: actorUserId })
  return error ? null : data as NewBusinessOverview
}

export async function readTestCompanies(actorUserId: string): Promise<TestCompanies | null> {
  const { data, error } = await rpc('ediel_test_companies_v1', { p_actor_user_id: actorUserId })
  return error ? null : data as TestCompanies
}
export function markTestCompany(input: { actorUserId: string; companyId: string; reason: string }): Promise<string> {
  return outcome('test_company_marked', 'ediel_mark_test_company_v1', { p_actor_user_id: input.actorUserId, p_company_id: input.companyId, p_reason: input.reason })
}
export function unmarkTestCompany(input: { actorUserId: string; companyId: string; markId: string }): Promise<string> {
  return outcome('test_company_unmarked', 'ediel_unmark_test_company_v1', { p_actor_user_id: input.actorUserId, p_company_id: input.companyId, p_mark_id: input.markId })
}

export function registerPortalStatus(input: {
  companyId: string; actorUserId: string; actorRole: string; messageFamily: string; portalStatus: string; portalStatusAt: string | null
  evidenceReference: string | null; identity: Omit<PortalIdentity, 'edielAddresses' | 'unbEdielIds'>
}): Promise<string> {
  return outcome('registered', 'ediel_register_portal_status_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_actor_role: input.actorRole, p_message_family: input.messageFamily,
    p_evidence: { ...input.identity, portalStatus: input.portalStatus, portalStatusAt: input.portalStatusAt, evidenceReference: input.evidenceReference },
  })
}

/** evidenceRegisteredAt binder godkännandet till det bevis som visades. */
export function approvePortalStatus(input: { companyId: string; actorUserId: string; actorRole: string; messageFamily: string; evidenceRegisteredAt: string }): Promise<string> {
  return outcome('approved', 'ediel_approve_portal_status_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_actor_role: input.actorRole, p_message_family: input.messageFamily,
    p_evidence_registered_at: input.evidenceRegisteredAt,
  })
}

export function savePortalSystem(input: { actorUserId: string; messageFamily: string; systemName: string; systemVersion: string }): Promise<string> {
  return outcome('system_saved', 'ediel_save_portal_system_v1', {
    p_actor_user_id: input.actorUserId, p_message_family: input.messageFamily, p_system_name: input.systemName, p_system_version: input.systemVersion,
  })
}

export function setNewBusinessGate(input: { actorUserId: string; enabled: boolean; acknowledgedCompanyIds: string[]; reason: string }): Promise<string> {
  return outcome(input.enabled ? 'gate_enabled' : 'gate_disabled', 'ediel_set_new_business_gate_v1', {
    p_actor_user_id: input.actorUserId, p_enabled: input.enabled, p_acknowledged_company_ids: input.acknowledgedCompanyIds, p_reason: input.reason,
  })
}
