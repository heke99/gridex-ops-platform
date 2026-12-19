# Åtgärdsplan: fullmakter, Ediel-trafik, mejltolkning, signering och juridiska utskick

- Datum: 2026-12-16.
- Underlag: granskningsrapporterna `granskning-ediel-fullmakt-signering-2026-12-16.md` (runda 1) och `granskning-runda2-2026-12-16.md` (runda 2) i samma katalog.
- Fynd-ID i planen (F1, E1, J1, V1 och så vidare) syftar på dessa rapporter.

---

## 1. Principer

1. **Stoppa skada först, förbättra sedan.** Våg 1 tar bara de fel där systemet i dag kan göra något juridiskt eller integritetsmässigt fel. Det gäller utskick utan giltig fullmakt, lagkrav som registreras som uppfyllda utan att vara det, och främmande data på fel kundkort.
2. **En sanning per regel, i databasen.** Spärrar som i dag finns i flera varianter i TypeScript och SQL samlas i en SQL-funktion. Både TypeScript och transportvakterna anropar den funktionen. Annars uppstår nya varianter av samma fel.
3. **Spärrar ligger vid sändning, inte bara vid köläggning.** Allt som kräver fullmakt, avtal eller samtycke kontrolleras i `gridex_ediel_transport.mutate_v1` vid `enter`. Det är samma mönster som redan fungerar för nationell Z03.
4. **Slutlägen är slutlägen.** Återkallad, utgången och avvisad blir terminala i databasen. Ny behörighet kräver alltid en ny rad.
5. **Inga tysta reserver.** Inget `rows[0]`, ingen gammal värdesreserv, ingen `.catch(() => [])` i spärrar och inget `safeCount → 0`. Tvetydighet går till granskning.
6. **Projektets leveransregler följs:**
   - små PR som var och en tar ett kluster;
   - test först, med beteendetester som anropar koden;
   - bara framåtriktade migreringar, inga ändringar i redan applicerade;
   - två oberoende slutgranskare per PR;
   - reservation enligt `.agent-memory/masterplan-reservations.md` och senaste #766 innan något i en Ediel-masterplanscope röras;
   - en rad i `handover.md` per merge;
   - ID i `coverage.json` uppdateras bara i samma PR som beviset och bara för ID som är reserverade.

---

## 2. Våg 0: förberedelser (1–2 dagar, ingen produktändring)

| Steg | Innehåll |
|---|---|
| 0.1 | Kör `npm ci` och baslinjen: typecheck, lint, vitest och de SQL-nativa sviterna som CI kör. Spara utfallet som referens. |
| 0.2 | Läs aktuell main och #766. Kontrollera vilka berörda filer och regel-ID som ägs av någon annan (ack, outbox, inbound, POA-grindar). Reservera fria scopes. Begär avgränsad handoff för ägda. |
| 0.3 | **Mät skadan med read-only-frågor i produktion**, med ägarens godkännande och utan att något exporteras: (a) fullmakter som gått från `revoked` till `signed` enligt audit och historik; (b) Z01 för anläggningsuppslag skickade utan giltig fullmakt; (c) Z03 skickade efter registrerad ånger; (d) avtal med `contract_end_notice` registrerad men misslyckad `communication_log`; (e) signeringar med misslyckad bekräftelse på grund av `start_date`; (f) webbansökningar som fastnat på `power_of_attorney_required_notification_not_queued`; (g) kunder skapade via publik intake och kopplade med `link_selected`; (h) öppna `ediel_unresolved_items` med `resolution_status` NULL. |
| 0.4 | Lägg till delad testinfrastruktur: ett mallkontraktstest som renderar varje anropares variabler mot standardmallen utan mock. Fixturer för fullmakter i alla kanaler. |

Utfallet av 0.3 avgör hur stor efterhantering våg 1 behöver (avsnitt 9).

---

## 3. Våg 1: stoppa skada (prioritet, 2–3 veckor)

### PR 1.1: Fullmaktens slutlägen och redigering (F1, runda 2 1.1a–c)

