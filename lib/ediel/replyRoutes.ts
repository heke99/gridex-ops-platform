import { assertEdielSmtpReadiness } from '@/lib/ediel/mailReadiness'
import { TEST_SYSTEM_EDIEL_ID } from '@/lib/ediel/core/testSystem'
import { tenantDb } from '@/lib/supabase/tenantDb'

/** Marks a receipt route made from the registry. It answers with the original's application reference, so it has none of
 * its own. metadata.replyFamily says which of the receiver's two addresses it leads to (TR.07, T-15). */
export const REPLY_ROUTE_FAMILY = 'EDIEL_ACK'
export type ReplyFamily = 'PRODAT' | 'UTILTS'
export type ReplyRouteOpening = { opened: string[]; closed: { routeProfileId: string; reasons: string[] }[]; remaining: number; problem: string | null }

/** Same rule as gridex_ediel_technical_ack.reply_family_v1, which decides when the receipt is saved. */
export function replyFamilyOfReference(reference: string | null | undefined): ReplyFamily | null {
  if (/^23-[A-Z]{2,3}-PRODAT$/.test(reference ?? '')) return 'PRODAT'
  return /^23-[A-Z]{2,3}-(E30|E31|E66|S0[1-5]|S07|UTILTS)(-[ST])?$/.test(reference ?? '') ? 'UTILTS' : null
}

/** The company's open receipt route to the sender of an original in production. Null when there is none; two is an error. */
export async function findReplyCommunicationRouteId(input: { companyId: string; receiverEdielId: string | null; receiverSubAddress?: string | null; applicationReference: string | null }): Promise<string | null> {
  const family = replyFamilyOfReference(input.applicationReference)
  if (!family || !input.receiverEdielId) return null
  const { data, error } = await tenantDb(input.companyId).unscoped().from('ediel_route_profiles').select('communication_route_id,receiver_subaddress,receiver_sub_address,receiver_message_subaddress,counterparty_subaddress,subaddress_required').eq('company_id', input.companyId)
    .eq('environment', 'production').eq('message_family', REPLY_ROUTE_FAMILY).eq('metadata->>replyFamily', family).eq('receiver_ediel_id', input.receiverEdielId).eq('is_enabled', true).limit(50)
  if (error) throw error
  const candidates = (data ?? []) as Array<{ communication_route_id: string | null; receiver_subaddress: string | null
    receiver_sub_address: string | null; receiver_message_subaddress: string | null; counterparty_subaddress: string | null; subaddress_required: boolean }>
  const rows = candidates.filter(row => input.receiverSubAddress === undefined || (row.receiver_subaddress?.trim() || null) === (input.receiverSubAddress?.trim() || null))
  if (rows.length > 1) throw new Error(`ediel_reply_route_ambiguous:${family}:${input.receiverEdielId}`)
  // A PRODAT sender may supply a return subaddress for this file alone.
  // The locked write verifies it against the original and the current registry.
  if (!rows.length && family === 'PRODAT' && input.receiverSubAddress && candidates.length === 1) {
    const [row] = candidates
    if (!row.subaddress_required && !row.receiver_subaddress && !row.receiver_sub_address && !row.receiver_message_subaddress
      && !row.counterparty_subaddress) return row.communication_route_id
  }
  return rows[0]?.communication_route_id ?? null
}

const TEXTS: Record<string, string> = {
  company_not_active: 'Bolaget är inte aktivt.',
  actor_test_not_approved: 'Bolaget saknar ett godkänt aktörstest för meddelandetypen.',
  sender_identity_unresolved: 'Bolagets eller ombudets Ediel-id är inte entydigt.',
  sender_change_requires_new_approval: 'Avsändaren eller brevlådan är ny för bolaget. Bolaget är i drift, så sändningsvägen ska skapas före nästa godkännande.',
  mailbox_unresolved: 'Brevlådan för Ediel är inte inställd.',
  registry_route_not_verified: 'Motpartens adress är inte verifierad i registret.',
  registry_address_unclear: 'Registret har flera adresser för motparten.',
  receiver_address_mismatch: 'Adressen på sändningsvägen är inte registrets.',
  receiver_subaddress_wrong: 'Subadressen på sändningsvägen är fel.',
  route_settings_wrong: 'Sändningsvägen har inställningar som inte gäller för en sändningsväg för kvittenser i produktion.',
  transport_security_wrong: 'Kvittenser ska sändas med TLS och utan S/MIME.',
  reply_route_exists: 'Det finns redan en öppen sändningsväg för kvittenser till motparten.',
  changed: 'Sändningsvägen ändrades under kontrollen. Försök igen.',
}
export const replyRouteText = (code: string) => TEXTS[code] ?? 'Sändningsvägen kunde inte prövas. Försök igen.'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>

/** Creates the receipt routes that are missing, closed, and tries every closed one, on a platform administrator's order.
 * Address and receiver come from the verified registry and are never changed here. Nothing is sent. */
