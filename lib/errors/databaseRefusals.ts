// One Swedish text per refusal the database raises (RAISE EXCEPTION with a stable code) that staff
// or a customer can trigger. The code is the message up to the first ':', or the DETAIL when the
// message is a sentence. Only these texts are shown; the database's own text never is.
// A code that already has a text where it is handled (sales channel, fullmakt, renewal prices,
// payment methods, contract templates, manual invoice lines) is not repeated here.

export type DatabaseRefusal = {
  code: string
  /** The cause and what to do about it. */
  message: string
  /** Where it is solved, when that is a page of its own. */
  link: { href: string; label: string } | null
}

type Entry = string | { message: string; href: string; label: string }

const PAYMENT_METHODS = { href: '/admin/company-settings/betalsatt', label: 'Öppna Betalsätt' }
const SENDER = { href: '/admin/company-settings/avsandare-och-f-skatt', label: 'Öppna Avsändare och F-skatt' }
const OFFERS = { href: '/admin/contracts', label: 'Öppna Avtal' }
const TERMS_CHANGE = { href: '/admin/contracts/villkorsandring', label: 'Öppna Villkorsändring' }
const MATCH_REVIEWS = { href: '/admin/customers/match-reviews', label: 'Öppna Kontrollera kund' }

const BILLING = { href: '/admin/billing', label: 'Öppna Fakturor' }
const UNDERLAYS = { href: '/admin/billing/underlays', label: 'Öppna Faktureringsunderlag' }
const INVOICE_INFORMATION = { href: '/admin/billing/invoice-information', label: 'Öppna Fakturainformation' }
const INVOICE_SERIES = { href: '/admin/billing/settings#nummerserie', label: 'Öppna Nummerserie för fakturor' }
const BILLING_INTEGRATION = { href: '/admin/billing/integrations', label: 'Öppna Fakturapartner' }

const REPUBLISH_OFFER: Entry = {
  message: 'Avtalet saknar en låst version av pris och villkor och kan därför inte signeras. Kontrollera och publicera erbjudandet igen under Avtal, och skapa sedan avtalet på nytt.', ...OFFERS,
}
const COMPANY_NOT_ACTIVE = 'Bolaget är inte aktivt, så avtal kan inte signeras. Bolaget aktiveras av plattformens administratör.'
const CHANGED_RELOAD = 'Uppgifterna ändrades medan du arbetade. Ingenting sparades. Ladda om sidan och försök igen.'
const COVERAGE_LOCKED = 'Fullmaktens omfattning är låst eftersom den är signerad. Hämta in en ny fullmakt om omfattningen ska ändras.'
const LOGIN_CONFLICT: Entry = {
  message: 'Webbkontot eller inloggningen är redan kopplad till en annan kund. Avgör vilken kund som är rätt under Kontrollera kund.', ...MATCH_REVIEWS,
}

const UNDERLAY_CHANGED: Entry = { message: 'Underlaget sparades inte: mätvärdena ändrades medan det skapades. Skapa underlaget igen.', ...UNDERLAYS }
const METER_VALUES_OUTSIDE: Entry = { message: 'Underlaget sparades inte: ett mätvärde ligger utanför kundens leveransperiod. Kontrollera leveransens start och slut på kundkortet och skapa underlaget igen.', ...UNDERLAYS }
const METER_VALUE_WITHOUT_SOURCE: Entry = { message: 'Underlaget sparades inte: ett mätvärde saknar koppling till meddelandet från nätägaren eller till leveransen. Hämta in mätvärdet igen och skapa underlaget på nytt.', ...UNDERLAYS }
const ALREADY_RECONCILED = 'Fakturan krediterades inte: den är redan avstämd mot uppmätt förbrukning och krediteras i avstämningen. En kreditnota till skulle ge kunden pengarna två gånger.'
const RECONCILE_AGAIN: Entry = { message: 'Avstämningen gjordes inte: ett underlag för samma period har ändrats eller redan skapats. Skapa månadens underlag igen, så prövas avstämningen på nytt.', ...UNDERLAYS }
const PARTNER_NOT_SENT = 'Fakturan skickades inte: innehållet stämmer inte med den godkända fakturan. Bered och godkänn fakturan på nytt.'
const DEDUCTION_CHANGED = 'Kreditnotornas avdrag ändrades före utskicket. Fakturan skickades inte och kan skickas igen.'
const PURCHASE_NOT_RELEASED = 'Kreditnotornas avdrag kunde inte återföras efter att fakturapartnern nekade fakturan. Stäm av fakturan med fakturapartnern innan den skickas igen.'
const FILE_CHANGED: Entry = { message: 'Ingen fil skapades: fakturorna i urvalet ändrades medan filen skapades. Ladda om sidan och skapa filen igen.', ...BILLING }

