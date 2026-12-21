// Visningstexter för regelprövningarna. Bara text; ingen regel avgörs här.
export const RULE_REVIEW_LABELS: Readonly<Record<string, string>> = {
  T25: 'Z04L inom 24 timmar från mottagen Z03L', T05: 'Besked senast tredje dagen efter mottagen anmälan', KQ7: 'APERAK inom 30 minuter',
  'B.Q20': 'Uppdrag från elproducent',
}

export const RULE_REVIEW_STATUS_LABELS: Readonly<Record<string, string>> = {
  watch: 'Bevakas', action_required: 'Kräver åtgärd', observed: 'Prövad', late: 'Försenad', resolved: 'Avgjord',
}

export const RULE_REVIEW_ERRORS: Readonly<Record<string, string>> = {
  ediel_rule_review_forbidden: 'Du saknar behörighet att ändra prövningen i valt bolag.',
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
