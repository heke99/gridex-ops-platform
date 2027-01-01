// r4456: 25.9
import 'server-only'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

const causes: Record<string, string> = {
  metering_ownership_changed: 'Mätpunktens kund, anläggning eller nätägare har ändrats sedan filen togs emot.',
  e66_newer_file_pending: 'Filen väntar på en nyare fil för samma mätpunkt och period. Åtgärda den nyare filen först.',
  e66_newer_value_missing: 'En nyare fil gäller för perioden, men dess värden är inte lagrade. Begär mätvärdena igen från nätägaren.',
  e66_older_file_not_stored: 'Den nyare filen avvisades. Den här äldre filen gäller, men dess värden är inte lagrade och kan inte köras om. Begär mätvärdena igen från nätägaren.',
  e66_older_value_applies: 'En nyare fil avslutades utan att dess värden lagrades. De äldre värdena gäller tills nätägaren har skickat mätvärdena igen. Begär dem från nätägaren.',
  e66_request_not_updated: 'Mätvärdena är inlästa men begäran kunde inte uppdateras. Kontrollera att mätpunkten och kunden stämmer med begäran.',
  utilts_quantity_quality_unsupported: 'En kvalitetskod i mätvärdesfilen kan inte tolkas. Kontrollera STS efter mätvärdet och avgör hur filen ska besvaras.',
  e66_file_too_large_unsupported: 'Filen är större än 1 MB och läses inte in. Be nätägaren skicka mätvärdena i flera mindre filer.',
  e66_readiness_unavailable: 'Mätvärdena är inlästa men kan inte användas för fakturering. Kontrollera avtal och leveransperiod.',
}

/** UTILTS-ERR-koderna som databasen kan välja. Den väljer E14 bara när ingen annan kod passar. */
const rejections: Record<string, string> = {
  E10: 'mätpunkten kan inte identifieras',
  E14: 'annat fel som gör att värdena inte kan lagras',
  E50: 'mätpunkten är känd, men perioden är fel',
  E55: 'fel nätägare för mätpunkten',
}

const outcomes: Record<string, string> = {
  ok: 'Beslutet är sparat.',
  busy: 'Filen behandlas just nu. Vänta en minut och försök igen.',
  not_found: 'Filen är redan klar eller har ändrats. Läs in sidan igen.',
  already_answered: 'Nätägaren har redan fått ett positivt svar. Inget nytt svar skickas. Kontakta nätägaren på annat sätt.',
  already_received: 'Serien är redan mottagen. Nätägaren begärde inget kvitto, så inget svar skickas. Kontakta nätägaren på annat sätt.',
  values_stored: 'Värden från filen är redan lagrade. Filen kan inte besvaras med fel.',
  code_changed: 'Uppgifterna har ändrats, så felkoden är en annan. Kontrollera den och försök igen.',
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
  answered: boolean; replyRequested: boolean; replyDueAt: string | null; rejectCode: string | null
}

export async function listStuckE66(companyId: string) {
  const actor = await requirePlatformAdminAccess()
  if (!isUuid(companyId) || actor.companyId !== companyId) throw new Error('Välj rätt bolag.')
  const { data, error } = await supabaseService.rpc('gridex_list_stuck_e66_v1', { p_company: companyId, p_actor: actor.userId })
  if (error || !Array.isArray(data)) throw new Error('Stannade mätvärdesfiler är inte tillgängliga.')
  return (data as Row[]).map(row => ({
    ...row,
    label: Object.hasOwn(causes, row.cause ?? '') ? causes[row.cause!] : 'Filen kunde inte behandlas. Kontrollera mätpunkt, period och tidigare mätvärden.',
    rejectText: row.rejectCode && Object.hasOwn(rejections, row.rejectCode) ? `${row.rejectCode}, ${rejections[row.rejectCode]}` : null,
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
  companyId: string; actorUserId: string; sourceId: string; transactionId: string | null; decision: string; note: string; code?: string
}): Promise<string> {
  const { companyId, actorUserId, sourceId, transactionId, decision, note, code = '' } = input
  if (!isUuid(companyId) || !isUuid(sourceId) || (transactionId?.length ?? 0) > 200 || note.length > 1000
    || !['retry', 'close', 'reject'].includes(decision) || (decision !== 'retry' && !note)
    || (decision === 'reject' && !Object.hasOwn(rejections, code))) return 'invalid'
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) =>
    PromiseLike<{ data: unknown; error: { code?: string } | null }>
  const scope = { p_company: companyId, p_source: sourceId, p_transaction: transactionId, p_actor: actorUserId }
  const { data, error } = decision === 'reject'
    ? await call('gridex_reject_stuck_e66_v1', { ...scope, p_code: code, p_note: note })
    : await call('gridex_decide_stuck_e66_v1', { ...scope, p_decision: decision, p_note: note || null })
  if (error) {
    console.error('[ediel-stuck-e66] decision stopped', { sourceId, code: error.code })
    return 'failed'
  }
  return typeof data === 'string' && Object.hasOwn(outcomes, data) ? data : 'failed'
}
