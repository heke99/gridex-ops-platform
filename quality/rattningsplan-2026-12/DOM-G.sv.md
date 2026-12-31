# Spår G: aktörstest och startkontroller

66 fall. RÄTTAD: 57, FINNS EJ: 1, VÄNTAR V: 6, ÄGARBESLUT: 2.

Inga verkliga aktörsintyg eller godkännanden är ändrade och ingen startspärr är borttagen. Superadmin räcker ensam som beslutsfattare. Migreringarna 20270120679500 till 20270120679504 är inte körda mot någon fjärrdatabas. Schemafil och databastyper är inte uppdaterade; det görs i det ordinarie exportflödet.

Före och efter: de nio provfiler som hör till certifikat, bevispaket, behörighet, testcentret och kopplingar gav 22 fel mot grenens startpunkt och inga fel efter rättningen. Siffror för databasproven står i tabellen. AGT-03, PROD-41, PROD-44, PROD-99, PROD-170 och PROD-221 har prov efter rättningen men ingen egen körning mot den gamla koden är sparad.

Kvar för samordnaren: registrera de fem migreringarnas kontrollsummor i migration-history-manifest.json och kör den ordinarie schemaexporten.

| Fall | Dom | Vad | Bevis |
|---|---|---|---|
| PROD-57 | RÄTTAD | Databasens testfall läses ur kodens lista och maskinbevis sparas även för systemtest och energitjänsteföretag. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts, ediel-tgt-run-evidence.test.ts |
| PROD-18 | RÄTTAD | UE1 och UE2 finns i databasens lista. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-48 | RÄTTAD | Riktning, beroenden och de fall som saknades följer koden. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-58 | RÄTTAD | L1 och L7 har samma förväntade svar som koden. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-59 | RÄTTAD | Fall som börjar med eget utskick prövas steg för steg. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-60 | RÄTTAD | Varianten läses ur underlaget i stället för en kolumn som ingen fyller i. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| GDX-08 | RÄTTAD | Alla körningar får rätt regelversion; portalens beteckning sparas för sig. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-148 | RÄTTAD | UE1 och UE2 får rätt provtyp redan när körningen skapas. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-61 | RÄTTAD | Transportkvittens läses ur transportjournalen och bara för egna utskick. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-28 | RÄTTAD | En körning går att avbryta även när konfigurationen har ändrats. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-19 | RÄTTAD | Godkännandet prövar samma konfiguration som begäran. Befintliga godkännanden rörs inte. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-167 | RÄTTAD | Samma rättning som PROD-19. En väntande begäran för gammal konfiguration nekas. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-272 | RÄTTAD | Avbrutna och underkända körningar kan inte ligga till grund för en begäran. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-271 | RÄTTAD | Ändrad motivering ger ny begäran i stället för det gamla kvittot, med begripligt besked. | ediel-test-case-register-sql.test.ts, ediel-r4456-actor-test-watch-sql.test.ts |
| PROD-134 | RÄTTAD | Ett kvitterat utskick räknas som skickat. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| PROD-182 | RÄTTAD | Meddelande med underkänd syntax godtas inte som godkänt steg. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| PROD-202 | RÄTTAD | Även UTILTS bedöms bara på körningens egna meddelanden. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| FL-04 | RÄTTAD | Kvittens måste höra till rätt original även för UTILTS. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| V2-03 | RÄTTAD | UE1 och UE2 kräver portalens avslutande kvittens. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| V2-01 | RÄTTAD | Varianten kontrolleras även för Z13, Z15 och Z18. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| FL-05 | RÄTTAD | Ändrat facit syns på körningen och äldre körningar godkänns inte om av sig själva. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| PROD-181 | RÄTTAD | Stegen måste komma i rätt tidsordning. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| PROD-221 | RÄTTAD | Tillfälliga fel underkänner inte körningen. Nästa hämtning fortsätter. | ediel-r443-system-test-mail-scope.test.ts |
| AGT-01 | RÄTTAD | En gemensam start (startTestRun.ts) och databasens lås för alla ingångar. Filen är tillagd i den granskade listan över ingångar i ediel-normative-authority-guard.cjs. En rest: bokföringen av mottagen kvittens i actions.part-4.ts:1111 skapar körningen direkt men omfattas av databasens lås. Filen har spår A; förslag nedan. | ediel-agt-start-one-way.test.ts, ediel-agt-run-lock-sql.test.ts (17 går igenom, 15 föll utan migreringarna) |
| AGT-02 | RÄTTAD | Starta alla går genom samma spärr och lås. | ediel-agt-start-one-way.test.ts |
| AGT-05 | RÄTTAD | Lås och körning skapas i samma transaktion. | ediel-agt-run-lock-sql.test.ts (17 går igenom, 15 föll utan migreringarna) |
| GDX-05 | RÄTTAD | Ett utgånget lås stoppar inte nästa start. | ediel-agt-run-lock-sql.test.ts (17 går igenom, 15 föll utan migreringarna) |
| PROD-147 | RÄTTAD | Låset släpps när körningen avslutas. | ediel-agt-run-lock-sql.test.ts (17 går igenom, 15 föll utan migreringarna) |
| PROD-171 | RÄTTAD | Den gamla körningen avbryts bara om den nya kan skapas. | ediel-agt-run-lock-sql.test.ts (17 går igenom, 15 föll utan migreringarna) |
| PROD-41 | RÄTTAD | Borttagning av systemtest sker i ett steg och bevis rörs inte. | ediel-r443-agt-maintenance.test.ts |
| PROD-27 | RÄTTAD | Testinställning och aktiv konfiguration byts i ett steg. | ediel-agt-run-lock-sql.test.ts (17 går igenom, 15 föll utan migreringarna) |
| PROD-99 | RÄTTAD | Båda meddelandetyperna får testinställning. | ediel-r443-agt-admin-history.test.ts, ediel-agt-run-lock-sql.test.ts (17 går igenom, 15 föll utan migreringarna) |
| PROD-170 | RÄTTAD | Vyn och starten säger till och blir inte klara när testinställningen använder en annan rutt än den som kontrolleras. | ediel-agt-start-one-way.test.ts |
| AGT-13 | RÄTTAD | Körningar med äldre eller längre versionsnamn visas i historiken. | ediel-r443-agt-admin-history.test.ts |
| PROD-189 | RÄTTAD | Starten räknar bara den aktör som bytet gäller. | r4456-z04-future-sweep.test.ts (6 går igenom, 2 föll före), ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-190 | RÄTTAD | Klar och stoppad räknas var för sig, efter genomgången. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-249 | RÄTTAD | Ogiltigt certifikat blir inte giltigt utan ny kontroll. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-126 | RÄTTAD | Rutter följer med när en aktörsprofil slås på igen. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-56 | RÄTTAD | Jobbet sparar vilken version som bedömdes och om en nyare ersatte den. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-287 | RÄTTAD | Byte av balansansvarig sker i ett steg. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-288 | RÄTTAD | Ruttguiden byter rutt och profil i ett steg. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före), ediel-route-wizard-mailbox-scope.test.ts |
| PROD-136 | RÄTTAD | Utgången profil eller rutt räknas inte som redo i databasen eller i valet av brevlåda. En rest: visningskontrollen i productionReadiness.part-2.ts har spår T; förslag nedan. Databasens spärr gäller redan. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-291 | RÄTTAD | Byte av brevlåda behåller sparat säkerhetsläge och certifikatkrav. | ediel-r4456-saved-utilts-route-encrypted.test.ts |
| PROD-250 | RÄTTAD | Ett tillfälligt läsfel stänger inte rutten. | r4456-recipient-directory-address.test.ts |
| PROD-264 | RÄTTAD | Uppdateringen är inte klar förrän slutbeskedet är sparat. | ediel-r443-certificate-inventory.test.ts |
| PROD-265 | RÄTTAD | Hittat men utgånget certifikat räknas inte som lyckat. | scheduled-certificate-refresh-recovery.test.ts, ediel-r443-certificate-inventory.test.ts |
| PROD-116 | RÄTTAD | Bevispaketet visar inaktuella prov, orsak och konfiguration i fil och PDF. | ediel-r443-actor-evidence.test.ts |
| PROD-281 | RÄTTAD | Ett fel i ett fall stoppar inte resten, och varje utfall loggas. | ediel-r443-actor-evidence.test.ts |
| AGT-17 | RÄTTAD | Texten säger Skickad först när meddelandet är skickat. | ediel-r443-actor-evidence.test.ts |
| PROD-20 | RÄTTAD | Aktörstestets åtgärder kräver testbehörighet, som databasen. | r4456-app-company-isolation.test.ts |
| GDX-09 | RÄTTAD | Direkt utskick från aktörstest kräver sändbehörighet i bolaget. | r4456-app-company-isolation.test.ts |
| PROD-186 | RÄTTAD | Den gamla kopplingen tas bort först när den nya är sparad. | ediel-test-run-link-replace.test.ts |
| PROD-45 | RÄTTAD | Bolag under uppstart går att välja. Stängda och pausade visas inte. Gränsen på 100 är borta. | ediel-test-center-company-choice.test.ts |
| PROD-16 | RÄTTAD | Siffran heter Skyddad regression och länkar till bolagens verkliga resultat. | ediel-test-center-company-choice.test.ts |
| AGT-03 | RÄTTAD | Tydlig länk till energitjänsteföretagens aktörstest. | ediel-approval-pages.test.ts |
| AGT-11 | RÄTTAD | Klart kräver en ifylld versionsbeteckning med siffra. Äldre beteckningar, som 1.0, godtas så att ägarens godkända väg fungerar. | r4456-company-new-business-gate.test.ts |
| PROD-44 | RÄTTAD | Kontrollsteget hämtar kvittot från föregående körning och stoppar om bolag, version eller adress skiljer sig. | production-certification-chain.test.ts, gridex-production-certification-e2e-regression.cjs. Arbetsflödet är inte kört mot produktion |
| AGT-06 | FINNS EJ | Funktionerna som läser och skriver anteckningsfältet (parseEdielAgtRunMetadata, buildEdielAgtRunNotes, mergeEdielAgtRunMetadata m.fl.) har ingen anropare. Bara validateL7PayloadPreflight används. Felet kan därför inte nås. | Sökning i app, lib, scripts och __tests__ |
| ONB-13 | VÄNTAR V | app/admin/ediel/readiness/page.tsx. | Förslag nedan |
| AGT-14 | VÄNTAR V | app/admin/ediel/readiness/page.tsx. | Förslag nedan |
| PROD-17 | VÄNTAR V | lib/ediel/actorTesting.ts. | Förslag nedan |
| AGT-07 | VÄNTAR V | lib/ediel/actorTesting.ts. | Förslag nedan |
| PROD-297 | VÄNTAR V | lib/ediel/actorTesting.ts och lib/platform/workQueue.ts. | Förslag nedan |
| PROD-166 | VÄNTAR V | lib/ediel/testing/tgtTestDataStore.ts. | Förslag nedan |
| PROD-67 | ÄGARBESLUT | Den gemensamma raden skapas med stoppet påslaget (globally_frozen = true). Läses den som den är stoppas alla utskick i alla bolag direkt. | Förslag nedan |
| FL-07 | ÄGARBESLUT | AI-lista kräver ett eget bevis och ingen väg skriver det. Ett sådant bevis får inte skapas utan ett verkligt prov. | Förslag nedan |

