// Vad som saknas när databasen stoppar en anmälan om leverantörsbyte. Koderna kommer från databasens kontroll av avtalet.
const TEXT: Record<string, string> = {
  agreement_not_canonically_bound: 'Avtalets villkor är inte kompletta.',
  agreement_not_signed_with_exact_evidence: 'Avtalet är inte signerat, eller så saknas något godkännande.',
  facility_data_not_ready: 'Anläggningens uppgifter är inte kompletta.',
  metering_data_not_ready: 'Mätpunktens uppgifter är inte kompletta.',
  signed_pdf_not_archived_or_hash_mismatch: 'Det signerade avtalet är inte arkiverat.',
  valid_power_of_attorney_missing: 'Det saknas en giltig signerad fullmakt för avtalet och anläggningen.',
  contract_start_date_missing: 'Avtalets startdatum saknas.',
  withdrawal_requested: 'Kunden har ångrat avtalet.',
  contract_export_blocked: 'Avtalet är spärrat för utskick.',
}

export function switchGateText(error: { details?: string | null } | null | undefined): string {
  const reasons = (error?.details ?? '').split(',').flatMap(code => Object.hasOwn(TEXT, code.trim()) ? [TEXT[code.trim()]] : [])
  return `${reasons.length ? [...new Set(reasons)].join(' ') : 'Avtalet kunde inte kontrolleras.'} Ingen anmälan har gjorts. Rätta uppgifterna och försök igen.`
}
