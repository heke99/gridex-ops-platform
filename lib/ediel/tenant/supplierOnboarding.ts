import { supplierAgtComplete, type SupplierAgtRow } from '../rulebook/companyLifecycle'
// Steg 12 (rättningsplanen 2026-12-07): ny elhandlare bakom ombudet.
// onboardEdielSupplier anropar den atomiska RPC:n som skriver profil,
// identifierare, roller, ombudsrelation (avtal, mandat, Svk-kvitto), BRP,
// meddelandeförmågor och bilaterala avtal i en transaktion. Medlemskap skapas
// bara via inbjudan (provisionCompanyInvitation) och uppstår vid accept. Allt
// skapas avstängt; go-live sker per bolag via grindarna från steg 4.
// onboardingChecklist är en ren funktion över bolagets läge och används av
// adminsidan "Ny elhandlare bakom ombud".
import { transportAgentAgreementGaps, type TransportAgentAgreement } from './transportAgentAgreement'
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

export type OnboardingState = {
  companyId: string
  profile: { is_enabled: boolean } | null
  identifiers: Array<{ identifier_type: string; identifier_value: string }>
  roles: string[]
  relation: (TransportAgentAgreement & { is_enabled: boolean; svk_approval_reference: string | null }) | null
  brp: { brp_ediel_id: string } | null
  /** Ombudets verifierade rutter i aktörsregistret (delade rutter). */
  agentVerifiedRoutes: number
  /** Ombudets certifikat godkänt i förtroendelistan (delat förtroende). */
  agentTrusted: boolean | null
  agentCertificateListed?: boolean
  /** AGT-rader för bolaget: godkänd och utan omtest. */
  agt: SupplierAgtRow[]
  /** Bolag i samma miljö bakom samma ombud som klarat provkörningen. */
  trialRunCompanies: number | null
}

export type ChecklistItem = { key: string; label: string; done: boolean; unverified?: boolean; detail?: string }

export function onboardingChecklist(state: OnboardingState): ChecklistItem[] {
  const identities = state.identifiers.filter(row => row.identifier_type === 'EdielId')
  const ediel = identities.length === 1 ? identities[0] : null
  const relation = state.relation
  const supplier = state.roles.includes('electricity_supplier')
  const prerequisites: ChecklistItem[] = [
    { key: 'identity', label: 'Identitet (profil och Ediel-id)', done: Boolean(state.profile && ediel?.identifier_value.trim()), detail: ediel?.identifier_value },
    { key: 'relation', label: 'Relation till ombudet med EDI-avtal och mandat', done: Boolean(relation?.edi_agreement_reference?.trim() &&
      relation.edi_agreement_signed_on?.trim() && relation.mandate_roles?.includes('electricity_supplier')) },
    { key: 'roles', label: 'Elhandlarroll', done: supplier, detail: state.roles.join(', ') || undefined },
    { key: 'brp', label: 'Balansansvarig (BRP)', done: Boolean(state.brp?.brp_ediel_id.trim()), detail: state.brp?.brp_ediel_id },
    { key: 'shared_routes', label: 'Delade rutter via ombudet', done: state.agentVerifiedRoutes > 0 },
    { key: 'shared_trust', label: 'Delat förtroende (ombudets certifikat)', done: state.agentTrusted === true, unverified: state.agentTrusted === null,
      detail: state.agentCertificateListed && !state.agentTrusted
        ? 'Certifikat finns i registret. Förtroende behöver styrkas för rätt miljö och mottagare.' : undefined },
    { key: 'svk', label: 'Svk-anmälan med kvitto', done: Boolean(relation?.svk_approved_on?.trim() && relation.svk_approval_reference?.trim()), detail: relation?.svk_approval_reference ?? undefined },
    { key: 'agt', label: 'Elhandlarens AGT-underlag för PRODAT och UTILTS', done: supplier && supplierAgtComplete(state.companyId, state.agt) },
    { key: 'trial_run', label: 'Provkörning med två bolag', done: (state.trialRunCompanies ?? 0) >= 2,
      unverified: state.trialRunCompanies === null,
      detail: state.trialRunCompanies === null ? 'Körbevis krävs för båda bolagen via samma ombud i vald miljö.' : undefined },
  ]
  const enabled = state.profile?.is_enabled === true && relation?.is_enabled === true &&
    transportAgentAgreementGaps(relation).length === 0 && prerequisites.every(item => item.done)
  return [...prerequisites, { key: 'go_live', label: 'Samtliga förutsättningar i checklistan styrkta och aktiverade', done: enabled }]
}

/** Nästa ej klara punkt; go-live får inte begäras innan alla tidigare är klara. */
export function onboardingNextStep(items: ChecklistItem[]): ChecklistItem | null {
  return items.find((item) => !item.done) ?? null
}