- **Migrering:**
  - `BEFORE UPDATE`-trigger på `powers_of_attorney` som vägrar övergång från `revoked`, `expired` eller `rejected` till något annat läge. Undantaget är en uttrycklig gallringsväg för service-role, om en sådan behövs.
  - Ta bort nollställningen av `revoked_at` i `gridex_power_of_attorney_revocation_stamp_v1`.
  - Gör signerings- och bevisfälten oföränderliga efter `signed` för alla källor, alltså samma skydd som online-signering redan har: `signed_at`, `accepted_at`, `signer_*`, `scope`, `signed_scope_snapshot`, `document_*`, `fullmakt_snapshot` och `evidence_payload`. Arkivkompletteringen via service-role får fortsätta.
  - `gridex_materialize_poa_scopes` materialiserar bara vid första signering.
  - Triggern som återkallar scopes ska matcha både `powerOfAttorneyId` och `power_of_attorney_id`. Normalisera dessutom nyckeln vid insert.
  - Status `archived` blir terminal för `customer_authorization_documents`.
- **Kod:**
  - Ta bort `restorePowerOfAttorneyIfRevoked` och anropet i `setCustomerAuthorizationDocumentAsActive`.
  - "Verifiera" vägrar när den länkade fullmakten är terminal och visar "Ny fullmakt krävs".
  - Formuläret "Spara fullmakt" blir en patch som bara skickar ändrade fält. `signed_at` sätts bara vid första signering, och `document_path` och `scope` kan inte skrivas därifrån. En statusändring till `signed` går bara via verifieringsflödet.
- **Tester:**
  - SQL-tester av triggern i alla riktningar.
  - Beteendetester för de tre vägarna (dokumentaktivering, Verifiera och formulär) som visar att Z03 och Z01 inte köas.
  - Regressionstest för online-arkivering och sammanslagning av kunder, som fortfarande måste fungera.
- **Systempåverkan:** sammanslagning (`transfer_qualified_poa_documents_on_customer_merge`), arkiveringen och gallringen skriver till fullmakter. Kör deras sviter. Gränssnittet behöver en knapp "Ny fullmakt" där återaktivering finns i dag.

### PR 1.2: Gemensam fullmaktsgrind i SQL och Z01 för anläggningsuppslag (runda 2 1.2, 1.3)

- **Migrering:** ny `gridex_assert_message_power_of_attorney_v1(company, customer, site, metering_point, operation, at)`.
  - Predikatet bryts ut ur `gridex_supplier_switch_power_of_attorney_v1`: den senaste raden styr, scope tas från `signed_scope_snapshot`, giltighet räknas i Stockholmsdagar, `revoked_at` ska vara null och raden låses med `FOR SHARE`.
  - Funktionen returnerar den styrande fullmaktens id och referens.
  - Z03-grinden skrivs om så att den anropar den gemensamma funktionen. Beteendet för Z03 ska vara oförändrat, och det bevisas med befintliga sviter.
- **Z01 för anläggningsuppslag:**
  - `facilityLookupEdifactDispatch` och statusen `ready_to_send` i `gridOwnerRequests` kräver grinden när `requires_poa` inte är uttryckligen false.
  - Kontaktvägen utan matchning ger `needs_review`, aldrig `rows[0]`.
  - RFF+ANJ tas från grindens fullmaktsreferens, både i lookup- och masterdata-Z01.
- **Transport:** utöka `mutate_v1` vid `enter` med grinden för Z01 (masterdata och lookup).
- **TypeScript:**
  - `infoRequestAuthorization.ts`, `customerSiteProcessContext.ts`, `requestMissingFacilityInformationCore.ts` och `manualGridOwnerSendGuards.ts` anropar RPC:n i stället för att räkna själva.
  - Statusarna `accepted` och `active` räknas inte längre som giltig fullmakt.
- **Tester:** behörighetsmatris (giltig, återkallad, utgången, fel anläggning, nyare återkallad med äldre giltig) körd mot samma SQL från TS-anropare, transportvakt och manuell e-post.
- **Systempåverkan:** Z01 som i dag skickas på `accepted` eller `active`, eller på en äldre fullmakt, kommer att stoppas. Kör 0.3-frågan först och informera driften. Webbansökningar utan fullmakt hamnar i "väntar på fullmakt", och det kräver att PR 1.5 är klar så att begäran faktiskt kan skickas.

### PR 1.3: Spärrar vid sändning och ånger mot köade meddelanden (runda 2 1.4, 1.5, B4)

