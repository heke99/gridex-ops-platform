// r4456: 19.4
import { mailStatus } from '@/lib/ui/mailLabels'

const labels: Record<string, string> = {
  facility_lookup: 'Sökning efter anläggning', facility_identifier_lookup: 'Sökning efter anläggnings-ID',
  metering_point_lookup: 'Sökning efter mätpunkt', grid_area_confirmation: 'Bekräftelse av nätområde',
  metering_values_request: 'Begäran om mätvärden', switch_prerequisite_check: 'Kontroll inför leverantörsbyte',
  current_supplier_contract_information_request: 'Uppgifter om nuvarande elavtal',
  supplier_switch_manual: 'Manuellt leverantörsbyte', grid_contract_information: 'Nätavtal', ai_list_request: 'Begäran om AI-lista',
  request_case_reference: 'Ärendereferens', request_reply_reference: 'Svarsreferens', tenant_mailbox: 'Bolagets brevlåda',
  unique_facility: 'Unik anläggning', unique_metering_point: 'Unik mätpunkt', unique_customer_number: 'Unikt kundnummer',
  verified_sender_override: 'Verifierad avsändare', request: 'Begäran', facility_id: 'Anläggnings-ID',
  metering_point_id: 'Mätpunkts-ID', customer_number: 'Kundnummer',
  facility_information_response: 'Svar om anläggning', supplier_switch_response: 'Svar om leverantörsbyte',
  metering_values: 'Mätvärden', grid_owner_information_response: 'Svar från nätägare',
  power_of_attorney_question: 'Fråga om fullmakt', supplier_switch_rejection: 'Avslag på leverantörsbyte',
  supplier_switch_acceptance: 'Godkänt leverantörsbyte', supplier_switch_question: 'Fråga om leverantörsbyte',
  move_out_notice: 'Flyttanmälan', metering_information: 'Mätuppgifter', invoice_question: 'Fakturafråga',
  complaint: 'Klagomål', general_grid_owner_question: 'Fråga till nätägare',
  facility_information: 'Anläggningsuppgifter', supplier_switch: 'Leverantörsbyte', metering: 'Mätning',
  grid_owner_information: 'Nätägaruppgifter', power_of_attorney: 'Fullmakt', move_out: 'Utflytt',
  billing: 'Fakturering', customer_service: 'Kundservice', grid_owner_communication: 'Kontakt med nätägare',
}

export function requestLabel(value: string | null) {
  if (!value) return '—'
  return value.split('+').map(part => Object.hasOwn(labels, part) ? labels[part] : 'Okänt').join(', ')
}

export function requestStatus(value: string | null) {
  switch (value) {
    case 'matched': return 'Matchad'
    case 'normalized': return 'Förberedd för matchning'
    case 'unmatched': return 'Ej matchad'
    case 'ambiguous': return 'Tvetydig'
    case 'applied': return 'Tillämpad'
    case 'facility_data_invalid': return 'Kontrollera anläggningsuppgifterna'
    case 'customer_information_mismatch': return 'Kunduppgifterna stämmer inte. Kontrollera kundkortet.'
    case 'grid_owner_rejected_request': return 'Nätägaren avslog begäran. Granska svaret.'
    case 'negative_aperak_received': return 'Negativ APERAK. Granska kvittensen.'
    case 'z02_rejected': return 'Avslag i Z02. Granska svaret.'
    case 'needs_customer_correction': return 'Kunden behöver rätta uppgifterna'
    case 'needs_grid_owner_followup': return 'Följ upp med nätägaren'
    case 'timeout': return 'Tiden gick ut. Kontrollera om svar har kommit.'
    case 'retry_blocked': return 'Nytt försök spärrat. Granska ärendet.'
    default: return mailStatus(value)
  }
}
