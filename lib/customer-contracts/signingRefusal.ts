// Databasens skäl till att ett avtal inte kan göras klart för underskrift, på svenska för leverantörens personal.
const REPAIR = 'Öppna avtalet, kontrollera uppgifterna och spara. Skicka sedan igen.'
const COMPANY = 'Kontakta plattformens support.'
const BLOCKERS: Readonly<Record<string, string>> = {
  resolution_missing: `Avtalet saknar uppgift om priset räknas per månad, timme eller kvart. ${REPAIR}`,
  resolution_mismatch: `Uppgiften om hur priset räknas stämmer inte med avtalstypen. ${REPAIR}`,
  fixed_price_area_missing: `Det fasta priset saknas för kundens elområde. ${REPAIR}`,
  fixed_price_missing: `Avtalet saknar ett fast pris. ${REPAIR}`,
  price_areas_missing: 'Elområde saknas. Ange elområde på kundens anläggning eller mätpunkt och skicka sedan igen.',
  price_area_invalid: 'Elområdet är ogiltigt. Ange SE1–SE4 på kundens anläggning eller mätpunkt och skicka sedan igen.',
  invoice_fee_missing: `Ange fakturaavgiften i avtalet, även när den är 0. ${REPAIR}`,
  invoice_fee_invalid: `Fakturaavgiften får inte vara negativ. ${REPAIR}`,
  vat_rate_invalid: `Momssatsen i avtalet är ogiltig. ${REPAIR}`,
  invalid_validity_period: `Avtalets slutdatum ligger före startdatumet. ${REPAIR}`,
  discount_months_missing: `Rabatten saknar uppgift om hur många månader den gäller. ${REPAIR}`,
  automatic_renewal_term_missing: `Den automatiska förlängningen saknar längd. ${REPAIR}`,
  portfolio_id_missing: 'Ett eget portfölj- eller mixavtal kan inte skickas för underskrift. Välj ett avtal från prislistan.',
  pricing_weights_invalid: 'Portföljens andelar saknas eller blir inte 100 procent. Välj ett avtal från prislistan.',
  production_compensation_missing: `Avtalet saknar ersättning för såld el. ${REPAIR}`,
  production_settlement_mode_missing: 'Avtalet saknar uppgift om hur såld el räknas av. Välj ett avtal från prislistan.',
  production_configuration_missing: 'Avtalet saknar villkor för såld el. Välj ett avtal från prislistan.',
  tenant_go_live_not_ready: `Bolaget är inte klart för att teckna avtal: godkännandet för produktion, balansansvarig eller avsändare saknas. ${COMPANY}`,
  tenant_legal_profile_not_ready: 'Bolagets juridiska uppgifter är inte kompletta och granskade. Komplettera dem under bolagets inställningar.',
}
const MESSAGES: Readonly<Record<string, string>> = {
  'Ogiltig prismodell.': `Avtalet saknar uppgift om hur priset räknas. ${REPAIR}`,
  one_off_price_area_not_in_price_areas: `Avtalets elområde stämmer inte med priset. ${REPAIR}`,
  contract_price_area_source_conflict: 'Anläggningen och mätpunkten har olika elområden. Rätta elområdet och skicka sedan igen.',
  contract_price_area_binding_mismatch: 'Avtalets elområde stämmer inte med anläggningens eller mätpunktens. Rätta elområdet och skicka sedan igen.',
  online_signature_tenant_legal_email_not_ready: 'Bolagets e-post är inte klar för avtalsutskick. Kontrollera avsändare, domän och mallen för avtalsbekräftelse under bolagets inställningar.',
  signature_request_contract_already_finalized: 'Avtalet är redan undertecknat eller avslutat.',
}
const LEGAL = `Bolagets avtalsvillkor är inte kompletta. Kontrollera villkoren under bolagets inställningar.`

const prefix = 'Avtalet kunde inte skickas för underskrift. '
const unknownReason = (additional: boolean) =>
  `Avtalet har ${additional ? 'också ' : ''}ett hinder som inte kan visas här. ${COMPANY}`

// Även meddelanden som läses tillbaka från en länk måste bestå av hela
// kända skäl. Tillåt varken diagnoser, upprepade skäl eller fri eftertext.
export function isSigningRefusalMessage(message: string): boolean {
  if (message === LEGAL || Object.values(MESSAGES).includes(message)) return true
  if (!message.startsWith(prefix)) return false
  let rest = message.slice(prefix.length)
  if (rest === unknownReason(false)) return true
  const allowed = new Set([...Object.values(BLOCKERS), LEGAL])
  while (allowed.size) {
    const next = [...allowed].find(reason => rest === reason || rest.startsWith(reason + ' '))
    if (!next) return false
    if (rest === next) return true
    allowed.delete(next)
    rest = rest.slice(next.length + 1)
    if (rest === unknownReason(true)) return true
  }
  return false
}

function blockerCodes(hint: unknown): string[] {
  try {
    const rows: unknown = JSON.parse(String(hint ?? ''))
    return Array.isArray(rows) ? rows.flatMap(row => typeof row?.code === 'string' ? [row.code] : []) : []
  } catch { return [] }
}

/** Null när databasen inte har gett ett säkert nej: då är läget okänt och länkarna måste kontrolleras. */
export function signingRefusalMessage(error: { message?: string; details?: string | null; hint?: string | null } | null): string | null {
  const message = error?.message ?? ''
  if (Object.hasOwn(MESSAGES, message)) return MESSAGES[message]
  if (/^legal_requirement_rule_missing:/.test(message)) return LEGAL
  if (message !== 'one_off_publication_refused') return null
  const codes = blockerCodes(error?.hint)
  const reasons = [...new Set((codes.length ? codes : [error?.details ?? '']).map(code => Object.hasOwn(BLOCKERS, code) ? BLOCKERS[code] : (/legal/.test(code) ? LEGAL : null)))]
  const known = reasons.filter((reason): reason is string => reason !== null)
  // Ett skäl utan egen text får inte försvinna tyst.
  if (known.length < reasons.length) known.push(unknownReason(known.length > 0))
  return prefix + known.join(' ')
}