- **Migrering:**
  - H-grenen i `ediel_require_switch_original_current_v1` kör `gridex_assert_supplier_switch_ready` och kontrollerar livscykel och status innan den returnerar.
  - Ny trigger: när en fullmakt blir terminal, avtalet får `withdrawal_requested_at` eller ett livscykelbeslut registreras, markeras köade poster i `ediel_outbox` för berörda meddelanden som `superseded` med orsak.
- **Kod:**
  - `OPEN_SUPPLIER_SWITCH_STATUSES` får `prepared`, `ready`, `validated` och `waiting`. Kontrollera alla lägen mot statusmaskinen.
  - `createLifecycleDecisionFromCase` registrerar via `gridex_register_customer_lifecycle_decision_v1` och skriver inte längre direkt i tabellen.
  - Ärendets stopplan avbryter även köade utgående meddelanden.
- **Tester:** ånger, återkallelse och uppsägning efter köläggning men före sändning ska inte ge någon sändning, för Z03, Z03-H, Z01 och Z13.
- **Systempåverkan:**
  - Kontrollera att Z03C (annullering), som ska skickas efter ånger, inte blockeras.
  - Kontrollera att statusmaskinen för leverantörsbyte och `pauseOpenSupplierSwitchesForLifecycleBlock` klarar de nya statusarna.

### PR 1.4: Publik intake kopplar aldrig automatiskt (runda 2 6, V2)

- I `lib/external-contracts/intake.ts`: om personnumret träffar en befintlig kund skapas ett granskningsärende, intaget får `needs_review` och inget kopplas. Detsamma gäller webbintakets motsvarighet, som ska kontrolleras.
- `validate()` använder `canonicalSwedishPersonalNumber`, organisationsnummer med Luhn och GSRN-validering (från PR 4.1, eller en tillfällig lokal hjälpfunktion).
- Följ upp utfallet från 0.3(g) manuellt.
- **Tester:** samma personnummer med annan e-post ger ett ärende och inga nya kontakter eller adresser på den befintliga kunden.

### PR 1.5: E-post som misslyckas men registreras som klar (J1, J2, runda 2 5)

1. **Allmänt:** `triggerEmailEvent` får en typad hjälpfunktion `requireQueued(results)`. Alla anropare som skriver ett "skickat"-läge, en juridisk post eller stänger en uppgift måste använda den. Mallkontraktstestet från 0.4 körs i CI för varje anropare.
2. **Avtalsslut (J1):** skicka med `company_name`, `support_email` och `portal_url` via `companyEmailContext`. Registrera `contract_end_notice` först efter lyckad köning. Misslyckas köningen skapas en operatörsuppgift.
3. **Fullmaktsbegäran (V1):** fullmaktslänken måste finnas. Rekommendation: återanvänd den befintliga signeringslänken, alltså avtalets online-signering med fullmaktsrutan, när avtalet ännu inte är signerat. För signerat avtal utan fullmakt krävs en separat fullmaktssignering, som i dag saknas (ägarbeslut B1). Fram till dess skickas ingen fullmaktsbegäran; ansökan går till granskning med en tydlig orsak i stället för att fastna i omförsök.
4. **Bekräftelse utan startdatum (V2):** `start_date` blir valfri i kontraktet och mallen får texten "Startdatum meddelas när leveransen är bekräftad". Ångerinformationen köas oberoende av bekräftelsen. Webbflödets loop stoppar vid fel.
5. **Ånger i portalen (J2):** i samma transaktion skapas ett ångerärende i den befintliga ärendemotorn, som utlöser `withdrawal_received` och därmed PR 1.3:s avbrytning. Kvittot skickas per e-post (`legalOrCritical`). Det unika indexet per dag ersätts med idempotens på avtalet.
6. **Kundnotiser:** `notificationOrchestrator` hämtar supportadress och portal-URL från samma källa som `companyEmailContext`. Saknas en obligatorisk uppgift spärras aktiveringen i bolagets beredskapskontroll, i stället för att varje kunds mejl faller.
7. **Kvartalsinformation:** den markeras som skickad först när kommunikationsloggen är köad eller skickad.
8. **Annullering:** mejlet `cancellation_sent` skickas först när Z03C faktiskt har skickats (koppling via utkorgens status).
- **Systempåverkan:** idempotensnycklar ändras inte, så omförsök tar inte dubbelt. Kontrollera att jobbet `confirmationDelivery` kan återuppta poster i läget `failed` efter rättningen (avsnitt 9).

