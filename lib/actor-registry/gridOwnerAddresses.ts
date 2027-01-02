import 'server-only'
import { X509Certificate } from 'node:crypto'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

type Rpc = 'ediel_apply_grid_owner_addresses_v1' | 'ediel_plan_grid_owner_address_v1' | 'ediel_undo_grid_owner_address_v1' |
  'ediel_grid_owner_address_view_v1' | 'ediel_grid_owner_address_checks_v1' | 'ediel_grid_owner_address_checked_v1'
async function call(name: Rpc, args: Record<string, unknown> = {}) {
  const { data, error }: { data: unknown; error: { message?: string } | null } = await supabaseService.rpc(name as never, args as never)
  if (error) throw Error(/^grid_owner_address_[a-z_]+$/.test(error.message ?? '') ? error.message : name + '_failed')
  return data
}

const text = z.string().nullable()
const values = z.object({ email: text, contactName: text, phone: text, addressLine1: text, addressLine2: text, postalCode: text, city: text, receivingAddress: text }).partial()
const view = z.object({
  owners: z.array(z.object({ id: z.string(), name: z.string(), edielId: text })),
  current: z.object({ contactName: text, phone: text, addressLine1: text, addressLine2: text, postalCode: text, city: text, receivingAddress: text,
    emails: z.array(z.object({ email: z.string(), purposes: z.array(z.string()) })) }).nullable(),
  ownAddressCompanies: z.number(),
  changes: z.array(z.object({ id: z.string(), gridOwnerId: z.string(), name: z.string(), kind: z.enum(['contact', 'receiving']), validFrom: z.string(), purpose: text,
    newValues: values, oldValues: values, by: z.string(), at: z.string(), state: z.enum(['planned', 'applied', 'undone', 'replaced', 'failed']), endedAt: text,
    certificate: z.enum(['usable', 'missing', 'unusable']).nullable(), undoable: z.boolean() })),
})
export type GridOwnerAddressView = z.infer<typeof view>
export type GridOwnerAddressValues = z.infer<typeof values>

/** The database checks that the person is a superadmin, for every call. */
export const readGridOwnerAddresses = async (actorUserId: string, gridOwnerId: string | null) =>
  view.parse(await call('ediel_grid_owner_address_view_v1', { p_actor_user_id: actorUserId, p_grid_owner_id: gridOwnerId }))
export const planGridOwnerAddress = async (input: { actorUserId: string; gridOwnerId: string; validFrom: string; purpose: string | null; changes: Record<string, string> }) =>
  z.object({ changeIds: z.array(z.string()).min(1) }).parse(await call('ediel_plan_grid_owner_address_v1', { p_actor_user_id: input.actorUserId,
    p_grid_owner_id: input.gridOwnerId, p_valid_from: input.validFrom, p_purpose: input.purpose, p_changes: input.changes }))
export const undoGridOwnerAddress = async (actorUserId: string, changeId: string) => {
  await call('ediel_undo_grid_owner_address_v1', { p_actor_user_id: actorUserId, p_change_id: changeId })
}

/** Saves changes whose date has come. Sending already uses them from midnight through the shared lookup. */
export const applyGridOwnerAddresses = async () =>
  z.object({ applied: z.number(), failed: z.number(), replaced: z.number() }).parse(await call('ediel_apply_grid_owner_addresses_v1'))

/** Issued to the address by an approved issuer, valid now and when the change starts. Revocation and the
 * full check follow when the registry has the address. Nothing is approved here. */
export function plannedCertificateResult(found: 'missing' | 'unusable' | Buffer[], issuers: string[], from: string, now = Date.now()) {
  if (typeof found === 'string') return found
  if (!found.length) return 'missing' as const
  const trusted = issuers.map(pem => new X509Certificate(pem)), start = Date.parse(from)
  return found.every(der => {
    try {
      const cert = new X509Certificate(der)
      return Date.parse(cert.validFrom) <= now && Date.parse(cert.validTo) > Math.max(now, start) &&
        trusted.some(issuer => cert.checkIssued(issuer) && cert.verify(issuer.publicKey))
    } catch { return false }
  }) ? 'usable' as const : 'unusable' as const
}

/** Looks up planned receiving addresses well before their date. The directory allows one search per address and hour. */
export async function checkPlannedReceivingAddresses(until = Infinity) {
  if (Date.now() >= until) return
  const { items, issuers, moves } = z.object({ moves: z.array(z.object({ actorUserId: z.string(), companyId: z.string(), receiverEdielId: z.string() })),
    items: z.array(z.object({ id: z.string(), address: z.string(), from: z.string() })), issuers: z.array(z.string()) })
    .parse(await call('ediel_grid_owner_address_checks_v1'))
  for (const move of moves) {
    if (Date.now() >= until) return
    const { completePlannedAddressChange } = await import('@/lib/ediel/security/recipientAddressChange')
    // Not finished now: the next run tries again, and the page for grid owners' certificates shows what remains.
    await completePlannedAddressChange(move).catch(() => console.error('[ediel-planned-receiving-addresses] certificates not replaced'))
  }
  if (!items.length) return
  const { lookupPlannedAddressDirectory } = await import('@/lib/ediel/security/expisoftCertificateDirectory')
  for (const item of items) {
    if (Date.now() >= until) return
    // Without an approved issuer nothing can be judged.
    const result = issuers.length ? await lookupPlannedAddressDirectory(item.address).then(found => plannedCertificateResult(found, issuers, item.from), () => 'unavailable' as const) : 'unavailable'
    await call('ediel_grid_owner_address_checked_v1', { p_change_id: item.id, p_result: result })
  }
}
