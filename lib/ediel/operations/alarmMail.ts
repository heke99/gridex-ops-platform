// Ägarbeslut 2026-12-22: larm som behöver en snabb åtgärd skickas också med e-post.
// Larmen, mottagaren och kvittot ägs av databasen (20261223600000). Här skrivs bara texten.
// Den säger vad som har hänt, fristen i svensk tid och var ärendet finns. E-post är oskyddad:
// kunduppgifter, adresser, mätpunkter och meddelandeinnehåll får aldrig läggas till.
import { scheduledJobAdvice } from '@/lib/ops/scheduledJobStatus'
import { getBaseAppUrl } from '@/lib/auth/urls'
import { DEFAULT_FROM_EMAIL, DEFAULT_FROM_NAME } from '@/lib/email/companyEmailSettings'
import { processTenantEmailOutbox } from '@/lib/email/emailOutbox'
import { isAnswerAlarm, renderAnswerAlarm } from '@/lib/ediel/operations/answerAlarmText'
import { renewalOrderWindow } from '@/lib/ediel/operations/transitions166'
import { supabaseService } from '@/lib/supabase/service'
import { formatAdminDateTime } from '@/lib/ui/format'

export const ALARM_EMAIL_TYPE = 'ops.alarm'
const MAX_LISTED = 25

type QueuedAlarm = {
  event_key: string; kind: string; company_id: string | null; company_name: string | null; environment: string | null
  occurred_at: string; due_at: string | null; link_path: string; outbox_company_id: string | null; recipient_email: string | null
}
type AlarmRpc = 'gridex_ops_alarm_mail_queue_v1' | 'gridex_queue_ops_alarm_mail_v1' | 'gridex_ops_alarm_mail_status_v1' | 'gridex_save_ops_alarm_mail_settings_v1'
async function rpc(name: AlarmRpc, args: Record<string, unknown> = {}): Promise<unknown> {
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: AlarmRpc, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
  const { data, error } = await call(name, args)
  if (error) throw new Error(error.message ?? 'ops_alarm_mail_unavailable')
  return data
}