### PR 1.6: Go-live-grinden (runda 2 7)

- Filtrera på `coalesce(resolution_status, status)`. En migrering backfyller `resolution_status` och sätter `DEFAULT` eller en trigger som synkar fältet med `status`.
- `safeCount` kastar fel, och anroparen gör felet till en blockerare, som `platformGoLive` redan gör.
- **Tester:** en öppen post och ett databasfel ska båda ge blockerare.

---

## 4. Våg 2: korrekt inkommande Ediel (3–4 veckor)

### PR 2.1: Affärseffekt först efter beslut (E1, runda 2 2.4)

- Flytta statusändringen av `outbound_requests` från brevsteget till S2. Den ska köras efter godkänd kuvertkontroll, inga aktiva avvisningar och eget positivt svar. E66 följer redan detta mönster och blir förlagan.
- **Migrering:** `gridex_apply_ediel_outbound_provider_status_v1` får en vitlista över tillåtna utgångslägen per mål. `syntax_rejected` och `application_rejected` blir terminala. `external_reference` skrivs aldrig från inkommande data.
- "Processa om" tillämpar inga statusändringar för en `protocol_duplicate`-mottagning.
- Statusen från `applySafeInboundStatusUpdate` returneras och respekteras, så att UTILTS_ERR stannar i `manual_review`. `ediel_utilts_err` läggs till i uppgifterna på bolagsnivå.
- Okontrollerade `update()` och `insert()` i `inboundStatusUpdater`, `inboundTaskFactory` och olösta poster kastar fel.
- **Tester:**
  - Z04 med fel UNT eller dubblett ska inte ge `confirmed`.
  - Positiv APERAK efter Z04 ska inte nedgradera.
  - Omprocessning av en avbruten begäran ska inte ge någon ändring.
- **Systempåverkan:** bevakningen av Z04L/LK, `inboundOverdueMonitor` och kundnotiser läser dessa statusar. Kör ESCO- och supplier-sviterna, och reservera berörda AT-ID om de ägs.

### PR 2.2: Flera UNH och blandade överföringar (runda 2 2.2, 2.3, APERAK per UNH)

- Överföringar med flera UNH till samma bolag ska använda samma barnradsmodell som blandade överföringar. Mottagningen binds till förälderns bytes plus en hash av den egna UNH-delen (`splitPostUnhMessage`).
- Barnraderna ärver `sender_ediel_id` och `interchange_reference`. S2 väljer barnens brev-id. Dubblettkontrollen undantar den egna föräldern.
- Identiteten för `persistInboundAck` får med UNH/0062.
- **Tester:** två Z04 i samma överföring, Z04 till två bolag och två APERAK till olika Z03 i samma överföring ska alla ge rätt CONTRL, rätt APERAK och rätt status.

### PR 2.3: Äkthet och miljö (runda 2 2.1, 2.5)

Den här PR:en läggs i två steg eftersom motparter kan påverkas.

1. **Observera:** verifiera S/MIME-signaturen mot motpartens registrerade certifikat för bolag och miljö (befintlig route contract och certifikatregister). Resultatet sparas på mottagningen (`deliveryAuthenticated`). Osignerad post eller fel signatur ger ett larm men ingen spärr.
2. **Skärp (ägarbeslut B2):** efter en mätperiod hålls osignerad eller felaktigt signerad post för granskning per motpart, som får markeras med `signature_required`.

Dessutom:
- Miljön ska jämföras med 0035, och avvikelse ger håll.
- Dekrypterad text returneras som bytes och teckenkodningen avgörs från UNB.
- Regelversionens datum räknas i Stockholmstid.

### PR 2.4: Matchning och filter (E2, E3, V7, V8)

- `postgrestEq`/`postgrestEqAny` används överallt där externa värden byggs in, och en lintregel förbjuder mallsträngar i `.or()`.
- `lib/ediel/matching.ts` kräver alltid unik träff och matchar bara det fysiska LOC+172-värdet.
- Korrelationen ska bara använda våra egna referenser (ACW, UCI, RFF), kräva exakt antal träffar och binda UTILTS_ERR till `sourceMessageId`.
- Dubblettkontrollen felar stängt (E6).
- Trunkerad EDIFACT ska gå vägen för negativ syntax (E5).

---

