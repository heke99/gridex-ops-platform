// Visningstexter för regelprövningarna. Bara text; ingen regel avgörs här.
import { SWITCH_T24_LABEL, SWITCH_T24_REVIEW_RESULTS } from '@/lib/ediel/operations/switchT24Text'

export const RULE_REVIEW_LABELS: Readonly<Record<string, string>> = {
  Q2: 'Nätavtalets start vid begäran om mätvärden',
  T24: SWITCH_T24_LABEL, T25: 'Z04L inom 24 timmar från mottagen Z03L', T05: 'Besked senast tredje dagen efter mottagen anmälan', KQ7: 'APERAK inom 30 minuter',
  'B.Q20': 'Uppdrag från elproducent', J13: 'Löptid för eget systemcertifikat', J12: 'Mätföreskriften EIFS 2025:1 efter årsskiftet', 'Sak.S07': 'Energidelning med start före anmälan',
  'PM.14': 'Ofullständig mätning av inmatad el',
  M01: 'Mätvärden för produktion senast kl. 09.00 nästa dag', M02: 'Mätvärden för uttag senast kl. 09.00 nästa dag',
  M03: 'Månadsvärde senast femte vardagen', M04: 'Saknat värde rapporterat inom en vardag', M05: 'Slutvärde efter preliminärt värde',
  M07: 'Åtgärd vid nästa rapporttillfälle', M08: 'Fel i ett tidigare mätvärde', M09: 'Prognos före övertagande', M10: 'Prognos efter leveransstart',
  M11: 'Preliminära andelstal', M12: 'Slutliga andelstal', M13: 'Rättade slutliga andelstal',
  'NY.46': 'Mätperiod vid avslutat tillstånd',
  'NY.44': 'Återtaget avslut av tillstånd (Z15C)',
}
/** Rubrik för ett ämne som skiljer sig från regelns vanliga. */
export const RULE_REVIEW_SUBJECT_LABELS: Readonly<Record<string, string>> = { utilts_code_review: 'Kontrollera mätvärdesmeddelandet', permission_ending: 'Avslut av tillstånd (Z15)', held_reply: 'Svar till nätföretaget saknas' }