## Färdiga förslag för filer som ett annat spår har

- **AGT-01, rest (A):** `actions.part-4.ts:1111` ska skapa körningen genom `startEdielTestRun` i `lib/ediel/testing/startTestRun.ts`.
- **PROD-136, rest (T):** `productionReadiness.part-2.ts` ska bara räkna aktörsprofil och balansansvarig där `valid_from` har börjat och `valid_to` inte har passerat.
- **ONB-13 (V):** `readiness/page.tsx` ska hämta bolag på samma sätt som testcentret: status `active` eller `onboarding`, men inte livscykel `suspended`, `closing` eller `closed`.
- **AGT-14 (V):** samma sida ska filtrera på valt bolag eller delas i sidor, visa bolagets namn och säga till när läsningen misslyckas.
- **PROD-17 (V):** `actorTesting.ts` ska läsa `is_stale` och bara räkna aktuella resultat som godkända.
- **AGT-07 (V):** samma fil ska välja testfall efter bolagets roll. Energitjänsteföretag har E3 till E8 samt UE1 och UE2.
- **PROD-297 (V):** lägg till `closed` bland stoppade statusar i `actorTesting.ts` och `workQueue.ts`.
- **PROD-166 (V):** spara testdatans version på körningen vid start och läs den därifrån. Neka inaktiv testdata för nya körningar.

## Beslut för ägaren

- **PROD-67:** Ska det finnas en gemensam stoppknapp för alla bolag? Rekommendation: ja. Sätt först raden till avstängd i en migrering. Låt sedan `assertOutboundAllowed` och `canonical_tenant_operation_decision` läsa den, och stoppa om raden inte kan läsas. Ge superadmin en knapp med orsak och historik.
- **FL-07:** Ska AI-lista öppnas för produktion? Rekommendation: ge superadmin ett formulär som registrerar ett verkligt prov med referens och datum, genom `recordScopedEdielProductionEvidence`. Till dess är AI-lista spärrad.