## 5. Våg 3: korrekt utgående Ediel (2 veckor)

| PR | Innehåll |
|---|---|
| 3.1 | Sändfönstret kontrolleras i SQL vid bind och vid `enter` för Z03 (L/LK/H), Z03C och Z08. Ett utgånget fönster ger `needs_review` med orsak, och planeringen sker om. |
| 3.2 | Z13-spärren på 21 dagar räknar köade och förberedda meddelanden och serialiseras med advisory lock eller unik partiell constraint per (company, customer, receiver). |
| 3.3 | "Köa om" kör affärsgrindarna (fullmakt, avtal, fönster) igen, nollställer kvittens- och fristkolumnerna och kräver uttrycklig bekräftelse för `delivery_uncertain` på affärsmeddelanden. |
| 3.4 | Kräv uttrycklig miljö, utan `?? 'test'`. Ta bort reserven till nätägarens kod i RFF+Z05, använd datum i Stockholmstid i Z01 och låt NAD+DO kasta fel om värdet saknas. Escapa ANJ, Z05 och Z09 (F8). |
| 3.5 | Tvinga en SMTP-avsändare per bolag i produktion för PRODAT och UTILTS (F10), efter ägarbeslut B4. |

---

## 6. Våg 4: identiteter och datakvalitet (2–3 veckor)

| PR | Innehåll |
|---|---|
| 4.1 | Modulen `lib/identity/swedish.ts` blir den enda källan. Den innehåller `normalizeSwedishIdentityNumber` (sekel 18–20, `+`, samordningsnummer, organisationsnummer med 16-prefix, inga framtida datum), `isValidGsrn` (18 siffror, prefix 735999, GS1 mod 10) och organisationsnummer med Luhn. Gamla validerare blir tunna wrappers, och identitetsbytets egen sekelregel tas bort. |
| 4.2 | Matchningen sker på `legal_identity_key` både i TypeScript (`matchingService`, `inboundCases`) och i onboarding-RPC:n. Ett databasfel vid unikhetskrock blir ett begripligt tvetydighetsbesked. |
| 4.3 | Partner-API:t (core och simple) använder validering och kanonisk onboarding i stället för direkt insert. |
| 4.4 | GSRN valideras vid all inmatning (admin, webb, CSV, tenant sync, partner, Z02-tillämpning, manuella svar) och före rendering av PRODAT. |
| 4.5 | Inför ett partiellt unikt index på `(company_id, external_customer_id)`, efter dubblettsökning i data, och använd `.limit(2)` i portalens matchning. CSV-importen och leverantörsmatchningen använder exakt matchning, och `ilike` escapas. |

**Datakvalitet:** innan 4.2 driftsätts körs en read-only-rapport över kunder med ogiltig eller NULL `legal_identity_key`, och dubbletter mellan formaten slås ihop manuellt.

---

## 7. Våg 5: tolkning av mejlsvar (1–2 veckor)

| PR | Innehåll |
|---|---|
| 5.1 | Ett nämnt men ogiltigt eller avvikande nätområde går till granskning. Den gamla värdesreserven används bara när etiketten saknas helt, i både TS och multi-site-SQL. |
| 5.2 | Årsförbrukning med tre siffror efter kommatecken eller med punkt som avgränsare går till granskning. Etiketterna "slutdatum" och "anläggnings-ID" förankras mot radstart eller ett tillåtet prefix. |
| 5.3 | Automatisk tillämpning kräver svarsbindning (signerad In-Reply-To mot vårt utgående meddelande, eller brevlådan i signerad To/Cc) för alla motparter, även i dokumentroutingen. DKIM-signaturer utan `x=` får en maximal ålder. |
| 5.4 | Regexen för kompletteringsbegäran får ordgränser och granskar bara motpartens egen text, inte ämnesraden. Mejl som klassats som auto-svar men som har ärendereferens går till granskning i stället för `ignored`. |
| 5.5 | Fält som bara kommer från OCR (bild eller inskannad PDF) och personnummer som saknar kontrollsiffra går till granskning (A1, A3). OCR körs först efter att tenant är fastställd, och AI-funktionen kan väljas per bolag (A2, ägarbeslut B5). |
| 5.6 | Storleksgräns vid IMAP-hämtning (`RFC822.SIZE`) och PDF-tolkning i en separat process med hård minnesgräns. |

