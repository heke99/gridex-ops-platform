// Ärendets text för personalen: vad det gäller, läge, nästa steg och vem som gör det. Inga tekniska koder.
import { formatStatusLabel } from '@/lib/ui/format'
import { operationTypeLabel } from '@/lib/operations/actionableStatus'
import { plainStaffText } from '@/lib/ui/plainStaffText'
import type { CaseActor, CaseTab, CaseType } from './caseTypes'

export type CaseRowFacts = {
  source: string
  type: CaseType
  tab: CaseTab
  kind: string | null
  party: string | null
  title: string | null
  status: string | null
  /** Källans egen text: orsak, beskrivning eller nästa åtgärd. */
  message?: string | null
}

// Ord och koder som plainStaffText inte tar: engelska systemord, meddelandedelar och id. "Ediel-id" och "Edielportalen" är vanliga ord i branschen.
const SYSTEM_WORDS = /(?<![\p{L}\p{N}])(?:in-?bound|ack|api|webhooks?|mscons|nad|unh|unt|erc|ftx|rff|cta|https?|url|xml|csv|sql|cron|jobb-?id|korrelation|correlation|källkoppling\p{L}*|källbund\p{L}*|domän-?process\p{L}*|masterdata\p{L}*|consumption|supplier-switch|match(?:ing|ed|as|ning)\p{L}*|parsa\p{L}*|payloads?|retry|timeout|null|undefined|ediel(?!-id\b)[-\p{L}]*(?<!edielportalen))(?![\p{L}\p{N}])/iu
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-/i
// En förkortning i versaler mitt i vanlig text är nästan alltid en kod. Ett helt fritextsvar i versaler släpps igenom.
const CAPITALS = /(?<![\p{L}\p{N}])(?!(?:GDPR|SFS|MWH|KWH|SEK|EAN|PDF|BRF|AB|HB|KB|ID)(?![\p{L}\p{N}]))[A-ZÅÄÖ]{3,}(?![\p{L}\p{N}])/u
const TECHNICAL = /\b(?:[ZESU]\d{2}[A-Z]{0,2}|UL?\d|PRODAT|UTILTS|APERAK|CONTRL|EDIFACT|SMTP|tenant\w*|outbox|payload|route\w*)\b|[a-z0-9]+_[a-z0-9_]+/i

/** Text som personalen får se. Koder skrivs om till vanliga ord. Går det inte ersätts hela texten. */
export function plainText(value: string | null | undefined): string | null {
  const text = plainStaffText(value?.replace(/\bswitchen\b/gi, 'bytet'), '')
  if (!text || TECHNICAL.test(text) || SYSTEM_WORDS.test(text) || UUID.test(text)) return null
  return CAPITALS.test(text) && /[a-zåäö]/.test(text) ? null : text
}

const REFUSED_STATUS = new Set(['negative_aperak', 'negative_aperak_received', 'grid_owner_rejected_request', 'z02_rejected'])
const GRID_OWNER_SOURCES = new Set(['supplier_switch_requests', 'grid_owner_data_requests', 'grid_owner_information_requests', 'outbound_requests'])
const REFUSED = /^(?:CONTRL|APERAK|UTILTS[_-]ERR) avvisade /
/** Nätägaren sade nej. Ett byte får läget av svaret, en begäran av den sparade orsaken. */
export const isRefused = (row: Pick<CaseRowFacts, 'source' | 'status' | 'message' | 'party'>) =>
  (row.status === 'rejected' && (GRID_OWNER_SOURCES.has(row.source) || row.party === 'grid_owner'))
  || (['supplier_switch_requests', 'grid_owner_data_requests'].includes(row.source) && row.status === 'failed' && REFUSED.test(row.message ?? ''))
  || REFUSED_STATUS.has(row.status ?? '')

/** Skälet i klartext. Att svaret var ett nej står redan i läget och upprepas inte. */
export function caseReason(row: CaseRowFacts): string | null {
  if (row.tab !== 'atgard' || !['supplier_switch_requests', 'grid_owner_data_requests'].includes(row.source)) return null
  return REFUSED.test(row.message ?? '') ? null : plainText(row.message)
}

