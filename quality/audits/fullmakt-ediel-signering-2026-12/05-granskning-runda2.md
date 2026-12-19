# Granskning runda 2: varianter, Ediel-trafik, fullmaktsutskick och tolkning av mejlsvar

- Datum: 2026-12-16
- Commit: `37952513`
- Typ av granskning: endast läsning. Ingen kod har ändrats och inget har committats.
- Tester: kördes inte, eftersom `node_modules` saknas.
- Databas: ingen anslutning användes.
- Underlag: åtta parallella läsgranskare, följda av min egen verifiering av de allvarligaste fynden. ✔ betyder att jag själv har läst koden och bekräftat fyndet. Övriga fynd är bekräftade i kod av en granskare, om inte "trolig" eller "spekulativ" anges.
- Runda 1 finns i `granskning-ediel-fullmakt-signering-2026-12-16.md` i samma katalog.

---

## 0. Rättelser till runda 1

1. **F2 var fel för nationell Z03.** ✔ Fullmakten kontrolleras igen vid sändning. Vid steget `prepare/enter` i `gridex_ediel_transport.mutate_v1` anropas `ediel_require_switch_original_current_v1`, som i sin tur anropar `gridex_assert_supplier_switch_ready` (`supabase/migrations/20260930213949_ediel_switch_intent_original_source_binding.sql:93-146`). Tre luckor kvarstår:
   - Fullmaktsraden låses inte med `FOR SHARE`, så en samtidig återkallelse kan hinna före. Risken är låg.
   - Bilateral H-variant (Z25) returnerar innan kontrollen görs, se 1.4.
   - Z01 kontrolleras inte vid sändning, se 1.3.
2. **"GSRN-kontrollsiffran är korrekt i Ediel-kärnan"** gäller bara inkommande UTILTS. Inmatning (admin, webb, partner, CSV, tenant sync) och utgående PRODAT kontrollerar bara 18 siffror (`lib/ediel/prodat/compatAdapter.ts:511`, `lib/validation/customerFields.ts:261-269`). GS1-kontrollen finns bara privat i `lib/ediel/utiltsEngine.ts:613-616`.

---

## 1. Fullmakter: utskick, giltighet och återkallelse

### 1.1 HÖG ✔ – En återkallad eller utgången fullmakt kan bli "signerad" igen och starta utskick automatiskt (varianter av F1)

Det finns tre vägar utöver F1:

**a) Knappen "Verifiera" på dokumentet**
- Källa: `app/admin/customers/[id]/document-actions.part-2.ts:591-756`.
- Knappen stoppar bara om dokumentet är `archived`. En länkad fullmakt i läget revoked, expired eller rejected sätts till `signed`. Därefter körs `ensureAuthorizationScopeFromPowerOfAttorney`, `autoQueueSwitchOutbound: true` och `autoSendRequestsAfterSignedFullmakt: true`.
- Följd: Z03 och Z01 köas och skickas automatiskt utan ny fullmakt från kunden.

**b) Formuläret "Spara fullmakt" i kundkortet**
- Källor: `components/admin/customers/CustomerOperationsCard.tsx:251-348`, `app/admin/customers/[id]/actions.part-1.ts:995-1047` och `lib/operations/db.part-1.ts:219-303`.
- Den enda kontrollen är `assertPoaStatusChangeAllowed` (`lib/customers/poaVerificationReview.ts:40-51`). Den stoppar bara `pending_verification` och overifierade webbanspråk, inte revoked → signed.
- Formuläret skickar inte `document_path`. Servern sätter då `document_path = null`, `signed_at = now()` och `scope` från ett dolt fält (`supplier_switch`) på befintliga fullmakter från webb, partner och admin.
- Följderna:
  - Signeringstiden skrivs om.
  - Arkivpekaren nollas.
  - En MOVE_OUT-fullmakt blir `supplier_switch`.
  - En sparad notering kan räcka för att förstöra bevisningen.

**c) Scope-raderna återaktiveras**
- `gridex_materialize_poa_scopes` gör `ON CONFLICT DO UPDATE` till `active` när fullmakten blir signed igen (`20260902100045_fix_website_poa_scope_and_grid_owner_aliases.sql:51-163`).