---

## 8. Våg 6: fullmaktens livscykel, signeringsbevis och juridik (3–5 veckor, delvis beroende av beslut)

### 6A: Fullmaktens livscykel

- Slutdatum för alla kanaler: en databastrigger sätter `valid_to` till acceptansdag + 12 månader − 1 dag i Stockholmstid när inget annat har angetts. Partnerns `accepted_at` får inte ligga längre bak än en gräns (ägarbeslut B3 avgör befintliga rader).
- Ett RPC för återkallelse per fullmakt, för handläggare och för kunden via portalen. Ånger och avtalsslut återkallar automatiskt. Återkallelsen utlöser PR 1.3:s avbrytning.
- Manuell uppladdning sparas som `pending_verification` och verifieras med jämförelse mellan undertecknare och kund. Sammanslagning av kunder kräver lika identitet, annars blir flyttade fullmakter `pending_verification`.
- Partner-API:ts scope tas från `transaction_type`, och `signed_scope_snapshot` sätts (N2). En tom snapshot godkänns inte längre för Z03 efter backfill (F5).
- Fullmakts-PDF:en renderas bara från den frysta snapshoten: ombud, anläggning, mätpunkt och giltighet fryses vid fångst (J4, N8). IP-adressen tas bort ur utskick till elhandlare. Läsningen via admin blir ren läsning.
- Avsändarbrevlåda och signatur ska komma från bolaget, och bolag utan egen brevlåda blockeras (N9).

### 6B: Signeringsbevis (S1, S2)

- **Kort sikt:**
  - `SIGNATURE_EVIDENCE_SECRET` blir obligatorisk och kontrolleras i env-kontrollen.
  - Rå IP sparas även för avtalet, med samma gallring som för fullmakten.
  - Personnummer läggs till i avtalets `customer_identity_snapshot`.
  - Personnumret visas maskerat på signeringssidan, med en knapp "Stämmer inte", så att felaktiga uppgifter stoppas innan fullmakten skapas.
- **Lång sikt (ägarbeslut B6):** e-legitimation via en broker (BankID).
  - Ett server-callback skriver `evidence_payload.verified_signature` med `provider`, `reference`, `status` och `verification_source = 'server_callback'`. Läsaren finns redan.
  - Personnummer och namn tas från BankID och jämförs med kunden. En avvikelse ger granskning.
  - Telefon eller enhet sparas om leverantören lämnar sådana uppgifter.
  - Signeringsmetoden blir en ny enumpost (`bankid`) bredvid `secure_link_click`, så att befintliga bevis är oförändrade.

### 6C: Juridiska dokument

- Ångerfristen räknas med samma helgförskjutning (`withdrawalLastDay`) i databasen, PDF, portal och e-post (J3).
- `companyEmailContext` hämtar identitetsfält bara från den låsta snapshoten när en sådan finns. Saknas fält blockeras utskicket i stället för att aktuella data blandas in (J4).
- Villkorsändring genereras och skickas från plattformen, med faktiskt utskicksdatum och sparat skäl (J5).
- Juridisk post kräver fullständig verifierad avsändare. `withdrawal_received` och ärendeflödets juridiska mejl märks som `legalOrCritical`. Domänen ska vara unik per bolag (J6, runda 2 5).
- Skrivare för `estate_case` och `social_services_notice` kopplas till respektive ärendeflöde, alternativt tas läsarna bort efter beslut. `final_invoice_watch` stängs inte vid `cancelled`.

---

## 9. Efterhantering av data (körs efter respektive PR, med ägargodkännande)

| Efter PR | Åtgärd |
|---|---|
| 1.1 | Lista fullmakter som återaktiverats efter återkallelse. Sätt tillbaka dem till `revoked` med audit och kontrollera vilka meddelanden som skickats under tiden. Eventuell kontakt med nätägare eller kund beslutas av ägaren. |
| 1.2 / 1.3 | Lista Z01 och Z03 som skickats utan giltig fullmakt eller efter ånger. Ta fram en underlagsrapport för juridisk bedömning och eventuell annullering (Z03C). |
| 1.4 | Granska kundkort som fått kontakter eller adresser via publik intake med `link_selected`. Ta bort felaktiga uppgifter med audit. |
| 1.5 | Kör om aviseringar om avtalsslut som registrerats men aldrig skickats. Om fristen 60 dagar redan har passerats beslutar ägaren om hantering, till exempel information om förlängd frist. Återuppta bekräftelser i läget `failed` på grund av `start_date`. Släpp fastnade webbansökningar. |
| 1.6 | Kör om go-live-kontrollen för bolag som redan är live och åtgärda de blockerare som visar sig. |

