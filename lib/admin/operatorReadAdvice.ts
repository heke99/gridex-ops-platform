import { CONTRACT_LIFECYCLE_REASON_MESSAGES } from '@/lib/contracts/lifecycleErrors'
import { canonicalLegalModuleLabel, isCanonicalLegalModule } from '@/lib/legal/canonicalModules'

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

// Åtgärderna återkommer via adressfältet. Godta bara kända fält och hela listor.
const contractAdvice: Readonly<Record<string, string>> = {
  HAS_BINDING_PRICE_SNAPSHOTS: 'Avtalet har bindande kundpriser och kan därför endast arkiveras.',
  HAS_SHARED_CANONICAL_VERSION: 'Avtalsversionen används på flera ställen och kan inte raderas automatiskt.',
  INCOMPLETE_CANONICAL_MAPPING: 'Äldre avtalsuppgifter är ofullständiga. Be systemansvarig återställa kopplingarna.',
  PUBLICATION_GRAPH_INCONSISTENT: 'Publiceringsuppgifterna stämmer inte överens. Kontrollera kopplingarna eller arkivera avtalet.',
  PUBLICATION_COMPANY_MISMATCH: 'Publiceringen gäller fel bolag. Kontrollera kopplingen manuellt.',
  PUBLICATION_CHANNEL_MISMATCH: 'Kontrollera att publiceringen avser rätt försäljningskanal.',
  permanent_delete_requires_draft: 'Bara oanvända utkast och färdigställda versioner kan raderas permanent.',
  contract_channel_not_found: 'Försäljningskanalen saknas. Be systemansvarig återställa kopplingen till avtalet.',
  active_publication_version_not_found: 'Kanalen är aktiv men saknar en aktiv publiceringsversion. Kontrollera versionskopplingen.',
  contract_version_not_locked: 'Avtalsversionen måste godkännas och låsas.',
  lifecycle_status_not_publishable: 'Avtalet kan inte publiceras med sin nuvarande status.',
  lifecycle_status_not_channel_activatable: 'Avtalet kan inte aktiveras för en försäljningskanal med sin nuvarande status.',
  lifecycle_status_not_closeable: 'Bara utkast, färdigställda, publicerade eller pausade avtal kan stängas.',
  invalid_contract_transition: 'Bytet av status är inte tillåtet med avtalets nuvarande status.',
  canonical_product_missing: 'Avtalsprodukten saknas.',
  canonical_product_version_missing: 'En låst avtalsversion saknas.',
  canonical_product_version_mismatch: 'Avtalsversionen tillhör inte den valda produkten.',
  tenant_assignment_missing: 'Avtalsversionen saknar aktiv koppling till bolaget.',
  price_book_missing: 'Prislistan eller de sparade prisuppgifterna saknas.',
  resolution_missing: 'Det sparade priset saknar uppgift om tidsupplösning.',
  energy_direction_invalid: 'Ange om avtalet gäller förbrukning eller produktion.',
  production_direction_mismatch: 'Produktionsersättning har valts för ett avtal som inte gäller produktion.',
  production_configuration_missing: 'Avtalet gäller produktion men produktionsinställningar saknas.',
  contract_pricing_identity_changed_during_publish: 'Prisuppgifterna ändrades under publiceringen. Skapa en ny version.',
  tenant_go_live_not_ready: 'Kontrollera bolagets meddelandevägar och avsändaridentitet inför driftstart.',
  tenant_legal_profile_not_ready: 'Bolagets juridiska profil behöver kompletteras och granskas.',
}
const contractMessages = new Map(Object.entries(CONTRACT_LIFECYCLE_REASON_MESSAGES)
  .map(([code, message]) => [message, contractAdvice[code] ?? message] as const))

const priceFields = new Set(['typ av pris', 'namn', 'fast pris', 'påslag eller avdrag', 'månadsavgift',
  'månadsavgift för del av månad', 'vad som gäller vid negativt pris', 'vem på ekonomi som godkänt negativt pris',
  'okänt fält', 'alla fält'])
const productionFlows = new Set(['beräkning av ersättning', 'självfaktura', 'utbetalning'])
const productionGaps = new Set([
  'Mottagningsvillkor för kundens elproduktion saknas', 'Prismodell för mottagen elproduktion saknas',
  'Balansansvarig för produktion är inte fastställd', 'Godkänd avtalsmall för elproduktion saknas',
  'Villkor för produktionsavtal saknas', 'Prismodell för produktionsavtal saknas', 'Villkor för självfakturering saknas',
])

