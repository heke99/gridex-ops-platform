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
    case 'Organisationsnumret är ogiltigt. Kontrollera samtliga tio siffror.':
    case 'Postnumret är ogiltigt. Svenska postnummer ska anges med fem siffror.':
    case 'Landkoden är ogiltig. Ange två bokstäver, exempelvis SE.':
    case 'Juridikprofilen kan inte godkännas förrän bolagsuppgifterna är kompletta.':
    case 'Avtalsnumret blir längre än 35 tecken. Förkorta prefixet.':
    case 'Kontrollera avtalstext, godkännande och eventuell invändningsfrist.':
    case 'Du saknar behörighet för självfakturering hos bolaget.':
      return reason + reference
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
