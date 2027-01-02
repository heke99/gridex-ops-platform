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
    case 'manual_follow_up_no_longer_waiting': return 'Ett svar eller en åtgärd finns redan. Läs det senaste svaret innan du fortsätter.'
    case 'supplier_request_missing': return 'Kontrollera vilket kundärende utskicket hör till.'
    case 'supplier_authority_or_route_changed': return 'Kontrollera fullmakten, aktuell elleverantör och sändningsvägen.'
    case 'counterparty_reply_requires_review': return 'Granska motpartens svar innan du fortsätter.'
    case 'customer_processing_restricted': return 'Kundens uppgifter får inte behandlas här. Kontakta ansvarig handläggare.'
    case 'authorised_handler_required': return 'En behörig handläggare behöver ta över ärendet.'
    case 'grid_owner_verification_required': return 'Verifiera nätägaren innan begäran skickas.'
    case 'grid_owner_contact_missing':
    case 'grid_owner_contact_required': return 'Nätägarens kontaktadress saknas. Lägg till och verifiera adressen före utskick.'
    case 'manual_mailbox_required': return 'Kontrollera vilken manuell brevlåda bolaget ska använda.'
    case 'request_changed_before_queue':
    case 'supplier_conversation_changed': return 'Ärendet har ändrats. Läs in det på nytt innan du fortsätter.'
    case 'tenant_organization_number_missing': return 'Komplettera bolagets organisationsnummer.'
    case 'poa_attachment_mismatch':
    case 'poa_attachment_superseded': return 'Kontrollera att mejlet gäller rätt fullmakt. Det tidigare underlaget gäller inte.'
    case 'poa_missing':
    case 'power_of_attorney_required': return 'Fullmakt saknas. Kontrollera kundkortet.'
    case 'poa_not_valid': return 'Fullmakten är ogiltig. Kontrollera datum och omfattning.'
    case 'manual_sender_not_approved': return 'Kontrollera att bolagets brevlåda är verifierad och aktiv.'
    case 'poa_document_archive_required': return 'Kontrollera att den undertecknade fullmakten har arkiverats.'
    case 'poa_not_externally_sendable': return 'Kontrollera om fullmakten får skickas till mottagaren.'
    case 'poa_attachment_in_flight':
    case 'manual_request_in_progress': return 'Ett utskick pågår. Vänta och kontrollera leveransen.'
    case 'claim_retry':
    case 'send_retry': return 'Meddelandet väntar på ett nytt försök. Följ status i utkorgen.'
    case 'outbox_guard_rejected': return 'Utskicket stoppades. Kontrollera underlaget och behörigheten för valt bolag.'
    case 'manual_email_not_queued': return 'Utskicket kunde inte köas. Kontrollera ärendet och utkorgen.'
    case 'post_send_projection_failed': return 'Utskicket kunde inte registreras färdigt. Kontrollera leveransen före ett nytt försök.'
    case 'manual_email_delivery_uncertain':
    case 'delivery_uncertain_after_stale_processing_lock':
    case 'delivery_uncertain_after_provider_send':
    case 'withdrawal_provider_outcome_uncertain': return 'Leveransen är osäker. Kontrollera leveransen före ett nytt försök.'
    case 'send_failed': return 'Utskicket misslyckades. Kontrollera brevlådan och mottagaradressen.'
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