**Övriga varianter**
- Ett arkiverat dokument av typen `complete_agreement` kan aktiveras igen och ger då tillbaka Z01-behörigheten (`db.part-1.ts:870-1038`, `lib/onboarding/infoRequestAuthorization.ts:63,83`).
- Webbens `authorization_scopes` skrivs med `metadata.power_of_attorney_id`. Triggern för återkallelse matchar bara `powerOfAttorneyId`, så raden återkallas aldrig (`lib/website/customerApplicationLegal.ts:1524-1590` mot `20261211000100…:213-238`).

**Åtgärd:** gör revoked, expired och rejected till slutlägen i databasen med en trigger, så att ny behörighet kräver en ny fullmaktsrad. Låt formuläret bara uppdatera de fält som faktiskt ändrats, och aldrig `signed_at`, `document_path` eller `scope`.

### 1.2 HÖG ✔ – Z01 för anläggningsuppslag skickas helt utan fullmaktskontroll

- Källor: `lib/energy/gridOwnerRequests.ts:322-370` och `lib/customer-operations/facilityLookupEdifactDispatch.ts:261-733`. Ingen kontroll av fullmakt, avtal eller `requires_poa` finns. Anropet sker från cron i `app/api/internal/customer-operations/cron/route.ts:151`.
- `requires_poa` sparas (standard `true`) men läses bara i den manuella e-postvägen (`manualEmailOutbox.ts:584`).
- Följd: kundens personnummer, namn och adress skickas till nätägaren utan fullmakt. Det kan till exempel ske från "Begär uppgifter från nätägare" för en webbansökan (`app/admin/website-applications/actions.ts:855-870`).
- Relaterat:
  - RFF+ANJ i Z01 innehåller vår egen BGM-referens, inte fullmaktens (`lib/ediel/intent/renderers/facilityLookupZ01.ts:143`, `customerMasterdataZ01.ts:187`).
  - Om ingen kontaktväg matchar nätägaren väljs `rows[0]`, alltså en annan nätägares kontaktväg (`gridOwnerRequests.ts:85-108`).

### 1.3 MEDEL – Z01 för kundmasterdata kontrolleras bara när meddelandet köas

- Källor: `lib/onboarding/infoRequests.ts:1238-1330`. Transportvakten `gridex_customer_masterdata.require_current_v1` kontrollerar bara masterdata och identitet.
- Både TS-kontrollen och Z01-renderaren väljer den första giltiga fullmakten i stället för den nyaste styrande (`customerSiteProcessContext.ts:283-345`, `requestMissingFacilityInformationCore.ts:268-301`).
- Scope läses från de ändringsbara fälten `scope` och `scope_summary` (`manualGridOwnerSendGuards.ts:68-85`).

### 1.4 MEDEL/HÖG – Bilateral H-Z03 (Z25) hoppar över fullmakts- och livscykelkontrollen vid sändning

- Källa: `20261002233700_ediel_switch_original_bilateral_h_owner.sql:23-27`, som returnerar innan `gridex_assert_supplier_switch_ready` körs.
- Fullmakten kontrolleras bara när meddelandet binds.

### 1.5 HÖG (✔ delvis) – Ånger eller avbrott stoppar inte en redan köad Z03

- ✔ `OPEN_SUPPLIER_SWITCH_STATUSES` saknar `prepared` (`lib/operations/switchLifecycleBlocks.ts:57-65`). `prepared` är just den status som bind sätter och som ligger kvar medan meddelandet står i kön. Därför pausas inte bytet och `lifecycle_blocked` förblir false.
- `createLifecycleDecisionFromCase` skriver direkt till tabellen och går förbi RPC:n som skulle säga upp avtalet. Ärendets stopplan rör inte `ediel_outbox`.
- Scenario: kunden ångrar sig efter att Z03 har köats men innan det har skickats. Kontrollen vid sändning släpper igenom eftersom avtalet fortfarande står som signed, och Z03 skickas efter ångern.