const TEXT: Readonly<Record<string, string>> = {
  response_contrl: 'Mottagningskvittot har inte skickats. Svarstiden går snart ut eller har redan gått ut.',
  response_aperak: 'Beskedet om meddelandets innehåll har inte skickats. Svarstiden går snart ut eller har redan gått ut.',
  party_unclear: 'Ett mottaget meddelande saknar känt bolag. Svarstiden löper och någon måste avgöra vem det gäller.',
  wrong_recipient: 'Ett mottaget PRODAT är ställt till en aktör som inte finns hos oss. Det negativa svaret är inte bekräftat sänt och svarstiden löper. Meddelandet ska inte sändas vidare.',
  mandate_missing: 'Ett mottaget meddelande kan inte fördelas, eftersom ombudets mandat saknas eller är ofullständigt. Svarstiden löper.',
  last_resort_urgent_review: 'Ett ärende om sistahandsleverans kräver skyndsam prövning.',
  last_resort_notice: 'En anmälan om sistahandsleverans har kommit in och ska registreras.',
  ediel_supply_reception: 'Ett besked om anvisning eller mottagning av el behöver handläggas.',
  termination_rescission_today: 'Bolaget har hävt ett elavtal. Z08H ska granskas och sändas till nätföretaget i dag.',
  termination_rescission_unassigned: 'Bolaget har hävt ett elavtal och Z08H ska sändas till nätföretaget i dag, men ingen ansvarig är utsedd. Utse någon som får godkänna underlaget.',
  termination_rescission_no_approver: 'Bolaget har hävt ett elavtal och Z08H ska sändas till nätföretaget i dag, men ingen i bolaget får godkänna underlaget. Ge en annan person än den som registrerade hävningen behörigheten.',
  termination_rescission_late: 'Bolaget har hävt ett elavtal men Z08H sändes inte samma dag. Den sänds inte automatiskt. Avgör vad som ska göras.',
  termination_rescission_unanswered: 'Z08H för ett hävt elavtal är sänd men nätföretaget har inte svarat med positivt APERAK.',
  termination_rescission_rejected: 'Nätföretaget har avvisat Z08H för ett hävt elavtal. Rätta underlaget i dag.',
  termination_notice_today: 'Bolaget har sagt upp ett elavtal. Uppsägningen ska anmälas skriftligt till nätföretaget i dag.',
  termination_notice_late: 'Bolaget har sagt upp ett elavtal men uppsägningen anmäldes inte till nätföretaget samma dag.',
  actor_test_held_handler: 'Ett meddelande med frist hålls tillbaka, eftersom bolagets aktörstest inte är godkänt. Det sänds inte automatiskt. En handläggare ska ta ärendet i dag.',
  actor_test_held_waiting: 'En ny affär väntar, eftersom bolagets aktörstest inte är godkänt. Ärendet säger vilken regel som gäller.',
  actor_test_not_handled_today: 'Ett hållet meddelande med frist togs inte om hand samma dag. Ta ärendet nu.',
  actor_test_released: 'Testspärren stoppar inte längre ett hållet meddelande. Är det stoppat i utkorgen sänds det inte av sig självt. Kontrollera ärendet.',
  actor_test_deadline_week: 'Påminnelse: ett hållet meddelande har högst en vecka kvar till fristen.',
  actor_test_deadline_last_workday: 'Påminnelse: det är sista arbetsdagen före fristen för ett hållet meddelande, eller fristen går ut i dag.',
  actor_test_deadline_passed: 'Fristen för ett hållet meddelande har gått ut. Avgör vad som ska göras.',
  actor_test_sender_rejected: 'En motpart har avvisat ett meddelande med kod 110, okänd eller ogiltig avsändare. Sänd inte om förrän orsaken är rättad.',
  actor_test_retest_week: 'Högst en vecka återstår för ett nytt godkänt aktörstest.',
  actor_test_retest_passed: 'Tiden för ett nytt godkänt aktörstest har gått ut. Nya affärer ska fortsätta att vänta. Kontakta Svenska kraftnät.',
  outbox_unsent: 'Utgående Ediel-meddelanden är inte sända. Uppgifterna säger vilka och om de försöks igen av sig själva.',
  smtp_mailbox_down: 'Den gemensamma brevlådan för utgående Ediel fungerar inte. Inga meddelanden sänds, men de ligger kvar i kön och sänds av sig själva när den är rättad.',
  delivery_uncertain: 'En Ediel-sändning har osäker leverans. Kontrollera utfallet innan något skickas om.',
  certificate_expiring: 'Ett eget Ediel-certifikat går snart ut och förnyelsen är inte beställd.',
  certificate_expired: 'Ett eget Ediel-certifikat har gått ut och inget nytt är laddat.',
  certificate_ordered_not_loaded: 'Ett eget Ediel-certifikat går snart ut. Ett nytt är beställt men inte laddat.',
  certificate_end_date_missing: 'Ett eget Ediel-certifikat saknar slutdatum. Kontrollera det, annars kan ingen varning ges innan det går ut.',
  certificate_recipient_expiring: 'En nätägares sista godkända certifikat går snart ut. Kontrollera och godkänn det nya certifikatet innan dess, annars stoppas krypterade meddelanden till nätägaren.',
  certificate_recipient_expired: 'En nätägares sista godkända certifikat har gått ut. Krypterade meddelanden till nätägaren är stoppade tills ett nytt certifikat är kontrollerat och godkänt.',
  grid_owner_address_registry: 'En nätägares nya mottagningsadress finns ännu inte i elregistret. Meddelanden skickas till den tidigare adressen. Läs in den senaste registerfilen eller be nätägaren uppdatera elregistret.',
  grid_owner_address_certificate: 'En nätägares nya mottagningsadress saknar ett certifikat som går att använda. Be nätägaren ordna certifikatet för adressen. Meddelanden skickas till den tidigare adressen tills det är löst.',
  grid_owner_address_unchecked: 'Certifikatet för en nätägares nya mottagningsadress har inte kunnat kontrolleras. Kontrollen görs om varje dygn. Meddelanden skickas till den tidigare adressen.',
  grid_owner_address_failed: 'En planerad ändring av en nätägares uppgifter kunde inte sparas. Öppna ändringen, ångra den och fyll i den på nytt.',
  held_certificate_revoked: 'Ett Ediel-meddelande sänds inte, eftersom mottagarens certifikat är spärrat.',
  held_certificate_unusable: 'Ett Ediel-meddelande sänds inte, eftersom mottagarens certifikat saknas, är spärrat eller inte kan användas.',
  held_certificate_directory: 'Ett Ediel-meddelande väntar, eftersom certifikatkatalogen inte svarar.',
  held_certificate_directory_stopped: 'Ett Ediel-meddelande sänds inte, eftersom certifikatkatalogen inte svarade. Det provas inte igen automatiskt.',
  held_certificate_crl: 'Ett Ediel-meddelande sänds inte, eftersom det inte finns någon spärrlista att kontrollera mottagarens certifikat mot.',
  crl_unreadable: 'En spärrlista i en certifikatutgåva går inte att läsa eller saknar tid för nästa lista. Kontrollera utgåvan.',
  crl_overdue: 'Ingen ny spärrlista har hämtats från en certifikatutfärdare. Krypterade meddelanden sänds vidare med den föregående listan.',
  crl_overdue_reminder: 'Påminnelse: spärrlistan från en certifikatutfärdare är fortfarande för gammal. Krypterade meddelanden sänds vidare med den föregående listan.',
  crl_issuer_missing: 'Spärrlistan från en godkänd certifikatutfärdare har aldrig hämtats. Krypterade meddelanden till de nätägare den gäller kan inte sändas.',
  ack_overdue: 'Sända Ediel-meddelanden saknar kvittens efter fristen.',
  switch_24h_threatened: 'Leverantörsbyte, steg 1.15: nätföretagets besked har inte kommit och de 24 timmarna går snart ut. Kontrollera bytet.',
  switch_24h_passed: 'Leverantörsbyte, steg 1.15: de 24 timmarna för nätföretagets besked har gått ut. Kontrollera bytet.',
  switch_customer_notice: 'Leverantörsbyte, steg 1.16: kunden har inte fått vårt besked. Det ska lämnas så snart resultatet finns, om möjligt inom 24 timmar.',
}