const TYPE_TITLES: Record<CaseType, string> = {
  automatiskt_nej: 'Automatiskt nej',
  matvarden: 'Begäran av mätvärden',
  byte: 'Leverantörsbyte eller flytt',
  anger: 'Ånger',
  anlaggning: 'Uppgifter om anläggning',
  faktura: 'Fakturaunderlag',
  kundkontakt: 'Fråga från kund',
  ovrigt: 'Uppgift att följa upp',
}

const INBOUND_TITLES: Record<CaseType, string> = {
  automatiskt_nej: 'Automatiskt nej',
  matvarden: 'mätvärden', byte: 'leverantörsbyte', anger: 'ånger', anlaggning: 'uppgifter om anläggning', faktura: 'faktura', kundkontakt: 'fråga från kund', ovrigt: 'övrigt',
}

const KIND_TITLES: Record<string, string> = {
  billing_underlay: 'Begäran av fakturaunderlag',
  customer_masterdata: 'Begäran av kund- och anläggningsuppgifter',
  metering_access: 'Begäran om tillgång till mätvärden',
  final_invoice_pending: 'Slutfaktura ska lämnas',
  move_in: 'Inflytt',
  move_out_takeover: 'Övertagande vid flytt',
  switch: 'Leverantörsbyte',
}

export function caseTitle(row: CaseRowFacts): string {
  if (row.source === 'automatiskt_nej') {
    const decision = row.kind === 'sent' ? 'Automatiskt nej skickat' : 'Automatiskt nej köat'
    return [decision, plainText(row.title)].filter(Boolean).join(' – ')
  }
  if (row.kind === 'ediel_z04_overdue' && row.status === 'answered') return 'Nätägarens svar kom efter fristen'
  if (row.source === 'outbound_requests') return `${TYPE_TITLES[row.type]}: ${row.status === 'rejected' ? 'utskicket nekades' : 'utskicket kom inte iväg'}`
  if (row.source === 'ediel_inbound_cases') return row.type === 'ovrigt' ? 'Inkommande meddelande' : `Inkommande meddelande: ${INBOUND_TITLES[row.type]}`
  const kind = row.kind ?? ''
  if (kind.startsWith('route_')) return 'Meddelanden till nätägaren kan inte skickas'
  return plainText(row.title)
    ?? (Object.hasOwn(KIND_TITLES, kind) ? KIND_TITLES[kind] : null)
    ?? plainText(operationTypeLabel(kind, ''))
    ?? TYPE_TITLES[row.type]
}

const TAB_STATUS: Record<CaseTab, string> = { atgard: 'Behöver åtgärd', pagar: 'Pågår', vantar: 'Väntar på svar', arkiv: 'Löst' }
const STATUS: Record<string, string> = {
  done: 'Klar', answered: 'Svar har kommit', replaced: 'Ersatt av ett nytt ärende', dismissed: 'Avskriven',
  cancelled_before_start: 'Avbrutet före start', manual_followup_required: 'Behöver följas upp',
  cancellation_requested: 'Avbryts', cancellation_sent: 'Väntar på svar om avbrott', partially_received: 'En del uppgifter har kommit',
  rejected: 'Nekad', approved: 'Godkänt, behandlas', applied: 'Behandlat', timeout: 'Inget svar i tid',
  waiting_attention: 'Behöver åtgärd', process_waiting: 'Väntar på svar',
}

export function caseStatus(row: Pick<CaseRowFacts, 'source' | 'status' | 'tab' | 'message' | 'party'>): string {
  const status = row.status ?? ''
  if (row.source === 'automatiskt_nej') return 'Löst'
  if (isRefused(row)) return 'Nätägaren nekade'
  if (status === 'replaced' && row.source === 'supplier_switch_requests') return 'Ersatt av ett nytt byte'
  if (Object.hasOwn(STATUS, status)) return STATUS[status]
  return plainText(formatStatusLabel(status, TAB_STATUS[row.tab], TAB_STATUS[row.tab])) ?? TAB_STATUS[row.tab]
}

