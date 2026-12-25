// Svenska råd för läsning av drift- och bolagsuppgifter.
export function documentReviewAdvice(status: unknown, reason: unknown) {
  if (status === 'completed') return 'Klart. Jämför uppgifterna med originalet.'
  if (status === 'skipped') {
    if (reason === 'no_visuals') return 'Inga bilder kunde läsas. Kontrollera mejlet och bilagorna.'
    return 'Automatisk läsning är inte aktiverad eller inställd. Granska originalet själv.'
  }
  if (status === 'failed') {
    if (reason === 'input_too_large') return 'Bilagan är för stor. Granska den manuellt.'
    if (reason === 'incomplete_document' || reason === 'uncertain_document') return 'Tolkningen är osäker. Kontrollera alla sidor i originalet.'
    if (reason === 'authentication') return 'Åtkomsten kunde inte verifieras. Kontakta systemansvarig och granska bilagan manuellt.'
    return 'Dokumentet kunde inte läsas automatiskt. Granska bilagan manuellt.'
  }
  return 'Resultatet är oklart. Kontrollera originalet.'
}

export function companyActionAdvice(error?: string) {
  // Bolagsprofilens referens gör att supporten kan hitta en misslyckad åtgärd.
  const reference = error?.match(/ Referens: [A-F0-9]{12}[.]$/)?.[0] ?? ''
  const reason = reference ? error?.slice(0, -reference.length) : error
  switch (reason) {
    case 'Verifierad personalidentitet krävs.':
    case 'Du saknar behörighet för personaladministration.':
    case 'Du kan bara hantera användare i ett aktivt eget elhandelsbolag.':
    case 'Rollen kan inte tilldelas personal i bolaget.':
    case 'Du kan inte ge fler rättigheter än du själv har.':
    case 'Personal hittades inte.':
    case 'Personaländringen nekades av bolagets behörighets- eller administratörsregler.':
    case 'Ange en giltig e-postadress.':
    case 'Systemkontot för gallring kan inte ändras, stängas av eller tas bort.':
    case 'Du kan inte stänga av dig själv.':
    case 'Du kan inte ändra din egen roll.':
    case 'Personaländringen saknar ett verifierat resultat.':
    case 'Bolagsuppgifterna kunde inte sparas eftersom databasen inte är synkroniserad med den här versionen.':
    case 'Kundnummerprefix måste vara 2–12 tecken och bara innehålla A–Z eller 0–9.':
    case 'Kundnummerprefix kan inte ändras efter att bolaget har fått kunder.':
    case 'Bolagsnamn krävs.':
    case 'Ogiltig bolagsstatus.':
    case 'Inloggning krävs.':
    case 'Okänd e-postmall.':
    case 'Avsändarnamn krävs.':
    case 'Avsändarmail har ogiltigt format.':
    case 'Kontaktmail har ogiltigt format.':
    case 'Domänen har ogiltigt format.':
    case 'Avsändarmail måste ligga på samma domän som domänverifieringen.':
    case 'Ange en giltig mottagaradress.':
    case 'Okänd juridisk modul.':
    case 'Version krävs.':
    case 'Rubrik krävs.':
    case 'Text krävs.':
    case 'Ogiltigt juridiskt läge.':
    case 'Version saknas.':
    case 'Versionen hittades inte.':
    case 'Publicerade juridikversioner är låsta och får inte arkiveras genom att ändras. Skapa en ny version i stället.':
    case 'Organisationsnumret är ogiltigt. Kontrollera samtliga tio siffror.':
    case 'Postnumret är ogiltigt. Svenska postnummer ska anges med fem siffror.':
    case 'Landkoden är ogiltig. Ange två bokstäver, exempelvis SE.':
    case 'Juridikprofilen kan inte godkännas förrän bolagsuppgifterna är kompletta.':
    case 'Avtalsnumret blir längre än 35 tecken. Förkorta prefixet.':
    case 'Kontrollera avtalstext, godkännande och eventuell invändningsfrist.':
    case 'Du saknar behörighet för självfakturering hos bolaget.':
      return reason + reference
    case 'Reply-to har ogiltigt format.': return 'Svarsadressen har ogiltigt format. Ange en giltig e-postadress.'
    case 'Subaddress får bara innehålla A-Z, 0-9, _ eller - och vara max 35 tecken.':
      return 'Underadressen får bara innehålla A–Z, 0–9, understreck eller bindestreck och vara högst 35 tecken.'
    case 'Bolag saknas.':
    case 'Bolaget hittades inte.': return 'Bolaget hittades inte. Kontrollera valt bolag.' + reference
    case 'Ogiltig Ediel-miljö.': return 'Välj en giltig Ediel-miljö.'
    case 'Ogiltig aktörsroll.':
    case 'Aktörsroll måste väljas explicit.': return 'Välj en giltig aktörsroll.'
    case 'Ediel ID används redan av ett annat bolag i samma miljö och roll.': return 'Kontrollera Ediel-id. Ett annat bolag använder det redan i samma miljö och roll.'
    case 'Datum måste anges som YYYY-MM-DD.': return 'Ange datum som ÅÅÅÅ-MM-DD.'
    case 'BRP-namn krävs.': return 'Ange namnet på den balansansvariga parten.'
    case 'Användaren kunde inte bjudas in.': return 'Inbjudan kunde inte bekräftas. Kontrollera adressen och bolagets status.'
    case 'Bolagsrollen kunde inte uppdateras.': return 'Rollen kunde inte uppdateras. Kontrollera användarens bolagskoppling.'
    case 'Användaren kunde inte återaktiveras.':
    case 'Användaren kunde inte stängas av.': return 'Ändringen kunde inte bekräftas. Läs in användarlistan på nytt och kontrollera åtkomsten.'
    case '42501': return 'Åtgärden nekades. Kontrollera din behörighet för bolaget.'
    default: return 'Åtgärden kunde inte bekräftas. Läs in sidan på nytt och kontrollera bolagets uppgifter innan du försöker igen.' + reference
  }
}

