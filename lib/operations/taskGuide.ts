// r4456: NY.68, PM.14, NY.46
import type { CustomerOperationTaskRow } from './types'
import { isUuid } from '@/lib/validation/uuid'

export const PORTAL_WITHDRAWAL_TASK = 'portal_contract_withdrawal_review'

// Task handling uses masterdata.write unless a dedicated decision owns the outcome.
const labels: Readonly<Record<string, string>> = {
  [PORTAL_WITHDRAWAL_TASK]: 'Ånger via Mina sidor',
  waiting_new_business: 'Väntar på godkänt aktörstest',
  ediel_actor_test_watch: 'Aktörstest inte godkänt',
  ediel_response_risk: 'Hotad svarstid i Ediel',
  ediel_outbox_unsent: 'Ediel-meddelande som inte har sänts',
  ediel_contrl_after_resend: 'Nekande CONTRL efter ny sändning',
  ediel_brp_loss_obstacle: 'Hinder för återställt balansansvar',
  ediel_brp_loss_restore: 'Återställ balansansvar',
  ediel_brp_loss_overdue: 'Fristen för återställt balansansvar har passerat',
  confirmed_switch_customer_ended: 'Återta bytet för en avslutad kund',
  ediel_production_reference: 'Oklar förbrukningsanläggning i Z04D',
  ediel_supply_reception: 'Mottagen anvisning eller mottagning av el',
  ediel_prodat_edition_expired: 'Utgången PRODAT-utgåva',
  ediel_termination_not_sent: 'Uppsägning av tillstånd skickades inte',
  ediel_service_permission_source_held: 'Underlag för tillstånd saknas',
  cancelled_permission_request: 'Annullerad tillståndsbegäran',
  send_z18_market_termination: 'Uppsägning av tillstånd',
  energy_sharing_end_review: 'Avslut av energidelning behöver kontrolleras',
  energy_sharing_request_unanswered: 'Svar om energidelning saknas',
  energy_sharing_request_again: 'Energidelning måste begäras på nytt',
  energy_sharing_end_not_sent: 'Avslut av energidelning skickades inte',
  energy_sharing_end_unanswered: 'Bekräftelse på avslutad energidelning saknas',
  customer_data_review: 'Kontroll av kunduppgifter',
  inbound_ediel_mail_review: 'Uppföljning av Ediel-meddelande',
  invoice_lines_mismatch: 'Fakturans rader stämmer inte med beloppet',
  production_credit_review: 'Fakturapartnern har krediterat en faktura med produktion',
  production_vat_status: 'Momsuppgift för producent',
  production_vat_limit_near: 'Ersättning nära momsgränsen',
  production_vat_limit_over: 'Momsgränsen har överskridits',
  production_compensation_review: 'Stoppad produktionsersättning',
  billing_underlay_correction_review: 'Rättad mätuppgift för fakturaunderlag',
  grid_termination_notice: 'Uppsägning till nätföretaget',
  assigned_supply_quarterly_info: 'Kvartalsinformation vid anvisad leverans',
  contract_end_notice_manual: 'Information inför avtalsslut',
  last_resort_notice: 'Sistahandsleverans: mottagen anmälan',
  last_resort_urgent_review: 'Sistahandsleverans: skyndsam prövning',
  last_resort_request: 'Sistahandsleverans: begäran',
  last_resort_takeover: 'Sistahandsleverans: övertagande',
  last_resort_information: 'Sistahandsleverans: information',
  last_resort_contract_followup: 'Sistahandsleverans: avtalsuppmaning',
}
// Keep the reason and the practical action together. The original task
// description above the guide supplies the details for the specific case.
type Advice = readonly [reason: string, action: string]
const pointId: Advice = ['Mätpunktsnummer saknas', 'Kontrollera nätägarens uppgifter och registrera rätt mätpunktsnummer på anläggningen.']
const owner: Advice = ['Nätägare saknas', 'Kontrollera nätområdet och välj den bekräftade nätägaren på anläggningen.']
const point: Advice = ['Mätpunkt saknas', 'Kontrollera kundens anläggning och koppla rätt mätpunkt till den.']
const route: Advice = ['En fungerande väg till mottagaren saknas', 'Kontrollera mottagare, adress och meddelandetyp. Pröva vägvalet igen innan du skickar.']
const advice: Readonly<Record<string, Advice>> = {
  missing_facility_id: ['Anläggnings-ID saknas', 'Jämför med nätägarens underlag och fyll i anläggnings-ID på kundkortet.'],
  missing_metering_point: point,
  missing_grid_owner: owner,
  grid_owner_review_required: ['Nätägaren behöver verifieras', 'Jämför nätområde och anläggningsuppgifter med nätägarens svar innan du ändrar kopplingen.'],
  contact_grid_owner: ['Uppgifter från nätägaren saknas', 'Läs tidigare svar och följ upp den öppna begäran hos nätägaren.'],
  contact_customer: ['Kunden behöver kontaktas', 'Kontrollera kontaktvägen, följ upp frågan och dokumentera kundens svar.'],
  request_customer_completion: ['Kundens underlag är ofullständigt', 'Kontrollera vad som saknas och be kunden komplettera just den uppgiften.'],
  invoice_review_required: ['Fakturaunderlaget behöver granskas', 'Kontrollera period och mätvärden. Räkna om underlaget och kontrollera att stoppet är borta.'],
  power_of_attorney_missing: ['Fullmakt saknas', 'Kontrollera att det finns en giltig fullmakt för leverantörsbyte på rätt anläggning.'],
  power_of_attorney_not_signed: ['Fullmakten är inte giltig', 'Kontrollera underskrift, behörighet och giltighetstid. Begär ny fullmakt vid behov.'],
  metering_point_missing: point,
  meter_point_id_missing: pointId,
  grid_owner_missing: owner,
  grid_area_missing: ['Nätområde saknas', 'Kontrollera nätområdeskoden med nätägaren och komplettera anläggningen.'],
  price_area_missing: ['Elområde saknas', 'Verifiera och registrera anläggningens elområde.'],
  current_supplier_missing: ['Nuvarande elhandlare saknas', 'Kontrollera uppgiften med kunden innan du kompletterar anläggningen.'],
  move_in_date_missing: ['Inflyttningsdatum saknas', 'Kontrollera om ärendet gäller inflyttning eller byte och bekräfta rätt startdatum.'],
  ediel_ack_overdue: ['Kvittensen är försenad', 'Kontrollera kvittens mot det skickade meddelandets referens. Följ upp med motparten innan en eventuell omsändning.'],
  ediel_z04_overdue: ['Svar på leverantörsbytet saknas', 'Kontrollera om nätägarens Z04 har kommit för rätt bytesanmälan. Följ annars upp med nätägaren.'],
  ediel_z04l_anchor_missing: ['Svaret Z04L saknar säker koppling', 'Jämför anläggning och transaktionsreferens med ursprunglig bytesanmälan.'],
  ediel_z14_reminder: ['Svar på begäran om mätvärden saknas', 'Följ upp rätt begäran med nätägaren och kontrollera om svar redan registrerats.'],
  ediel_negative_contrl: ['Motparten avvisade meddelandet', 'Läs felkoden i CONTRL och kontrollera meddelandets format och referenser.'],
  ediel_negative_aperak: ['Motparten avvisade innehållet', 'Läs felkoden i APERAK och rätta det underlag som avvisades.'],
  ediel_invalid_ack: ['Kvittensen är ogiltig', 'Kontrollera avsändare och referenser mot originalmeddelandet.'],
  ediel_unmatched_ack: ['Kvittensen saknar säker träff', 'Jämför kvittensens referens och avsändare med det skickade meddelandet.'],
  ediel_inbound_ack_conflict: ['Kvittenserna motsäger varandra', 'Jämför svaren mot samma sändning och stäm av med motparten.'],
  ediel_duplicate_response_held: ['Ett möjligt dubbelsvar har hållits kvar', 'Jämför svaret med det tidigare mottagna innan du registrerar något nytt.'],
  ediel_outbox_reconciliation: ['Sändningens utfall är oklart', 'Kontrollera sändningsloggen och motpartens kvittens innan en eventuell omsändning.'],
  ediel_answer_review: ['Ett meddelande väntar på svar', 'Läs det inkomna meddelandet och kontrollera om ett svar redan har sänts.'],
  ediel_utilts_err: ['Fel i mätvärdesmeddelandet', 'Jämför felet med nätägarens mätvärden för samma period.'],
  ediel_utilts_meter_value_review: ['Mätvärden behöver granskas', 'Kontrollera mätpunkt, period och värdenas kvalitet innan du godkänner underlaget.'],
  ediel_prodat_311_unanswered: ['Svar från motparten saknas', 'Kontrollera referensen i PRODAT och följ upp frågan med motparten.'],
  ediel_customer_life_event: ['Kundens förhållanden har ändrats', 'Kontrollera händelsen, datumet och vilka avtal som påverkas innan du ändrar kunduppgifter.'],
  final_invoice_pending: ['Slutfakturan återstår', 'Kontrollera leveransslut, slutavläsning och fakturans status innan du avslutar ärendet.'],
  billing_export_blocker: ['Fakturaexporten är stoppad', 'Kontrollera felet på exportraden. Rätta underlaget och kontrollera att exporten godkänts.'],
  supplier_switch_stopped_followup: ['Leverantörsbytet har stoppats', 'Läs stopporsaken och kontrollera avtal och startdatum med kunden.'],
  grid_agreement_missing: ['Nätavtal saknas', 'Bekräfta att kunden har ett nätavtal för anläggningen och rätt startdatum.'],
  break_fee_review: ['Möjlig brytavgift', 'Jämför bindningstid och uppsägningsdatum med avtalet innan du bedömer avgiften.'],
  contract_lifecycle_readiness: ['Avtalet kan inte gå vidare', 'Kontrollera villkoren, underskriften och avtalets datum. Pröva sedan avtalet igen.'],
  contract_end_review: ['Avtalsslutet behöver granskas', 'Kontrollera slutdatum och om leveransen ska upphöra eller fortsätta.'],
  move_out_confirmation_pending: ['Bekräftelse på utflyttning saknas', 'Kontrollera utflyttningsdatum och följ upp nätägarens svar.'],
  production_invoice_refused: ['Produktionsfakturan avvisades', 'Kontrollera fakturapartnerns svar och stäm av belopp och moms.'],
  production_specification: ['Produktionsersättningen behöver specificeras', 'Stäm av period och ersättning mot fakturan.'],
  external_contract_intake_review: ['Externt avtal behöver granskas', 'Jämför avtalsunderlaget med kunden, anläggningen och startdatumet.'],
  gdpr_restriction_reassessment: ['Begränsning av personuppgifter behöver omprövas', 'Kontrollera grunden för begränsningen med behörig handläggare.'],
  brp_daily_review: ['Balansansvar behöver kontrolleras', 'Kontrollera nätområde och balansansvar för de aktuella leveransdygnen.'],
  meter_values_access_missing: ['Tillgång till mätvärden saknas', 'Kontrollera kundens tillstånd och följ upp den aktuella begäran.'],
  current_supplier_contract_risk: ['Nuvarande avtal kan påverka bytet', 'Kontrollera bindningstid och uppsägningstid med kunden.'],
}
function lookupAdvice(type: string) {
  return Object.hasOwn(advice, type) ? advice[type] : type.startsWith('route_') ? route : null
}
export function operationTaskLabel(type: string) {
  return Object.hasOwn(labels, type) ? labels[type] : lookupAdvice(type)?.[0] ?? null
}
export function taskNextStep(type: string) {
  if (type === 'cancelled_permission_request') return 'Kontrollera varför begäran annullerades och om kunden fortfarande har gett sitt tillstånd.'
  if (type === 'send_z18_market_termination') return 'Kontrollera att avtalet fortfarande är avslutat och om en uppsägning redan har skickats.'
  if (type === 'energy_sharing_end_review') return 'Kontrollera slutdatum, deltagare och tidigare besked innan du avslutar energidelningen.'
  if (type === 'invoice_lines_mismatch') return 'Stäm av fakturarader, moms och totalsumma mot underlaget.'
  if (type === 'ediel_termination_not_sent') return 'Kontrollera avtalets slutdatum och orsaken till att uppsägningen stoppades.'
  if (type === 'ediel_production_reference') return 'Jämför Z04D med rätt förbrukningsanläggning innan du kopplar produktionen.'
  if (type === 'ediel_prodat_edition_expired') return 'Kontrollera vilken utgåva som gäller för processen och pröva meddelandet på nytt.'
  if (type === 'inbound_ediel_mail_review') return 'Läs originalet och jämför referenserna med rätt kundärende.'
  if (type === 'customer_data_review') return 'Kontrollera kundens uppgifter mot underlaget och bekräfta eventuella ändringar.'
  if (type === 'contract_end_notice_manual') return 'Kontrollera avtalsslut, kontaktväg och om informationen redan har gått ut.'
  if (type === 'confirmed_switch_customer_ended') return 'Jämför det bekräftade startdatumet med avslutet och kontrollera om bytet kan återtas.'
  if (type.startsWith('production_vat_')) return 'Kontrollera momsuppgifterna och årets ersättning innan du ändrar underlaget.'
  if (type.startsWith('ediel_brp_loss_')) return 'Kontrollera leveransdygn, berörda anläggningar och senaste besked om balansansvar.'
  return lookupAdvice(type)?.[1] ?? null
}