### 1.6 MEDEL ✔ – Partner-API:ts POST `/powers-of-attorney` sätter alltid scope `supplier_switch`

- Källor: `lib/partner-api/core.ts:593,651`. `transaction_type` sparas bara i `evidence_payload`.
- Följd: en MOVE_OUT-fullmakt godkänns för Z03, eftersom `signed_scope_snapshot` är tom (se F5).

### 1.7 MEDEL – Giltighet och återkallelse

- **Inget slutdatum utanför online-signering.** Fullmakter från webb, partner och admin får inget slutdatum, och "Verifiera" skapar `valid_to: null`. Alla kontroller tolkar NULL som obegränsad giltighet. Partnerns `accepted_at` kan bakdateras utan gräns (`core.ts:599-611`).
- **Ingen återkallelse per fullmakt.** Partnerfullmakter kan inte återkallas i gränssnittet. Kunden kan inte återkalla i portalen. Ånger och avtalsslut rör inte fullmakten.
- **Manuell uppladdning signeras direkt.** Den får status signed direkt, med fritext för undertecknaren, utan kontroll mot kunden och utan att en andra person kontrollerar (`document-actions.part-2.ts:240-266`).
- **Sammanslagning av kunder** flyttar fullmakter utan att identiteten jämförs (`app/admin/customers/duplicates/actions.ts:40-67`).

### 1.8 LÅG – Utskick till tredje part

- **Fullmakts-PDF:ens innehåll.** PDF:en saknar giltighet, mätpunkt och avtal. Undertecknarens IP-adress skickas till kundens nuvarande elhandlare, som är en konkurrent (`lib/email/fullmaktPdf.ts:83-129`, `manualSupplierInformationRequest.ts:226`).
- **Avsändare.** Avsändarbrevlådan och signaturen "Gridex Operations på uppdrag av" kan komma från plattformen i stället för bolaget (`manualOperationsMailbox.ts:140-169`).
- **Läsning som skriver.** När PDF:en läses via admin-API:t skapas arkiv och verifikatnummer, trots att bara läsbehörighet krävs (`app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route.ts`).
- **Ingen bevispost för bilagan.** Händelsen `attached_to_email` sväljs vid fel, så det finns ingen bevispost för vilken fullmakt som skickades till vilken nätägare (`requestMissingFacilityInformationCore.ts:1247-1261`).

---

## 2. Ediel-trafik, inkommande

### 2.1 HÖG ✔ – Inkommande Ediel-post autentiseras inte

- `lib/ediel/transport/smime.ts:252-297` dekrypterar men kontrollerar aldrig någon signatur. Ingen kod i `lib/` eller `app/` verifierar S/MIME-signaturer.
- Okrypterad post (`not_encrypted`) tolkas som vanlig post. Mottagningsposten sparas uttryckligen med `deliveryAuthenticated:false` (`20261001000459…:93`).
- Följd: den som känner till brevlådans adress kan skicka PRODAT i klartext med nätägarens Ediel-id. Meddelandet behandlas och kvitteras.
- Åtgärd: kräv en signatur med motpartens certifikat för rätt bolag och miljö, och håll annars meddelandet.

### 2.2 HÖG (trolig) – Flera UNH till samma bolag i en överföring

- ✔ Delarna byggs om som `UNA+UNB+meddelande+UNZ+1` (`lib/ediel/core/parsedInterchange.ts:77-85`).
- Mottagningsfunktionen kräver att tolkningsradens råtext finns ordagrant i brevets bytes (`ediel_record_inbound_reception_v1`, `20261001000459…:79-80`), och den har UNIQUE på brev-id.
- Följd: två Z04 i en överföring kan ge omförsök tills jobbet står som failed, och ingen CONTRL eller APERAK skickas inom fristen.
- Jag har inte själv följt hela persistenskedjan.

### 2.3 HÖG – Blandade överföringar (UNH till olika bolag)

