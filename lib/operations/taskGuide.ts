// r4456: NY.68, PM.14, NY.46
import type { CustomerOperationTaskRow } from './types'
import { isUuid } from '@/lib/validation/uuid'

export const PORTAL_WITHDRAWAL_TASK = 'portal_contract_withdrawal_review'

// Task handling uses masterdata.write unless a dedicated decision owns the outcome.
const labels: Readonly<Record<string, string>> = {
  [PORTAL_WITHDRAWAL_TASK]: 'Ånger via Mina sidor',
  first_mail_approval: 'Första mejlet väntar på godkännande',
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
  ediel_prodat_edition_expired: 'Versionen för avtalsmeddelanden har gått ut',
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
  annual_consumption_missing: 'Företagets årsförbrukning saknas',
  metering_reminder_required: 'Påminnelse till nätägaren om mätvärden',
  metering_estimate_limit_reached: 'Mätvärden saknas för flera månader i rad',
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
export function operationTaskLabel(type: string) {
  return Object.hasOwn(labels, type) ? labels[type] : null
}

type Source = Pick<CustomerOperationTaskRow, 'task_type' | 'metadata' | 'customer_id'>
export type TaskTarget = { href: string; label: string }
export function taskTarget(task: Source): TaskTarget | null {
  const { task_type: type, metadata: data, customer_id: customer } = task
  // Portal links require a matched case, never metadata alone.
  if (!operationTaskLabel(type) || type === PORTAL_WITHDRAWAL_TASK) return null
  const link = (href: string, label: string) => ({ href, label })
  if (type === 'customer_data_review' || type === 'inbound_ediel_mail_review') {
    const id = data?.supplier_switch_request_id ?? data?.switchId
    if (isUuid(id)) return link('/admin/operations/switches/'+id, 'Öppna bytet')
  }
  if (type === 'confirmed_switch_customer_ended' && isUuid(data?.switchRequestId)) return link('/admin/operations/switches/'+data.switchRequestId, 'Öppna bytet')
  if (type === 'ediel_response_risk' && data?.source === 'ediel_reply_route') return link('/admin/ediel/routes', 'Kontrollera sändningsvägen för kvittenser')
  if (type === 'ediel_actor_test_watch' || type === 'waiting_new_business') return link('/admin/ediel/anslutningsstatus', 'Kontrollera aktörstestet')
  if (type.startsWith('ediel_brp_loss_')) return link('/admin/ediel/brp-bortfall', 'Öppna balansansvar')
  if (type === 'grid_termination_notice' || type === 'assigned_supply_quarterly_info') return link('/admin/operations/lagkrav', 'Öppna lagkrav')
  if (type === 'annual_consumption_missing') return link('/admin/billing/settings#uppskattad-forbrukning', 'Ange årsförbrukningen')
  if (type === 'first_mail_approval') return link('/admin/operations/switches#forsta-mejlet', 'Visa mejlet')
  if (type.startsWith('last_resort_') || type === 'ediel_supply_reception') return null // Dedicated decision links on this task.
  if (type === 'ediel_contrl_after_resend' && isUuid(data?.outboxId) && isUuid(data?.sendAttemptId))
    return link(`/admin/ediel/outbox/${data.outboxId}/attempt/${data.sendAttemptId}#nekande-svar`, 'Avgör svaret')
  if ((type.startsWith('ediel_') || type === 'inbound_ediel_mail_review') && isUuid(data?.edielMessageId))
    return link('/admin/messages/'+data.edielMessageId, 'Öppna meddelandet')
  if (type.startsWith('energy_sharing_')) return link('/admin/ediel/energy-sharing', 'Öppna energidelning')
  if (!isUuid(customer)) return null
  const card = '/admin/customers/'+customer
  if (type === 'production_credit_review') return link(card+'?tab=billing-metering', 'Öppna fakturering och mätvärden')
  if (type.startsWith('production_')) return link(card+'?tab=profile', 'Öppna moms och självfakturering')
  if (type === 'billing_underlay_correction_review' || type === 'invoice_lines_mismatch' || type.startsWith('metering_')) return link(card+'?tab=billing-metering', 'Öppna fakturering och mätvärden')
  if (type === 'contract_end_notice_manual') return link(card+'?tab=contracts', 'Öppna kundens avtal')
  return link(card, 'Öppna kundkort')
}

export function taskResponsibility(type: string) {
  if (type === 'billing_underlay_correction_review' || type === 'production_credit_review' || type === 'invoice_lines_mismatch' || type === 'annual_consumption_missing') return 'Handläggare som får ändra fakturaunderlag'
  if (type.startsWith('ediel_brp_loss_')) return 'Handläggare som får ändra grunddata. Åtgärder för balansansvar kräver rätt att hantera kommunikation'
  if (type === 'ediel_contrl_after_resend') return 'Handläggare som får sända Ediel-meddelanden'
  if (type === 'ediel_actor_test_watch') return 'Handläggare som får hantera kommunikation'
  if (type === 'ediel_supply_reception') return 'Handläggare som får ändra grunddata och hantera kommunikation'
  if (type.startsWith('last_resort_')) return 'Ansvarig handläggare i ärendet om sistahandsleverans'
  if (type === 'first_mail_approval') return 'Bolagets utsedda ägare'
  return 'Handläggare som får ändra grunddata'
}