type Source = Pick<CustomerOperationTaskRow, 'task_type' | 'metadata' | 'customer_id'>
export type TaskTarget = { href: string; label: string }
export function taskTarget(task: Source): TaskTarget | null {
  const { task_type: type, metadata: data, customer_id: customer } = task
  // Portal links require a matched case, never metadata alone.
  if (!operationTaskLabel(type) || type === PORTAL_WITHDRAWAL_TASK) return null
  const link = (href: string, label: string) => ({ href, label })
  if (type === 'final_invoice_pending' && isUuid(data?.followupCaseId)) return link('/admin/ediel/operational-cases?caseId='+data.followupCaseId, 'Öppna ärendet för slutfakturering')
  if (type.startsWith('route_')) return link('/admin/ediel/routes', 'Kontrollera sändningsvägar')
  if (type === 'brp_daily_review') return link('/admin/ediel/brp-bortfall', 'Öppna balansansvar')
  if (['ediel_ack_overdue','ediel_z04_overdue','ediel_z04l_anchor_missing'].includes(type) && isUuid(data?.sourceId)) {
    return link('/admin/outbound?requestId='+data.sourceId, 'Kontrollera utskicket')
  }
  if (type === 'supplier_switch_stopped_followup' && Array.isArray(data?.activeSwitchIds) &&
    data.activeSwitchIds.length === 1 && isUuid(data.activeSwitchIds[0])) {
    return link('/admin/operations/switches/'+data.activeSwitchIds[0], 'Öppna det stoppade bytet')
  }
  if (type === 'customer_data_review' || type === 'inbound_ediel_mail_review') {
    const id = data?.supplier_switch_request_id ?? data?.switchId
    if (isUuid(id)) return link('/admin/operations/switches/'+id, 'Öppna bytet')
  }
  if (type === 'confirmed_switch_customer_ended' && isUuid(data?.switchRequestId)) return link('/admin/operations/switches/'+data.switchRequestId, 'Öppna bytet')
  if (type === 'ediel_response_risk' && data?.source === 'ediel_reply_route') return link('/admin/ediel/routes', 'Kontrollera kvittensrutten')
  if (type === 'ediel_actor_test_watch' || type === 'waiting_new_business') return link('/admin/ediel/anslutningsstatus', 'Kontrollera aktörstestet')
  if (type.startsWith('ediel_brp_loss_')) return link('/admin/ediel/brp-bortfall', 'Öppna balansansvar')
  if (type === 'grid_termination_notice' || type === 'assigned_supply_quarterly_info') return link('/admin/operations/lagkrav', 'Öppna lagkrav')
  if (type.startsWith('last_resort_') || type === 'ediel_supply_reception') return null // Dedicated decision links on this task.
  if (type === 'ediel_contrl_after_resend' && isUuid(data?.outboxId) && isUuid(data?.sendAttemptId))
    return link(`/admin/ediel/outbox/${data.outboxId}/attempt/${data.sendAttemptId}#nekande-svar`, 'Avgör svaret')
  if ((type.startsWith('ediel_') || type === 'inbound_ediel_mail_review') && isUuid(data?.edielMessageId))
    return link('/admin/messages/'+data.edielMessageId, 'Öppna meddelandet')
  if (type.startsWith('ediel_') && isUuid(data?.inboundEdielMessageId))
    return link('/admin/messages/'+data.inboundEdielMessageId, 'Öppna det inkomna meddelandet')
  if (type.startsWith('energy_sharing_')) return link('/admin/ediel/energy-sharing', 'Öppna energidelning')
  if (!isUuid(customer)) return null
  const card = '/admin/customers/'+customer
  if (['production_credit_review','production_invoice_refused','production_specification'].includes(type)) return link(card+'?tab=billing-metering', 'Öppna fakturering och mätvärden')
  if (type.startsWith('production_')) return link(card+'?tab=profile', 'Öppna moms och självfakturering')
  if (['billing_underlay_correction_review','invoice_lines_mismatch','invoice_review_required','billing_export_blocker','final_invoice_pending'].includes(type)) return link(card+'?tab=billing-metering', 'Öppna fakturering och mätvärden')
  if (['contract_end_notice_manual','contract_lifecycle_readiness','contract_end_review','break_fee_review','grid_agreement_missing'].includes(type)) return link(card+'?tab=contracts', 'Öppna kundens avtal')
  return link(card, 'Öppna kundkort')
}

export function taskResponsibility(type: string) {
  if (['billing_underlay_correction_review','production_credit_review','invoice_lines_mismatch','invoice_review_required','billing_export_blocker','final_invoice_pending'].includes(type)) return 'Handläggare som får ändra fakturaunderlag'
  if (type.startsWith('ediel_brp_loss_')) return 'Handläggare som får ändra grunddata. Åtgärder för balansansvar kräver rätt att hantera kommunikation'
  if (type === 'ediel_contrl_after_resend') return 'Handläggare som får sända Ediel-meddelanden'
  if (type === 'ediel_actor_test_watch') return 'Handläggare som får hantera kommunikation'
  if (type === 'ediel_supply_reception') return 'Handläggare som får ändra grunddata och hantera kommunikation'
  if (type.startsWith('last_resort_')) return 'Ansvarig handläggare i ärendet om sistahandsleverans'
  return 'Handläggare som får ändra grunddata'
}