function productionAdvice(reason: string) {
  if (!reason.endsWith('.')) return null
  const offer = 'Produktionsavtal kan inte slås på. '
  if (reason.startsWith(offer)) {
    const gaps = reason.slice(offer.length, -1).split('. ')
    return gaps.every(gap => productionGaps.has(gap) ||
      /^Balansansvarig för produktion är inte fastställd i nätområde [A-Z0-9]{3}$/.test(gap)) ? reason : null
  }
  for (const [prefix, allowed] of [
    ['Prismodellen är inte sparad. Fyll i: ', priceFields],
    ['Produktionsavtal kan inte stängas av. Löpande avtal skulle sakna fungerande flöde för ', productionFlows],
    ['En avstängning kan inte planeras till en senare dag, varken med startdatum eller slutdatum, eftersom löpande avtal då kan sakna fungerande flöde för ', productionFlows],
  ] as const) {
    if (reason.startsWith(prefix) && reason.slice(prefix.length, -1).split(', ').every(field => allowed.has(field))) return reason
  }
  return null
}

export function companyActionAdvice(error?: string) {
  // Bolagsprofilens referens gör att supporten kan hitta en misslyckad åtgärd.
  const reference = error?.match(/ Referens: [A-F0-9]{12}[.]$/)?.[0] ?? ''
  const reason = reference ? error?.slice(0, -reference.length) : error
  const templates = 'Gridex standardjuridik saknar publicerade mastermallar: '
  if (reason?.startsWith(templates)) {
    const modules = reason.slice(templates.length).split(', ')
    if (modules.every(isCanonicalLegalModule)) {
      return 'Följande standardmallar behöver publiceras: ' + modules.map(canonicalLegalModuleLabel).join(', ') + '.' + reference
    }
  }
  if (reason) {
    const advice = contractMessages.get(reason) ?? productionAdvice(reason)
    if (advice) return advice + reference
  }
  if (reason?.startsWith('Leveransen är osäker efter lyckad provider-sändning: ')) {
    return 'Leverantören tog emot mejlet. Kontrollera leveransen i utkorgen innan du gör något mer.'
  }
  switch (reason) {
    case 'Ediel ID måste vara 3-35 tecken och bara innehålla A-Z eller 0-9.':
    case 'Den balansansvarigas Ediel-id måste vara 3-35 tecken och bara innehålla A-Z eller 0-9.':
    case 'Aktörsprofilen kunde inte sparas.':
    case 'Balansansvarig kunde inte sparas.':
    case 'Primär kontakt: e-post måste vara en giltig e-postadress.':
    case 'Kundservice: e-post måste vara en giltig e-postadress.':
    case 'Klagomål: e-post måste vara en giltig e-postadress.':
    case 'Dataskydd: e-post måste vara en giltig e-postadress.':
    case 'Fakturering: e-post måste vara en giltig e-postadress.':
    case 'Webbplats måste vara en giltig webbadress.':
    case 'Ange en giltig domän innan verifiering startas.':
    case 'Avsändarmail måste ligga på samma domän som ska verifieras.':
    case 'E-postinställningar saknas. Spara avsändare först.':
    case 'Domänverifiering kunde inte startas.':
    case 'Domänen kunde inte verifieras ännu. Kontrollera att DNS-posterna är korrekt inlagda.':
    case 'E-postinställningarna kunde inte sparas.':
    case 'E-postavsändaren är avstängd för bolaget. Aktivera avsändaren på bolagskortet innan utskick.':
    case 'Utskicket kunde inte skickas.':
    case 'Utskicket kunde inte skickas. Kontrollera e-postinställningarna och försök igen.':
    case 'Avsändare saknas för e-postutskicket.':
    case 'Mottagare saknas för e-postutskicket.':
    case 'Ämnesrad saknas för e-postutskicket.':
    case 'Mallinnehåll saknas för e-postutskicket.':
    case 'E-postutskicket hittades inte.':
    case 'Utskicket är avstängt eller annullerat.':
    case 'Utskicket behandlas redan.':
    case 'Leveransen är osäker efter ett avbrott och får inte skickas om automatiskt. Granska transportlogg och markera omsändning manuellt.':
    case 'Leverantören gav inget giltigt mottagningskvitto.':
    case 'Okänd automatisk utskicksregel.':
    case 'Okänd utskicksregel.':
    case 'Regeln kunde inte sparas.':
    case 'Mailmallen kunde inte sparas.':
    case 'Standardmallen kunde inte återskapas.':
    case 'Standardmallar kunde inte skapas.':
    case 'Juridisk modul kunde inte sparas.':
    case 'Versionen kunde inte publiceras.':
    case 'Versionen kunde inte arkiveras.':
    case 'Standardjuridiken kunde inte valideras.':
    case 'Bolagsuppgifterna kunde inte behandlas på grund av ett internt fel.':
    case 'Avtalet kunde inte behandlas eftersom databasen inte är synkroniserad med den här versionen.':
    case 'Du saknar behörighet att genomföra den här avtalsåtgärden.':
    case 'Bolagets juridiska uppgifter behöver kompletteras innan avtalet kan publiceras.':
    case 'Bolagets juridikprofil har ändrats och behöver godkännas innan avtalet kan publiceras.':
    case 'Avtalet saknar en komplett och låst prisversion.':
    case 'Avtalets juridikpaket är ofullständigt eller innehåller olösta variabler.':
    case 'Avtalet kunde inte behandlas på grund av ett internt fel.':
    case 'Åtgärden skulle skapa en dubblerad avtals- eller publiceringsrad.':
    case 'Ogiltigt raderingsläge.':
    case 'Välj vilka som berörs av de nya villkoren.':
    case 'Ange när kunderna fick besked. Dagen får inte ligga i framtiden.':
    case 'Ta bort beskedsdagen om inga pågående tillsvidareavtal ändras.':
    case 'Välj ett senare startdatum. Det krävs två veckor från beskedet, eller två månader om konsumenter berörs.':
    case 'Du saknar behörighet att ändra bolagets produktionsavtal.':
    case 'Uppgifterna är ofullständiga eller felaktiga. Kontrollera datum, skäl och text.':
    case 'Ange villkor för ursprungsgarantier när de ingår.':
    case 'Du ändrade momsen på bolagets avgift. Fyll i vem som bekräftat den nya procentsatsen och datum.':
    case 'Varje steg i ombudets uppdrag ska antingen ingå eller ha en namngiven ansvarig.':
    case 'Antalen har ändrats sedan sidan visades. Ingenting är ändrat. Läs in sidan igen och bekräfta de nya antalen.':
    case 'Produktionsavtal kan inte stängas av. Löpande avtal skulle sakna fungerande flöde.':
    case 'Produktionsavtal kan inte slås på.':
    case 'Ändringen kunde inte sparas. Försök igen.':
    case 'Åtgärden kunde inte genomföras. Kontrollera kundens avtal, bolagets uppdrag och aktuellt underlag.':
    case 'Personaländringen kunde inte genomföras.':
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
    case 'Fallback-avsändare saknas. Sätt PLATFORM_FALLBACK_FROM_EMAIL eller verifiera bolagets egen domän innan utskick.':
      return 'Reservavsändare saknas. Be systemansvarig lägga till en reservavsändare eller verifiera bolagets egen domän innan utskick.'
    case 'Fallback-avsändare är avstängd för bolaget. Verifiera domänen innan utskick.':
      return 'Reservavsändaren är avstängd för bolaget. Verifiera domänen innan utskick.'
    case 'Avtalet är inte publiceringsklart. Komplettera juridik, pris eller bolagsuppgifter enligt readiness-statusen.':
      return 'Avtalet kan inte publiceras. Kontrollera vad som saknas under juridik, pris och bolagsuppgifter.' + reference
    case 'Det canonical avtalet hittades inte för bolaget.':
    case 'Avtalet eller dess canonical publiceringsrad hittades inte.':
      return 'Kontrollera att avtalet och publiceringen finns för det valda bolaget.' + reference
    case 'Avtalet kunde inte raderas eftersom annan avtals- eller publiceringshistorik fortfarande refererar till det. Reparera grafen eller arkivera avtalet.':
      return 'Avtalet har kopplingar till tidigare avtal eller publiceringar. Kontrollera kopplingarna eller arkivera avtalet.' + reference
    case 'Avtalet är låst i sitt nuvarande lifecycle-läge. Välj rätt åtgärd för avpublicering, arkivering eller ny version.':
      return 'Avtalet är låst. Välj avpublicering, arkivering eller en ny version.' + reference
    case 'Avtalsgrafen bryter mot en integritetsregel och måste repareras innan åtgärden kan genomföras.':
      return 'Avtalets kopplingar stämmer inte överens. Be systemansvarig granska dem.' + reference
    case 'Databasens aktiva avtalsfunktion innehåller en tvetydig kolumnreferens. Applicera den framåtriktade valid_to-reparationen och verifiera den aktiva RPC-definitionen.':
    case 'Databasfunktionen refererar till en kolumn eller variabel som saknas. Applicera den senaste avtalsmigrationen innan åtgärden körs igen.':
    case 'Äldre avtalsdata saknar en obligatorisk canonical referens. Den senaste lifecycle-migrationen behöver appliceras.':
      return 'Databasen för avtalen behöver uppdateras. Kontakta systemansvarig.' + reference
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
