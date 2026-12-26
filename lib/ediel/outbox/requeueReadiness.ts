// NY.03, IN.14, E10: om en osäker sändning kan köas om från sidan, och varför inte. Svaret kommer från
// databasen, och ediel_requeue_outbound_new_interchange_v1 prövar samma bevis på nytt.
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import { readResendEvidence } from '@/lib/ediel/sla/withdrawalWatch'

const TEXT = {
  requeued: 'Meddelandet är köat om som ett nytt meddelande med ny referens. Originalet är oförändrat.',
  requeued_same: 'Meddelandet är köat igen. Det är samma fil med samma referens, eftersom den inte kom fram.',
  ediel_requeue_accepted_by_server: 'E-postservern har tagit emot filen, och den är bunden till sitt underlag. Den kan därför inte köas om här. Lämna ärendet till den som ansvarar för Ediel.',
  ediel_requeue_contact_required: 'Registrera först en kontakt med motparten, tagen efter det senaste sändningsförsöket.',
  contact_received: 'Motparten har tagit emot meddelandet. Det ska inte sändas om.',
  contact_unknown: 'Motparten har inte bekräftat att meddelandet saknas.',
  ediel_requeue_contact_not_sufficient: 'Den registrerade kontakten räcker inte. Motparten ska ha bekräftat att meddelandet saknas.',
  ediel_requeue_acknowledged: 'Motparten har svarat på meddelandet, så det har kommit fram. Är svaret negativt ska ett rättat meddelande skapas.',
  ediel_requeue_send_in_progress: 'Meddelandet ligger redan i kö eller håller på att sändas. Vänta tills det försöket är klart.',
  ediel_requeue_already_superseded: 'Meddelandet är redan köat om. Följ det nya meddelandet i utkorgen.',
  ediel_requeue_reason_required: 'Skriv varför meddelandet köas om, minst tre tecken.',
  membership_required: 'Omsändningen kräver aktivt medlemskap i det valda bolaget och rätt att sända Ediel-meddelanden.',
  ediel_requeue_actor_forbidden: 'Du saknar behörighet att sända Ediel-meddelanden i bolaget.',
  ediel_requeue_wrong_company: 'Välj det bolag som sändningen tillhör och försök igen.',
  ediel_requeue_outbox_not_found: 'Sändningen finns inte i valt bolag.',
  ediel_requeue_message_not_found: 'Det ursprungliga meddelandet finns inte i valt bolag.',
  ediel_requeue_status_not_requeueable: 'Sändningens status tillåter ingen omsändning.',
  ediel_requeue_rule_pack_basis_required: 'Meddelandet saknar det regelunderlag som en omsändning kräver. Skapa ett nytt meddelande i stället.',
  ediel_requeue_deadline_passed: 'Sändfristen för meddelandet har passerat. Kontrollera datumet och gör ett nytt underlag.',
  ediel_requeue_deadline_unknown: 'Det gick inte att kontrollera sändfristen just nu. Inget är köat om. Försök igen om en stund.',
  ediel_requeue_failed: 'Omsändningen kunde inte bekräftas. Kontrollera utkorgen innan du försöker igen.',
} as const
export type RequeueCode = keyof typeof TEXT
const isCode = (value: string): value is RequeueCode => Object.hasOwn(TEXT, value)

export type RequeueReadiness = { denied: true } | { denied: false; blocker: RequeueCode | null; correctionMessageId: string | null }

/** Fel som en ny sändning av samma innehåll inte rättar. De har ett eget ärende eller kräver ett nytt underlag. */
const CONTENT_FAULT = /ediel_own_send_deadline_passed|prodat_edition_expired|ediel_permission_(?:termination|correction)_date_not_today|ediel_smode_(?:end_date_not_today|end_not_pending|message_replaced)/
/** En misslyckad rad vars fil säkert är kvar hos oss får knappen "Köa om". Kan filen ha lämnat oss går vägen via sändningsförsöket. */
export const canRequeueFailedRow = (row: { id?: unknown; status?: unknown; last_error?: unknown }, possiblyDelivered: ReadonlySet<string> | null): boolean =>
  typeof row.id === 'string' && row.status === 'failed' && possiblyDelivered !== null && !possiblyDelivered.has(row.id) && !CONTENT_FAULT.test(String(row.last_error ?? ''))

/** Omkön lyckades, med ny referens eller som samma fil. */
export const isRequeued = (code: RequeueCode): boolean => code === 'requeued' || code === 'requeued_same'
export const requeueText = (code: RequeueCode): string => TEXT[code]
/** Texten för ett svar från omsändningen; null när koden hör till en annan åtgärd. */
export const requeueFeedback = (code: string | null): string | null => code && isCode(code) ? TEXT[code] : null
/** Serverns nekande som en känd kod. Allt annat är obekräftat. */
export const requeueRefusal = (error: unknown): RequeueCode => error instanceof Error && isCode(error.message) ? error.message : 'ediel_requeue_failed'

/** Samma krav som databasen: aktivt medlemskap i bolaget och rätt att sända. */
async function maySend(companyId: string, actorUserId: string): Promise<boolean> {
  try {
    await assertEdielTenantActor({ companyId, actorUserId, permissionAnyOf: ['communication.send', 'ediel.send'] })
    return true
  } catch (error) {
    if (error instanceof EdielExecutionFailure) return false
    throw error
  }
}

/** null: filen har aldrig kunnat lämna oss. denied: personen får inte köa om i bolaget. */
export async function readRequeueReadiness(input: { companyId: string; outboxId: string; actorUserId: string }): Promise<RequeueReadiness | null> {
  if (!await maySend(input.companyId, input.actorUserId)) return { denied: true }
  const evidence = await readResendEvidence(input)
  if (!evidence?.uncertain) return null
  if (evidence.blocker === null) return { denied: false, blocker: null, correctionMessageId: null }
  if (evidence.blocker === 'ediel_requeue_contact_not_sufficient') return { denied: false, correctionMessageId: null, blocker: evidence.contactOutcome === 'received' ? 'contact_received' : 'contact_unknown' }
  if (!isCode(evidence.blocker)) throw new Error('ediel_resend_evidence_invalid')
  // Ett negativt svar på en PRODAT rättas på sidan för PRODAT-rättelse.
  const correctable = evidence.blocker === 'ediel_requeue_acknowledged' && evidence.messageFamily === 'PRODAT'
  return { denied: false, blocker: evidence.blocker, correctionMessageId: correctable ? evidence.messageId : null }
}
