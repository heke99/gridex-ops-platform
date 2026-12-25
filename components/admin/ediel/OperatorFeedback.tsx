// r4456: 19.4d
import { gridexBlockerLabel } from '@/lib/ediel/businessLabels'
import { outboxErrorText } from '@/lib/ediel/outbox/errorText'
import type { ReactNode } from 'react'
import { formatStatusLabel } from '@/lib/ui/format'

const labels: Record<string, string> = {
  test: 'Test', production: 'Produktion', inbound: 'Inkommande', outbound: 'Utgående',
  email: 'E-post', edifact: 'EDIFACT', smime: 'S/MIME', smtp: 'SMTP',
  ack_status_held: 'Kvittensstatus behöver granskas', ack_status_unproven: 'Kvittensstatus är inte styrkt',
  ack_source_accepted: 'Originalet godkändes', ack_source_rejected: 'Originalet avvisades. Granska kvittensen.',
  ack_completed_with_rejections: 'Kvitterat med avslag. Granska avvisade delar.',
  ack_partially_received: 'Delvis kvitterat', ack_originals_qualified: 'Kvittensoriginal kontrollerade',
  positive: 'Positiv kvittens', negative: 'Negativ kvittens', ack: 'Kvittens', none: 'Ingen',
  ack_conflict: 'Motstridiga kvittenser', ack_overdue: 'Kvittensfristen har gått ut',
  manual_review: 'Manuell granskning', not_checked: 'Ej kontrollerad', not_required: 'Krävs inte',
  info: 'Information', ok: 'Godkänd', pending_review: 'Väntar på granskning',
  applied: 'Tillämpad', open: 'Öppen', sending: 'Skickas', superseded: 'Ersatt',
  dispatching: 'Utskick pågår', provider_accepted: 'Mottaget av leveranstjänsten', delivered: 'Levererat',
  validation_failed: 'Kontrollen misslyckades', pending: 'Väntar', failed: 'Misslyckades',
  tenant_resolved: 'Bolaget har identifierats', tenant_not_found: 'Bolag saknas',
  tenant_unresolved: 'Bolaget är inte fastställt', tenant_ambiguous: 'Flera möjliga bolag',
  tenant_resolution_required: 'Bolaget behöver identifieras', ambiguous: 'Flera möjliga träffar',
  unresolved: 'Ej avgjort', resolved: 'Avgjort', ediel_unmatched_ack: 'Kvittensen saknar säker koppling',
  inbound_mail_processing_blocked: 'Mejlet kunde inte läsas', ediel_z14v_f302_review: 'Granska rapportstarten',
  business_match_or_authorization: 'Kontrollera ärendekoppling och behörighet',
  ediel_response_risk: 'Risk för försenat svar', ediel_wrong_recipient_mail_kept: 'Mejl till fel mottagare',
  ready: 'Redo', live: 'I drift', not_ready: 'Inte redo', paused: 'Pausad', blocked: 'Spärrad',
  electricity_supplier: 'Elleverantör', supplier: 'Elleverantör', grid_owner: 'Nätägare',
  energy_service_company: 'Energitjänsteföretag', esco: 'Energitjänsteföretag',
  production_dry_run: 'Provkörning', production_outbound_blocked: 'Produktionsutskick stoppat',
}

export function operatorLabel(value: unknown, fallback = 'Okänd status') {
  if (typeof value !== 'string' || !value || value === '—') return '—'
  return Object.hasOwn(labels, value) ? labels[value] : formatStatusLabel(value, '—', fallback)
}