function scheduledAlert(alarm: QueuedAlarm) {
  return alarm.kind.startsWith('scheduled_')
}

function alarmText(alarm: QueuedAlarm) {
  if (!scheduledAlert(alarm)) return TEXT[alarm.kind] ?? 'Ett larm behöver åtgärdas.'
  const [, , job] = alarm.event_key.split(':')
  const [title, action] = scheduledJobAdvice(job) ?? ['Schemalagt jobb', 'Kontrollera läget i systemet.']
  if (alarm.kind.endsWith('_recovered')) {
    const reason = alarm.kind === 'scheduled_failure_recovered' ? 'Körningen rapporterade fel.' : 'Kvitto saknades.'
    return [title + '.', reason, 'En senare körning lyckades.'].join(' ')
  }
  const reason = alarm.kind === 'scheduled_failure' ? 'Körningen rapporterade fel.' : 'Kvitto saknas.'
  return [title + '.', reason, action].join(' ')
}

function deadline(alarm: QueuedAlarm): string {
  if (!alarm.due_at) return 'Ingen frist är registrerad.'
  const at = `${formatAdminDateTime(alarm.due_at)} svensk tid.`
  if (scheduledAlert(alarm)) return 'Första berörda körning: ' + at
  if (alarm.kind.startsWith('crl_overdue')) return `En ny lista skulle ha kommit senast ${at}`
  if (alarm.kind === 'certificate_expired' || alarm.kind === 'certificate_recipient_expired') return `Certifikatet gick ut ${at}`
  if (alarm.kind === 'certificate_ordered_not_loaded' || alarm.kind === 'certificate_recipient_expiring') return `Certifikatet går ut ${at}`
  if (alarm.kind.startsWith('grid_owner_address_')) return `Ändringen ska gälla från ${at}`
  if (alarm.kind === 'switch_customer_notice') return `24 timmar från begäran: ${at}`
  if (alarm.kind !== 'certificate_expiring') return `Frist: ${at}`
  // C07: det nya certifikatet beställs senast 14 dagar innan det gamla går ut.
  const { lastOrderDay } = renewalOrderWindow(new Date(alarm.due_at).toISOString(), new Date().toISOString())
  return `Sista beställningsdag: ${lastOrderDay}. Certifikatet går ut ${at}`
}
/** Ett gemensamt certifikat visar de bolag som berörs. De nämns bara för driften, som får larm utan eget bolag. */
function companyLine(alarm: QueuedAlarm): string {
  if (scheduledAlert(alarm) || alarm.kind.startsWith('crl_') || alarm.kind.startsWith('grid_owner_address_')) return 'Gäller hela plattformen.'
  if (alarm.kind.startsWith('certificate_') && !alarm.company_id) return `Gemensamt certifikat för plattformen. Berörda bolag: ${alarm.company_name ?? 'inga'}.`
  return alarm.company_name ? `Bolag: ${alarm.company_name}.` : 'Bolag: okänt.'
}
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`)

export function renderAlarmMail(alarms: readonly QueuedAlarm[]): { subject: string; html: string; text: string } {
  const listed = alarms.slice(0, MAX_LISTED).map(alarm => ({
    what: `${alarm.environment === 'test' ? 'Testmiljö: ' : ''}${alarmText(alarm)}`,
    company: companyLine(alarm),
    deadline: deadline(alarm), url: `${getBaseAppUrl()}${alarm.link_path}`,
  }))
  const rest = alarms.length > listed.length ? `Ytterligare ${alarms.length - listed.length} larm visas i systemet.` : null
  const subject = alarms.length === 1 && scheduledAlert(alarms[0])
    ? 'Gridex OPS: avbrott i en schemalagd körning'
    : alarms.length === 1 ? 'Larm i Gridex OPS: åtgärd behövs' : `${alarms.length} larm i Gridex OPS: åtgärd behövs`
  const footer = alarms.length === 1 && scheduledAlert(alarms[0])
    ? 'Öppna Systemstatus för att se aktuella avbrott.'
    : 'Mejlet innehåller inga kunduppgifter. Logga in för att se ärendet.'
  return {
    subject,
    text: [...listed.map(item => `${item.what}\n${item.company}\n${item.deadline}\n${item.url}`), ...(rest ? [rest] : []), footer].join('\n\n'),
    html: `<ul>${listed.map(item =>
      `<li><p>${escapeHtml(item.what)}<br>${escapeHtml(item.company)}<br>${escapeHtml(item.deadline)}<br><a href="${escapeHtml(item.url)}">Öppna ärendet</a></p></li>`).join('')}</ul>${rest ? `<p>${rest}</p>` : ''}<p>${footer}</p>`,
  }
}

export type AlarmMailRun = {
  queued: number; gathering: number; changed: number; withoutRecipient: number; senderMissing: boolean; failed: number
  outbox: Awaited<ReturnType<typeof processTenantEmailOutbox>> | null
}

/** Ett mejl per bolag och mottagare, med alla larm som väntar. Därefter töms bara larmmejlen ur utkorgen. */
export async function runAlarmMail(): Promise<AlarmMailRun> {
  const run: AlarmMailRun = { queued: 0, gathering: 0, changed: 0, withoutRecipient: 0, senderMissing: !DEFAULT_FROM_EMAIL, failed: 0, outbox: null }
  const alarms = ((await rpc('gridex_ops_alarm_mail_queue_v1')) ?? []) as QueuedAlarm[]
  const groups = new Map<string, { companyId: string; recipient: string; alarms: QueuedAlarm[] }>()
  for (const alarm of alarms) {
    if (!alarm.recipient_email || !alarm.outbox_company_id) { run.withoutRecipient += 1; continue }
    const key = JSON.stringify([alarm.outbox_company_id, alarm.recipient_email, isAnswerAlarm(alarm) || scheduledAlert(alarm) ? alarm.event_key : null])
    const group = groups.get(key) ?? { companyId: alarm.outbox_company_id, recipient: alarm.recipient_email, alarms: [] }
    group.alarms.push(alarm)
    groups.set(key, group)
  }
  if (!run.senderMissing) {
    for (const group of groups.values()) {
      group.alarms.sort((a, b) => (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999') || a.event_key.localeCompare(b.event_key))
      try {
        const mail = isAnswerAlarm(group.alarms[0]) ? renderAnswerAlarm(group.alarms[0]) : renderAlarmMail(group.alarms)
        const outcome = await rpc('gridex_queue_ops_alarm_mail_v1', {
          p_outbox_company_id: group.companyId, p_recipient: group.recipient, p_event_keys: group.alarms.map(alarm => alarm.event_key),
          p_from: `${DEFAULT_FROM_NAME.replace(/[<>"]/g, '').trim()} <${DEFAULT_FROM_EMAIL}>`, p_subject: mail.subject, p_html: mail.html, p_text: mail.text,
        })
        if (outcome === 'queued') run.queued += 1
        else if (outcome === 'gathering') run.gathering += 1
        else run.changed += 1
      } catch (error) {
        run.failed += 1
        console.error('[ops-alarm-mail] mail not queued', { companyId: group.companyId, error: error instanceof Error ? error.message : 'unknown' })
      }
    }
  }
  run.outbox = await processTenantEmailOutbox({ emailType: ALARM_EMAIL_TYPE, limit: 25 })
  return run
}