export async function openCompanyReplyRoutes(input: { companyId: string; actorUserId: string; deadline: number; batch?: number }): Promise<ReplyRouteOpening> {
  const result: ReplyRouteOpening = { opened: [], closed: [], remaining: 0, problem: null }
  let smtp: { from: string; host: string; port: number }
  try { smtp = assertEdielSmtpReadiness() } catch (error) {
    console.error('[reply-routes] mail settings', { companyId: input.companyId, error })
    return { ...result, problem: replyRouteText('mailbox_unresolved') }
  }
  const db = tenantDb(input.companyId).unscoped(), rpc = db.rpc.bind(db) as unknown as Rpc
  const base = { p_actor_user_id: input.actorUserId, p_company_id: input.companyId, p_smtp_from: smtp.from, p_smtp_host: smtp.host, p_smtp_port: smtp.port }
  let unmade = 0
  do {
    const prepared = await rpc('ediel_prepare_reply_routes_v1', { ...base, p_limit: input.batch ?? 100 })
    if (prepared.error) throw prepared.error
    const { prepared: made, remaining } = prepared.data as { prepared: number; remaining: number }
    unmade = remaining
    if (made === 0) break
  } while (unmade > 0 && Date.now() < input.deadline)

  const { data, error } = await db.from('ediel_route_profiles').select('id,route_version').eq('company_id', input.companyId).eq('environment', 'production')
    .eq('message_family', REPLY_ROUTE_FAMILY).eq('is_enabled', false).neq('receiver_ediel_id', TEST_SYSTEM_EDIEL_ID).order('updated_at', { ascending: true }).order('id').limit(1000)
  if (error) throw error
  const rows = (data ?? []) as { id: string; route_version: number }[]
  let tried = 0
  for (const row of rows) {
    if (tried > 0 && Date.now() >= input.deadline) break
    tried += 1
    const released = await rpc('ediel_release_reply_route_v1', { ...base, p_route_profile_id: row.id, p_route_version: row.route_version })
    if (released.error) console.error('[reply-routes] route could not be checked', { routeProfileId: row.id, error: released.error })
    const outcome = released.error ? null : released.data as { status?: string; blockers?: string[] } | null
    if (outcome?.status === 'opened') result.opened.push(row.id)
    else result.closed.push({ routeProfileId: row.id, reasons: outcome?.status === 'held' ? (outcome.blockers ?? []).map(replyRouteText) : [replyRouteText(outcome ? 'changed' : '')] })
  }
  return { ...result, remaining: unmade + rows.length - tried }
}

export type TestSystemRouteOpening = { opened: string[]; problems: string[] }
/** NY.68: opens the two routes that carry only our answers to the test system. No approved actor test is needed: they are used
 * during it. Nothing is sent, and routes that are already open are left as they are. */
export async function openTestSystemReplyRoutes(input: { companyId: string; actorUserId: string }): Promise<TestSystemRouteOpening> {
  const db = tenantDb(input.companyId).unscoped()
  try {
    const smtp = assertEdielSmtpReadiness()
    const { data, error } = await (db.rpc.bind(db) as unknown as Rpc)('ediel_open_test_system_reply_routes_v1', { p_actor_user_id: input.actorUserId, p_company_id: input.companyId,
      p_smtp_from: smtp.from, p_smtp_host: smtp.host, p_smtp_port: smtp.port })
    if (error) throw error
    const found = data as { opened: string[]; problems: string[] }
    return { opened: found.opened, problems: found.problems.map(replyRouteText) }
  } catch (error) {
    // The company's ordinary routes are still tried.
    console.error('[reply-routes] test system', { companyId: input.companyId, error })
    return { opened: [], problems: ['Svarsvägarna till testsystemet kunde inte prövas. Försök igen.'] }
  }
}

/** How many of the two answer routes to the test system that are open. */
export async function countTestSystemReplyRoutes(companyId: string, actorUserId: string): Promise<number> {
  const db = tenantDb(companyId).unscoped()
  const { data, error } = await (db.rpc.bind(db) as unknown as Rpc)('ediel_test_system_reply_routes_v1', { p_actor_user_id: actorUserId, p_company_id: companyId })
  if (error) throw error
  return Number(data)
}

export type ReplyRouteOverview = { open: number; missing: number; closed: number; unclear: string[]; reasons: { text: string; routes: number }[]; problems: string[] }
export async function loadReplyRouteOverview(companyId: string, actorUserId: string): Promise<ReplyRouteOverview> {
  const db = tenantDb(companyId).unscoped()
  const { data, error } = await (db.rpc.bind(db) as unknown as Rpc)('ediel_reply_route_overview_v1', { p_actor_user_id: actorUserId, p_company_id: companyId })
  if (error) throw error
  const found = data as { open: number; missing: number; closed: number; unclear: string[]; blockers: Record<string, number>; problems: string[] }
  return { open: found.open, missing: found.missing, closed: found.closed, unclear: found.unclear, problems: found.problems.map(replyRouteText),
    reasons: Object.entries(found.blockers).map(([code, routes]) => ({ text: replyRouteText(code), routes })) }
}