export function companyBlockerAdvice(code: unknown) {
  switch (code) {
    case 'price_areas_missing':
    case 'price_area_invalid': return 'Kontrollera avtalets elområden.'
    case 'price_plan_not_active': return 'Välj en aktiv prisplan.'
    case 'price_book_not_locked':
    case 'price_plan_version_not_locked':
    case 'price_version_missing': return 'Kontrollera prislistan och att prisversionen är låst.'
    case 'tenant_legal_profile_missing':
    case 'tenant_legal_profile_incomplete':
    case 'tenant_legal_profile_review_required': return 'Kontrollera och godkänn bolagets juridiska uppgifter.'
    case 'contract_version_not_approved': return 'Granska och godkänn avtalsversionen.'
    case 'legal_bundle_not_locked':
    case 'terms_version_missing': return 'Kontrollera att rätt avtalsvillkor har publicerats och låsts.'
    case 'website_contracts_read_scope_missing':
    case 'website_applications_write_scope_missing': return 'Kontrollera API-klientens behörigheter för avtal och ansökningar.'
    case 'invalid_validity_period': return 'Kontrollera avtalets start- och slutdatum.'
    default: return 'Ett krav är inte uppfyllt. Öppna avtalet och kontrollera uppgifterna före nästa steg.'
  }
}

export function mailSetupAdvice(code: unknown) {
  switch (code) {
    case 'mail_sender_not_verified_or_fallback_disabled': return 'Verifiera bolagets avsändaradress.'
    case 'platform_fallback_sender_required':
    case 'Platformens fallback-avsändare saknas i miljövariabler': return 'Kontrollera plattformens reservavsändare.'
    case 'mail_template_missing': return 'Aktivera en mejlmall.'
    case 'mail_event_rules_missing': return 'Aktivera en regel för när mejl ska skickas.'
    case 'RESEND_API_KEY saknas i miljövariabler': return 'Be systemansvarig kontrollera anslutningen till mejltjänsten.'
    default: return 'Kontrollera avsändaren, mallen och regeln för utskick.'
  }
}

// Arbetskön har både avgränsade tjänstebesked och fria tekniska detaljer.
// Bara kända orsaker får komplettera den synliga åtgärden.
function queueCause(value: string) {
  switch (value) {
    case 'Fullmaktsunderlaget har ersatts. Det gamla utskicket skickas inte.':
    case 'Svar från annan nätägare än den begäran skickades till.':
    case 'Anläggnings-ID/mätpunkts-ID saknas. Manuell nätägarbegäran används i stället för Z01.':
    case 'Kundautomation misslyckades.': return value
    case 'Z02 saknar komplett canonical bevis för korrelation, payload, requestsnapshot eller atomisk apply. Ingen app-layer masterdataändring körs.': return 'Z02 saknar fullständigt underlag. Jämför svaret med ursprungsbegäran innan kunduppgifterna ändras.'
    case 'Anläggning saknas på kundoperationen.': return 'Kundärendet saknar anläggning.'
    case 'Kundens anläggningssnapshot är inte längre giltig.': return 'De sparade anläggningsuppgifterna gäller inte längre.'
    case 'Notifieringsjobbet saknar event_type eller source_event_id.': return 'Aviseringen saknar uppgift om vilken händelse som startade den.'
    case 'Fortsättningsjobbet saknar application_id.': return 'Kopplingen till ansökan saknas.'
    case 'customer_operation_job_status_not_persisted': return 'Det gick inte att spara åtgärdens status.'
    case 'grid_owner_verification_required': return 'Verifiera nätägaren innan begäran skickas.'
    case 'request_changed_before_queue': return 'Begäran ändrades innan den kunde köas.'
    default: return null
  }
}

export function queueAdvice(detail: string | null | undefined, advice: string) {
  const cause = detail && queueCause(detail)
  return cause && cause !== advice ? cause + ' ' + advice : advice
}