- Barnraderna saknar `sender_ediel_id` och `interchange_reference`.
- Affärsstatusen sätts i brevsteget, men S2 väljer bara brev-id från samma körning. Barnen får därför ingen CONTRL eller APERAK och ingen kanonisk effekt.
- Om S2 ändå når barnen ser dubblettkontrollen föräldern som en dubblett och ger negativ CONTRL (`20261213200100…:89-96`, `interchangeReferenceReuse.ts:16-22`).

### 2.4 MEDEL – Varianter av E1 (statusändring före beslut)

- **Z04 sätts för tidigt till `confirmed`.** Det sker innan S2 eventuellt avvisar med negativ APERAK. Ingen kontroll görs av vilket läge raden lämnar, så `syntax_rejected` skrivs över (`inboundStatusUpdater.ts:926-931`).
- **S2 skriver över status och referens utan villkor.** `gridex_apply_ediel_outbound_provider_status_v1` skriver över status och `external_reference` med motpartens APERAK-BGM (`20261123222300…:66-77`). Följden kan bli felmatchning senare.
- **Bara första APERAK:en per överföring tillämpas.** Identiteten bygger på brev-id och meddelandefamilj (`canonicalInboundAckStatusUpdater.ts:83-109`).
- **"Processa om" tillämpar statusändringen igen** utan spärr, även på avbrutna begäranden (`app/admin/inbound-mail/actions.ts:308-315`).
- ✔ **UTILTS_ERR markeras som `processed`.** Brevsteget sätter `manual_review`, men det skrivs över med `processed`. Uppgiften `ediel_utilts_err` kan försvinna om kund saknas (`edielInboundProcessor.ts:812-818`, `inboundTaskFactory.ts:104-165`).

### 2.5 MEDEL/LÅG

- **Testindikatorn jämförs inte.** UNB/0035 jämförs inte med brevlådans miljö, så testtrafik till produktionsbrevlådan behandlas som produktion.
- **Fel teckenkodning efter dekryptering.** Dekrypterad UNOC/Latin-1 avkodas som UTF-8 (`smime.ts:158-161`), så å, ä och ö förstörs.
- **Regelversion väljs på UTC-datum.** Rad: `inboundBusinessStateMachine.ts:36-41`.
- **Fel tappas tyst.** Fel vid insättning av uppgifter sväljs (`inboundTaskFactory.ts:184-199`). Insättningen i `ediel_unresolved_items` kontrolleras inte.
- **Fel filtertolkning.** `lib/ediel/matching.ts:43-68` bygger `.or()` utan citattecken och tar första raden av fem. Koden används för att sätta kund och mätpunkt på `ediel_messages`.

---

## 3. Ediel-trafik, utgående

- **MEDEL – Sändfönstret för Z03 kontrolleras inte vid sändning.** Fönstren (14 dagar / 14 månader, Z03C 4 dagar) kontrolleras bara när meddelandet planeras, inte vid bind, kö eller sändning. En återupptagen Z03 kan därför skickas med ett startdatum som är för nära eller redan passerat.
- **MEDEL – 21-dagarsspärren för Z13 missar köade meddelanden.** Den räknar inte köade eller förberedda Z13 och saknar lås (`lib/ediel/flows/prodatServicePermission.ts:19-32`).
- **MEDEL (trolig) – Omköning kan ge dubbel affärseffekt.** "Köa om" vid `delivery_uncertain` skickar samma affärsinnehåll med ny BGM. Kopian ärver kolumnerna för kvittensstatus och svarsfrist, och fullmakt och avtal kontrolleras inte på nytt (`20261208802000…`).
- **LÅG/MEDEL – Testmiljö som standard.** Z03-vägar utan angiven miljö faller tillbaka på `test` (`prodatSwitch.ts:159`). Felet är felsäkert men tyst.
- **LÅG – Övriga renderingsfel:**
  - RFF+Z05 faller tillbaka på nätägarens kod (`site.grid_area_code ?? gridOwner?.owner_code`).
  - Startdatumet i Z01 tas som UTC-datum.
  - NAD+DO faller tyst tillbaka på transportmottagaren.
  - Readiness-uppslaget saknar miljö.
  - ACK-mottagaren tas från inkommande From.

---

