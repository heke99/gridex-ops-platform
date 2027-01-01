// Vad handläggaren behöver göra när ett registrerat underlag för Z03 eller Z08H inte räcker.
// Koderna kommer från databasen. Filen läser ingenting och kan användas i klienten.
const TEXT: Record<string, string> = {
  registered_brp_conflict: 'Flera uppgifter om balansansvar gäller samma område och datum. Kontrollera giltighetstider och undantag. Meddelandet är stoppat.',
  contract_check_signature: 'Signaturen kunde inte styrkas. Kontrollera det signerade avtalet och avtalsversionen.',
  contract_check_name: 'Kundnamnet saknas eller avviker. Kontrollera namnet mot det signerade avtalet.',
  contract_check_identity: 'Kundens identitet stämmer inte med avtalet eller kan inte styrkas. Kontrollera kundens identitetsuppgift.',
  contract_check_point: 'Anläggningen kunde inte verifieras. Kontrollera anläggnings-id och mätpunkt mot avtalet.',
  contract_check_network: 'Nätägaren kunde inte verifieras. Kontrollera nätområde och nätägarens Ediel-id.',
  contract_check_poa: 'Fullmakten saknas eller gäller inte för bytet. Kontrollera kund, anläggning, uppdrag och giltighetstid.',
  contract_check_date: 'Kontrollera att det begärda startdatumet stämmer med avtalet och sändfristen.',
  contract_check_address: 'Adressen saknas eller stämmer inte. Kontrollera kundens uppgifter mot avtalet.',
  contract_check_method: 'Avtalad mätmetod kan inte styrkas. Kontrollera vilken mätmetod kunden har avtalat.',
  contract_check_evidence: 'Underlaget kan inte styrkas. Kontrollera rätt avtalsversion och dess original.',
  contract_check_permission: 'Du saknar behörighet för kontrollen. Kontakta bolagets administratör.',
  contract_check_scope: 'Kontrollera att bolaget, kunden, anläggningen och avtalet hör ihop.',
  contract_check_review: 'Kontrollen av avtalet kunde inte slutföras. Inget har skickats. Kontrollera att avtalet är signerat och fortfarande gäller, att nätägaren är godkänd och att du har behörighet för avtalskontroll. Försök sedan igen.',
  contract_check_dispute: 'Avtalets giltighet är tvistig. Ingen anmälan får skickas medan tvisten pågår.',
  first_z03_owner_consent_required: 'Ägaren måste godkänna bolagets första anmälan före kundstart. Öppna bolagets sida för driftstart.',
  registered_brp_missing: 'Bolaget saknar balansansvarig. Välj bolagets balansansvarig i bolagets inställningar. Inget avtal eller dokument behövs. Är en redan vald: kontrollera att den finns som aktiv balansansvarig i aktörsregistret.',
  registered_brp_not_approved: 'Balansansvarig är registrerad men inte godkänd. Kontrollera uppgiften och godkänn den.',
  registered_brp_revoked: 'Valet av balansansvarig gäller inte längre. Välj rätt balansansvarig i bolagets inställningar.',
  registered_brp_outside_period: 'Balansansvarig gäller inte det datum meddelandet avser. Ändra startdatum eller slutdatum i bolagets inställningar.',
  registered_brp_wrong_grid_area: 'Bolagets uppgift gäller bara ett annat nätområde. Kontrollera bolagets balansansvarig för hela Sverige eller lägg till rätt undantag.',
  registered_brp_wrong_direction: 'Den godkända uppgiften gäller den andra riktningen. Kontrollera om avtalet omfattar förbrukning, produktion eller båda.',
  registered_brp_wrong_grid_owner: 'Balansansvarig är registrerad för en annan nätägare än anläggningens. Kontrollera nätägaren och registrera om uppgiften.',
  registered_brp_market_registry_changed: 'Kontrollera nätägarens och den balansansvarigas aktuella Ediel-id och roller. Meddelandet är stoppat.',
  registered_brp_point_direction_unknown: 'Anläggningens riktning är oklar eller skiljer sig från avtalets. Rätta förbrukning eller produktion på anläggningen.',
  registered_brp_signed_contract_scope: 'Kundens signerade och arkiverade avtal gäller inte vald kund, anläggning och mätpunkt.',
  registered_brp_differs_from_supply: 'Godkänd balansansvarig är en annan än den leveransen anmäldes med. Utred skillnaden innan hävningen skickas.',
  registered_rescission_original_unavailable: 'Originalet är ändrat, borttaget eller återkallat. Arkivera det på nytt.',
  registered_rescission_termination_missing: 'Avtalet saknar registrerad uppsägning med angiven omständighet. Lägg till händelsen "Leverantören sade upp uttagsavtalet" på kundens avtal och fyll i omständigheten.',
  registered_rescission_termination_other_supply: 'Den registrerade hävningen gäller en annan kund, anläggning eller riktning.',
  registered_rescission_end_day_missing: 'Den registrerade uppsägningen saknar sista leveransdag. Rätta den registrerade uppsägningen på avtalet och fyll i den.',
  registered_rescission_clause_attestation_required: 'Originalet är en PDF. Öppna det, kontrollera att utdraget står där och intyga på vilken sida.',
  registered_rescission_clause_page_outside_original: 'Sidnumret är högre än antalet sidor i originalet. Öppna originalet och ange rätt sida.',
  actual_original_legal_source_clause_required: 'Utdraget finns inte ordagrant i originalet. Ange var det rättsliga stödet finns och kopiera texten exakt som den står.',
  registered_rescission_termination_other_end: 'Hävningstiden stämmer inte med den registrerade hävningen. Den ska vara klockan 00.00 dygnet efter sista leveransdagen.',
  registered_rescission_separate_reviewer: 'Den som registrerade hävningen får inte godkänna underlaget. En annan behörig person måste granska.',
  registered_rescission_separate_review: 'En annan behörig person måste granska originalet och den registrerade hävningen.',
  registered_rescission_consumption_only: 'Hävning med Z08H gäller bara uttag. Kontrollera anläggningens och avtalets riktning.',
  registered_rescission_kind_missing: 'Uppsägningen saknar uppgift om den är en hävning och om frånkoppling har begärts. Rätta den registrerade uppsägningen på avtalet.',
  registered_rescission_other_termination: 'Uppsägningen är registrerad som en annan uppsägning än hävning. Då används inte Z08H. Anmäl den skriftligt till nätföretaget på sidan Lagkrav.',
  registered_rescission_assigned_supply: 'Kunden har en anvisad leverans. Ett anvisat avtal får inte hävas.',
  registered_rescission_disconnection_under_six_months: 'Det har gått mindre än sex månader sedan anläggningen kopplades från. Avtalet får inte hävas än.',
  registered_rescission_disconnection_day_missing: 'Frånkoppling är begärd men den bekräftade frånkopplingsdagen saknas. Rätta den registrerade uppsägningen på avtalet och fyll i dagen och källan.',
  z08h_other_original_exists: 'Avtalet har en annan Z08H som är godkänd, köad, sänd eller kan ha gått ut och som nätföretaget inte har avvisat, eller som har ersatt den här. Z08H går inte att ta tillbaka, så den här kan inte godkännas eller sändas.',
  z08h_late_send_requires_reason: 'Avtalet hävdes en tidigare dag. Från den 1 januari 2027 ska Z08H sändas samma dag. Den sänds inte automatiskt. En behörig person kan sända den för sent och skriva varför.',
  national_z08h_effective_calendar_day_cutoff_passed: 'Hävningsdagen har passerat. Z08H kan inte sändas för en dag som har varit.',
  z08h_rescission_day_passed: 'Hävningsdagen har passerat. Z08H kan inte sändas för en dag som har varit.',
  current_signed_brp_agreement: 'Kundens avtal är inte signerat eller gäller inte längre.',
  current_signed_new_customer_agreement: 'Kundens avtal är inte signerat eller gäller inte längre.',
  unique_authentic_new_agreement_requested_method_declaration: 'Begärd mätmetod enligt kundens avtal är inte registrerad och godkänd.',
  current_unpurged_signed_method_declaration: 'Den godkända mätmetoden gäller inte längre. Kontrollera avtalet, nätägaren och balansansvarig och registrera uppgiften på nytt.',
  contract_billing_address_incomplete: 'Avtalet saknar en fullständig faktureringsadress. Välj fakturaadress under "Fakturamottagare i anmälan" på ärendets sida och gör anmälan på nytt.',
  contract_billing_address_too_long: 'Avtalets faktureringsadress är för lång för anmälan. Gata och ort får ha högst 35 tecken var. Välj fakturaadress under "Fakturamottagare i anmälan" på ärendets sida.',
  contract_invoicee_identity_missing: 'Avtalet har en annan fakturamottagare än kunden, och mottagarens eget id saknas. Fyll i mottagarens namn, id och adress under "Fakturamottagare i anmälan" på ärendets sida.',
  invoicee_id_is_customers: 'Fakturamottagaren är en annan än kunden, men id:t är kundens eget. Fyll i mottagarens eget id under "Fakturamottagare i anmälan" på ärendets sida.',
  invoicee_name_too_long: 'Fakturamottagarens namn är för långt för anmälan. En person får ha högst 35 tecken och ett företag högst 70.',
  invoicee_not_sendable: 'Fakturamottagarens namn eller adress har tecken som inte går att skicka i anmälan. Fyll i uppgifterna under "Fakturamottagare i anmälan" på ärendets sida.',
  contract_number_not_sendable: 'Avtalsnumret saknas eller går inte att skicka i anmälan. Det får ha högst 35 tecken: bokstäver, siffror, mellanslag, punkt, bindestreck, understreck och snedstreck. Bokstäver som Ł går inte att skicka.',
  switch_z03_h_original: 'Anmälan kunde inte ersättas. Kontrollera att originalet är osänt och gäller samma bolag, mätpunkt och avtal. Kontrollera också att överenskommelsen med nätföretaget fortfarande gäller.',
  switch_z03_replaced: 'Ärendets anmälan har just ersatts av ett annat försök. Inget mer har skapats. Läs in sidan på nytt.',
  switch_z03_other_environment: 'Ärendet har redan en anmälan i den andra miljön. Den är orörd, och ingen ny har skapats.',
  switch_z03_in_transport: 'Ärendets anmälan är redan skickad eller håller på att skickas. Ingen ny har skapats.',
  switch_z03_open_request: 'Ärendet har redan ett annat öppet utskick. Det är orört, och inget nytt har skapats.',
  switch_z03_route_blocked: 'Sändningsvägen till nätägaren går inte att använda. Rätta vägen och gör anmälan på nytt.',
  switch_z03_busy: 'Ärendets anmälan behandlas just nu. Vänta en stund och försök igen.',
  registered_masterdata_revoked: 'Kunduppgifterna ur avtalet är återkallade. Registrera rätt uppgifter på nytt och kontrollera dem mot det signerade avtalet.',
  same_authentic_signed_masterdata_customer_contract: 'De godkända kunduppgifterna gäller ett avtal som har ändrats eller upphört. Registrera kundens uppgifter ur det avtal som gäller och kontrollera dem mot det signerade avtalet.',
  current_unpurged_signed_masterdata_originals: 'De godkända kunduppgifterna gäller inte nu. Kontrollera avtalet, nätägaren, balansansvarig och behörigheten innan du försöker igen.',
  registered_address_parts_invalid: 'Kontrollera kundens adress. Ange namn efter c/o och förbered sedan frågan eller anmälan på nytt.',
  registered_address_parts_ambiguous: 'Dela upp kundens adress i gata, box och c/o. Rätta dubbla uppgifter och förbered sedan frågan eller anmälan på nytt.',
  unique_owned_registered_customer_address: 'Kunden har flera registrerade adresser som gäller samtidigt. Avsluta den som är fel.',
  source_qualified_customer_identity_registered_address_at_requested_time: 'Kundens namn, person- eller organisationsnummer eller adress är inte styrkt för datumet. Registrera kundens uppgifter ur avtalet och kontrollera dem mot det signerade avtalet.',
}

/** Svensk text för kända koder, en gång var. Tom när ingen kod är känd. */
export function registeredBasisText(missing: readonly string[]): string {
  return [...new Set(missing.flatMap(code => Object.hasOwn(TEXT, code) ? [TEXT[code]] : []))].join(' ')
}

/** Felkoden först, så att den går att söka på, och därefter vad som behöver göras. */
export function heldBasisMessage(prefix: string, missing: readonly string[]): string {
  const text = registeredBasisText(missing)
  return `${prefix}:${missing.join(',')}${text ? ` ${text}` : ''}`
}

/** Bara det handläggaren behöver göra, ur ett meddelande som heldBasisMessage har skrivit. Tom för andra fel. */
export function heldBasisText(message: string): string {
  if (['customer_masterdata_prepared_source_changed', 'customer_masterdata_current_source_changed'].includes(message)) {
    return 'Kunduppgifterna har ändrats. Kontrollera adressen och förbered den osända frågan eller anmälan på nytt.'
  }
  return registeredBasisText(/(?:^|\s)[a-z0-9_]+_held:([a-z0-9_,]+)/.exec(message)?.[1].split(',') ?? [])
}
