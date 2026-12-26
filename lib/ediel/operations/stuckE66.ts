// r4456: 25.9
import 'server-only'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

const causes: Record<string, string> = {
  metering_ownership_changed: 'Mätpunktens kund, anläggning eller nätägare har ändrats sedan filen togs emot.',
  e66_newer_file_pending: 'Filen väntar på en nyare fil för samma mätpunkt och period. Åtgärda den nyare filen först.',
  e66_newer_value_missing: 'En nyare fil har ersatt perioden, men dess värden saknas.',
  e66_request_not_updated: 'Mätvärdena är inlästa men begäran kunde inte uppdateras. Kontrollera att mätpunkten och kunden stämmer med begäran.',
  e66_readiness_unavailable: 'Mätvärdena är inlästa men kan inte användas för fakturering. Kontrollera avtal och leveransperiod.',
}

const outcomes: Record<string, string> = {
  ok: 'Beslutet är sparat.',
  busy: 'Filen behandlas just nu. Vänta en minut och försök igen.',
  not_found: 'Filen är redan klar eller har ändrats. Läs in sidan igen.',
  invalid: 'Kontrollera bolag och skäl.',
  failed: 'Beslutet kunde inte sparas.',
  supply_period_missing: 'Alla timmar har inte exakt en leveransperiod. Rätta leveransperioden först.',
  stored_for_other_customer: 'Några timmar är redan sparade på en annan kund. De flyttas inte.',
  request_of_other_customer: 'Filen svarar på en begäran för den tidigare kunden och kan inte flyttas.',
  point_left_company: 'Mätpunkten tillhör inte längre bolaget.',
  grid_owner_changed: 'Mätpunkten har en annan nätägare än filen.',
  direction_not_supported: 'Filen innehåller annat än förbrukning och kan inte flyttas till en annan kund.',
  attribution_unverified: 'Kundens anläggning och mätpunkt stämmer inte med filen. Rätta uppgifterna först.',
}

/** The text of a known result. Anything else in the address is ignored. */
export const stuckE66Notice = (code: unknown) => typeof code === 'string' && Object.hasOwn(outcomes, code)
  ? { text: outcomes[code], ok: code === 'ok' } : null

type Row = {
  sourceId: string; transactionId: string | null; environment: string; cause: string | null; since: string | null
  waiting: boolean; canRetry: boolean; canClose: boolean; externalPoint: string | null
}

export async function listStuckE66(companyId: string) {
  const actor = await requirePlatformAdminAccess()
  if (!isUuid(companyId) || actor.companyId !== companyId) throw new Error('Välj rätt bolag.')
  const { data, error } = await supabaseService.rpc('gridex_list_stuck_e66_v1', { p_company: companyId, p_actor: actor.userId })
  if (error || !Array.isArray(data)) throw new Error('Stannade mätvärdesfiler är inte tillgängliga.')
  return (data as Row[]).map(row => ({
    ...row,
    label: Object.hasOwn(causes, row.cause ?? '') ? causes[row.cause!] : 'Filen kunde inte behandlas. Kontrollera mätpunkt, period och tidigare mätvärden.',
  }))
}

/** Replies drafted before 25.12. They are never sent by themselves, so they are only counted. */
export async function countOldE66Replies(companyId: string): Promise<number> {
  const actor = await requirePlatformAdminAccess()
  if (!isUuid(companyId) || actor.companyId !== companyId) throw new Error('Välj rätt bolag.')
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) =>
    PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_count_old_e66_reply_drafts_v1', { p_company: companyId })
  if (error || !Number.isSafeInteger(Number(data))) throw new Error('Äldre svar kunde inte räknas.')
  return Number(data)
}

export async function decideStuckE66(input: {
  companyId: string; actorUserId: string; sourceId: string; transactionId: string | null; decision: string; note: string
}): Promise<string> {
  const { companyId, actorUserId, sourceId, transactionId, decision, note } = input
  if (!isUuid(companyId) || !isUuid(sourceId) || (transactionId?.length ?? 0) > 200 || note.length > 1000
    || !['retry', 'close'].includes(decision) || (decision === 'close' && !note)) return 'invalid'
  const { data, error } = await supabaseService.rpc('gridex_decide_stuck_e66_v1', {
    p_company: companyId, p_source: sourceId, p_transaction: transactionId, p_actor: actorUserId, p_decision: decision, p_note: note || null,
  })
  if (error) {
    console.error('[ediel-stuck-e66] decision stopped', { sourceId, code: error.code })
    return 'failed'
  }
  return typeof data === 'string' && Object.hasOwn(outcomes, data) ? data : 'failed'
}
