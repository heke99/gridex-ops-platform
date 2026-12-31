// Ärendets text för personalen: vad det gäller, läge, nästa steg och vem som gör det. Inga tekniska koder.
import { formatStatusLabel } from '@/lib/ui/format'
import { operationTypeLabel } from '@/lib/operations/actionableStatus'
import type { CaseActor, CaseTab, CaseType } from './caseTypes'

export type CaseRowFacts = {
  source: string
  type: CaseType
  tab: CaseTab
  kind: string | null
  party: string | null
  title: string | null
  status: string | null
}

const TECHNICAL = /\b(?:[ZESU]\d{2}[A-Z]{0,2}|UL?\d|PRODAT|UTILTS|APERAK|CONTRL|EDIFACT|SMTP|tenant\w*|outbox|payload|route\w*)\b|[a-z0-9]+_[a-z0-9_]+/i

/** Text som personalen får se. En text med teknisk kod ersätts helt, eftersom resten sällan går att läsa utan den. */
export function plainText(value: string | null | undefined): string | null {
  const text = value?.trim()
  return text && !TECHNICAL.test(text) ? text : null
}

const TYPE_TITLES: Record<CaseType, string> = {
  matvarden: 'Begäran av mätvärden',
  byte: 'Leverantörsbyte eller flytt',
  anger: 'Ånger',
  anlaggning: 'Uppgifter om anläggning',
  faktura: 'Fakturaunderlag',
  kundkontakt: 'Fråga från kund',
  ovrigt: 'Uppgift att följa upp',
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
  if (row.source === 'outbound_requests') return `${TYPE_TITLES[row.type]}: utskicket kom inte iväg`
  const kind = row.kind ?? ''
  return plainText(row.title)
    ?? (Object.hasOwn(KIND_TITLES, kind) ? KIND_TITLES[kind] : null)
    ?? plainText(operationTypeLabel(kind, ''))
    ?? TYPE_TITLES[row.type]
}

const TAB_STATUS: Record<CaseTab, string> = { atgard: 'Behöver åtgärd', pagar: 'Pågår', vantar: 'Väntar på svar', arkiv: 'Löst' }
const STATUS: Record<string, string> = {
  done: 'Klar', answered: 'Svar har kommit', replaced: 'Ersatt av ett nytt byte', dismissed: 'Avskriven',
  cancelled_before_start: 'Avbrutet före start', manual_followup_required: 'Behöver följas upp',
  cancellation_requested: 'Avbryts', cancellation_sent: 'Väntar på svar om avbrott', partially_received: 'En del uppgifter har kommit',
  waiting_attention: 'Behöver åtgärd', process_waiting: 'Väntar på svar',
}

export function caseStatus(row: Pick<CaseRowFacts, 'status' | 'tab'>): string {
  const status = row.status ?? ''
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
  negative_aperak: 'Läs varför begäran avvisades, rätta uppgifterna och skicka på nytt.',
  failed: 'Se vad som gick fel och gör om steget.',
  delivery_uncertain: 'Kontrollera om begäran har kommit fram innan den skickas igen.',
  billing_blocked: 'Rätta det som stoppar faktureringen.',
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
    return Object.hasOwn(PARTY, row.party ?? '') ? PARTY[row.party!] : { step: 'Svar ska komma utifrån.', who: 'Ingen' }
  }
  if (row.tab === 'pagar') {
    // En uppgift som någon har börjat med görs av personalen. Resten sköter systemet.
    return row.source === 'customer_operation_tasks' && status === 'in_progress'
      ? { step: 'Slutför uppgiften.', who: 'Handläggare' }
      : { step: 'Systemet går vidare av sig självt.', who: 'Systemet' }
  }
  if (row.source === 'outbound_requests') return { step: 'Öppna utskicket, rätta felet och skicka igen.', who: 'Handläggare' }
  return { step: Object.hasOwn(ACTION_STEPS, status) ? ACTION_STEPS[status] : 'Öppna ärendet och ta ställning till nästa steg.', who: 'Handläggare' }
}