## 4. Tolkning av mejlsvar från nätägare och leverantörer

- **MEDEL ✔ – Ogiltigt nätområde ersätts tyst.** Ett ogiltigt eller avvikande nätområde i svaret byts mot anläggningens gamla värde. "STH (Stockholm)" blir till exempel `STHSTOCKHOLM`, som underkänns, och då används det gamla värdet. Lookupen slutförs och leverantörsbytet kan starta (`lib/customer-operations/manualFacilityResponseParser.ts:87-88,173-178`, samt multi-site-SQL:en `20261019010000…:999-1000`).
- **MEDEL (trolig) – Replay av äkta DKIM-signerade mejl.** Ett DKIM-signerat mejl från nätägarens ticket-system, där frågan står med som citat utan `>`, kan skickas om till brevlådan och tillämpas automatiskt. Det beror på tre saker:
  - Ingen kontroll av att mejlet var adresserat till brevlådan.
  - Signaturer utan `x=` gäller för evigt.
  - Nätägarärenden kräver ingen svarsbindning.

  Källor: `manualInboundIngestion.ts:416-421`, `manualSenderVerification.ts:129` och `manualInboundRouting.ts:244-246`.
- **LÅG/MEDEL – Dokumentroutingen kräver ingen svarsbindning för leverantörsärenden,** till skillnad från korrelationen (`manualInboundRouting.ts:236-242` mot `manualInboundCorrelation.ts:377`).
- **LÅG/MEDEL ✔ – Tusenavgränsare tolkas fel.** "Årsförbrukning: 12,500 kWh" lagras som 12,5 kWh (`lib/inbound-mail/manualFacilityFacts.ts:22-29`).
- **LÅG – Falska träffar för kompletteringsbegäran.** Regexen saknar ordgräns och granskar även vår egen ämnesrad. "inkom … Ny" ger därför `completion_requested` och fryser giltiga svar (`manualReplyAssessment.ts:114-130`).
- **LÅG – Etiketten "slutdatum" är inte förankrad.** "Fastprisets slutdatum" lagras som avtalets slutdatum (`manualCommercialTerms.ts:33`).
- **LÅG – OCR-text tillämpas automatiskt** utan oberoende kontroll (`manualMailDocumentReading.ts:254-255`).
- **LÅG – Riktiga svar kan ignoreras.** Svar med `Precedence: bulk` markeras som `ignored` och hamnar aldrig i granskning (`autoReply.ts`).
- **LÅG (spekulativ) – Minnesrisk.** Hela mejlet hämtas från IMAP innan storleksgränsen gäller, och PDF-bomber begränsas inte av heap-gränsen.
- **Bra:**
  - Inlästa datum styr inte Z03-startdatumet.
  - Svenska datum tolkas strikt och negationer går till granskning.
  - Citerade egna mallar fångas.
  - Multi-site-tillämpningen låser och avvisar dubbletter.
  - Idempotens och revisionsspår finns.

---

## 5. E-post och juridik: varianter av J1 (utskick misslyckas men registreras som klart)

