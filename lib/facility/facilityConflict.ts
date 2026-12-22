// The conflict codes public.gridex_complete_facility_response returns instead of storing the
// grid owner's answer (migration 20261224841000), in plain Swedish for staff.
const CONFLICT_MESSAGES: Record<string, string> = {
  facility_identifier_conflict: 'Anläggnings-ID i svaret skiljer sig från det som är sparat på anläggningen.',
  cross_site_identifier_conflict: 'Anläggnings-ID i svaret används redan på en annan anläggning i bolaget.',
  duplicate_metering_point: 'Mätpunkten i svaret används redan på en annan anläggning i bolaget.',
  grid_owner_conflict: 'Svaret kommer från en annan nätägare, eller gäller ett nätområde som tillhör en annan nätägare, än den som är vald på anläggningen.',
  price_area_conflict: 'Elområdet i svaret stämmer inte med nätområdet.',
}

/** Says that nothing was saved, why, and what to do. */
export function facilityConflictMessage(code: string | null | undefined): string {
  const reason = CONFLICT_MESSAGES[code ?? ''] ?? 'Uppgifterna i svaret stämmer inte med det som är sparat.'
  return `Svaret sparades inte. ${reason} Kontrollera uppgifterna med nätägaren och rätta det som är fel innan du registrerar svaret igen.`
}