const blockers: Record<string, string> = {
  tenant_mismatch: 'Meddelandet tillhör ett annat bolag. Kontrollera vilket bolag som är valt.',
  environment_mismatch: 'Testet och meddelandet eller sändningsvägen använder olika miljöer. Kontrollera miljövalet.',
  message_family_mismatch: 'Kontrollera att meddelandet hör till rätt testserie och meddelandetyp.',
  route_profile_mismatch: 'Sändningsvägen stämmer inte med testet. Kontrollera den valda vägen.',
  message_route_missing: 'Meddelandet saknar testets sändningsväg. Skapa ett nytt utkast från testet.',
  encrypted_transport_unresolved: 'Krypteringsinställningar saknas för testet. Kontrollera sändningsvägen och brevlådan.',
  transport_security_needs_verification: 'Kontrollera säkerhetsinställningarna för sändningsvägen.',
  required_encrypted_route_mismatch: 'Sändningsvägen kräver S/MIME. Kontrollera krypteringen.',
  unencrypted_route_mismatch: 'Meddelandet använder S/MIME men sändningsvägen är okrypterad. Kontrollera inställningarna.',
  production_ack_plaintext_requires_tls: 'En kvittens utan S/MIME i drift kräver en okrypterad sändningsväg med obligatorisk TLS.',
  production_requires_smime: 'I drift krävs S/MIME. Kontrollera att ett undantag för klartext har godkänts och journalförts.',
  missing_authorization: 'Kontrollera fullmakten på kundkortet.',
  missing_company_scope_for_production_send: 'Välj bolag för produktionsutskicket.',
  canonical_production_state_missing: 'Driftstatus saknas. Kontrollera bolagets inställningar.',
  first_live_send_approval_required: 'Godkänn det första produktionsutskicket innan du fortsätter.',
  receiver_ediel_id_missing: 'Mottagarens Ediel-id saknas. Kontrollera mottagaren.',
  receiver_actor_not_verified: 'Mottagaren är inte verifierad. Kontrollera aktörsregistret.',
  receiver_actor_duplicate_match: 'Flera mottagare har samma Ediel-id. Kontrollera aktörsregistret.',
  missing_or_invalid_certificate: 'Mottagarens certifikat saknas eller är ogiltigt.',
  missing_contact_path: 'Kontaktväg saknas.',
  missing_prodat_route: 'Sändningsväg för PRODAT saknas.',
  unsafe_or_missing_subaddress: 'Underadressen saknas eller är osäker.',
  open_blocking_conflicts: 'Utred de olösta konflikterna.',
  manual_review_required: 'Granska mottagaren manuellt.',
  excluded_from_electricity_scope: 'Aktören ligger utanför elområdet för kontrollen.',
  PRODAT_REGISTER_INVESTIGATION_REQUIRED: 'Utred registerkoden. Ange betydelse och motivering.',
  PRODAT_REGISTER_STRUCTURE_INVALID: 'Kontrollera hur registren är angivna i originalmeddelandet.',
  PRODAT_INBOUND_CASE_CHANGED: 'Ärendet har ändrats. Läs in det på nytt.',
  PRODAT_INBOUND_CASE_PROJECTION_OBSOLETE: 'Uppgifterna i ärendet är inaktuella. Jämför dem med originalet.',
  PRODAT_CANCELLATION_CASE_NOT_APPROVABLE: 'Ett annulleringsärende kan inte godkännas här. Granska annulleringen.',
  PRODAT_MULTIPLE_OBJECTS_REQUIRE_OBJECT_SCOPED_APPLICATION: 'Flera objekt ingår. Fatta beslut för varje objekt.',
  PRODAT_OBJECT_DECISION_REQUIRED: 'Ange beslut för varje objekt.',
  PRODAT_OBJECT_APPLICATION_SOURCE_REQUIRED: 'Originalmeddelandet saknas eller kan inte användas. Kontrollera underlaget.',
  PRODAT_OBJECT_APPLICATION_IN_PROGRESS: 'Beslutet behandlas redan. Läs in ärendet igen om en stund.',
  PRODAT_OBJECT_APPLICATION_MATCH_UNRESOLVED: 'Kontrollera vilket objekt som hör till kunden.',
  PRODAT_OBJECT_SELECTION_INVALID: 'Kontrollera vilka objekt du har valt.',
}

export function sendBlockerText(issue: { code: string; message: string }) {
  if (issue.code === 'transport_security_mismatch') {
    return issue.message.includes('requires unencrypted')
      ? 'Testet kräver okrypterad överföring men meddelandet är krypterat. Kontrollera inställningarna.'
      : 'Testet kräver krypterad överföring men meddelandet är okrypterat. Kontrollera inställningarna.'
  }
  if (issue.code === 'message_family_mismatch' && issue.message.includes('generated ACK')) {
    return 'Kvittensen saknar koppling till den valda testserien eller meddelandetypen. Kontrollera kopplingen.'
  }
  if (issue.code === 'route_profile_missing') return 'Testets sändningsväg kan inte hittas för meddelandet. Kontrollera inställningarna.'
  return operatorNotice(issue.message, operatorNotice(issue.code === 'production_prodat_requires_smime'
    ? 'production_requires_smime' : issue.code, 'Kontrollera sändningsvillkoren före utskick.'))
}

export function operatorNotice(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value.trim()) return fallback
  const [code, ...details] = value.trim().split(':')
  const reason = details.join(':').trim()
  if (Object.hasOwn(blockers, value.trim())) return blockers[value.trim()]
  if (code === 'canonical_production_not_live') {
    return 'Bolaget är inte i drift. Kontrollera driftstatus.' + (reason ? ' ' + operatorLabel(reason) : '')
  }
  if (/^(prodat|utilts)_receiver_not_ready$/.test(code)) {
    const causes = reason.split(',').map(key => key.trim()).map(key => Object.hasOwn(blockers, key) ? blockers[key] : outboxErrorText(key)).filter(Boolean)
    return ['Mottagaren är inte redo för ' + code.split('_')[0].toUpperCase() + '. Kontrollera mottagarens uppgifter.', ...causes].join(' ')
  }
  const outbox = outboxErrorText(value)
  if (outbox) return outbox
  const label = gridexBlockerLabel(code)
  const known = Object.hasOwn(blockers, code) ? blockers[code] : typeof label === 'string' && label !== 'Kräver åtgärd.' ? label : ''
  // Beslut kan vara skrivna som kod följd av den svenska orsaken.
  const text = /^[a-z0-9]+(?:_[a-z0-9]+)+$/i.test(code) ? reason : value.trim()
  if (!text || /[{}]|\b(?:SQLSTATE|PGRST\w*|Error|Exception|failed|denied|unknown|null|undefined|invalid|violates|column|relation|constraint|DETAIL|HINT|Sending blocked)\b/i.test(text)) return known || fallback
  if (/[åäö]|\b(?:kontrollera|saknas|granska|redan|inte|kunden|svara|kan|meddelandet|ingen|varning|krav|välj|kräver|avtal|har|gäller|kör|uppgift|finns|flera|uppdatera|ange|ersatt|stoppat|pausad|spärrad|bolag|utskick|saknar|ansvarig|godkänd|aktiv|klart|och|eller|för|fel|väntar)\b/i.test(text)) return text
  return known || fallback
}

export function DiagnosticDetails({ allowed, children, title = 'Teknisk information' }: {
  allowed: boolean; children: ReactNode; title?: string
}) {
  if (!allowed) return null
  return <details className="mt-2 break-words text-xs text-slate-700"><summary className="cursor-pointer font-semibold">{title}</summary>{children}</details>
}
