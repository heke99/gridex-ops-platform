import 'server-only'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { supabaseService } from '@/lib/supabase/service'
import { COMPANY_SIGNER_STATEMENT, type SignerAuthorityMode } from './organizationSigning'

type Failure = Error & { code?: string }
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabaseService.rpc(name as never, args as never) as { data: unknown; error: Failure | null }
  if (error) throw error
  return data
}

/** Sparar namn, roll och intyg på länken. Signeringen fryser dem sedan i samma underlag som avtalet. */
export async function confirmCurrentCompanySigner(tokenHash: string, organization: boolean,
  signer?: { name: string; role: string; confirmed: boolean } | null): Promise<void> {
  if (!organization) return
  if (signer?.confirmed !== true) throw new Error('poa_authorized_business_signer_required')
  const input = { tokenHash, name: signer.name, role: signer.role }
  await call('gridex_record_company_signer_v1', { p_token_hash: input.tokenHash, p_name: input.name, p_role: input.role, p_statement: COMPANY_SIGNER_STATEMENT })
}

export async function loadSignerAuthorityMode(companyId: string): Promise<SignerAuthorityMode> {
  // Bolaget hittas med sitt eget id. Tabellen saknar company_id.
  const { data, error } = await tenantDb(companyId).unscoped().from('companies').select('signer_authority_mode' as '*').eq('id', companyId).maybeSingle()
  if (error) throw error
  // Bara det uttryckliga valet att godta intyget hoppar över kontrollen.
  return (data as { signer_authority_mode?: string } | null)?.signer_authority_mode === 'accept_statement' ? 'accept_statement' : 'company_checks_first'
}

export async function setSignerAuthorityMode(input: { companyId: string; actorUserId: string; mode: SignerAuthorityMode }): Promise<void> {
  await call('gridex_set_signer_authority_mode_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_mode: input.mode })
}

export async function refuseCompanySigner(input: { companyId: string; actorUserId: string; powerOfAttorneyId: string }): Promise<void> {
  await call('gridex_refuse_company_signer_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_power_of_attorney_id: input.powerOfAttorneyId })
}

export type PendingCompanySigner = { powerOfAttorneyId: string; customerId: string; signedAt: string | null; company: string; name: string; role: string }

/** Företagsfullmakter som är signerade via länken och väntar på bolagets egen kontroll. */
export async function listPendingCompanySigners(companyId: string): Promise<PendingCompanySigner[]> {
  const { data, error } = await tenantSelect(companyId, 'powers_of_attorney', 'id,customer_id,signed_at,signer_name,fullmakt_snapshot')
    .eq('source', 'ops_online_signature').eq('status', 'pending_verification').order('signed_at', { ascending: true }).limit(200)
  if (error) throw error
  return ((data ?? []) as unknown as Array<{ id: string; customer_id: string; signed_at: string | null; signer_name: string | null; fullmakt_snapshot: { company_signer?: { name?: string; role?: string } } | null }>)
    .map((row) => ({ powerOfAttorneyId: row.id, customerId: row.customer_id, signedAt: row.signed_at, company: row.signer_name ?? 'Företag',
      name: row.fullmakt_snapshot?.company_signer?.name ?? 'Namn saknas', role: row.fullmakt_snapshot?.company_signer?.role ?? 'roll saknas' }))
}

type SignerClaim = { signerName: string | null; signerRole?: string | null; signerAuthorityConfirmed?: boolean } | null | undefined
/** Intyget från en ansökan på webben, i samma form som från signeringslänken. Tomt när roll eller intyg saknas. */
export async function websiteCompanySigner(companyId: string, customerType: string | null | undefined, poa: SignerClaim, statedAt: string) {
  if (customerType !== 'business' || !poa?.signerName || !poa.signerRole || poa.signerAuthorityConfirmed !== true) return null
  const role = poa.signerRole.trim()
  const length = Array.from(role).length
  if (length < 2 || length > 100) return null
  return { name: poa.signerName, role, statement: COMPANY_SIGNER_STATEMENT, stated_at: statedAt, authority_mode: await loadSignerAuthorityMode(companyId) }
}