const ACTION_STEPS: Record<string, string> = {
  draft: 'Kontrollera uppgifterna och skicka.',
  ready_to_send: 'Kontrollera uppgifterna och skicka.',
  z01_prepared: 'Kontrollera uppgifterna och skicka.',
  missing_authorization: 'Ordna fullmakt från kunden.',
  blocked_missing_poa: 'Ordna fullmakt från kunden.',
  route_missing: 'Kontrollera hur begäran ska skickas till nätägaren.',
  blocked_missing_grid_owner_contact: 'Lägg in kontaktuppgifter till nätägaren.',
  blocked_missing_manual_mailbox: 'Lägg in avsändaradress för e-post.',
  missing_binding_info: 'Ta reda på kundens bindningstid.',
  missing_termination_info: 'Ta reda på kundens uppsägningstid.',
  ready_for_switch: 'Starta leverantörsbytet.',
  received: 'Granska de uppgifter som har kommit.',
  partially_received: 'Granska vad som har kommit och begär det som saknas.',
  process_response_received: 'Granska svaret och gå vidare.',
  delivery_uncertain: 'Kontrollera om begäran har kommit fram innan den skickas igen.',
  billing_blocked: 'Rätta det som stoppar faktureringen.',
}
// Nästa steg när nätägaren har nekat, och när steget har misslyckats av annan orsak.
const REFUSED_STEPS: Partial<Record<CaseType, string>> = {
  byte: 'Rätta uppgiften och anmäl bytet igen.', matvarden: 'Rätta uppgiften och begär mätvärdena igen.', anlaggning: 'Rätta uppgiften och skicka begäran igen.',
}
const FAILED_STEPS: Record<CaseType, string> = {
  automatiskt_nej: 'Automatiskt nej',
  byte: 'Rätta det som stoppade bytet och anmäl igen.', matvarden: 'Begär mätvärdena igen.', anlaggning: 'Skicka begäran till nätägaren igen.',
  faktura: 'Kontrollera raderna och räkna om.', anger: 'Kontrollera att bytet är stoppat och gör om steget.',
  kundkontakt: 'Kontakta kunden på nytt.', ovrigt: 'Se vad som gick fel och gör om steget.',
}
const SWITCH_STEPS: Record<string, string> = {
  draft: 'Kontrollera uppgifterna och anmäl bytet.', manual_followup_required: 'Kontrollera vad som saknas för bytet och komplettera.',
}
// Uppgifter där typen säger vad som ska göras.
const KIND_STEPS: Record<string, string> = {
  invoice_lines_mismatch: 'Kontrollera raderna och räkna om.',
  billing_underlay_correction_review: 'Kontrollera den rättade mätuppgiften och räkna om underlaget.',
  billing_consumption_review: 'Kontrollera förbrukningen innan fakturan skickas.',
  billing_export_blocker: 'Rätta det som stoppar fakturan.',
  final_invoice_pending: 'Kontrollera underlaget och lämna slutfakturan.',
  production_credit_review: 'Kontrollera krediteringen hos fakturapartnern.',
  production_final_payout: 'Betala ut det som är kvar för elproduktionen.',
  customer_data_review: 'Kontrollera kundens uppgifter och rätta det som är fel.',
  missing_facility_id: 'Ta reda på anläggnings-id och lägg in det.',
  missing_metering_point_id: 'Ta reda på mätpunktens id och lägg in det.',
  meter_point_id_missing: 'Ta reda på mätpunktens id och lägg in det.',
  metering_point_missing: 'Lägg in mätpunkten på anläggningen.',
  missing_grid_owner: 'Välj nätägare på anläggningen.',
  grid_owner_missing: 'Välj nätägare på anläggningen.',
  grid_owner_review_required: 'Kontrollera att rätt nätägare är vald.',
  grid_area_missing: 'Lägg in nätområde på anläggningen.',
  price_area_missing: 'Lägg in elområde på anläggningen.',
  current_supplier_missing: 'Fråga kunden om nuvarande elleverantör.',
  move_in_date_missing: 'Fråga kunden om inflyttningsdatum.',
  missing_power_of_attorney: 'Ordna fullmakt från kunden.',
  power_of_attorney_missing: 'Ordna fullmakt från kunden.',
  power_of_attorney_not_signed: 'Be kunden skriva under fullmakten.',
  meter_values_access_missing: 'Ordna tillgång till kundens mätvärden.',
  ediel_utilts_meter_value_review: 'Granska mätvärdena.',
  confirmed_switch_customer_ended: 'Återta bytet hos nätägaren. Det är bråttom.',
  grid_termination_notice: 'Skicka uppsägningen till nätägaren.',
  ediel_z04_overdue: 'Kontakta nätägaren. Svaret på anmälan är försenat.',
  ediel_outbox_unsent: 'Kontrollera varför meddelandet inte har skickats.',
  brp_daily_review: 'Kontrollera balansansvaret för nätområdet.',
  contact_customer: 'Kontakta kunden.',
  contact_grid_owner: 'Kontakta nätägaren.',
}
export const GENERAL_STEP = 'Öppna ärendet och ta ställning till nästa steg.'
const own = (steps: Record<string, string>, key: string | null) => key && Object.hasOwn(steps, key) ? steps[key] : null