Alla skript körs först i torrkörning, ger en rapport och körs sedan skarpt mot staging före produktion.

---

## 10. Integration med resten av systemet

- **Ordningen är viktig.** 1.1 → 1.2 → 1.3 måste gå i den ordningen, eftersom 1.3 bygger på den gemensamma grinden och de terminala lägena. 1.5:3 (fullmaktsbegäran) behövs innan 1.2 driftsätts. Annars fastnar ansökningar utan någon väg till fullmakt.
- **Kontrakt mot befintliga sviter.** Varje PR kör i CI hela vitest-sviten, `ediel:masterplan-v2:test-coverage -- --check` och de SQL-nativa sviterna för berörda regel-ID. ID som redan är godkända (VERIFIED/PASSED) får inte regrediera. Rör en ändring deras beteende ska det framgå uttryckligen i PR:en och testas.
- **Delade funktioner ersätter lokala.** När den gemensamma fullmaktsgrinden och identitetsmodulen finns tas gamla lokala varianter bort i samma PR. Det förhindrar att nya varianter uppstår.
- **Statusmaskiner.** Nya eller utökade statusar (`superseded`, utökade öppna bytesstatusar, terminala ACK-lägen) läggs in i de befintliga maskinerna och deras tester. Ingen ny parallell status skapas.
- **Gränssnitt.** Där en spärr ändrar ett flöde, till exempel att återaktivering försvinner, publik intake går till granskning eller Z01 väntar på fullmakt, visas ett begripligt besked och en nästa åtgärd i kundkortet eller ärendet. Ett tyst fel räcker inte.
- **Driftsättning:** bara framåtriktade migreringar. Ordningen är migrering först med bakåtkompatibla funktioner, sedan kod och sist borttagning av gamla vägar. Spärrar som kan påverka motparter (2.3 signatur, 3.1 fönster) startas i observationsläge med larm och skärps efter mätning.
- **Observerbarhet.** Varje ny spärr loggar en stabil orsakskod, till exempel `poa_terminal_state` eller `inbound_signature_missing`, utan personuppgifter, och syns i driftlarmen.

---

## 11. Ägarbeslut som behövs

| ID | Beslut |
|---|---|
| B1 | Separat fullmaktssignering (länk) för kunder vars avtal redan är signerat: bygg nu, eller led till granskning tills vidare. |
| B2 | Krav på S/MIME-signatur från motparter: tidplan och vilka motparter som får undantag. |
| B3 | Befintliga fullmakter utan slutdatum: sätt 12 månader från acceptans (kan göra många ogiltiga direkt), eller en övergångsperiod. |
| B4 | SMTP-avsändare per bolag i produktion: krav eller accepterad risk som i dag. |
| B5 | AI och OCR av bilagor per bolag, samt personuppgiftsbiträdesavtal och region hos AI-leverantören. |
| B6 | BankID eller e-legitimation för avtal och fullmakt: leverantör, kostnad och om det ska vara obligatoriskt för konsumenter. |
| B7 | Hantering av redan skadade fall från efterhanteringen i avsnitt 9: kontakt med kunder och nätägare samt annulleringar. |

---

## 12. Tidsöversikt (grov uppskattning, en till två utvecklare)

| Våg | Innehåll | Tid |
|---|---|---|
| 0 | Förberedelser och mätning | 1–2 dagar |
| 1 | Stoppa skada (6 PR) | 2–3 veckor |
| 2 | Inkommande Ediel (4 PR) | 3–4 veckor, signaturkrav enligt B2 |
| 3 | Utgående Ediel (5 PR) | 2 veckor |
| 4 | Identiteter (5 PR) | 2–3 veckor |
| 5 | Tolkning av mejlsvar (6 PR) | 1–2 veckor |
| 6 | Livscykel, signering och juridik | 3–5 veckor, BankID enligt B6 |

Vågorna 3–5 kan gå parallellt med olika ägare när våg 1 är klar, så länge varje fil har en skrivare i taget.
