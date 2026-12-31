// r4456: AV05
// Avtal med nätföretag om eget Z03 med H (Z25): registrera, godkänna, återkalla och välja H på ett byte.
// H är avstängt för alla bolag tills en superadmin har godkänt ett avtal. Databasen avgör behörighet, bolag och
// giltighet. Här finns bara anropen och texterna till handläggaren.
import type { EdielEnvironment } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'

export const BILATERAL_START = 'PRODAT:BILATERAL:normal_start_h'

export const BILATERAL_AGREEMENT_TEXT: Record<string, string> = {
  bilateral_agreement_actor_forbidden: 'Du saknar behörighet att arbeta med bolagets överenskommelser med nätföretag.',
  bilateral_agreement_superadmin_required: 'Bara en superadmin kan godkänna avtalet.',
  bilateral_agreement_invalid: 'Kontrollera nätföretag, datum och avtalets beteckning.',
  bilateral_agreement_grid_company_required: 'Nätföretagets eget id är inte bekräftat i aktörsregistret. Rätta nätägaren först. Ett ombuds id duger inte.',
  bilateral_agreement_already_registered: 'Avtalet är redan registrerat för samma tid.',
  bilateral_agreement_already_approved: 'Avtalet är redan godkänt.',
  bilateral_agreement_expired: 'Avtalets sista dag har passerat. Det kan inte godkännas.',
  bilateral_agreement_overlap: 'Det finns redan ett godkänt avtal med nätföretaget för samma tid. Återkalla det först.',
  bilateral_agreement_review_note_required: 'Skriv vad du har kontrollerat i avtalet.',
  bilateral_agreement_reason_required: 'Skriv varför avtalet återkallas.',
  bilateral_agreement_not_found: 'Avtalet finns inte eller är redan återkallat.',
  bilateral_switch_actor_forbidden: 'Du saknar behörighet att använda överenskommelsen på bytet.',
  bilateral_switch_choice_invalid: 'Valet kunde inte läsas. Inget har ändrats.',
  bilateral_switch_not_found: 'Ärendet hittades inte.',
  bilateral_switch_type_required: 'Överenskommelsen kan bara användas på ett leverantörsbyte, inte på en inflyttning.',
  bilateral_switch_not_open: 'Ärendet är redan anmält, är pausat eller är avslutat. Valet kan inte ändras.',
  bilateral_switch_agreement_not_current: 'Inget godkänt avtal med nätföretaget täcker bytet: miljö, nätområde och startdag. Valet är inte sparat.',
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)
  if (error) throw new Error(error.message ?? 'bilateral_agreement_unavailable', { cause: error })
  return data
}

type Actor = { companyId: string; actorUserId: string }
export type BilateralAgreementStatus = 'waiting' | 'future' | 'active' | 'expired' | 'withdrawn'
export type BilateralAgreement = { id: string; environment: EdielEnvironment; gridCompany: string | null; sourceReference: string
  firstDay: string | null; lastDay: string | null; status: BilateralAgreementStatus }

export async function listBilateralAgreements(input: Actor): Promise<BilateralAgreement[]> {
  const rows = await call('gridex_list_bilateral_prodat_agreements_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId })
  if (!Array.isArray(rows)) throw new Error('bilateral_agreement_unavailable')
  return rows as BilateralAgreement[]
}

export async function registerBilateralAgreement(input: Actor & { environment: EdielEnvironment; gridOwnerId: string
  firstDay: string; lastDay: string | null; sourceReference: string }): Promise<void> {
  await call('gridex_register_bilateral_prodat_agreement_v1', { p_company_id: input.companyId, p_environment: input.environment, p_actor_user_id: input.actorUserId,
    p_grid_owner_id: input.gridOwnerId, p_first_day: input.firstDay, p_last_day: input.lastDay, p_source_reference: input.sourceReference })
}

export async function approveBilateralAgreement(input: Actor & { agreementId: string; reason: string }): Promise<void> {
  await call('gridex_approve_bilateral_prodat_agreement_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_agreement_id: input.agreementId, p_reason: input.reason })
}

export async function withdrawBilateralAgreement(input: Actor & { agreementId: string; reason: string }): Promise<void> {
  await call('gridex_withdraw_bilateral_prodat_agreement_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_agreement_id: input.agreementId, p_reason: input.reason })
}

export async function chooseBilateralSwitch(input: { companyId: string; actorUserId: string; switchRequestId: string; environment: EdielEnvironment; use: boolean }): Promise<void> {
  await call('gridex_choose_bilateral_switch_h_v1', { p_company_id: input.companyId, p_switch_id: input.switchRequestId, p_actor_user_id: input.actorUserId,
    p_environment: input.environment, p_use: input.use })
}

type SwitchForChoice = { request_type: string | null; status: string; prodat_variant?: string | null; outbound_z03_message_id?: string | null
  inbound_z04_message_id?: string | null; paused_at?: string | null; lifecycle_blocked?: boolean | null }

/** Null när det inte finns något att välja: bytet är stängt, eller bolaget har inget godkänt avtal om H och H är inte valt. */
export async function readBilateralSwitchChoice(companyId: string | null, request: SwitchForChoice): Promise<{ chosen: boolean } | null> {
  if (!companyId || request.request_type !== 'switch' || !['draft', 'prepared', 'queued'].includes(request.status)
    || request.outbound_z03_message_id || request.inbound_z04_message_id || request.paused_at || request.lifecycle_blocked) return null
  if (request.prodat_variant === 'H') return { chosen: true }
  const { data, error } = await supabaseService.from('tenant_bilateral_agreements').select('id').eq('company_id', companyId)
    .eq('capability_code', BILATERAL_START).eq('is_enabled', true).limit(1)
  if (error) throw error
  return data?.length ? { chosen: false } : null
}