const REFUSALS: Record<string, Entry> = {
  supply_period_overlaps_other_customer: 'En annan kund har leverans på anläggningen under samma tid. Registrera först utflytt eller avslut på den kunden, och försök sedan igen.',
  signed_agreement_document_invalid: 'Det signerade avtalet kunde inte sparas. Öppna avtalet på kundkortet och ladda upp filen igen.',
  signed_agreement_document_tenant_mismatch: 'Filen hör inte till kundens avtal, anläggning eller mätpunkt. Kontrollera att rätt kund och avtal är valt och ladda upp filen igen.',
  customer_withdrawal_decision_invalid: 'Beslutet om ångern kunde inte sparas. Välj om ångern gäller eller inte och skriv ett skäl. Skälet skickas till kunden.',
  withdrawal_case_requires_decision: 'Ärendet kan inte stängas innan ångern är avgjord. Öppna kundens avtal och välj "Ångern gäller" eller "Ångern gäller inte" i avsnittet Ånger.',
  withdrawal_followup_requires_decision: 'Uppgiften kan inte markeras som klar innan ångern är avgjord. Öppna kundens avtal och välj "Ångern gäller" eller "Ångern gäller inte" i avsnittet Ånger.',
  // Company activation
  company_payment_methods_two_required: {
    message: 'Bolaget kan inte aktiveras: det har inte valt minst två betalsätt. Välj bolaget och sedan minst två betalsätt under Bolagsinställningar, Betalsätt. Enligt lag ska kunden erbjudas flera betalsätt.',
    ...PAYMENT_METHODS,
  },

  // The company's sender
  company_email_sender_outside_verified_domain: {
    message: 'Avsändaradressen hör inte till den verifierade domänen. Ange en adress på domänen, eller ändra domänen och verifiera den, under Avsändare och F-skatt.', ...SENDER,
  },
  company_email_domain_claimed_by_other_company: 'Domänen används redan som avsändardomän av ett annat bolag. Kontakta Gridex om domänen ska flyttas.',
  company_email_verification_server_only: { message: 'Domänen måste verifieras innan den kan användas. Starta verifieringen under Avsändare och F-skatt.', ...SENDER },

  // Signing link
  online_signature_tenant_legal_email_not_ready: {
    message: 'Signeringslänken skickades inte, eftersom bolaget inte kan mejla avtalsbekräftelsen som kunden ska få efter signeringen. Kontrollera att avsändaren är verifierad under Avsändare och F-skatt och att mejlet Avtalsbekräftelse är påslaget.', ...SENDER,
  },
  signature_request_tenant_not_operational: COMPANY_NOT_ACTIVE,
  signature_tenant_not_operational: COMPANY_NOT_ACTIVE,
  signature_request_contract_already_finalized: 'Avtalet är redan signerat. Ingen ny länk behövs.',
  signature_request_contract_state_invalid: 'Avtalets status tillåter inte signering. Kontrollera avtalets status på kundkortet.',
  signature_request_contract_not_found_for_tenant: 'Avtalet hittades inte i valt bolag. Kontrollera vilket bolag du har valt.',
  signature_request_recipient_email_required: 'Kunden saknar en giltig e-postadress. Ange den på kundkortet och skicka länken igen.',
  signature_request_exact_contract_chain_missing: REPUBLISH_OFFER,
  signature_request_exact_locked_chain_invalid: REPUBLISH_OFFER,
  signature_request_legal_document_set_missing: REPUBLISH_OFFER,
  signature_command_rule_disabled: 'Mejlet med signeringslänken är avstängt för bolaget. Slå på det bland bolagets e-postregler och skicka länken igen.',
  signature_command_template_changed: 'Mejlmallen ändrades medan länken skapades. Ingen ny länk har skapats. Ladda om sidan och skicka länken igen.',
  signature_command_prepared_binding_changed: CHANGED_RELOAD,
  signature_command_receipt_changed: CHANGED_RELOAD,

  // The contract
  'ends_at cannot be earlier than starts_at': 'Avtalets slutdatum ligger före startdatumet. Rätta datumen och spara igen.',
  'termination_notice_date is required when termination_reason is set': 'Ange uppsägningsdatum när du anger en uppsägningsorsak.',
  'auto_renew_term_months or binding_months must be set when auto_renew_enabled=true': 'Ange förlängningens längd eller bindningstiden i månader när avtalet förlängs automatiskt.',
  'actual_start_date is required when status is active': 'Avtalet kan bara aktiveras när leveransstarten är registrerad. Använd avtalsåtgärderna på kundkortet.',
  'green_fee_value must be null or 0 when green_fee_mode = none': 'Välj ett sätt att ta betalt för miljötillägget, eller ta bort beloppet.',
  contract_notice_period_conflict: 'Erbjudandet anger uppsägningstiden i dagar, men avtalet anger månader. Ta bort uppsägningstiden i månader och spara igen.',
  contract_offer_notice_days_invalid: { message: 'Erbjudandets uppsägningstid är felaktig. Rätta den och publicera erbjudandet igen under Avtal.', ...OFFERS },
  contract_price_change_notice_required: {
    message: 'Priset kan inte ändras: kunden har inte fått ett särskilt meddelande i tid. Skicka meddelandet och registrera det under Villkorsändring. Priset kan gälla tidigast två månader efteråt för privatkund och två veckor efteråt för företag.', ...TERMS_CHANGE,
  },
  unsigned_contract_edit_notice_days_invalid: 'Uppsägningstiden i dagar är ogiltig. Ange ett helt antal dagar.',
  unsigned_contract_edit_notice_units_conflict: 'Ange uppsägningstiden antingen i dagar eller i månader, inte båda.',
  contract_own_price_permission_denied: 'Avtalet har ett eget pris eller egna villkor. Bara den som får skapa sådana avtal kan skicka eller registrera det. Be bolagets administratör, eller välj ett publicerat erbjudande.',
  contract_permission_denied: 'Du saknar behörighet att ändra avtalet. Be bolagets administratör om behörigheten att skriva avtal.',

  // The new price after a notice about changed terms
  terms_change_price_permission_required: 'Du saknar behörighet att ändra priser i bolaget. Be bolagets administratör om behörigheten.',
  terms_change_price_notice_not_found: 'Meddelandet hittades inte i valt bolag. Ladda om sidan.',
  terms_change_price_notice_not_valid: 'Meddelandet gäller inte: det är återkallat, saknar referens eller skickades för sent. Det tidigare priset fortsätter. Skicka ett nytt meddelande till kunden och registrera det.',
  terms_change_price_contract_not_active: 'Avtalet är inte ett gällande avtal. Priset ändras inte.',
  terms_change_price_contract_terminated: 'Avtalet är uppsagt. Det tidigare priset gäller tills avtalet upphör.',
  terms_change_price_contract_bound: 'Avtalet har bindningstid eller slutdatum den dagen, så priset får inte ändras. Teckna ett nytt avtal med kunden, eller välj priset som ska gälla sedan under Priser efter bindningstiden.',
  terms_change_price_right_missing: 'Det signerade avtalet ger inte rätt att ändra den här prisdelen den dagen, eller så saknas avtalets låsta text i systemet. Det tidigare priset fortsätter. Teckna ett nytt avtal med kunden, eller välj pris vid förlängningen om avtalet har haft bindningstid.',
  terms_change_price_version_unclear: 'Avtalets låsta pris går inte att läsa entydigt, så priset ändras inte. Teckna ett nytt avtal med kunden.',
  terms_change_price_renewal_unsettled: { message: 'Priset efter bindningstiden är inte avgjort för avtalet. Avgör det först under Priser efter bindningstiden.', href: '/admin/contracts/forlangningar/priser', label: 'Öppna Priser efter bindningstiden' },
  terms_change_price_later_version_exists: 'Avtalet har redan ett pris som börjar gälla samma dag eller senare. Priset ändras inte.',
  terms_change_price_amount_required: 'Ange minst ett nytt pris, så som det står i meddelandet till kunden.',
  terms_change_price_amount_invalid: 'Ange priset i öre/kWh, högst 1 000, och månadsavgiften i kronor, högst 10 000.',
  terms_change_price_part_missing: 'Avtalet har ingen sådan prisdel. Ange bara prisdelar som finns i avtalet.',
  terms_change_price_unchanged: 'Priset är detsamma som i dag. Ange det nya priset från meddelandet.',
  terms_change_price_already_applied: 'Det nya priset är redan godkänt och kan inte ändras. Skicka ett nytt meddelande om priset ska ändras igen.',
  terms_change_price_not_due: 'Dagen i meddelandet har inte kommit än. Det tidigare priset gäller tills dess.',
  terms_change_price_lower_already_invoiced: 'Priset sänks, men tiden efter dagen i meddelandet är redan fakturerad med det tidigare priset. Kreditera hela beloppet på de fakturorna och godkänn sedan priset. Den krediterade tiden faktureras inte om automatiskt: skapa en uppgift om rättning på fakturan.',
  terms_change_price_lower_mid_month: 'Priset sänks mitt i en månad, och avtalets prismodell kan bara byta pris vid ett månadsskifte. Skicka ett nytt meddelande där sänkningen gäller från den första i en månad.',

  // The facility values of a contract
  contract_facility_permission_denied: 'Du saknar behörighet att ändra anläggningens uppgifter. Be bolagets administratör om behörigheten att ändra kunduppgifter.',
  contract_facility_contract_not_found: 'Avtalet hittades inte i valt bolag. Kontrollera vilket bolag du har valt.',
  contract_facility_site_not_found: 'Avtalet saknar en anläggning hos kunden. Koppla anläggningen till avtalet först.',
  contract_facility_metering_point_not_found: 'Avtalets mätpunkt hittades inte på anläggningen. Kontrollera anläggningen på kundkortet.',

  // Fullmakt
  power_of_attorney_signed_evidence_immutable: 'Fullmakten är signerad och kan inte ändras. Återkalla den och hämta in en ny om uppgifterna är fel.',
  power_of_attorney_revocation_immutable: 'Fullmakten är återkallad och kan inte ändras. Hämta in en ny fullmakt.',
  power_of_attorney_document_already_registered: 'Fullmakten är redan registrerad för kunden. Använd den som finns på kundkortet.',
  power_of_attorney_document_ended: 'Fullmakten har upphört och kan inte användas igen. Hämta in en ny fullmakt från kunden.',
  power_of_attorney_ended: 'Fullmakten har upphört och kan inte användas eller ändras. Hämta in en ny fullmakt.',
  authorization_scope_coverage_must_match_signed_scopes: COVERAGE_LOCKED,
  'Authorization coverage cannot be widened after signing.': COVERAGE_LOCKED,
  'Authorization coverage must match signed scope snapshot.': COVERAGE_LOCKED,
  'Authorization signed scope snapshot is immutable.': COVERAGE_LOCKED,

  // E-mail to the grid owner or the current supplier
  manual_outbox_requires_bound_case: 'Mejlet skickades inte: det hör inte till något ärende i bolaget. Skapa begäran på nytt från kundkortet.',
  manual_outbox_request_ownership: 'Mejlet skickades inte: ärendet finns inte i bolaget. Skapa begäran på nytt från kundkortet.',
  manual_outbox_requires_case_fullmakt: 'Mejlet skickades inte: ärendet saknar fullmakt. Hämta in kundens fullmakt på kundkortet och skapa begäran på nytt.',
  manual_outbox_requires_fullmakt_for_case_facility: 'Mejlet skickades inte: fullmakten gäller inte kunden och anläggningen i ärendet. Hämta in en fullmakt för rätt anläggning på kundkortet.',
  manual_outbox_facility_use_mismatch: 'Mejlet skickades inte: fullmakten eller anläggningen har ändrats sedan mejlet skapades. Skapa begäran på nytt från kundkortet.',
  manual_outbox_requires_one_authorised_fullmakt_extract: 'Mejlet skickades inte: det ska ha exakt en bilaga, den arkiverade fullmakten. Kontrollera att fullmakten är arkiverad på kundkortet och skapa begäran på nytt.',
  manual_outbox_follow_up_must_not_attach_files: 'Påminnelsen skickades inte: en påminnelse till elleverantören får inte ha någon bilaga. Skapa påminnelsen på nytt.',
  manual_supplier_outbox_requires_verified_current_supplier: 'Mejlet skickades inte: kundens nuvarande elleverantör eller dess kontaktadress är inte bekräftad, eller så gäller fullmakten inte längre. Kontrollera elleverantören och fullmakten på kundkortet.',
  manual_facility_outbox_requires_canonical_geographic_site_owner: 'Mejlet skickades inte: nätägare och nätområde är inte bekräftade för anläggningen. Bekräfta dem på anläggningen och skapa begäran på nytt.',
  grid_owner_choice_source_required: 'Det framgår inte vem som valde nätägaren eller varifrån uppgiften kommer. Välj nätägaren på anläggningen igen.',
  manual_grid_owner_outbox_requires_verified_site_owner: 'Mejlet skickades inte: anläggningens nätägare är inte bekräftad. Bekräfta nätägaren på anläggningen och skapa begäran på nytt.',

  // The customer behind a website application
  website_portal_account_customer_conflict: LOGIN_CONFLICT,
  website_portal_identity_customer_conflict: LOGIN_CONFLICT,
  website_portal_identity_mismatch: { message: 'Inloggningen i ansökan stämmer inte med webbkontot. Avgör inloggningen under Kontrollera kund.', ...MATCH_REVIEWS },
  customer_legal_identity_already_registered: {
    message: 'Det finns redan en kund med samma personnummer eller organisationsnummer i bolaget. Sök fram den kunden, eller avgör ansökan under Kontrollera kund.', ...MATCH_REVIEWS,
  },
  match_review_identity_verification_required: 'Bekräfta att du har kontrollerat kundens identitet innan ansökan kopplas till kunden.',

  // Legal texts
  canonical_legal_module_not_found: 'Avtalsdelen finns inte. Ladda om sidan och välj den igen.',
  legal_template_version_required: 'Ange version.',
  module_title_body_required: 'Ange avtalsdel, rubrik och text.',
  title_body_required: 'Ange rubrik och text.',
  company_module_title_body_required: 'Ange avtalsdel, rubrik och text.',
  invalid_tenant_legal_mode: 'Välj om texten ersätter eller kompletterar standardtexten.',
  published_tenant_legal_override_is_immutable: 'En publicerad text kan inte ändras. Skapa en ny version i stället.',
  tenant_legal_override_not_publishable: 'Versionen kan inte publiceras. Bara ett utkast kan publiceras.',
  legal_choice_invalid: 'Välj standardtext, egen text eller tillägg.',
  legal_choice_customer_type_invalid: 'Välj privatkunder, företag eller alla.',

  // Renewals and withdrawal
  contract_renewal_price_not_due: 'Priset kan inte låsas ännu: bindningstiden har inte löpt ut.',
  contract_renewal_settings_value_required: 'Ange alla inställningar och spara igen.',
  withdrawal_link_contract_not_signed: 'Ångerlänken kan inte skapas: avtalet är inte signerat.',

  // Contract change on an ongoing supply, and what the customer pays after a withdrawal
  supply_contract_change_contract_not_found: 'Avtalet hittades inte i valt bolag. Ladda om kundkortet och välj avtalet igen.',
  supply_contract_change_not_found: 'Avtalsbytet hittades inte i valt bolag. Ladda om kundkortet.',
  supply_contract_change_supply_basis_lost: 'Avtalet byttes inte: leveransen saknar nätägarens bekräftelse för hela perioden. Ingenting ändrades. Kontrollera leveransens start och slut på kundkortet innan du försöker igen.',
  supply_contract_withdrawal_not_found: 'Ångern av det nya avtalet hittades inte. Ladda om kundkortet.',
  withdrawal_settlement_already_decided: 'Beslutet om vad kunden ska betala efter ångern är redan sparat och kan inte ändras.',
  withdrawal_settlement_not_found: 'Det finns inget beslut att ta för avtalet. Ladda om kundkortet och kontrollera att ångern är registrerad.',

  // Refunds and credits
  contract_metering_point_contract_missing: 'Avtalet hittades inte för kunden. Ladda om kundkortet.',
  contract_metering_point_forbidden: 'Du saknar behörighet att ändra kundens avtal.',
  customer_refund_already_open: 'Det finns redan en öppen återbetalning för samma sak. Registrera den i stället.',
  customer_refund_amount_mismatch: 'Beloppet stämmer inte med återbetalningen. Betala ut hela beloppet och ange det som det står på kundkortet.',
  customer_refund_changed: 'Det finns redan en återbetalning för samma sak med ett annat belopp. Ladda om kundkortet och kontrollera den.',
  customer_refund_credit_already_deducted: 'Kreditnotan är redan avdragen på en faktura och kan inte också betalas ut.',
  customer_refund_credit_in_other_refund: 'Kreditnotan ingår redan i en annan återbetalning till kunden.',
  customer_refund_forbidden: 'Du saknar behörighet att besluta om återbetalningar i bolaget.',
  customer_refund_invoice_not_paid: 'Beloppet kan inte betalas ut: ingen betalning är registrerad som ger kunden pengar tillbaka. Registrera kundens betalning på fakturan först.',
  customer_refund_nothing_left: 'Det finns inget kvar att betala tillbaka: beloppet är redan avdraget på en faktura eller återbetalat.',
  customer_refund_paid_on_in_future: 'Ange dagen då pengarna betalades ut. Den kan inte ligga framåt i tiden.',
  customer_refund_source_missing: 'Det som ska betalas tillbaka hittades inte för kunden. Ladda om kundkortet.',
  customer_refund_state_changed: 'Återbetalningen har redan beslutats. Ladda om kundkortet.',
  manual_invoice_line_no_upcoming_invoice: 'Avtalet får ingen fler faktura, så raden skulle aldrig komma med. Välj kundens nuvarande avtal.',

  // Payments registered on an invoice
  invoice_payment_already_paid: 'Fakturan är redan markerad som betald. Ingen betalning registrerades.',
  invoice_payment_forbidden: 'Du saknar behörighet att registrera betalningar i bolaget.',
  invoice_payment_immutable: 'En registrerad betalning kan inte ändras. Rätta den med en motpost.',
  invoice_payment_input_invalid: 'Ange dagen, ett belopp i kronor med högst två decimaler och en referens på högst 140 tecken. En rättelse kräver ett skäl.',
  invoice_payment_invoice_missing: 'Fakturan hittades inte i bolaget. Ladda om sidan.',
  invoice_payment_invoice_not_issued: 'Fakturan är inte utfärdad. En betalning kan registreras först när den är det.',
  invoice_payment_missing: 'Betalningen hittades inte på fakturan. Ladda om sidan.',
  invoice_payment_over_amount: 'Beloppet är högre än det som är kvar att betala. Kontrollera beloppet. Har kunden betalat för mycket kryssar du i det: då läggs det som är för mycket upp för återbetalning.',
  invoice_payment_paid_on_in_future: 'Ange dagen då kunden betalade. Den kan inte ligga framåt i tiden.',
  invoice_payment_registered_on_cancelled_invoice: 'Fakturan har en registrerad betalning och kan inte makuleras. Kreditera den i stället.',
  invoice_payment_reported_by_provider: 'Fakturaleverantören rapporterar betalningen av den här fakturan. Den kan inte registreras här.',
  invoice_payment_request_changed: 'Betalningen är redan registrerad med andra uppgifter. Ladda om sidan och kontrollera den.',

  // Billing underlays
  billing_meter_value_scope_mismatch: { message: 'Underlaget sparades inte: ett av mätvärdena hör till en annan kund eller mätpunkt. Kontrollera anläggningens mätpunkt och leveransperiod och skapa underlaget igen.', ...UNDERLAYS },
  billing_underlay_supply_period_mismatch: METER_VALUES_OUTSIDE,
  billing_underlay_period_outside_segment: METER_VALUES_OUTSIDE,
  billing_underlay_value_not_gate_eligible: { message: 'Underlaget sparades inte: ett mätvärde är inte godkänt för fakturering eller har ersatts av ett nyare. Skapa underlaget igen.', ...UNDERLAYS },
  billing_underlay_lineage_incomplete: METER_VALUE_WITHOUT_SOURCE,
  billing_underlay_source_normalized_value_required: METER_VALUE_WITHOUT_SOURCE,
  billing_underlay_lineage_tenant_mismatch: METER_VALUE_WITHOUT_SOURCE,
  billing_underlay_normalized_value_missing: UNDERLAY_CHANGED,
  billing_underlay_missing: UNDERLAY_CHANGED,
  billing_underlay_unique_sources_required: UNDERLAY_CHANGED,
  billing_underlay_exact_total_mismatch: UNDERLAY_CHANGED,
  billing_underlay_exact_period_required: UNDERLAY_CHANGED,
  ended_supply_pricing_sources_required: { message: 'Slutfakturan kan inte prissättas: underlaget saknar mätvärden för leveransens sista period. Hämta in mätvärdena och skapa underlaget igen.', ...UNDERLAYS },
  billing_estimate_underlay_invalid: { message: 'Den preliminära fakturan kan inte skapas: perioden har mer än ett pris eller är inte klar för fakturering. Vänta på mätvärdena eller dela perioden vid prisändringen.', ...UNDERLAYS },
  consumption_estimate_intervals_invalid: 'Den uppskattade förbrukningen kan inte godkännas: tiderna eller mängderna i den stämmer inte. Ladda om sidan så att uppskattningen räknas om.',

  // Reconciliation of a preliminary invoice against the measured consumption
  preliminary_reconciliation_invoice_already_credited: 'Avstämningen gjordes inte: den preliminära fakturan är redan krediterad. Fakturera den uppmätta förbrukningen utan ny kreditering.',
  preliminary_reconciliation_month_open: { message: 'Avstämningen gjordes inte: månaden är inte låst. Lås månaden, eller skapa underlaget igen med mätvärdena.', ...BILLING },
  preliminary_reconciliation_invoice_invalid: 'Avstämningen gjordes inte: den preliminära fakturan är inte utfärdad som en egen faktura. Utfärda den preliminära fakturan först och skapa sedan underlaget igen.',
  preliminary_reconciliation_invoice_lines_required: 'Avstämningen gjordes inte: raderna på den preliminära fakturan stämmer inte med fakturans summa. Kontrollera fakturan och kreditera den för hand.',
  preliminary_reconciliation_original_invalid: { message: 'Avstämningen gjordes inte: underlaget bygger inte på en uppskattad förbrukning.', ...UNDERLAYS },
  preliminary_reconciliation_charge_invalid: RECONCILE_AGAIN,
  preliminary_reconciliation_conflict: RECONCILE_AGAIN,

  single_invoice_credit_already_reconciled: ALREADY_RECONCILED,
  invoice_group_credit_already_reconciled: ALREADY_RECONCILED,
  invoice_rebill_contract_withdrawn: 'Fakturan kan inte faktureras om: kunden har ångrat avtalet. Ska kunden betala för elen före ångern beslutas det på kundkortet.',
  withdrawal_credit_advice_forbidden: 'Du saknar behörighet att se kreditförslaget i bolaget.',
  invoice_rebill_forbidden: 'Du saknar behörighet att fakturera om i bolaget. Det görs av den som får besluta om kredit.',
  invoice_rebill_input_invalid: 'Ingenting sparades: uppgifterna ändrades medan underlaget räknades. Ladda om sidan och försök igen.',
  invoice_rebill_request_conflict: 'Ingenting sparades: begäran har redan använts för en annan faktura. Ladda om sidan och försök igen.',
  invoice_rebill_invoice_missing: 'Fakturan eller underlaget hittades inte i bolaget.',
  invoice_rebill_full_credit_required: 'Fakturan kan inte faktureras om: den är inte helt krediterad. Kreditera först hela fakturan.',
  invoice_rebill_not_supported: 'Fakturan kan inte faktureras om här. Det går för vanliga fakturor och samlingsfakturor på förbrukning.',
  invoice_rebill_already_done: 'Underlaget är redan ersatt av ett nytt. Perioden faktureras inte en gång till.',
  invoice_rebill_period_has_underlay: { message: 'Fakturan kan inte faktureras om: mätpunkten har redan ett annat underlag för hela eller en del av perioden. Perioden faktureras på det underlaget.', ...UNDERLAYS },
  invoice_rebill_underlay_open: { message: 'Underlaget är inte färdigt och räknas om när månadens underlag skapas. Skapa månadens underlag igen.', ...UNDERLAYS },
  invoice_rebill_already_invoiced: { message: 'Underlaget kan inte räknas om: det ingår redan i en godkänd eller utfärdad faktura, eller i en samlingsfaktura. Är fakturan utfärdad krediterar du den och fakturerar om den.', ...BILLING },
  invoice_rebill_nothing_changed: 'Underlaget räknades inte om: priset och mätvärdena är desamma som förut.',
  invoice_rebill_month_missing: 'Ingen öppen månad finns att lägga det nya underlaget på. Lås upp en faktureringsmånad och försök igen.',
  invoice_rebill_source_replaced: 'Underlaget är ersatt av ett nytt och kan inte faktureras. Använd det nya underlaget.',
  invoice_rebill_is_unchangeable: 'En omfakturering kan inte ändras eller tas bort.',
  invoice_group_estimate_billed_separately: 'Samlingsfakturan bereddes inte: en anläggning faktureras på uppskattad förbrukning och får en egen faktura. Bered fakturorna igen.',

  // Issuing and sending an invoice
  single_invoice_lines_source_missing: { message: 'Fakturan utfärdades inte: den saknar koppling till sin prisberäkning, så fakturaraderna kan inte skapas. Bered fakturan på nytt.', ...BILLING },
  invoice_group_legal_information_required: { message: 'Samlingsfakturan utfärdades inte: de uppgifter som lagen kräver på fakturan är inte sparade. Komplettera dem under Fakturainformation och utfärda igen.', ...INVOICE_INFORMATION },
  invoice_group_issue_forbidden: 'Du saknar behörighet att utfärda samlingsfakturor i bolaget. Be bolagets administratör om behörigheten att exportera fakturor.',
  invoice_group_credit_input_invalid: 'Samlingsfakturan krediterades inte: begäran var ofullständig. Ladda om sidan och försök igen.',
  invoice_copy_document_not_issued: 'Kopian sparades inte: fakturan eller kreditnotan är inte utfärdad ännu. Kopian sparas när den är utfärdad.',
  capway_direct_invoice_wire_unverified: PARTNER_NOT_SENT,
  capway_purchase_invoice_wire_unverified: PARTNER_NOT_SENT,
  capway_credit_deduction_wire_invalid: PARTNER_NOT_SENT,
  capway_purchase_invoice_mode_invalid: { message: 'Fakturan skickades inte: den är inte inställd för fakturaköp. Kontrollera finansieringsformen under Fakturapartner och bered fakturan på nytt.', ...BILLING_INTEGRATION },
  capway_credit_deduction_changed: DEDUCTION_CHANGED,
  capway_credit_deduction_already_settled: DEDUCTION_CHANGED,
  capway_credit_allocation_exceeds_note: DEDUCTION_CHANGED,
  credit_allocation_must_reduce_invoice: DEDUCTION_CHANGED,
  credit_deduction_has_refund: 'Fakturan skickades inte: en kreditnota som skulle dras av ska i stället betalas tillbaka till kunden. Skapa fakturan eller filen igen, så räknas avdraget om.',
  capway_purchase_credit_release_not_allowed: PURCHASE_NOT_RELEASED,
  capway_purchase_credit_release_invalid: PURCHASE_NOT_RELEASED,

  // Invoice files
  invoice_file_selection_invalid: { message: 'Ingen fil skapades: urvalet innehåller ingen faktura, samma faktura två gånger eller en faktura från en annan månad. Ladda om sidan och välj fakturorna igen.', ...BILLING },
  invoice_file_group_selection_changed: FILE_CHANGED,
  invoice_file_credit_deduction_changed: { message: 'Ingen fil skapades: kreditnotornas avdrag ändrades medan filen skapades. Skapa filen igen.', ...BILLING },
  invoice_file_rows_invalid: FILE_CHANGED,
  invoice_file_invoice_mirror_missing: { message: 'Ingen fil skapades: en faktura i urvalet saknas eller är återkallad. Ladda om sidan och bered fakturan på nytt.', ...BILLING },
  invoice_file_outcome_forbidden: 'Du saknar behörighet att lämna besked om fakturafiler i bolaget. Be bolagets administratör om behörigheten att exportera fakturor.',
  invoice_file_not_found: { message: 'Fakturafilen hittades inte i det valda bolaget. Ladda om sidan.', ...BILLING },
  invoice_file_finance_lock_busy: 'Fakturaarkivet är tillfälligt upptaget. Ingenting sparades. Försök igen om en stund.',
  invoice_file_rejected: { message: 'Filen är markerad som avvisad och kan inte användas. Skapa en ny fakturafil med fakturorna.', ...BILLING },
  invoice_file_stopped: { message: 'Filen stoppades före överlämning på grund av en begränsning av behandling (GDPR). Använd den nya filen i stället.', ...BILLING },
  invoice_file_already_delivered: 'Filen är redan markerad som skickad och fakturorna är utfärdade. Avvisade fakturaleverantören den ändå: hämta samma fil och skicka den igen, eller kreditera fakturorna.',
  invoice_file_delivery_date_invalid: 'Ange dagen då filen skickades. Den kan inte vara före dagen filen skapades eller efter i dag.',
  invoice_file_not_downloaded: 'Filen har inte hämtats än, så den kan inte vara skickad. Ladda ner filen, skicka den och bekräfta sedan.',
  invoice_file_reject_reason_required: 'Ange varför filen avvisades, med 5–500 tecken.',
  invoice_file_member_changed: { message: 'Ingen faktura utfärdades: en faktura stämmer inte längre med filens innehåll. Markera filen som avvisad om den inte är skickad och skapa en ny. Är den redan skickad: kontakta supporten innan du gör något mer.', ...BILLING },
  invoice_file_member_cancelled: { message: 'Ingen faktura utfärdades: en faktura i filen är makulerad. Be fakturaleverantören stoppa hela filen, markera den som avvisad här och skapa en ny utan den makulerade fakturan.', ...BILLING },
  invoice_file_number_missing: { message: 'Ingen faktura utfärdades: en faktura i filen saknar fakturanummer. Lägg upp bolagets fakturanummerserie, markera filen som avvisad och skapa en ny.', ...INVOICE_SERIES },
  nordfin_invoice_number_required: { message: 'Ingen fil skapades: bolaget har ingen nummerserie för fakturor i den valda miljön. Lägg upp den och skapa filen igen.', ...INVOICE_SERIES },
  invoice_group_issuer_series_missing: { message: 'Fakturan utfärdades inte: bolaget har ingen nummerserie för fakturor i den valda miljön. Lägg upp den och försök igen.', ...INVOICE_SERIES },
  invoice_series_forbidden: 'Du saknar behörighet att ändra bolagets nummerserie. Be bolagets administratör.',
  invoice_series_prefix_invalid: 'Ange en förkortning med 2–8 bokstäver, A–Z.',
  invoice_series_number_invalid: 'Ange nästa nummer som ett heltal mellan 1 och 900 000 000.',
  invoice_series_company_not_operational: 'Bolaget är inte i drift. Nummerserien kan inte ändras just nu.',
  invoice_series_environment_missing: { message: 'Välj fakturaleverantör och miljö (test eller produktion) innan nummerserien läggs upp.', ...BILLING_INTEGRATION },
  invoice_series_changed: 'Nummerserien eller miljön har ändrats sedan sidan visades. Ladda om sidan och försök igen.',
  invoice_series_other_issuer: 'Bolagets fakturor utfärdas av någon annan. Nummerserien kan inte läggas upp här. Kontakta Gridex.',
  invoice_series_prefix_taken: 'Förkortningen används redan för andra nummer i bolaget. Välj en annan.',
  invoice_series_number_lowered: 'Nästa nummer kan inte sänkas. Då skulle ett fakturanummer kunna användas två gånger.',
  invoice_series_number_used: 'Numret är för lågt: bolaget har redan fakturor med samma eller högre nummer.',
  invoice_series_not_in_effect: 'Nummerserien kunde inte börja användas. Kontrollera att bolaget är aktivt och försök igen.',
  invoice_file_prepare_forbidden: 'Du saknar behörighet att skapa fakturafiler i bolaget. Be bolagets administratör om behörigheten att exportera fakturor.',
}

