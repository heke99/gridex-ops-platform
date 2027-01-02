import 'server-only'
import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { lookupPublishedRecipientDirectory } from './expisoftCertificateDirectory'

const receiver = z.string().regex(/^[0-9]{5}$/), key = z.string().regex(/^[0-9a-f]{64}$/)
const changes = z.array(z.strictObject({ receiverEdielId: receiver, routeId: z.uuid(), key }))
export type AddressChange = { receiverEdielId: string; key: string }
export type AddressChangeResult = 'changed' | 'no_directory_answer' | 'unusable_set' | 'not_changed'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
const rpc: Rpc = (name, args) => supabaseService.rpc(name as never, args as never) as unknown as ReturnType<Rpc>

async function read(actorUserId: string, companyId: string) {
  const { data, error } = await rpc('ediel_recipient_address_changes_v1', { p_actor_user_id: z.uuid().parse(actorUserId), p_company_id: z.uuid().parse(companyId) })
  if (error) throw Error('address_changes_unavailable')
  return changes.parse(data)
}

/** The page passes the person and company its own guard has confirmed. Internal ids stay on the server. */
export async function readAddressChanges(actorUserId: string, companyId: string): Promise<AddressChange[]> {
  return (await read(actorUserId, companyId)).map(row => ({ receiverEdielId: row.receiverEdielId, key: row.key }))
}

/** Asks the directory for the confirmed new address and replaces the saved set with exactly that answer.
 * Nothing is approved. The certificate check and a new approval are still required. */
export async function changeRecipientAddress(input: AddressChange): Promise<AddressChangeResult> {
  const who = await requirePlatformAdminActionAccess()
  if (who.isAdmin !== true || who.isPlatformAdmin !== true) throw Error('address_change_reviewer_required')
  const to = receiver.parse(input.receiverEdielId), shown = key.parse(input.key)
  return replaceSet(z.uuid().parse(who.userId), z.uuid().parse(who.companyId), to, shown)
}

/** For a planned change: the superadmin who wrote it has already decided on the new address, and the registry
 * now has the same one. The database checks that person and every condition again. Null when nothing remains. */
export async function completePlannedAddressChange(input: { actorUserId: string; companyId: string; receiverEdielId: string }) {
  const actor = z.uuid().parse(input.actorUserId), company = z.uuid().parse(input.companyId), to = receiver.parse(input.receiverEdielId)
  const row = (await read(actor, company)).find(item => item.receiverEdielId === to)
  return row ? replaceSet(actor, company, to, row.key) : null
}

async function replaceSet(actor: string, company: string, to: string, shown: string): Promise<AddressChangeResult> {
  const row = (await read(actor, company)).find(item => item.receiverEdielId === to && item.key === shown)
  if (!row) return 'not_changed'
  const answer = await lookupPublishedRecipientDirectory({ companyId: company, routeId: row.routeId, receiverEdielId: to })
  if (answer.status !== 'logged') {
    return answer.reason === 'no_directory_answer' || answer.reason === 'unusable_set' ? answer.reason : 'not_changed'
  }
  const { data, error } = await rpc('ediel_recipient_address_change_v1', { p_actor_user_id: actor, p_company_id: company, p_receiver: to, p_key: shown })
  return !error && z.strictObject({ receiptId: z.uuid(), receiverEdielId: z.literal(to) }).safeParse(data).success ? 'changed' : 'not_changed'
}
