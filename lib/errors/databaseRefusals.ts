// One Swedish text per refusal the database raises (RAISE EXCEPTION with a stable code) that staff
// or a customer can trigger. The code is the message up to the first ':', or the DETAIL when the
// message is a sentence. Only these texts are shown; the database's own text never is.
// A code that already has a text where it is handled (sales channel, fullmakt, renewal prices,
// payment methods, contract templates) is not repeated here.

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

const REPUBLISH_OFFER: Entry = {
  message: 'Avtalet saknar en låst version av pris och villkor och kan därför inte signeras. Kontrollera och publicera erbjudandet igen under Avtal, och skapa sedan avtalet på nytt.', ...OFFERS,
}
const COMPANY_NOT_ACTIVE = 'Bolaget är inte aktivt, så avtal kan inte signeras. Bolaget aktiveras av plattformens administratör.'
const CHANGED_RELOAD = 'Uppgifterna ändrades medan du arbetade. Ingenting sparades. Ladda om sidan och försök igen.'
const COVERAGE_LOCKED = 'Fullmaktens omfattning är låst eftersom den är signerad. Hämta in en ny fullmakt om omfattningen ska ändras.'
const LOGIN_CONFLICT: Entry = {
  message: 'Webbkontot eller inloggningen är redan kopplad till en annan kund. Avgör vilken kund som är rätt under Kontrollera kund.', ...MATCH_REVIEWS,
}

const REFUSALS: Record<string, Entry> = {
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
  contract_permission_denied: 'Du saknar behörighet att ändra avtalet. Be bolagets administratör om behörigheten att skriva avtal.',

  // The facility values of a contract
  contract_facility_permission_denied: 'Du saknar behörighet att ändra anläggningens uppgifter. Be bolagets administratör om behörigheten att ändra kunduppgifter.',
  contract_facility_contract_not_found: 'Avtalet hittades inte i valt bolag. Kontrollera vilket bolag du har valt.',
  contract_facility_site_not_found: 'Avtalet saknar en anläggning hos kunden. Koppla anläggningen till avtalet först.',
  contract_facility_metering_point_not_found: 'Avtalets mätpunkt hittades inte på anläggningen. Kontrollera anläggningen på kundkortet.',

  // Fullmakt
  power_of_attorney_signed_evidence_immutable: 'Fullmakten är signerad och kan inte ändras. Återkalla den och hämta in en ny om uppgifterna är fel.',
  power_of_attorney_revocation_immutable: 'Fullmakten är återkallad och kan inte ändras. Hämta in en ny fullmakt.',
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
  customer_refund_amount_mismatch: 'Beloppet stämmer inte med återbetalningen. Betala ut hela beloppet och ange det som det står på kundkortet.',
  customer_refund_changed: 'Det finns redan en återbetalning för samma sak med ett annat belopp. Ladda om kundkortet och kontrollera den.',
  customer_refund_credit_already_deducted: 'Kreditnotan är redan avdragen på en faktura och kan inte också betalas ut.',
  customer_refund_credit_in_other_refund: 'Kreditnotan ingår redan i en annan återbetalning till kunden.',
  customer_refund_forbidden: 'Du saknar behörighet att besluta om återbetalningar i bolaget.',
  customer_refund_paid_on_in_future: 'Ange dagen då pengarna betalades ut. Den kan inte ligga framåt i tiden.',
  customer_refund_source_missing: 'Det som ska betalas tillbaka hittades inte för kunden. Ladda om kundkortet.',
  customer_refund_state_changed: 'Återbetalningen har redan beslutats. Ladda om kundkortet.',
  credit_deduction_has_refund: 'Kreditnotan ska betalas tillbaka till kunden och dras därför inte av på fakturan. Ladda om sidan och försök igen.',
  manual_invoice_line_no_upcoming_invoice: 'Avtalet får ingen fler faktura, så raden skulle aldrig komma med. Välj kundens nuvarande avtal.',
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
