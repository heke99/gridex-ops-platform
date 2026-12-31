# Spår G: aktörstest och startkontroller

Av 66 fall är 63 rättade, 1 finns inte och 2 kräver ägarbeslut.

Inga verkliga aktörsintyg eller godkännanden är ändrade och ingen startspärr är borttagen. Superadmin räcker ensam som beslutsfattare. Migreringarna 20270120679500 till 20270120679507 är inte körda mot någon fjärrdatabas. Schemafil och databastyper är inte uppdaterade; det görs i det ordinarie exportflödet.

Före och efter: de nio provfiler som hör till certifikat, bevispaket, behörighet, testcentret och kopplingar gav 22 fel mot grenens startpunkt och inga fel efter rättningen. Siffror för databasproven står i tabellen. AGT-03, PROD-41, PROD-44, PROD-99, PROD-170 och PROD-221 har prov efter rättningen men ingen egen körning mot den gamla koden är sparad.

Kvar för samordnaren: registrera de nio migreringarnas kontrollsummor i migration-history-manifest.json och kör den ordinarie schemaexporten.

Bolagsgränsen: 20270120679505 rättar brister som bolagsprovet hittade. Testkörning, testinställning och ruttguide tog emot certifikat, motpart, transportprofil och brevlåda från ett annat bolag. Ruttguiden och balansansvarig prövade inte handläggarens rätt i databasen. Kontrolljobbet svarade olika för ett okänt och ett främmande jobb.

| Migrering | sha256 |
|---|---|
| 20270120679500_ediel_test_case_register.sql | 065b208142488a4b8d80600cb5b37d2ff98f33f7d649a5aa8c85d25f804b32f6 |
| 20270120679501_ediel_agt_test_run_lock.sql | 68dd89d5851647456e546c2312fdc87dd4722668a91ac31659d143fc88fb4677 |
| 20270120679502_ediel_test_settings_single_switch.sql | a8950a47e6f2d5d9fbec9e5e6834ff38fdc7ae27520aeb23d0d785425c331364 |
| 20270120679503_ediel_company_readiness_repairs.sql | bd0a8dbd039c009e81abfbaf0b8467520b347889df8edad019be9094348c00f5 |
| 20270120679504_ediel_wizard_and_brp_single_switch.sql | 68f9f645c25a648a4120c9a7f61d35e65d6376d7f05d1511092d44969d2fa376 |
| 20270120679505_ediel_test_and_route_references.sql | 00061ee5851c3ee0e815c594a8fbc87426847d6601b74e884922bf161afe4305 |
| 20270120679506_ediel_system_test_cleanup_and_settings.sql | 7fb946e5f064f15ab038e248d3cb88a6bfd18509210d27346bf4290c5157b13c |
| 20270120679507_registry_route_closure_keeps_company_live.sql | 78e20806451e531467c42df502910756b2268c5bb8ddecbccc719f3e4aaed3e1 |
| 20270120680380_tgt_run_data.sql | c0b35103166cf88c426a4d694acf0a623c6ac4a20dfbe86c78039f6497342d32 |