/** Varför prövningen behöver en person. Okända koder visas aldrig. */
export const RULE_REVIEW_RESULTS: Readonly<Record<string, string>> = {
  network_contract_start_missing: 'Kontrollera nätavtalets startdatum med nätföretaget. Den här uppgiften stoppar inte begäran om mätvärden.',
  ...SWITCH_T24_REVIEW_RESULTS,
  metering_period_review: 'Kontrollera mätperioden mot kundens återkallelse och nätföretagets slutdatum. Inga mätvärden har sparats från meddelandet.',
  sharing_values_review: 'Mätvärdena gäller en energidelning men täcks inte säkert av nätägarens godkännande. Kontrollera start- och slutdag, att bolaget är öppnat för energidelning och att värdena är kvartsvärden. Inga mätvärden har sparats från meddelandet.',
  production_response_partial: 'Svaret täcker bara en del av den begärda inmatningen. Kontrollera vilka kvartsvärden som saknas med nätföretaget.',
  production_day_withdrawn: 'Efter återtaget saknas mätvärden för ett tidigare komplett dygn. Kontrollera inmatningen med nätföretaget.',
  regulation_recheck_due: 'Enligt Ei gäller föreskriften oförändrad när föreskriftsrätten övergår den 1 januari 2027. Kontrollera hos Ei om den har ändrats och registrera kontrollen. Mätreglerna gäller under tiden.',
  regulation_not_proven: 'Det är inte styrkt att föreskriften gäller oförändrad. Mätperioder från och med den 1 januari 2027 bedöms inte förrän en ny kontroll är registrerad.', regulation_rechecked: 'Föreskriften är kontrollerad hos Ei och gäller oförändrad.',
  regulation_source_held: 'Fristen bedöms inte eftersom det inte är styrkt att EIFS 2025:1 gäller oförändrad. Se prövningen av föreskriften.',
  missing: 'Uppgiften har inte kommit.', certificate_issue_not_proven: 'Utfärdandet är inte registrerat. Certifikatets egna giltighetsdatum gäller.',
  certificate_issue_not_consistent: 'Utfärdandet stämmer inte med certifikatets giltighet. Kontrollera uppgiften med utfärdaren.', certificate_lifetime_reviewed: 'Löptiden är prövad mot utfärdandet. Certifikatets egna giltighetsdatum gäller.', earlier_start_question: 'Den begärda starten är för tidig för energidelning. Den får ligga högst tre år bakåt och varken före nätavtalets start eller före den 1 januari 2027. Datumet ändras inte och begäran skickas inte.', start_within_window: 'Den begärda starten är tillåten. Frågan är avslutad.', late: 'Uppgiften kom efter fristen.', settlement_method_not_proven: 'Avräknings- och mätmetoden är inte styrkt i nätföretagets underlag. Kontrollera anläggningens uppgifter.',
  scope_not_proven: 'Parter eller anläggning är inte styrkta.', visit_and_fuse_missing: 'Fråga nätföretaget om ett felavhjälpande besök krävdes och vilken huvudsäkring som gällde.',
  availability_not_proven: 'Det framgår inte när värdet blev tillgängligt.', calendar_incomplete: 'Seriens rapportkalender är inte fullständig.',
  reading_off_cycle: 'Avläsningen gjordes utanför månadsskiftet.', reading_disconnected: 'Anläggningen var frånkopplad.', start_kind_not_proven: 'Det framgår inte om leveransen övertogs eller påbörjades.',
  share_category_not_proven: 'Det framgår inte om andelstalet gäller förbrukning eller förlust.', preliminary_calculation_time_missing: 'Fråga nätföretaget när den preliminära beräkningen gjordes.',
  not_before_preliminary_calculation: 'Rättelsen kom inte före den preliminära beräkningen.', detection_date_missing: 'Fråga nätföretaget när felet upptäcktes.',
  documentation_missing: 'Redovisningen av felet är inte komplett.', manual_handling: 'Ärendet handläggs med nätföretaget.', stopped: 'Mandatet gäller inte.', end_to_be_handled: 'Mandatet gäller inte längre. Hantera avslutet med nätföretaget.',
  z15c_consent_revoked: 'Nätföretaget har återtagit avslutet, men medgivandet är återkallat hos oss. Avslutet gäller därför fortfarande för anläggningen. Kontrollera läget med nätföretaget.',
  z15c_consent_revoked_other_assignment: 'Nätföretaget har återtagit avslutet, men kundens medgivande är återkallat hos oss. Ett annat uppdrag gäller men saknar eget medgivande för anläggningen. Avslutet gäller därför fortfarande för anläggningen. Kontrollera med kunden om det andra uppdraget ska ha ett medgivande och avgör vad som ska gälla.',
  z15c_service_ended: 'Nätföretaget har återtagit avslutet, men uppdraget hos oss har upphört. Avslutet gäller därför fortfarande för anläggningen. Kontrollera läget med nätföretaget.',
  z15c_own_termination: 'Nätföretaget har återtagit avslutet, men vi har själva avslutat tillståndet. Avslutet gäller därför fortfarande för anläggningen. Kontrollera läget med nätföretaget.',
  z15c_time_limit_reached: 'Nätföretaget har återtagit avslutet, men tidsgränsen är nådd. Avslutet gäller därför fortfarande för anläggningen. Kontrollera om kunden vill fortsätta. Då behövs ett nytt tillstånd.',
  z15c_earlier_ending: 'Nätföretaget har återtagit ett avslut, men ett tidigare avslut gäller fortfarande för anläggningen. Fråga nätföretaget om även det ska återtas.',
  z15c_end_reason_differs: 'Nätföretaget har återtagit avslutet, men med en annan orsak än avslutet hade. Tillståndet är öppnat för anläggningen. Kontrollera orsaken med nätföretaget.',
  z15c_end_date_differs: 'Nätföretaget vill återta ett avslut, men med ett annat datum än avslutet hade. Inget öppnades för anläggningen. Kontrollera datumet med nätföretaget.',
  z15c_status_differs: 'Nätföretaget vill återta ett avslut, men meddelandet har en annan status än väntat. Inget öppnades för anläggningen. Kontrollera uppgifterna med nätföretaget.',
  z15c_permission_stopped: 'Nätföretaget har återtagit avslutet, men tillståndet är stoppat hos oss. Inget öppnades för anläggningen. Kontrollera varför det stoppades innan du svarar nätföretaget.',
  z15c_ending_not_matched: 'Nätföretaget har återtagit ett avslut som inte kan knytas till något avslut hos oss. Inget öppnades för anläggningen. Kontrollera uppgifterna med nätföretaget.',
  z15c_repeated: 'Nätföretaget har skickat samma återtagande en gång till. Läget för anläggningen ändrades inte. Kontrollera med nätföretaget varför det skickades igen.',
  z15c_not_applied: 'Nätföretaget har återtagit ett avslut, men det kunde inte genomföras hos oss. Inget öppnades för anläggningen. Kontrollera anläggningens uppgifter och tillståndet.',
  z15_unexpected_combination: 'Nätföretaget har avslutat med en annan kombination av status och orsak än väntat. Avslutet är registrerat för anläggningen. Kontrollera uppgifterna med nätföretaget.',
  z15_vh_end_date_differs: 'Nätföretaget har avslutat med ett annat slutdatum än det vi begärde. Avslutet är registrerat för anläggningen. Kontrollera slutdatumet med nätföretaget.',
  z15_no_own_termination: 'Nätföretaget har avslutat med orsaken att tillståndet är uppsagt (B80), men ingen uppsägning från oss är registrerad som skickad för anläggningen. Avslutet är registrerat. Fråga nätföretaget varför tillståndet avslutades.',
  z15_no_new_termination: 'Nätföretaget har avslutat med orsaken att tillståndet är uppsagt (B80) efter att ha återtagit ett avslut. Vår senaste uppsägning för anläggningen är från tiden före återtagandet, och ingen ny är registrerad som skickad. Avslutet är registrerat. Fråga nätföretaget varför tillståndet avslutades.',
  z15_own_termination_rejected: 'Nätföretaget har avslutat med orsaken att tillståndet är uppsagt (B80), men har avvisat vår uppsägning för anläggningen. Avslutet är registrerat. Fråga nätföretaget varför tillståndet avslutades.',
  z15_own_termination_later: 'Nätföretaget har avslutat med orsaken att tillståndet är uppsagt (B80), men vår uppsägning för anläggningen skickades först efter att avslutet kom in. Avslutet är registrerat. Fråga nätföretaget varför tillståndet avslutades.',
  z15_not_checked: 'Nätföretaget har avslutat, men det gick inte att kontrollera avslutet mot det vi har skickat. Avslutet är registrerat för anläggningen. Kontrollera uppgifterna mot våra egna meddelanden och fråga nätföretaget om något inte stämmer.',
  held_z15_answered: 'Nätföretaget har avslutat, men avslutet stämmer inte med tillståndet hos oss. Beskedet ska besvaras som godtaget, men tillståndet är oförändrat för anläggningen. Kontrollera uppgifterna med nätföretaget.',
  held_reply_unanswered: 'Beskedet för den här anläggningen är inte besvarat, eftersom det inte kan kopplas säkert till det vi har registrerat. Inget är ändrat för anläggningen. Kontrollera uppgifterna och svara nätföretaget inom tiden ovan.',
  held_area_reply: 'Anmälan är inte besvarad, eftersom det inte är avgjort vilken leverantör som är utsedd för nätområdet. Registrera områdesbeskedet inom tiden ovan. Systemet prövar sedan meddelandet igen. Inget svar sänds av sig självt för att tiden går ut.',
}

