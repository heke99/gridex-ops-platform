import { isReviewDenialReason } from './reviewDenial'
import { gridexBlockerLabel } from '@/lib/ediel/businessLabels'

const advice: Record<string, string> = {
  ediel_transport_prodat_cancelled: 'PRODAT-meddelandet har annullerats. Kontrollera ärendet och skicka inte om originalet.',
  ediel_transport_aperak_cancelled: 'APERAK-kvittensen har annullerats. Kontrollera originalmeddelandet och kvittenshistoriken.',
  ediel_resume_deadline: 'Kontrollera sista sändningsdag efter stoppet. Granska underlaget innan du fortsätter.',
  outbox_item_missing_message: 'Originalet saknas. Kontrollera vilken fil som hör till raden.',
  ediel_historical_transport_receipt_unavailable: 'Transportkvittot saknas. Stäm av tidigare sändning före ett nytt försök.',
  'Superseded: Ediel-meddelandet har redan tekniskt skickats.': 'Meddelandet har redan sänts. Skicka det inte igen.',
  configuration_changed: 'Sändningen är låst efter en ändring. Kontrollera bolagets inställningar på nytt.',
  open_blocking_conflicts: 'Utred de olösta konflikterna för mottagaren.',
  manual_review_required: 'Granska mottagaren manuellt.',
  excluded_from_electricity_scope: 'Kontrollera om mottagaren ingår i elmarknaden.',
  active_ediel_send_lock: 'Sändningen är låst. Be administratören kontrollera sändningslåset.',
  'Canonical production state is not live.': 'Produktion är inte aktiverad. Kontrollera bolagets driftläge.',
  'Default production lock. Superadmin must pass readiness and activate production.': 'Produktion är låst. En superadministratör behöver kontrollera och aktivera bolaget.',
  canonical_production_state_missing: 'Bolagets driftläge saknas. Kontakta administratören.',
  missing_company_scope_for_production_send: 'Bolag saknas för utskicket. Kontrollera valt bolag.',
  first_live_send_approval_required: 'Det första produktionsutskicket kräver godkännande. Kontakta administratören.',
  ediel_smtp_throttled: 'Gränsen för utskick har nåtts. Meddelandet väntar i kön.',
  ediel_own_send_check_unavailable: 'Sändfristen kunde inte kontrolleras. Meddelandet väntar i kön och prövas igen.',
  ediel_smtp_throttle_unavailable: 'Sändningsgränsen kunde inte läsas. Meddelandet väntar i kön.',
  ediel_smtp_throttle_invalid_response: 'Sändningsgränsen kunde inte verifieras. Meddelandet väntar i kön.',
  receiver_ediel_id_missing: 'Mottagarens Ediel-ID saknas. Kontrollera mottagaren.',
  receiver_actor_not_verified: 'Mottagaren är inte verifierad. Kontrollera aktörsregistret.',
  receiver_actor_duplicate_match: 'Flera aktörer matchar mottagaren. Kontrollera Ediel-ID i aktörsregistret.',
  receiver_certificate_missing: 'Mottagarens certifikat saknas. Kontrollera sändningsvägen.',
  receiver_certificate_not_found: 'Mottagarens certifikat hittades inte. Kontrollera kopplingen till sändningsvägen.',
  receiver_certificate_not_yet_valid: 'Mottagarens certifikat gäller inte ännu. Kontrollera startdatumet.',
  receiver_certificate_expired: 'Mottagarens certifikat har gått ut. Kontrollera om det finns ett nytt.',
  receiver_certificate_tenant_scope_mismatch: 'Kontrollera att certifikatet gäller för valt bolag.',
  receiver_certificate_environment_mismatch: 'Kontrollera att certifikatet gäller för rätt miljö.',
  receiver_certificate_owner_mismatch: 'Kontrollera mottagarens Ediel-ID mot certifikatet.',
  receiver_certificate_usage_mismatch: 'Kontrollera att certifikatet är ett mottagarcertifikat.',
  receiver_certificate_purpose_mismatch: 'Kontrollera att certifikatet får användas för kryptering.',
  receiver_certificate_message_code_mismatch: 'Kontrollera att certifikatet gäller för meddelandekoden.',
  receiver_certificate_message_family_mismatch: 'Kontrollera att certifikatet gäller för meddelandefamiljen.',
  receiver_certificate_subaddress_mismatch: 'Kontrollera mottagarens underadress mot certifikatet.',
  receiver_certificate_x509_invalid: 'Certifikatet kunde inte läsas. Kontrollera certifikatfilen.',
  receiver_certificate_trust_and_revocation_evidence_missing: 'Kontrollera utfärdaren och om certifikatet har återkallats.',
  receiver_certificate_smtp_identity_unqualified: 'Kontrollera mottagarens e-postadress mot certifikatet.',
  receiver_certificate_smtp_target_missing: 'Ange mottagarens e-postadress för certifikatet.',
  route_contract_not_ready: 'Sändningsvägen är inte klar. Kontrollera mottagare och certifikat.',
  ediel_route_profile_ambiguous: 'Flera sändningsvägar stämmer. Kontrollera mottagare och miljö.',
  route_not_active: 'Sändningsvägen är inte aktiv. Kontrollera dess status.',
  route_not_verified: 'Verifiera sändningsvägen.',
  route_expired: 'Sändningsvägen har löpt ut. Kontrollera giltighetstiden.',
  route_environment_mismatch: 'Kontrollera att meddelandet och sändningsvägen har samma miljö.',
  route_receiver_ediel_id_missing: 'Ange mottagarens Ediel-ID på sändningsvägen.',
  route_receiver_ediel_id_mismatch: 'Jämför mottagarens Ediel-ID med sändningsvägen.',
  route_receiver_subaddress_missing: 'Ange mottagarens underadress på sändningsvägen.',
  route_sender_subaddress_mismatch: 'Jämför avsändarens underadress i meddelandet med den registrerade sändningsvägen.',
  route_receiver_subaddress_mismatch: 'Jämför mottagarens underadress med sändningsvägen.',
  route_message_family_mismatch: 'Kontrollera meddelandefamiljen på sändningsvägen.',
  route_message_code_mismatch: 'Kontrollera meddelandekoden på sändningsvägen.',
  route_receiver_email_missing: 'Ange mottagarens e-postadress på sändningsvägen.',
  message_receiver_email_missing: 'Mottagarens e-postadress saknas. Kontrollera meddelandet.',
  route_receiver_email_mismatch: 'Jämför mottagarens e-postadress med sändningsvägen.',
  route_application_reference_mismatch: 'Kontrollera applikationsreferensen på sändningsvägen.',
  route_runtime_application_reference_mismatch: 'Jämför applikationsreferensen med den aktiva sändningsvägen.',
  route_certificate_environment_unresolved: 'Kontrollera vilken miljö certifikatet gäller för.',
  missing_or_invalid_certificate: 'Kontrollera mottagarens certifikat.',
  missing_prodat_route: 'Kontrollera sändningsvägen för PRODAT.',
  unsafe_or_missing_subaddress: 'Kontrollera mottagarens underadress.',
  missing_contact_path: 'Kontrollera mottagarens kontaktuppgifter.',
  missing_ediel_id: 'Ange mottagarens Ediel-ID.',
  ediel_id_not_verified: 'Verifiera mottagarens Ediel-ID.',
  missing_smtp_address: 'Ange mottagarens e-postadress.',
  missing_party_id: 'Ange aktörens identitet.',
  missing_interchange_party_id: 'Ange aktörens identitet för filutbytet.',
  party_id_mismatch: 'Kontrollera aktörens Ediel-ID.',
  interchange_party_id_mismatch: 'Jämför identiteten för filutbytet med aktörens Ediel-ID.',
  missing_certificate: 'Mottagarens certifikat saknas. Kontrollera certifikatkatalogen.',
  expired_certificate: 'Mottagarens certifikat har gått ut. Kontrollera om det finns ett nytt.',
  invalid_certificate: 'Mottagarens certifikat är ogiltigt. Kontrollera certifikatet.',
  certificate_mismatch: 'Jämför certifikatet med mottagaren.',
  certificate_unknown: 'Kontrollera certifikatets status.',
  certificate_ediel_mismatch: 'Jämför certifikatet med mottagarens Ediel-ID.',
  wrong_environment: 'Kontrollera om sändningsvägen gäller test eller produktion.',
  actor_readiness_not_ok: 'Kontrollera aktörens beredskap.',
}