| Fall | Dom | Vad | Bevis |
|---|---|---|---|
| PROD-57 | RÄTTAD | Databasens testfall läses ur kodens lista och maskinbevis sparas även för systemtest och energitjänsteföretag. | ediel-test-case-register-sql.test.ts, ediel-tgt-run-evidence.test.ts |
| PROD-18 | RÄTTAD | UE1 och UE2 finns i databasens lista. | ediel-test-case-register-sql.test.ts |
| PROD-48 | RÄTTAD | Riktning, beroenden och de fall som saknades följer koden. | ediel-test-case-register-sql.test.ts |
| PROD-58 | RÄTTAD | L1 och L7 har samma förväntade svar som koden. | ediel-test-case-register-sql.test.ts |
| PROD-59 | RÄTTAD | Fall som börjar med eget utskick prövas steg för steg. | ediel-test-case-register-sql.test.ts |
| PROD-60 | RÄTTAD | Varianten läses ur underlaget i stället för en kolumn som ingen fyller i. | ediel-test-case-register-sql.test.ts |
| GDX-08 | RÄTTAD | Alla körningar får rätt regelversion; portalens beteckning sparas för sig. | ediel-test-case-register-sql.test.ts |
| PROD-148 | RÄTTAD | UE1 och UE2 får rätt provtyp redan när körningen skapas. | ediel-test-case-register-sql.test.ts |
| PROD-61 | RÄTTAD | Transportkvittens läses ur transportjournalen och bara för egna utskick. | ediel-test-case-register-sql.test.ts |
| PROD-28 | RÄTTAD | En körning går att avbryta även när konfigurationen har ändrats. | ediel-test-case-register-sql.test.ts |
| PROD-19 | RÄTTAD | Godkännandet prövar samma konfiguration som begäran. Regelversionen jämförs inte, så körningar och begäranden från före testregistret kan beslutas. Befintliga godkännanden rörs inte. | ediel-test-case-register-sql.test.ts, ediel-attestation-before-register-sql.test.ts |
| PROD-167 | RÄTTAD | Samma rättning som PROD-19. En väntande begäran för gammal konfiguration nekas. | ediel-test-case-register-sql.test.ts |
| PROD-272 | RÄTTAD | Avbrutna och underkända körningar kan inte ligga till grund för en begäran. | ediel-test-case-register-sql.test.ts |
| PROD-271 | RÄTTAD | En ändrad motivering med samma körning, fall och bevisreferens försvinner inte längre tyst. Den nekas och ingen ny begäran skapas. Den första begäran gäller. Samma begäran igen ger samma kvitto. | ediel-test-case-register-sql.test.ts |
| PROD-134 | RÄTTAD | Ett kvitterat utskick räknas som skickat. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| PROD-182 | RÄTTAD | Meddelande med underkänd syntax godtas inte som godkänt steg. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| PROD-202 | RÄTTAD | Även UTILTS bedöms bara på körningens egna meddelanden. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| FL-04 | RÄTTAD | Kvittens måste höra till rätt original även för UTILTS. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| V2-03 | RÄTTAD | UE1 och UE2 kräver portalens avslutande kvittens. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| V2-01 | RÄTTAD | Varianten kontrolleras även för Z13, Z15 och Z18. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| FL-05 | RÄTTAD | Ändrat facit syns på körningen och äldre körningar godkänns inte om av sig själva. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| PROD-181 | RÄTTAD | Stegen måste komma i rätt tidsordning. | ediel-tgt-evaluation-strict.test.ts (22 går igenom, 16 föll före) |
| PROD-221 | RÄTTAD | Tillfälliga fel underkänner inte körningen. Nästa hämtning fortsätter. | ediel-r443-system-test-mail-scope.test.ts |
| AGT-01 | RÄTTAD | En gemensam start (startTestRun.ts) och databasens lås för alla ingångar som används. De tre gamla åtgärderna createEdielTestRunAction, createEdielAgtOutboundCommandAction och createEdielAgtOutboundDraftAction användes inte av någon sida och gick förbi startspärren. De är borttagna. Filen är tillagd i den granskade listan över ingångar i ediel-normative-authority-guard.cjs. | ediel-agt-start-one-way.test.ts, ediel-agt-run-lock-sql.test.ts, r4456-app-company-isolation.test.ts |
| AGT-02 | RÄTTAD | Den oanvända åtgärden som startade alla testfall utan spärr är borttagen. Synka alla läser bara befintliga körningar och skapar inga nya. | ediel-agt-start-one-way.test.ts |
| AGT-05 | RÄTTAD | Lås och körning skapas i samma transaktion. | ediel-agt-run-lock-sql.test.ts (första mätningen: 17 gick igenom, 15 av dem föll utan migreringarna) |
| GDX-05 | RÄTTAD | Ett utgånget lås stoppar inte nästa start. | ediel-agt-run-lock-sql.test.ts (första mätningen: 17 gick igenom, 15 av dem föll utan migreringarna) |
| PROD-147 | RÄTTAD | Låset släpps när körningen avslutas. | ediel-agt-run-lock-sql.test.ts (första mätningen: 17 gick igenom, 15 av dem föll utan migreringarna) |
| PROD-171 | RÄTTAD | Den gamla körningen avbryts bara om den nya kan skapas. | ediel-agt-run-lock-sql.test.ts (första mätningen: 17 gick igenom, 15 av dem föll utan migreringarna) |
| PROD-41 | RÄTTAD | Status, kopplingar, steg, filer och revisionsrad ändras i en enda databastransaktion. En körning som redan är avbruten kan rensas klart. En körning med bevis eller intyg rensas aldrig. | ediel-agt-run-lock-sql.test.ts, ediel-r443-agt-maintenance.test.ts |
| PROD-27 | RÄTTAD | Testinställning och aktiv konfiguration byts i ett steg och på plats. Samma inställning igen ändrar ingenting. Ett nytt eller ändrat testpaket gör inte genomförda prov inaktuella. Ändras aktörstestets rutt berörs bara aktörstest när inställningen sparas. Kvar som förut: ändras bolagets egna rutter, profiler, brevlådor eller certifikat blir alla genomförda prov inaktuella genom bolagets gemensamma bild. Alla testpaket i leverantörens aktörstest byts tillsammans; nekas ett ändras inget. | ediel-agt-run-lock-sql.test.ts, ediel-r443-system-test-counterparties.test.ts |
| PROD-99 | RÄTTAD | Båda meddelandetyperna får testinställning. | ediel-r443-agt-admin-history.test.ts, ediel-agt-run-lock-sql.test.ts (första mätningen: 17 gick igenom, 15 av dem föll utan migreringarna) |
| PROD-170 | RÄTTAD | Vyn och starten säger till och blir inte klara när testinställningen använder en annan rutt än den som kontrolleras. | ediel-agt-start-one-way.test.ts |
| AGT-13 | RÄTTAD | Körningar med äldre eller längre versionsnamn visas i historiken. | ediel-r443-agt-admin-history.test.ts |
| PROD-189 | RÄTTAD | Starten räknar bara den aktör som bytet gäller. | r4456-z04-future-sweep.test.ts (6 går igenom, 2 föll före), ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-190 | RÄTTAD | Klar och stoppad räknas var för sig, efter genomgången. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-249 | RÄTTAD | Ogiltigt certifikat blir inte giltigt utan ny kontroll. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-126 | RÄTTAD | Rutter följer med när en aktörsprofil slås på igen. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-56 | RÄTTAD | Jobbet sparar vilken version som bedömdes och om en nyare ersatte den. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-287 | RÄTTAD | Byte av balansansvarig sker i ett steg. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före) |
| PROD-288 | RÄTTAD | Ruttguiden byter rutt och profil i ett steg. | ediel-company-readiness-repairs-sql.test.ts (25 går igenom, 15 föll före), ediel-route-wizard-mailbox-scope.test.ts |
| PROD-136 | RÄTTAD | Utgången rutt räknas inte som redo i databasen, i valet av brevlåda eller i startöversikten. Databasen räknar inte heller en utgången profil. En rest: visningen av aktörsprofil och balansansvarig i productionReadiness.part-2.ts har spår T; förslag nedan. Databasens spärr gäller redan. | ediel-company-readiness-repairs-sql.test.ts, ediel-go-live-expired-route.test.ts |
| PROD-291 | RÄTTAD | Byte av brevlåda behåller sparat säkerhetsläge och certifikatkrav. | ediel-r4456-saved-utilts-route-encrypted.test.ts |
| PROD-250 | RÄTTAD | Ett tillfälligt läsfel stänger inte rutten. | r4456-recipient-directory-address.test.ts |
| PROD-264 | RÄTTAD | Uppdateringen är inte klar förrän slutbeskedet är sparat. | ediel-r443-certificate-inventory.test.ts |
| PROD-265 | RÄTTAD | Hittat men utgånget certifikat räknas inte som lyckat. | scheduled-certificate-refresh-recovery.test.ts, ediel-r443-certificate-inventory.test.ts |
| PROD-116 | RÄTTAD | Bevispaketet visar inaktuella prov, orsak och konfiguration i fil och PDF. | ediel-r443-actor-evidence.test.ts |
| PROD-281 | RÄTTAD | Ett fel i ett fall stoppar inte resten, och varje utfall loggas. | ediel-r443-actor-evidence.test.ts |
| AGT-17 | RÄTTAD | Texten säger Skickad först när meddelandet är skickat. | ediel-r443-actor-evidence.test.ts |
| PROD-20 | RÄTTAD | Aktörstestets åtgärder kräver testbehörighet, som databasen. | r4456-app-company-isolation.test.ts |
| GDX-09 | RÄTTAD | Den åtgärd som skickade direkt från aktörstest utan startspärr är borttagen. Kvarvarande utskick går genom startspärren eller meddelandets vanliga skicka-knapp, som kräver sändbehörighet. | r4456-app-company-isolation.test.ts |
| PROD-186 | RÄTTAD | Den gamla kopplingen tas bort först när den nya är sparad. | ediel-test-run-link-replace.test.ts |
| PROD-45 | RÄTTAD | Bolag under uppstart går att välja. Stängda och pausade visas inte. Gränsen på 100 är borta. | ediel-test-center-company-choice.test.ts |
| PROD-16 | RÄTTAD | Siffran heter Skyddad regression och länkar till bolagens verkliga resultat. | ediel-test-center-company-choice.test.ts |
| AGT-03 | RÄTTAD | Tydlig länk till energitjänsteföretagens aktörstest. | ediel-approval-pages.test.ts |
| AGT-11 | RÄTTAD | Klart kräver en ifylld versionsbeteckning med siffra. Äldre beteckningar, som 1.0, godtas så att ägarens godkända väg fungerar. | r4456-company-new-business-gate.test.ts |
| PROD-44 | RÄTTAD | Kontrollsteget hämtar kvittot från föregående körning och stoppar om bolag, version eller adress skiljer sig. Kontrollsteget (tenant-admin-verify) kräver samma driftsatta commit som uppstartssteget (tenant-bootstrap). Driftsätts en ny version däremellan måste uppstartssteget köras om först. | production-certification-chain.test.ts, gridex-production-certification-e2e-regression.cjs. Arbetsflödet är inte kört mot produktion |
| AGT-06 | FINNS EJ | Funktionerna som läser och skriver anteckningsfältet (parseEdielAgtRunMetadata, buildEdielAgtRunNotes, mergeEdielAgtRunMetadata m.fl.) har ingen anropare. Bara validateL7PayloadPreflight används. Felet kan därför inte nås. | Sökning i app, lib, scripts och __tests__ |
| ONB-13 | RÄTTAD | Även bolag under uppstart går att välja. Avstängda, stängda och arkiverade bolag är spärrade. | ko3-readiness |
| AGT-14 | RÄTTAD | Status och aktiva lås delas upp i sidor med bolagsnamn. Läsfel visas per del. | ko3-readiness |
| PROD-17 | RÄTTAD | Historiken behåller godkända prov. Sammanräkningen räknar bara aktuella resultat. | ko3-actor-testing |
| AGT-07 | RÄTTAD | Energitjänsteföretag räknar E3 till E8 samt UE1 och UE2. Elhandlarens prov är oförändrade. | ko3-actor-testing |
| PROD-297 | RÄTTAD | Stängt bolag visas som blockerat även vid tidigare drift. Arbetskön leder till historiken. | ko3-actor-testing, ko3-work-queue |
| PROD-166 | RÄTTAD | Importens version och innehåll sparas per bolag och körning vid start. Inaktiv import stoppar en ny körning. | ko3-tgt-data, ko3-tgt-sql |
| PROD-67 | ÄGARBESLUT | Den gemensamma raden skapas med stoppet påslaget (globally_frozen = true). Läses den som den är stoppas alla utskick i alla bolag direkt. | Förslag nedan |
| FL-07 | ÄGARBESLUT | AI-lista kräver ett eget bevis och ingen väg skriver det. Ett sådant bevis får inte skapas utan ett verkligt prov. | Förslag nedan |