const HELD_REPLY_DEVIATIONS: Readonly<Record<string, string>> = {
  caseReference: 'ärendereferensen finns inte hos oss', permissionId: 'tillståndets id saknas eller finns inte hos oss', meteringPoint: 'anläggningen finns inte hos oss',
  meteringPointWithoutPermission: 'anläggningen ingår inte i något tillstånd eller någon begäran hos oss',
  combination: 'uppgifterna finns hos oss men hör inte ihop', customer: 'kunden saknas eller är en annan än hos oss', permissionType: 'typen av tillstånd är en annan än i vår begäran',
  status: 'statusen är okänd eller passar inte beskedet', endReason: 'orsaken till avslutet är okänd', endDate: 'slutdatumet saknas eller är fel', period: 'perioden saknas eller är fel',
  decided: 'ärendet är redan avgjort hos oss', purpose: 'ändamålet är ett annat än i vår begäran', gridArea: 'nätområdet är ett annat än i den bekräftade leveransen',
  areaDecision: 'områdesbeskedet saknas eller är oklart',
  gridOwner: 'nätföretaget är ett annat än det som bekräftade leveransen', supply: 'ingen leverans finns att avsluta för anläggningen',
  supplyEnded: 'leveransen är redan avslutad eller har redan ett leveransslut', supplyUnconfirmed: 'leveransen finns men nätföretagets bekräftelse saknas hos oss',
}
/** Vad som inte stämmer i ett obesvarat besked. Okända koder visas aldrig. */
export function heldReplyFacts(refs: Record<string, unknown> | null): string | null {
  const facts = (Array.isArray(refs?.deviations) ? refs.deviations : []).map(code => HELD_REPLY_DEVIATIONS[String(code)]).filter(Boolean)
  const message = typeof refs?.messageCode === 'string' && /^Z(04|05|14|15)$/.test(refs.messageCode) ? `${refs.messageCode}: ` : ''
  const found = facts.length ? facts.join(', ') : 'det gick inte att avgöra automatiskt vad som inte stämmer'
  return `${message}${found}.${refs?.rejectionWaits === true ? ' Meddelandet gäller också en anläggning som ska avvisas. Kontrollera vilka anläggningar som har besvarats och kontakta avsändaren om de återstående.' : ''}`
}

