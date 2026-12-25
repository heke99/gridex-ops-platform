// r4456: 19.4
import { formatStatusLabel } from './format'

export function mailEnvironment(value: unknown) {
  return value === 'production' ? 'Produktion' : value === 'test' ? 'Test' : 'Okänd miljö'
}

export function mailStatus(value: unknown) {
  if (value === 'done' || value === 'processed') return 'Behandlat'
  if (value === 'retry') return 'Väntar på nytt försök'
  if (value === 'not_checked') return 'Ej kontrollerad'
  if (value === 'tenant_unresolved') return 'Mottagande bolag behöver utredas'
  if (value === 'routing_unresolved') return 'Mottagaren behöver utredas'
  if (value === 'manual_review') return 'Manuell granskning'
  if (value === 'matched') return 'Matchad'
  if (value === 'unmatched') return 'Ej matchad'
  if (value === 'ambiguous') return 'Tvetydig'
  if (value === 'sending') return 'Skickas'
  if (value === 'superseded') return 'Ersatt'
  if (value === 'blocked_tenant_state') return 'Stoppad av bolagets driftstatus'
  return formatStatusLabel(typeof value === 'string' ? value : null, '—', 'Okänd status. Granska ärendet.')
}

export function mailFailure(value: unknown) {
  if (!value) return '—'
  switch (value) {
    case 'smtp_550': return 'Mejlservern avvisade meddelandet. Kontrollera mottagaradressen och serverns regler.'
    case 'delivery_failed': return 'Leveransen misslyckades. Kontrollera mottagaradressen och leveranshistoriken.'
    case 'delivery_uncertain': return 'Leveransen är osäker. Stäm av med mottagaren före ett nytt försök.'
    case 'blocked_tenant_state': return 'Utskicket stoppades. Kontrollera bolagets driftstatus.'
    case 'blocked_missing_poa': return 'Fullmakt saknas. Kontrollera fullmakten på kundkortet.'
    case 'blocked_missing_grid_owner_contact': return 'Kontaktuppgifter saknas. Kontrollera nätägarens adress.'
    case 'blocked_missing_manual_mailbox': return 'Avsändare saknas. Kontrollera bolagets manuella brevlåda.'
    default: return 'Ett fel registrerades. Granska ärendet och leveranshistoriken före nästa åtgärd.'
  }
}