- **HÖG ✔ – Fullmaktsbegäran i webbansökan kan aldrig renderas.** Variabeln `power_of_attorney_url` krävs av mallen men sätts aldrig av `eventVariables()`. Utskicket kastar därför fel vid varje försök och ansökan fastnar (`lib/website/customerApplicationRepair.ts:591-619`, `customerApplicationCommunication.ts:36-91`, `eventVariableContracts.ts:79-83`). Beredskapskontrollen renderar med exempelvärden och visar därför grönt.
- **HÖG ✔ – Avtalsbekräftelse och ångerinformation uteblir när startdatum saknas.** Mallen kräver `start_date`, men signering före känt leveransstartdatum är uttryckligen tillåten. Bekräftelsen kastar fel innan ångerinformationen köas, och efter 8 försök står den som failed (`onlineSigning.ts:690,720-723`). Webbflödet "snarast möjligt" ger samma sak.
- **MEDEL – Lagkrav registreras som uppfyllt för tidigt.** Kvartalsinformation vid anvisat avtal registreras som "skickad i tid" när den bara är köad (`assignedSupplyInformation.ts:127-145`).
- **MEDEL – Kundnotiser faller för bolag med saknade uppgifter.** Notiser om leverantörsbyte och välkomstmejl misslyckas alltid för bolag som saknar portal-URL eller supportadress (tom sträng för obligatorisk variabel, `notificationOrchestrator.ts:263-299`).
- **MEDEL – Fel vid köning av notis sväljs.** Det sker efter att affärsstatusen ändrats (`inboundBusinessStateMachineLegacy.ts:391-423`).
- **MEDEL – Annulleringsmejlet går för tidigt.** "Vi har skickat annullering" går ut innan Z03C faktiskt har skickats (`customer-cases/db.ts:268-271`).
- **MEDEL – Juridiska mejl i ärendeflödet kan gå från plattformen.** Ångerkvitto, annullering, identitetsändring och utflyttningsbekräftelse i ärendeflödet hämtar avsändare utan `legalOrCritical` och utan idempotensnyckel (`emailBranding.ts:171`).
- **MEDEL/LÅG – Lagkravsposter saknar skrivare eller läsare.** `estate_case` och `social_services_notice` läses men skrivs aldrig, så dödsbospärren kan aldrig slå till. `terms_change_notice` skrivs men läses aldrig.
- **LÅG:**
  - Idempotensnyckeln förbrukas utan att något skickas (`sendCustomerConfirmation.ts`).
  - Påminnelser till nätägare räknas redan vid köning.
  - Kundens egen e-post används som reserv för supportadress.

---

## 6. Kunddata och identifierare

- **HÖG ✔ – Det publika formuläret `/teckna-avtal` kopplar till befintlig kund enbart på personnummer.** Ingen inloggning krävs. Personnumret är den enda starka signalen. Avvikande e-post och telefon är svaga signaler och ger ingen konflikt (`lib/customers/matchingService.ts:215-280`). Därmed används `matching_policy: 'link_selected'` (`lib/external-contracts/intake.ts:343-372`), och formatet valideras inte (`validate()` rad 73-90).
  - Möjlig följd (trolig): en okänd person kan lägga in kontakt, adress och utkast på en annan kunds kundkort.
  - Åtgärd: koppla aldrig automatiskt från publik intake, utan skapa ett granskningsärende.
- **HÖG – Kundmatchningen hittar inte kunder med annat format.** Matchningen jämför `normalized_personal_number` (bara siffror), medan webben sparar 12 siffror och admin sparar rått värde. Därför hittas ingen träff mellan formaten, och sedan krockar insättningen med det unika indexet på den kanoniska nyckeln, vilket ger ett rått databasfel. Dubblettvarningar i admin och CSV missar på samma sätt (`matchingService.ts:87-203`, RPC i `20260720110000…:484-497`). Samma glapp finns i `lib/ediel/inboundCases.ts:373-401`, som använder rå `.eq` och `.limit(1)`.
- **MEDEL – Partner-API:t validerar inte identifierare.** Det kontrollerar bara att numret har minst 10 siffror och gör en direkt insert med status active. Ett ogiltigt nummer ger `legal_identity_key = NULL`, så det unika indexet gäller inte och en dubblettkund skapas. Anläggnings-ID kontrolleras inte heller (`lib/partner-api/core.ts:258-266,461-490`, `simple.ts:322-327,606-634`).
- **MEDEL – GSRN kontrolleras inte med kontrollsiffra** varken vid inmatning eller i utgående PRODAT (se rättelse 0.2).
- **MEDEL – Personnummer valideras inkonsekvent.**
  - Validatorn godtar fel sekel för 12 siffror, till exempel "309001011234" (`customerFields.ts:23-27,47-51`).
  - Identitetsbytet ignorerar `+` (person över 100 år) och har en egen sekelregel (`identityChange.ts:50-71`).
