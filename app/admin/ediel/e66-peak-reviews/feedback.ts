const MESSAGES: Record<string, string> = {
  e66_peak_operator_required: 'Du saknar behörighet att hantera mätvärden i bolaget.',
  e66_peak_not_agreed: 'Maxeffekten kan inte godkännas. Tilläggsavtal eller behörighet saknas för punkten och perioden.',
  e66_peak_decision_changed: 'Någon annan har redan fattat ett beslut. Läs om sidan.',
  e66_peak_decision_invalid: 'Ange beslut och motivering, högst 500 tecken.',
  e66_peak_review_not_found: 'Meddelandet finns inte i bolagets granskning.',
  e66_av10_terms_invalid: 'Kontrollera roll, effekttyp, datum och avtalsreferens.',
  e66_av10_point_required: 'Anläggnings-ID finns inte hos bolaget, eller saknar en aktiv nätägare i vald miljö.',
  e66_av10_counterparty_required: 'Nätägarens Ediel-ID är inte verifierat. Rätta aktörsregistret först.',
  e66_av10_legal_party_required: 'Bolaget saknar ett giltigt Ediel-ID för den valda rollen.',
  e66_av10_terms_overlap: 'Det finns redan ett villkor för samma punkt, roll, effekttyp och period.',
  e66_av10_terms_not_found: 'Villkoret finns inte eller är redan återkallat.',
  e66_av10_reason_required: 'Ange en motivering, högst 500 tecken.',
}

export const PEAK_RESULTS: Record<string, string> = {
  approved: 'Maxeffekten är godkänd. Beslutet är sparat.',
  rejected: 'Maxeffekten är avslagen och hålls utanför användning. Energin och kvittensen är oförändrade.',
  registered: 'Tilläggsavtalet är registrerat. Kontrollera listan och fatta beslut.',
  revoked: 'Villkoret är återkallat. Tidigare beslut behåller sitt underlag.',
}

export const MISSING_LABELS: Record<string, string> = {
  series: 'Serien i originalet kunde inte läsas entydigt',
  receiver: 'Mottagarens roll eller Ediel-ID stämmer inte med bolagets aktuella uppgifter',
  point: 'Punkten finns inte entydigt hos bolaget med avsändaren som nätägare',
  agreement: 'Tilläggsavtal (AV10) saknas för punkten, effekttypen eller hela perioden',
  agreement_ambiguous: 'Flera tilläggsavtal gäller samma serie',
  permission: 'DGI saknar aktuell behörighet för effektserien',
}

export function peakErrorCode(error: unknown): string {
  const code = error instanceof Error ? error.message : ''
  if (Object.hasOwn(MESSAGES, code)) return code
  return code === 'Forbidden' || code === 'Unauthorized' ? 'e66_peak_operator_required' : 'e66_peak_unavailable'
}

export function peakErrorMessage(code: unknown): string | null {
  if (typeof code !== 'string' || !code) return null
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : 'Åtgärden kunde inte bekräftas. Läs om sidan innan du försöker igen.'
}