export const RULE_REVIEW_STATUS_LABELS: Readonly<Record<string, string>> = {
  watch: 'Bevakas', action_required: 'Kräver åtgärd', observed: 'Prövad', late: 'Försenad', resolved: 'Avgjord',
}

export const RULE_REVIEW_ERRORS: Readonly<Record<string, string>> = {
  ediel_rule_review_ending_followup: 'Avslutet är registrerat. Uppföljningen av slutmätvärden kunde inte bekräftas. Kontrollera uppgiften på meddelandet.',
  ediel_rule_review_ending_held: 'Avslutet kan ännu inte verkställas. Kontrollera originalet, tidigare svar och uppgifterna för anläggningen. Prövningen är kvar.',
  ediel_rule_review_forbidden: 'Du saknar behörighet att ändra prövningen i valt bolag.',
  ediel_rule_review_invalid: 'Kontrollera uppgifterna och försök igen.',
  ediel_rule_review_recheck_required: 'Registrera kontrollen mot Ei i stället. Ett beslut i fritext räcker inte här.',
  ediel_rule_review_recheck_time_invalid: 'Kontrollen ska ha gjorts den 1 januari 2027 eller senare och kan inte ligga i framtiden.',
  metering_error_report_not_in_company: 'Meddelandet hör inte till valt bolag.',
  ediel_rule_review_not_found: 'Prövningen hittades inte i valt bolag. Ladda om sidan.',
  ediel_rule_review_note_required: 'Skriv vad du har beslutat och varför.',
  ediel_rule_review_reference_required: 'Ange vilket besked beslutet bygger på.',
  ediel_rule_review_responsible_invalid: 'Den ansvariga personen måste ha behörighet i bolaget.',
  ediel_rule_review_resolved: 'Prövningen är redan avgjord.',
  ediel_rule_review_stopped: 'Ärendet är stoppat eftersom mandatet inte gäller. Det kan bara avslutas.',
  producer_mandate_handlers_required: 'Välj minst en handläggare. Välj en ersättare innan du tar bort den sista.',
  producer_mandate_handler_forbidden: 'Välj en handläggare med behörighet i bolaget.',
  producer_mandate_exists: 'Det finns redan ett gällande mandat med samma dokument för mätpunkten.',
  producer_mandate_not_in_company: 'Producenten eller mätpunkten hör inte till valt bolag.',
  producer_mandate_not_found: 'Mandatet hittades inte i valt bolag. Ladda om sidan.',
  producer_mandate_invalid: 'Kontrollera uppgifterna och försök igen.',
  producer_mandate_document_not_owned: 'Dokumentet hör inte till producenten.',
  producer_mandate_wrong_party: 'Mätpunkten hör till en annan part än den som gett mandatet.',
  producer_mandate_not_production_point: 'Mätpunkten är ingen inmatningspunkt.',
  producer_mandate_legal_party_missing: 'Producenten saknar organisationsnummer.',
  producer_mandate_expired: 'Mandatet har löpt ut och ansökan kan inte göras.',
  producer_mandate_revoked: 'Mandatet är återkallat och ansökan kan inte göras.',
  producer_mandate_not_yet_valid: 'Mandatet har inte börjat gälla.',
  producer_mandate_operation_not_allowed: 'Mandatet omfattar inte den här ansökan.',
  producer_mandate_reference_required: 'Ange underlaget för återkallelsen.',
  producer_mandate_forbidden: 'Du saknar behörighet att hantera mandat i valt bolag.',
  producer_case_not_found: 'Ärendet hittades inte i valt bolag. Ladda om sidan.',
}
export const ruleReviewError = (code: string) => RULE_REVIEW_ERRORS[code] ?? 'Åtgärden kunde inte genomföras. Kontrollera uppgifterna och försök igen.'
