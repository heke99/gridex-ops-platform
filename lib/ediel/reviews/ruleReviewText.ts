// Visningstexter för regelprövningarna. Bara text; ingen regel avgörs här.
export const RULE_REVIEW_LABELS: Readonly<Record<string, string>> = {
  T25: 'Z04L inom 24 timmar från mottagen Z03L', T05: 'Besked senast tredje dagen efter mottagen anmälan', KQ7: 'APERAK inom 30 minuter',
  'B.Q20': 'Uppdrag från elproducent', J13: 'Löptid för eget systemcertifikat', J12: 'Mätföreskriften EIFS 2025:1 efter årsskiftet', 'Sak.S07': 'Energidelning med start före anmälan',
  M01: 'Mätvärden för produktion senast kl. 09.00 nästa dag', M02: 'Mätvärden för uttag senast kl. 09.00 nästa dag',
  M03: 'Månadsvärde senast femte vardagen', M04: 'Saknat värde rapporterat inom en vardag', M05: 'Slutvärde efter preliminärt värde',
  M07: 'Åtgärd vid nästa rapporttillfälle', M08: 'Fel i ett tidigare mätvärde', M09: 'Prognos före övertagande', M10: 'Prognos efter leveransstart',
  M11: 'Preliminära andelstal', M12: 'Slutliga andelstal', M13: 'Rättade slutliga andelstal',
  'NY.44': 'Återtaget avslut av tillstånd (Z15C)',
}

/** Varför prövningen behöver en person. Okända koder visas aldrig. */
export const RULE_REVIEW_RESULTS: Readonly<Record<string, string>> = {
  regulation_recheck_due: 'Enligt Ei gäller föreskriften oförändrad när föreskriftsrätten övergår den 1 januari 2027. Kontrollera hos Ei om den har ändrats och registrera kontrollen. Mätreglerna gäller under tiden.',
  regulation_not_proven: 'Det är inte styrkt att föreskriften gäller oförändrad. Mätperioder från och med den 1 januari 2027 bedöms inte förrän en ny kontroll är registrerad.', regulation_rechecked: 'Föreskriften är kontrollerad hos Ei och gäller oförändrad.',
  regulation_source_held: 'Fristen bedöms inte eftersom det inte är styrkt att EIFS 2025:1 gäller oförändrad. Se prövningen av föreskriften.',
  missing: 'Uppgiften har inte kommit.', certificate_issue_not_proven: 'Utfärdandet är inte registrerat. Certifikatets egna giltighetsdatum gäller.',
  certificate_issue_not_consistent: 'Utfärdandet stämmer inte med certifikatets giltighet. Kontrollera uppgiften med utfärdaren.', certificate_lifetime_reviewed: 'Löptiden är prövad mot utfärdandet. Certifikatets egna giltighetsdatum gäller.', earlier_start_question: 'Den begärda starten ligger före anmälan. Invänta ett uttryckligt besked. Datumet ändras inte och begäran skickas inte.', late: 'Uppgiften kom efter fristen.', settlement_method_not_proven: 'Avräknings- och mätmetoden är inte styrkt i nätföretagets underlag. Kontrollera anläggningens uppgifter.',
  scope_not_proven: 'Parter eller anläggning är inte styrkta.', visit_and_fuse_missing: 'Fråga nätföretaget om ett felavhjälpande besök krävdes och vilken huvudsäkring som gällde.',
  availability_not_proven: 'Det framgår inte när värdet blev tillgängligt.', calendar_incomplete: 'Seriens rapportkalender är inte fullständig.',
  reading_off_cycle: 'Avläsningen gjordes utanför månadsskiftet.', reading_disconnected: 'Anläggningen var frånkopplad.', start_kind_not_proven: 'Det framgår inte om leveransen övertogs eller påbörjades.',
  share_category_not_proven: 'Det framgår inte om andelstalet gäller förbrukning eller förlust.', preliminary_calculation_time_missing: 'Fråga nätföretaget när den preliminära beräkningen gjordes.',
  not_before_preliminary_calculation: 'Rättelsen kom inte före den preliminära beräkningen.', detection_date_missing: 'Fråga nätföretaget när felet upptäcktes.',
  documentation_missing: 'Redovisningen av felet är inte komplett.', manual_handling: 'Ärendet handläggs med nätföretaget.', stopped: 'Mandatet gäller inte.', end_to_be_handled: 'Mandatet gäller inte längre. Hantera avslutet med nätföretaget.',
  z15c_customer_revoked: 'Nätföretaget har återtagit avslutet, men kunden har återkallat hos oss. Tillståndet öppnades inte. Kontrollera läget med nätföretaget.',
  z15c_service_ended: 'Nätföretaget har återtagit avslutet, men uppdraget hos oss har upphört. Tillståndet öppnades inte. Kontrollera läget med nätföretaget.',
  z15c_own_termination: 'Nätföretaget har återtagit avslutet, men vi har själva avslutat tillståndet. Det öppnades inte. Kontrollera läget med nätföretaget.',
  z15c_time_limit_reached: 'Nätföretaget har återtagit avslutet, men tidsgränsen är nådd. Tillståndet öppnades inte.',
  z15c_earlier_ending: 'Nätföretaget har återtagit avslutet, men ett tidigare avslut gäller fortfarande. Tillståndet är stängt.',
  z15c_ending_not_matched: 'Nätföretaget har återtagit ett avslut som inte stämmer med något avslut hos oss. Inget tillstånd öppnades. Kontrollera uppgifterna med nätföretaget.',
}

export const RULE_REVIEW_STATUS_LABELS: Readonly<Record<string, string>> = {
  watch: 'Bevakas', action_required: 'Kräver åtgärd', observed: 'Prövad', late: 'Försenad', resolved: 'Avgjord',
}

export const RULE_REVIEW_ERRORS: Readonly<Record<string, string>> = {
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