- **MEDEL (trolig) – Portalidentitet kan kopplas till fel kund.** Portalen matchar `external_customer_id` med `.limit(1)`, och kolumnen saknar unikt index, så en dubblett kan inte upptäckas (`customerResolver.ts:258-290`).
- **LÅG:**
  - CSV-importen väljer nätägare och avtalserbjudande med oescapad `ilike` och `.limit(1)`, vilket kan ge fel nätägare eller fel prisplan.
  - Elleverantör matchas på rått orgnr med namnsökning som reserv.
  - Det finns flera `.or()` och `ilike` utan citattecken eller escaping. Alla har bolagsfilter, så det läcker inte mellan tenants.

---

## 7. Go-live-grinden

**MEDEL ✔ – Go-live räknar alltid 0 olösta poster.**
- Kontrollen filtrerar på `resolution_status` (`lib/ediel/productionReadiness.part-2.ts:265-274`).
- Kolumnen fylldes bara en gång vid införandet (`20260530152700…:201`). Nya rader sätter bara `status`, så räkningen blir alltid 0.
- Dessutom ger `safeCount` 0 vid varje fel (`productionReadiness.part-1.ts:398-413`), och det påverkar även kontrollerna för misslyckade sändningar och negativa APERAK.
- Följd: ett bolag kan godkännas för live med öppna produktionsproblem.

---

## 8. Kontrollerat och i ordning (urval)

- Cron-endpoints för Ediel, e-post och manuell post nekar när ingen hemlighet är konfigurerad och jämför i konstant tid.
- Nationell Z03 kontrolleras igen vid sändning (se rättelse 0.1). Avtalsuppsägning fångas vid sändning, och Z13/Z18 kontrolleras igen.
- Utkorgen, ACK-hanteringen, certifikat, CRL och `capabilityGates` kontrollerar fel och felar stängt.
- Den strikta SQL-binden för Z03, slumpade kontrollreferenser, testindikatorn 0035 i utgående, krav på S/MIME-kryptering i produktion och fel vid för långa partsfält i stället för trunkering.
- Manuella mejl till nätägare och leverantörer uppdaterar status först vid faktisk sändning.
- Kunden kan inte påverka Z03-startdatumet via inlästa svar.

---

## 9. Prioriterad åtgärdslista (förslag på små PR)

1. **Fullmakter:** gör slutlägen terminala i databasen. Rätta "Verifiera" och formuläret (patch i stället för överskrivning). Inför fullmaktsgrind för Z01-anläggningsuppslag och kontroll vid sändning för Z01 och H-Z03. Lägg till `prepared` med flera i listan över öppna byten och avbryt köade meddelanden vid ånger.
2. **Publik intake (`/teckna-avtal`):** koppla aldrig automatiskt till befintlig kund. Validera identitet.
3. **Inkommande Ediel:** signaturkontroll av S/MIME. Hantering av flera UNH och blandade överföringar. Statusändring först efter beslut i S2. Villkorade statusövergångar och identitet per UNH för APERAK.
4. **E-post:** rätta `power_of_attorney_url`, gör `start_date` valfri och skicka ångerinformation oberoende av bekräftelsen. Kontrollera `ok` överallt (J1 och varianter).
5. **Go-live:** använd `coalesce(resolution_status, status)` och låt `safeCount` felа stängt.
6. **Identifierare:** gemensam kanonisk normalisering och matchning på `legal_identity_key`. Delad `isValidGsrn` vid inmatning och före rendering. Validering i partner-API:t.
7. **Tolkning av mejlsvar:** inget tyst utbyte av nätområde. Svarsbindning för alla motparter. Korrekt hantering av tusenavgränsare och strikta etiketter.
8. **Utgående Ediel:** sändfönster vid sändning, lås för Z13-spärren, kontroller vid omköning och uttrycklig miljö.

## 10. Ej verifierat

- Tester, eftersom `node_modules` saknas.
- Databas i drift: data, RLS och triggers utanför migreringarna.
- Driftsättning: miljövariabler, vilka cron-jobb som körs och proxy.
- Motparternas faktiska beteende: om de skickar flera UNH, signerar, och hur deras ticket-system formaterar citat.
- Z09-flödenas djupa kontroll av fullmakt.
- Konsekvenserna av GDPR-radering för fullmaktsarkivet.