export type AlarmMailStatus = { recipientEmail: string | null; sendingCompanyId: string | null; withoutRecipient: number; notDelivered: number; queuedAfterAttempt: number; senderMissing: boolean }
export async function readAlarmMailStatus(): Promise<AlarmMailStatus> {
  const data = (await rpc('gridex_ops_alarm_mail_status_v1')) as Omit<AlarmMailStatus, 'senderMissing'>
  return { ...data, senderMissing: !DEFAULT_FROM_EMAIL }
}

/** Returnerar en kod som sidan översätter. Databasen prövar att den som sparar är plattformsadministratör. */
export async function saveAlarmMailSettings(input: { recipientEmail: string; sendingCompanyId: string; actorUserId: string }): Promise<'saved' | 'invalid' | 'not_saved'> {
  if (input.recipientEmail.length > 320 || !/^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$/.test(input.recipientEmail)) return 'invalid'
  try {
    await rpc('gridex_save_ops_alarm_mail_settings_v1', { p_recipient: input.recipientEmail, p_sending_company_id: input.sendingCompanyId, p_actor_user_id: input.actorUserId })
    return 'saved'
  } catch (error) {
    console.error('[ops-alarm-mail] settings not saved', { error: error instanceof Error ? error.message : 'unknown' })
    return 'not_saved'
  }
}
