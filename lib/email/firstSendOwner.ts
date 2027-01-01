import 'server-only'
import { isUuid } from '@/lib/validation/uuid'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
export type FirstSendOwnerView = {
  currentMembershipId: string | null; currentName: string | null
  /** Den utsedda har redan godkänt en första anmälan. En ny person måste göra om det. */
  startsOver: boolean
  candidates: { membershipId: string; name: string; self: boolean }[]
}

// Databasen prövar den inloggades egen session. Tjänstekontot kan inte utse någon.
async function sessionRpc(): Promise<Rpc> {
  const { createSupabaseServerClient } = await import('@/lib/supabase/server')
  const session = await createSupabaseServerClient()
  return session.rpc.bind(session) as unknown as Rpc
}

export async function readFirstSendOwner(companyId: string): Promise<FirstSendOwnerView> {
  if (!isUuid(companyId)) throw new Error('first_send_owner_company_required')
  const { data, error } = await (await sessionRpc())('gridex_first_send_owner_view_v1', { p_company: companyId })
  const view = data as (FirstSendOwnerView & { companyId?: string }) | null
  if (error || !view || view.companyId !== companyId || !Array.isArray(view.candidates) || typeof view.startsOver !== 'boolean') throw new Error('first_send_owner_unavailable')
  return { currentMembershipId: view.currentMembershipId, currentName: view.currentName, startsOver: view.startsOver, candidates: view.candidates }
}

export async function assignFirstSendOwner(companyId: string, membershipId: string): Promise<'assigned' | 'unchanged'> {
  if (!isUuid(companyId) || !isUuid(membershipId)) throw new Error('first_send_owner_required')
  const { data, error } = await (await sessionRpc())('gridex_assign_first_send_owner_v1', { p_company: companyId, p_membership: membershipId, p_confirm: true })
  if (error || (data !== 'assigned' && data !== 'unchanged')) throw new Error('first_send_owner_unverified')
  return data
}

/** Sant bara för en superadmin. Databasen svarar, eftersom sidans roller också släpper in annan plattformspersonal. */
export async function currentUserIsSuperadmin(companyId: string): Promise<boolean> {
  return readFirstSendOwner(companyId).then(() => true, () => false)
}