function actionStep(row: CaseRowFacts): string {
  const status = row.status ?? ''
  if (row.source === 'automatiskt_nej') return 'Löst'
  if (isRefused(row)) return REFUSED_STEPS[row.type] ?? 'Rätta uppgiften och skicka igen.'
  // Handläggaren har själv skrivit nästa åtgärd på kundärendet.
  if (row.source === 'customer_cases' && plainText(row.message)) return plainText(row.message)!
  if (row.source === 'ediel_inbound_cases') return status === 'pending_review' ? 'Granska meddelandet och godkänn eller avfärda det.' : 'Se vad som gick fel och behandla meddelandet igen.'
  if (row.kind?.startsWith('route_')) return 'Kontrollera hur meddelanden ska skickas till nätägaren.'
  const kind = own(KIND_STEPS, row.kind)
  if (row.source === 'customer_operation_tasks' && kind) return kind
  if (row.source === 'supplier_switch_requests' && own(SWITCH_STEPS, status)) return own(SWITCH_STEPS, status)!
  if (status === 'failed') return FAILED_STEPS[row.type]
  const text = row.source === 'customer_operation_tasks' ? plainText(row.message) : null
  return own(ACTION_STEPS, status) ?? kind ?? (text && text.length <= 200 ? text : null)
    ?? (row.type === 'kundkontakt' ? 'Läs frågan och svara kunden.' : row.type === 'anger' ? 'Kontrollera att bytet är stoppat och svara kunden.' : GENERAL_STEP)
}
const PARTY: Record<string, { who: CaseActor; step: string }> = {
  grid_owner: { who: 'Nätägaren', step: 'Nätägaren ska svara.' },
  customer: { who: 'Kunden', step: 'Kunden ska svara.' },
  current_supplier: { who: 'Nuvarande leverantör', step: 'Nuvarande leverantör ska svara.' },
}

export function caseNextStep(row: CaseRowFacts): { step: string; who: CaseActor } {
  const status = row.status ?? ''
  if (row.tab === 'arkiv') return { step: 'Inget mer att göra.', who: 'Ingen' }
  if (row.tab === 'vantar') {
    return Object.hasOwn(PARTY, row.party ?? '') ? PARTY[row.party!] : { step: 'Kontrollera vem som ska svara och följ upp ärendet.', who: 'Handläggare' }
  }
  if (row.tab === 'pagar') {
    if (row.source === 'supplier_switch_requests') {
      if (status === 'queued') return { step: 'Systemet skickar anmälan till nätägaren.', who: 'Systemet' }
      if (status === 'accepted') return { step: 'Systemet bevakar leveransstarten.', who: 'Systemet' }
    }
    // En uppgift som någon har börjat med görs av personalen. Resten sköter systemet.
    return row.source === 'customer_operation_tasks' && status === 'in_progress'
      ? { step: own(KIND_STEPS, row.kind) ?? 'Slutför uppgiften.', who: 'Handläggare' }
      : { step: 'Systemet går vidare av sig självt.', who: 'Systemet' }
  }
  if (row.source === 'outbound_requests') return { step: 'Kontrollera om utskicket kom fram. Rätta felet innan du försöker igen.', who: 'Handläggare' }
  return { step: actionStep(row), who: 'Handläggare' }
}
