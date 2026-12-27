// Steg 12 (rättningsplanen 2026-12-07): ny elhandlare bakom ombudet.
// onboardEdielSupplier anropar den atomiska RPC:n som skriver profil,
// identifierare, roller, ombudsrelation (avtal, mandat, Svk-kvitto), BRP,
// meddelandeförmågor och bilaterala avtal i en transaktion. Medlemskap skapas
// bara via inbjudan (provisionCompanyInvitation) och uppstår vid accept. Allt
// skapas avstängt; go-live sker per bolag via grindarna från steg 4.
// onboardingChecklist är en ren funktion över bolagets läge och används av
// adminsidan "Ny elhandlare bakom ombud".
import { supabaseService } from '@/lib/supabase/service'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

export type OnboardingCapability = {
  messageFamily: string
  messageCode: string
  transactionSubtype?: string
  direction: 'inbound' | 'outbound' | 'both'
  businessProcess?: string
  bilateral?: boolean
}

export type SupplierOnboardingInput = {
  companyId: string
  environment: 'test' | 'production'
  validFrom: string
  actorId: string
  roles: string[]
  transportAgent: {
    actorId: string
    ediAgreementReference: string
    ediAgreementSignedOn: string
    mandateRoles: string[]
    mandateScope?: string | null
    svkApprovedOn: string
    svkApprovalReference: string
  }
  brp: { edielId: string; name: string; email?: string | null; validFrom?: string | null }
  capabilities: OnboardingCapability[]
  bilateralAgreements?: Array<{ counterpartyActorId: string; capabilityCode: string; terms?: Record<string, unknown>; sourceReference: string }>
  actorUserId: string | null
}

export type SupplierOnboardingResult = {
  companyId: string
  environment: 'test' | 'production'
  profileId: string
  edielId: string
  roles: string[]
  transportAgentRelationId: string
  brpSettingId: string
  capabilities: number
  bilateralAgreements: number
}

/** Standardförmågor för en elhandlare bakom ombud (PRODAT, UTILTS och kvittenser). */
export const DEFAULT_SUPPLIER_CAPABILITIES: readonly OnboardingCapability[] = [
  { messageFamily: 'PRODAT', messageCode: 'Z03', direction: 'outbound', businessProcess: 'supplier_switch' },
  { messageFamily: 'PRODAT', messageCode: 'Z04', direction: 'inbound', businessProcess: 'supplier_switch' },
  { messageFamily: 'PRODAT', messageCode: 'Z05', direction: 'outbound', businessProcess: 'move_out' },
  { messageFamily: 'PRODAT', messageCode: 'Z06', direction: 'inbound', businessProcess: 'supplier_switch' },
  { messageFamily: 'UTILTS', messageCode: 'E66', direction: 'inbound', businessProcess: 'metering' },
  { messageFamily: 'APERAK', messageCode: 'APERAK', direction: 'both' },
  { messageFamily: 'CONTRL', messageCode: 'CONTRL', direction: 'both' },
]

export async function onboardEdielSupplier(input: SupplierOnboardingInput): Promise<SupplierOnboardingResult> {
  if (!input.companyId) throw new Error('ediel_onboarding_company_required')
  const { data, error } = await rpc('gridex_admin_onboard_ediel_supplier_v1', {
    p_company_id: input.companyId,
    p_payload: {
      environment: input.environment, validFrom: input.validFrom, actorId: input.actorId, roles: input.roles,
      transportAgent: input.transportAgent, brp: input.brp, capabilities: input.capabilities,
      bilateralAgreements: input.bilateralAgreements ?? [],
    },
    p_actor_user_id: input.actorUserId,
  })
  if (error) throw new Error(error.message ?? 'ediel_onboarding_failed')
  return data as SupplierOnboardingResult
}

export type AgtApprovalRow = { portal_status: string | null; evidence_approved_at: string | null; needs_retest: boolean; attested?: boolean }

/** NY.68: portalen visar Godkänd, en superadmin har godkänt beviset och inget har ändrats sedan dess. Eller ett gällande intyg från en superadmin. */
export function agtRowApproved(row: AgtApprovalRow): boolean {
  return row.attested === true || row.portal_status === 'approved' && Boolean(row.evidence_approved_at) && !row.needs_retest
}

