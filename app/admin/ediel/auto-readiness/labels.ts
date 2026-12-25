// r4456: 19.4
const labels: Record<string, string> = {
  nightly_backfill: 'Nattlig komplettering', certificate_refresh: 'Certifikatkontroll',
  manual_actor_check: 'Manuell aktörskontroll', xml_import_followup: 'Uppföljning av XML-import',
  auto_send_apply: 'Kontroll av automatiska utskick', manual: 'Manuell kontroll',
  completed: 'Klar', running: 'Pågår', completed_with_issues: 'Klar med avvikelser',
  failed: 'Kontrollen misslyckades. Granska körningen.', cancelled: 'Avbruten',
  transport: 'Transport', signing: 'Signering', encryption: 'Kryptering',
  valid: 'Giltigt', expires_soon: 'Går snart ut', expired: 'Utgånget', missing: 'Saknas',
  mismatch: 'Uppgifterna stämmer inte', invalid: 'Ogiltigt', unknown: 'Okänt',
  actor_not_active: 'Aktören är inaktiv. Kontrollera aktörsregistret.',
  ediel_id_not_verified: 'Verifiera aktörens Ediel-ID.',
  missing_interchange_party_id: 'Ange mottagarens ID för UNB.',
  missing_party_id: 'Kontrollera aktörens ID i registret.',
  route_not_active: 'Sändningsvägen är inaktiv. Kontrollera inställningarna.',
  route_not_verified: 'Verifiera sändningsvägen.',
  route_expired: 'Sändningsvägen har gått ut. Kontrollera giltighetstiden.',
  party_id_mismatch: 'Kontrollera aktörens Ediel-ID. Uppgifterna stämmer inte.',
  interchange_party_id_mismatch: 'Kontrollera mottagarens ID för UNB.',
  wrong_environment: 'Kontrollera att rätt miljö har valts.',
  auto_send_should_be_rechecked: 'Kontrollera villkoren för automatiska utskick på nytt.',
  certificate_check_due: 'Kontrollera certifikatet nu.',
  certificate_ediel_mismatch: 'Kontrollera certifikatets Ediel-ID.',
  certificate_mismatch: 'Kontrollera att rätt certifikat har valts.',
  certificate_unknown: 'Certifikatets status är okänd. Kontrollera certifikatet.',
  invalid_certificate: 'Ogiltigt certifikat. Kontrollera giltighet och ägare.',
}

export function readinessLabel(value: string | null | undefined) {
  if (!value) return '—'
  return Object.hasOwn(labels, value) ? labels[value] : 'Kontrollera underlaget för sändningsvägen.'
}