function entry(code: string): DatabaseRefusal | null {
  if (!Object.hasOwn(REFUSALS, code)) return null
  const found = REFUSALS[code]
  return typeof found === 'string'
    ? { code, message: found, link: null }
    : { code, message: found.message, link: { href: found.href, label: found.label } }
}

/** The refusal behind an error from the database, or null when it is something else. */
export function databaseRefusal(error: unknown): DatabaseRefusal | null {
  if (!error || typeof error !== 'object') return null
  const { message, details, code } = error as { message?: unknown; details?: unknown; code?: unknown }
  for (const value of [message, details]) {
    if (typeof value !== 'string') continue
    const found = entry(value.trim()) ?? entry(value.trim().split(':', 1)[0].trim())
    if (found) return found
  }
  return error instanceof DatabaseRefusalError && typeof code === 'string' ? entry(code) : null
}

/** The text for a stored error text (an outbox row's last_error), or null when it is not a refusal. */
export function databaseRefusalText(value: string | null | undefined): string | null {
  return value ? databaseRefusal({ message: value })?.message ?? null : null
}

/** The page where a refusal is solved, looked up by code: a code in an address can never choose the page. */
export function databaseRefusalLink(code: string | null | undefined): DatabaseRefusal['link'] {
  return code ? entry(code)?.link ?? null : null
}

/** A refusal with its Swedish text as the message; nothing was saved by the refused command. */
export class DatabaseRefusalError extends Error {
  readonly code: string
  constructor(refusal: DatabaseRefusal, cause?: unknown) {
    super(refusal.message, { cause })
    this.name = 'DatabaseRefusalError'
    this.code = refusal.code
  }
}
