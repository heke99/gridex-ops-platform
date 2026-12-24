// Vad handläggaren behöver göra när ett registrerat underlag för Z03 eller Z08H inte räcker.
// Koderna kommer från databasen. Filen läser ingenting och kan användas i klienten.
const TEXT: Record<string, string> = {
  registered_brp_missing: 'Bolaget har ingen godkänd balansansvarig. Registrera balansansvarig för nätområdet och låt en annan person godkänna.',
  registered_brp_not_approved: 'Balansansvarig är registrerad men inte godkänd. En annan behörig person måste godkänna uppgiften.',
  registered_brp_revoked: 'Balansansvarig för datumet är återkallad. Registrera rätt balansansvarig på nytt och låt en annan person godkänna.',
  registered_brp_outside_period: 'Den godkända balansansvariga gäller inte det datum meddelandet avser. Registrera rätt giltighetstid.',
  registered_brp_wrong_grid_area: 'Den godkända balansansvariga gäller ett annat nätområde. Registrera balansansvarig för anläggningens nätområde.',
  registered_brp_wrong_direction: 'Den godkända balansansvariga gäller den andra riktningen. Förbrukning och produktion registreras var för sig.',
  registered_brp_wrong_grid_owner: 'Balansansvarig är registrerad för en annan nätägare än anläggningens. Kontrollera nätägaren och registrera om uppgiften.',
  registered_brp_market_registry_changed: 'Nätägaren eller den balansansvariga har ändrats i aktörsregistret sedan godkännandet. Registrera uppgiften på nytt.',
  registered_brp_point_direction_unknown: 'Anläggningens riktning är oklar eller skiljer sig från avtalets. Rätta förbrukning eller produktion på anläggningen.',
  registered_brp_signed_contract_scope: 'Kundens signerade och arkiverade avtal gäller inte vald kund, anläggning och mätpunkt.',
  registered_brp_differs_from_supply: 'Godkänd balansansvarig är en annan än den leveransen anmäldes med. Utred skillnaden innan hävningen skickas.',
  registered_rescission_original_unavailable: 'Originalet är ändrat, borttaget eller återkallat. Arkivera det på nytt.',
  registered_rescission_termination_missing: 'Avtalet saknar registrerad uppsägning med angiven omständighet. Lägg till händelsen "Leverantören sade upp uttagsavtalet" på kundens avtal och fyll i omständigheten.',
  registered_rescission_termination_other_supply: 'Den registrerade hävningen gäller en annan kund, anläggning eller riktning.',
  registered_rescission_end_day_missing: 'Den registrerade uppsägningen saknar sista leveransdag. Rätta den registrerade uppsägningen på avtalet och fyll i den.',
  registered_rescission_clause_attestation_required: 'Utdraget går inte att läsa maskinellt i PDF-filen. Öppna originalet, kontrollera utdraget och intyga på vilken sida det står.',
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