function knownAdvice(code: string): string | null {
  if (Object.hasOwn(advice, code)) return advice[code]
  const label = gridexBlockerLabel(code)
  return typeof label === 'string' && label !== 'Kräver åtgärd.' ? label : null
}

/** Text i utkorgen för fel som handläggaren själv ska åtgärda. Null för andra fel. */
export function outboxErrorText(lastError: unknown, blocked = false): string | null {
  if (isReviewDenialReason(lastError)) return lastError
  if (typeof lastError !== 'string') return null
  if (lastError.includes('ediel_permission_termination_date_not_today')) return 'Uppsägningen skickades inte: den bär ett tidigare datum. Begär uppsägningen igen, så skapas en ny med dagens datum.'
  if (lastError.includes('ediel_smode_end_date_not_today')) return 'Avslutet av energidelningen skickades inte: det bär ett tidigare datum. Lämna avslutet på nytt på sidan för energidelning, så skapas ett nytt med dagens datum.'
  if (lastError.includes('ediel_smode_end_not_pending')) return 'Avslutet skickades inte. Energidelningen är redan avslutad.'
  if (/ediel_smode_(?:message|end)_replaced/.test(lastError)) return 'Meddelandet är ersatt av ett nyare och skickas aldrig.'
  if (lastError.includes('ediel_permission_correction_date_not_today')) return 'Rättelsen skickades inte: den bär ett tidigare datum. Gör om rättelsen med dagens datum.'
  if (lastError === 'Ersatt av en senare Z08H för samma avtal. Den här sänds aldrig.') return lastError
  if (lastError.startsWith('ediel_own_send_deadline_passed: ')) return lastError.slice(lastError.indexOf(': ') + 2)
  if (lastError.startsWith('ediel_smtp_mailbox_refused_wait: ')) return 'E-postservern nekar vår brevlåda. Meddelandet är osänt och sänds av sig självt när brevlådan fungerar. Köa inte om det.'
  if (lastError.startsWith('ediel_smtp_connection_retry_wait: ')) return 'E-postservern gick inte att nå. Meddelandet är osänt och försöks igen av sig självt.'
  if (lastError.startsWith('ediel_unsent_retry_wait: ')) return 'Ett tillfälligt fel stoppade sändningen. Meddelandet är osänt och försöks igen av sig självt.'
  const edition = 'outbound_dispatch_prodat_edition_expired: '
  if (lastError.startsWith(edition)) {
    const hint = lastError.slice(edition.length).trim()
    if (/^(Meddelandet är skrivet med en PRODAT-utgåva|PRODAT-utgåvan byttes|Gör ett nytt underlag)/.test(hint)) return hint
    return 'PRODAT-utgåvan gäller inte längre. Gör ett nytt underlag.'
  }
  // GX168 har en svensk motivering mellan felkoden och den fasta följden.
  if ((lastError.startsWith('ediel_new_business_stopped: ') && lastError.endsWith(' Nya affärer får inte sändas.')) ||
      (lastError.startsWith('ediel_new_business_handler_required: ') && lastError.endsWith(' En handläggare måste ta ärendet, eftersom det har en frist.'))) {
    return lastError.slice(lastError.indexOf(': ') + 2)
  }
  if (lastError === 'canonical_production_not_live:paused') return 'Produktionen är pausad. Kontrollera orsaken i bolagets driftläge.'
  if (/^canonical_production_not_live(:[a-z_]+)?$/.test(lastError)) return 'Produktion är inte aktiverad. Kontrollera bolagets driftläge.'
  if (lastError.startsWith('receiver_certificate_status_')) return 'Mottagarens certifikat kan inte användas. Kontrollera certifikatets status.'
  const receiver = /^(prodat|utilts)_receiver_not_ready:([a-z0-9_, -]+)$/i.exec(lastError)
  if (receiver) {
    const steps = receiver[2].split(',').map(code => knownAdvice(code.trim()) ?? 'Kontrollera aktörens beredskap.')
    return `Mottagaren är inte redo för ${receiver[1].toUpperCase()}. ${[...new Set(steps)].join(' ')}`
  }
  // Ett manuellt sändningslås kan ha en svensk motivering i stället för en kod.
  if (blocked && /^(sändning(en|ar|arna)? |utskick(en|et)? |sändningslås(et)? |produktion(en)? |pausad |spärrad |låst |avvakta |väntar |i väntan på )[a-zåäö0-9 .,!()?\/-]+$/i.test(lastError)) return lastError
  return knownAdvice(lastError)
}