export type OnboardingState = {
  profile: { is_enabled: boolean } | null
  identifiers: Array<{ identifier_type: string; identifier_value: string }>
  roles: string[]
  relation: {
    is_enabled: boolean
    edi_agreement_reference: string | null
    mandate_roles: string[] | null
    svk_approved_on: string | null
    svk_approval_reference: string | null
  } | null
  brp: { brp_ediel_id: string } | null
  /** Ombudets verifierade rutter i aktörsregistret (delade rutter). */
  agentVerifiedRoutes: number
  /** Ombudets certifikat godkänt i förtroendelistan (delat förtroende). */
  agentTrusted: boolean
  /** AGT-rader för bolaget, med portalens status och superadminens godkännande. */
  agt: AgtApprovalRow[]
  /** Bolag i samma miljö bakom samma ombud som klarat provkörningen. */
  trialRunCompanies: number
}

export type ChecklistItem = { key: string; label: string; done: boolean; detail?: string }

export function onboardingChecklist(state: OnboardingState): ChecklistItem[] {
  const ediel = state.identifiers.find((row) => row.identifier_type === 'EdielId')
  const relation = state.relation
  const agtPassed = state.agt.length > 0 && state.agt.every(agtRowApproved)
  return [
    { key: 'identity', label: 'Identitet (profil och Ediel-id)', done: Boolean(state.profile && ediel), detail: ediel?.identifier_value },
    { key: 'relation', label: 'Relation till ombudet med EDI-avtal och mandat', done: Boolean(relation?.edi_agreement_reference && relation.mandate_roles?.length) },
    { key: 'roles', label: 'Marknadsroller', done: state.roles.length > 0, detail: state.roles.join(', ') || undefined },
    { key: 'brp', label: 'Balansansvarig (BRP)', done: Boolean(state.brp), detail: state.brp?.brp_ediel_id },
    { key: 'shared_routes', label: 'Delade rutter via ombudet', done: state.agentVerifiedRoutes > 0 },
    { key: 'shared_trust', label: 'Delat förtroende (ombudets certifikat)', done: state.agentTrusted },
    { key: 'svk', label: 'Svk-anmälan med kvitto', done: Boolean(relation?.svk_approved_on && relation.svk_approval_reference), detail: relation?.svk_approval_reference ?? undefined },
    { key: 'agt', label: 'AGT via ombudets kuvert (21660)', done: agtPassed },
    { key: 'trial_run', label: 'Provkörning med två bolag', done: state.trialRunCompanies >= 2 },
    { key: 'go_live', label: 'Go-live per bolag via grindarna (steg 4)', done: Boolean(state.profile?.is_enabled && relation?.is_enabled) },
  ]
}

/** Nästa ej klara punkt; go-live får inte begäras innan alla tidigare är klara. */
export function onboardingNextStep(items: ChecklistItem[]): ChecklistItem | null {
  return items.find((item) => !item.done) ?? null
}

/** Lägger superadmins gällande intyg till portalens rader. De visas alltid som intyg, aldrig som bevis. */
export function withAttestedTests<T extends AgtApprovalRow & { actor_role: string; message_family: string }>(rows: T[], attested: Array<{ actor_role: string; message_family: string }>) {
  const role = (value: string) => ['supplier', 'electricity_supplier', 'ddq'].includes(value.trim().toLowerCase()) ? 'supplier' : 'esco'
  const same = (a: { actor_role: string; message_family: string }, b: typeof a) => role(a.actor_role) === role(b.actor_role) && a.message_family === b.message_family
  return [...rows.filter((row) => !attested.some((item) => same(item, row))), ...attested.map((item) => ({ ...item, portal_status: null, evidence_approved_at: null, needs_retest: false, attested: true }))]
}

// NY.68. Ett prov i en annan roll kan inte fylla en lucka hos elleverantören.
export function supplierTestStatus(rows: (AgtApprovalRow & { actor_role: string, message_family: string })[]) {
  const suppliers = rows.filter(row => ['supplier', 'electricity_supplier', 'ddq'].includes(row.actor_role.trim().toLowerCase()))
  const missing = ['PRODAT', 'UTILTS'].filter(family => !suppliers.some(row => row.message_family === family))
  return { missing, done: missing.length === 0 && rows.every(agtRowApproved) }
}