## Färdiga förslag för filer som ett annat spår har

- **PROD-136, rest (T):** `productionReadiness.part-2.ts` ska bara räkna aktörsprofil och balansansvarig där `valid_from` har börjat och `valid_to` inte har passerat.

## Kö 3

Tretton nya prov visade felen före rättningen och gick igenom efteråt. Två lokala databasprov kontrollerar att en nekad start inte lämnar någon körning, att en tidigare godkänd körning behåller sin status och att bara tjänsterollen kan läsa den sparade importen. Testerna använder konstgjorda underlag.

Migrering 20270120680380 sparar valet för nya systemprov och aktörsprov i samma transaktion som körningen. En körning utan importerad testdata fortsätter med inbyggda data. Äldre körningar saknar sparad version och får ingen konstruerad historik. Tabellen är bolagsbunden. Funktionen är en privat trigger utan anropsrätt för klienter. Inga befintliga provresultat eller godkännanden skrivs om.

## Beslut för ägaren

- **PROD-67:** Ska det finnas en gemensam stoppknapp för alla bolag? Rekommendation: ja. Sätt först raden till avstängd i en migrering. Låt sedan `assertOutboundAllowed` och `canonical_tenant_operation_decision` läsa den, och stoppa om raden inte kan läsas. Ge superadmin en knapp med orsak och historik.
- **FL-07:** Ska AI-lista öppnas för produktion? Rekommendation: ge superadmin ett formulär som registrerar ett verkligt prov med referens och datum, genom `recordScopedEdielProductionEvidence`. Till dess är AI-lista spärrad.
