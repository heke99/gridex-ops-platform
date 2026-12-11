# Rättnings- och byggplan (godkänd av ägaren 2026-12-07)

Underlag: `underlag/` innehåller de sex skrivskyddade granskningarna från 2026-12-07 (A regelanvändning och effektivitet, B produktionsberedskap, C1/C2 ombudets in- och utgående kedja, D dataattribution, E hårdkodade regelvärden i SQL), utöver `../granskning-main-f7d0e58/`.

# Rättnings- och byggplan: Gridex OPS som Ediel-ombud för flera elhandlare

## Bakgrund

**Underlag**
- Granskning 2 (main f7d0e58) hittade 175 fel: 40 HÖG, 98 MEDEL och 37 LÅG. Underlaget ligger i `quality/audits/ediel-regelgranskning-2026-12-03/granskning-main-f7d0e58/`:
  - `FELREGISTER.md`;
  - `FLODESKARTA.md`;
  - `GRANSKNING_EGNA_DOKUMENT.md` (matrisfynd N01–N22 utöver M1–M11, och dokumentfel D01–D51).
- Tre nya skrivskyddade granskningar gjordes 2026-12-07:
  - **A. Regelanvändning och effektivitet.**
    - En Z04 tokeniseras 25–35 gånger. Det finns 14 tolkare i TS och 5 i SQL.
    - Bolaget slås upp två gånger, och affärseffekter skrivs av två ägare (S1 och S2).
    - Fältregler finns i fyra lager.
    - Död kod: 42 filer utan importörer och omkring 30 tabeller som bara finns i migreringar.
    - En trigger söker igenom alla rader, och kvittensuppslag saknar index.
  - **B. Produktionsberedskap.** Systemet kan inte köra Ediel i produktion ens om alla regelfel rättas:
    - grindarna saknar skrivare och är bundna till release-SHA:n;
    - ombud kan inte läggas in via appen;
    - förtroendet för certifikat publiceras bara av en databasroll (NOLOGIN), med inbakad CRL;
    - sändningen stoppas av LIMITED_PILOT;
    - larm saknas;
    - AGT kan inte köras via 21660.
  - **C och D. Ombud och dataattribution.**
    - PRODAT kopplas korrekt till bolag.
    - APERAK och CONTRL väljs efter UNB-mottagaren i S1.
    - NAD+FR faller tillbaka till 21660.
    - `ediel_brp_settings` kan läsas av alla bolag.
    - Mätvärden kopplas till den som äger mätpunkten nu, inte till leveransperioden. En ny kund på samma mätpunkt kan inte läggas upp.
    - Fullmakter från webben blir `signed` på webbplatsens påstående.
    - Identiteter lagras i olika format.

**Ägarens krav**
- Stegen görs i ordning utan fasta datum: ett steg börjar när det förra är klart.
- En central regelkälla där systemet vet vad varje regel är och gör.
- Fullmakter, Ediel-meddelanden och mätvärden ska tolkas och kopplas rätt för alla elhandlare bakom ombudet.
- Systemet ska vara effektivt och smart, och fungera i drift.

**Ägarbeslut**
- TR-09: alla kvittenser sänds utan S/MIME men med TLS. UTILTS-affärsmeddelanden behåller S/MIME (beslut 2026-12-07). PRODAT krypteras.
- Z14: påminnelsen efter 24 h är intern och stängs när Z14 kommer.
- Z04L: 24 h för bara Z03L, från 2026-12-31.
- Energidelning som elhandlare hanteras manuellt från 2027-01-01. Avdraget görs retroaktivt.
- DGI startar först när rollen är verifierad.
- E74 och S07 avgörs manuellt.
- Motpartsrutter, certifikat och förtroende delas på ombudsnivå. Bilaterala överenskommelser hålls per bolag och motpart.
- Matrisens omgång 20 körs i bakgrunden från steg 2.

**Mandat**
- Jag tar över alla filer, claimar och får ändra masterplanen.
- Jag mergar själv efter grön CI och två oberoende granskare.
- Ingen produktionsdeploy, inga MCP-anrop och inga marknadsutskick.
- Migreringar bara framåt. RLS och tenant-isolering försvagas aldrig.

## Målbild

### Kedjan, där varje steg har en ägare

| Steg | Mål | Problem i dag |
|---|---|---|
| Ta emot | `edielMailboxPoller` med lease och hjärtslag och satt `maxDuration`. Råposten lagras i teknisk förvaring (`company_id` NULL). | Lease på 30 min, IMAP städas aldrig |
| Dekryptera | Ombudets plattformsnyckel väljs på utfärdare och serienummer och cachas. Nyckeln ger aldrig bolag. | `limit(50)` P12, förattribuering |
| Tolka en gång | Memoiserad `ParsedInterchange`. En post per UNH. Tokens sparas och SQL läser dem. | 25–35 tokeniseringar, flera UNH hålls |
| CONTRL | Ombudsnivå, innan bolaget är känt, med vänd UNB (21660) | En UNB-dubblett ger APERAK 103 |
| Bolagsval | `core/tenantResolver.ts` en gång per UNH. Affärsmeddelanden väljs på NAD+DO/MR, kvittenser på reservationen i `ediel_reserve_wire_reference_namespace_v1` (med `company_id`). Aldrig på UNB, brevlåda eller certifikat. | Två lösare, A väljer på UNB |
| Validera | `rulesForStage('validering', scope, at)` plus bolagets bilaterala överenskommelser | Fyra lager, kodlistor på 4–5 ställen |
| Besluta och verka | S2 är enda effektägare. En kvittenstillämpare. | S1 skriver också effekter, kvittenseffekten tillämpas två gånger |
| Kvittera | Ur regelns `vidFel` | Strängheuristik |
| Sända | Valideras när det byggs, med förseglat vittne. Transporten kontrollerar vittnet. | Valideras om flera gånger |

### Regelregister

**Handskrivna regler**
- En regel per fil i `lib/ediel/rules/<kategori>/<id>.ts`, skapad med `defineRule`.
- Metadata:
  - `id`, `namn`, `beskrivning` och `gor`;
  - `kategori` och `steg`;
  - `scope`: familj, meddelanden, varianter, roller (DDQ, DGI, OMBUD) och riktning;
  - `perioder`: giltighet, parametrar, säkerhet, källa med citat, matris-ID och `lage` (`logg`, `aktiv` eller `manuell`);
  - `vidFel`: ERC, A903, A904, A905, A902, 531, UCI eller IGNORE;
  - valfritt `kraverBilateral` och `helgflytt`.
- `evaluate(fakta, params, at)` är en ren funktion, så det uppstår inga cirkulära importer.

**API**
- `getRule`, `param`, `rulesForStage`, `evaluateRule` och `explainRule`.
- Varje kvittens, uppgift och hållning sparar `ruleId` och `editionHash`.
- En regelkatalog visas i admin.

**Genererade data**
- Källan är den låsta exporten efter omgång 20. Resultatet skrivs till `generated/*.json` med manifest.
- Likadana rader i 26.A och 27.A slås ihop till en regel med två perioder.
- UTANFÖR tas aldrig med.
- Laddaren läser JSON genom `require.extensions`.

**SQL**
- `gridex_ediel_rules.editions` är oföränderlig.
- `param(rule_id, key, at)` är STABLE SECURITY DEFINER med låst `search_path`.
- Utgåvan publiceras med en genererad framåtmigrering, enligt mönstret i `generate-ediel-common-header-source.cjs`.
- Beredskapen kräver att DB-hashen är lika med registrets hash.

**CI**
- `check-ediel-rule-registry`.
- Literalvakten (`ediel-normative-authority-guard`) i CI, med spärrhake för TS och nya migreringar.
- `ediel-conformance` som skriver `STATUS.json` med spärrhake.
- En spärrhake för död kod och tabeller.
- En importvakt: `lib/inbound-mail` får inte importera affärseffekter.

### Ombudsmodellen

- **Plattformsaktören.** 21660 och 92825 läses ur plattformsaktören och står aldrig som literaler. Det finns en delad brevlåda per miljö.
- **Ombudsnivå.** Rutter, mottagarcertifikat, förtroendeankare och CRL hålls per motpart × miljö.
- **Per bolag:**
  - juridiskt id och roller med giltighet;
  - `ediel_transport_agent`-relationen, med EDI-avtal, mandat och Svk-godkännande;
  - BRP och kapabiliteter;
  - `tenant_bilateral_agreements`.
- **Gridex EL AB** har samma juridiska id som transport-id och ingen relation. Samma regler gäller.
- **Okänd mottagare:**
  - meddelandet går till teknisk förvaring, som bara plattformsadmin ser;
  - en främmande NAD+DO ger APERAK 42/208;
  - "Tilldela bolag" loggas.
- **Utgående:**
  - NAD+FR/MS är alltid det juridiska id:t, och bygget stoppas om det saknas;
  - UNB bär transport-id:t;
  - From är brevlådans adress;
  - referenser reserveras med `company_id`.

### Dataattribution

**Fullmakt**
- `company_id` är obligatorisk, med FK till kund och mätpunkt eller anläggning. Fullmakten har scope och giltighetstid.
- Den blir `signed` först när signaturen har verifierats på serversidan och undertecknarens id är lika med kundens.
- Återkallelse sätter `revoked_at` och återkallar scope.
- Z03 kräver en aktiv fullmakt för samma bolag, kund, mätpunkt och scope, både i TS och i SQL.

**Identitet**
- En normaliseringsfunktion: SE2 med 12 siffror och kontrollsiffra, SE1 med 10 siffror, och samordningsnummer.
- Den normaliserade formen är unik per bolag. Z03 sänder den, och Z04 jämförs med den.

**PRODAT:** varje objekt (LIN) stämplas för sig.

**Mätvärden**
- En mätpunkt är en fysisk punkt per bolag.
- Kunden kopplas genom tidsbundna leveransperioder, DGI genom tillståndsperioder.
- Värdet knyts till perioden när det lagras. Utanför en period blir det E50 eller karantän.
- Portal och export snittar mot läsarens perioder.

### Drift

**Grindarnas sex indata får var sin skrivare**
1. CI skriver releasekvittot efter deploy.
2. Onboarding-RPC:n skriver kapabiliteterna.
3. Onboarding-RPC:n skriver identiteten.
4. Beviset binds till ett förmågefingeravtryck i stället för SHA.
5. Ett självtest skriver beviset.
6. Hälsocron skriver beredskapen.

**Förtroende och CRL**
- Föreskrivna kvittenser spärras aldrig av pilotläge.
- CRL ligger som egna CA-signerade ögonblicksbilder, som hämtas automatiskt. Misslyckas hämtningen används föregående CRL och larm går.

**Larm** för cron, pollning, certifikat, CRL, köer, 30-minutersfristen och andelen negativa kvittenser.

**Operatörsåtgärder:** tilldela bolag, köa om, lösa ouppklarade, avgöra `delivery_uncertain` och rätta UTILTS.

## Steg (i tur och ordning: nästa steg startar när "klart när" är uppfyllt)

Inom ett steg körs små PR:er parallellt i egna worktrees, med en skrivare per fil. Lagdatumen styr ordningen men inte tiden:
- 2026-12-31 ligger i steg 2;
- 2027-01-01 ligger i steg 3;
- 2027-04-01 ligger i steg 5→6→7;
- 2027-07-01 ligger i steg 13.

### Steg 1. Säkerhet och tenant-isolering

**Ändringar**
- **RLS och tjänsteroll**
  - RLS per bolag på `ediel_brp_settings`.
  - Ett CI-test fångar `USING (true)` på bolagstabeller.
  - Obligatoriskt bolagsfilter i oskyddade funktioner i `transport/index.part-1.ts` och `index.part-2.ts`. Döda varianter tas bort.
- **En kvittenslösare**
  - `lib/inbound-mail/inboundTenantResolver.ts` slutar läsa UNB.
  - Den delegerar till `core/tenantResolver.ts` och slår upp via namnrymdsreservationen.
- **Index och trigger**
  - Index för kvittensuppslag och för `ediel_business_references` på referens.
  - En timeout ger hållning med orsak, inte tomt svar.
  - Triggern i `20260930171116` får en engångsmärkning av gamla rader och därefter ett indexuppslag.
- **Förvaring**
  - Dekrypteringen ger aldrig bolag.
  - Förvaringen visar inga förslag från andra bolag.
  - Identiteten prövas mot meddelandets tid.
  - En okänd kod får rollkontrollen att stoppa.
- **Utgående**
  - NAD+FR/MS utan reserv (`prodat/builders/profileRenderer.ts:226`, `prodat/compatAdapter.ts`).
  - 21660 och 92825 läses ur plattformsaktören.
  - Testcentrets överstyrning tas bort ur produktionsvägen, med en importvakt.
- **Fullmakt och identitet**
  - Normaliseringsfunktionen.
  - Z03 kräver giltig fullmakt i TS och SQL.
  - Webbplatsens påstående ger `pending_verification`.
  - SE2 sänds normaliserad.
- **Mätvärden**
  - Portal-bundle och export snittas mot leveransfönster.
  - `importUtiltsMeteringValue` slutar skriva och skapar i stället hållning och uppgift.
  - Tyst bortfall av en ny kund ger en uppgift.

**Fel-ID:** G2-D-TENANT-ACK-OMBUD, G2-SE2-SAND, G2-FELADRESS, plus de nya fynden C, D och A/B (trigger, index, testcenter).

**Klart när**
- Noll `USING (true)` på bolagstabeller med Ediel-data.
- Noll tjänsterollsfrågor utan bolagsfilter i `lib/ediel` och `lib/inbound-mail`, kontrollerat i CI.
- En enda kvittenslösare.
- EXPLAIN visar indexuppslag för triggern.
- En Z03 utan giltig fullmakt kan inte köas.

### Steg 2. Regelgrund och regler med datum 2026-12-31

**Ändringar**
- **Död kod tas bort först:**
  - 42 filer utan importörer;
  - 25 filer som bara tester använder;
  - transitivt döda moduler: `rulebook/index`, `ackRules`, `aperakRulebook`, `contrlRulebook`, `autoAckOrchestrator`, `inboundOrchestrator` och döda exporter i `orchestrator.ts`.
- **Registret** med metadata, `explainRule`, ID-schema (unikt `befintligt_id`, annars ankare med flik och rad, alias med namnrymd) och genererat index.
- **Facit:** den låsta v54-exporten med sha256 i `quality/sources/ediel-regelmatris-v54/`. STATUS-baslinjen tas ur jämförelsen.
- **SQL:** `gridex_ediel_rules.editions` och `param()`.
- **Kalender:** helgdagar 2026–2030 och `rules/calendar/sfs1930_173.ts` som enda ställe för helgflytt. `ediel_market_calendar_entries` fylls ur utgåvan.
- **Regler:**
  - **Kvittensfrist 30 min:** de 7 ställena i TS och intervallen i SQL ersätts av `param()`. Målet på 3 min mäts.
  - **Z04L (bara Z03L):**
    - 3 dagar med helgflytt till och med 2026-12-30;
    - 24 h från 2026-12-31;
    - ankaret är leveranstiden för Z03L, märkt HÄRLEDD.
  - **Z14:** påminnelsen stängs när Z14 kommer.
  - **EU 2026/855:**
    - bindningstid, brytavgift och `current_supplier_*` blir en informationsuppgift i stället för en spärr (`supplierSwitchOrchestration.ts:71-113` och en ny migrering);
    - kundbesked när Z03C inte går igenom.
  - **TR-09:**
    - alla kvittenser utan S/MIME men med TLS;
    - spärren tas bort i `sendContextConsistency.ts:247-252`, `transport/index.part-2.ts:473-491` och `stage_v1`;
    - UTILTS-affärsmeddelanden behåller S/MIME;
    - det låsande testet skrivs om.

**Fel-ID:** C1-Z04-BEVAKNING, G-Z04L-24H, C1-HELGDAG, G2-BINDNINGSTID-SPARR, G2-KUNDBESKED-ANNULLERING, A-SMIME-KVITTENS och A-KVITTENSKLOCKOR (delvis).

**Klart när**
- `explainRule` svarar för varje regel.
- Registret, literalvakten och spärrhaken för död kod är gröna. 0 filer utan importörer.
- DB-hashen är lika med registrets hash.
- Tidsresan 2026-12-28 till 2027-01-04 ger rätt frister:
  - Z03L mottagen 12-28, 12-29 eller 12-30 har frist 2027-01-04;
  - Z03LK och Z03C bevakas inte.

**Parallellt i bakgrunden från steg 2 (ägarbeslut):** matrisens omgång 20, se steg 5.

### Steg 3. Lagkrav från 2027-01-01 i OPS

**Ändringar**
- **Energidelning som elhandlare**
  - Register och ärendetyp: anmälan, granskning, komplettering och bekräftelse. RLS per bolag.
  - Dataskydd: ändamål, rättslig grund, gallring via `lib/gdpr`, revisionslogg och roller.
  - Spärren för automatiskt avdrag och för DGI ligger kvar.
- **Uppsägning:** anmälan till nätet samma dag, som uppgift och bevakning.
- **BRP-bortfall**
  - Registrering och en frist på tio vardagar, högst femton kalenderdagar.
  - Månadsspärren för Z09B får undantag för återställning och för fallet efter sen Z04 (ny migrering över `20260930200545`).
- **Anvisad leverantör:** notis till kunden direkt, därefter kvartalsvis.
- **Ombudets avtal**
  - Relationen får EDI-avtal, mandat per roll och Svk-godkännande.
  - `ombud_status_change` kräver ny AGT.

**Fel-ID:** V2-ED-DDQ (manuell del), G2-UPPSAGNING-2027, G2-BRP-BORTFALL, C2-Z09B, G2-ANVISAD-INFO och G2-D-OMBUD-AVTAL.

**Klart när**
- Varje rutin kan utföras i admin för X och Y utan SQL.
- Ägaren har godkänt dataskyddsnoteringen.
- Tidsresan 2026-12-31/2027-01-01 är grön.

### Steg 4. Drift som tål deploy

**Ändringar**
- **Grindar**
  - CI skriver releasekvittot.
  - Beviset binds till förmågefingeravtrycket: utgåvehash, rulepack-hash, migreringshuvud och hash av Ediel-bundlen. Ändras i TS och i SQL `20260930145202`.
  - Ett självtest skriver beviset, och hälsocron skriver beredskapen.
  - Fram till steg 12 skrivs kapabiliteter och identitet via en adminåtgärd med revisionslogg.
- **LIMITED_PILOT**
  - Kvittenser spärras aldrig.
  - Pilotbeviset får en skrivare.
  - `blocked`, `failed` och `delivery_uncertain` kan köas om med nytt UNB/0020.
- **Automationsaktören** kontrolleras per bolag i beredskapen.
- **Förtroende**
  - En utgåva per motpart × miljö, publicerad med fyra ögon via SECURITY DEFINER.
  - CRL som egna ögonblicksbilder. Hämtningen sker med tillåtelselista, storleks- och tidsgräns och kontroll av CA-signaturen. Föregående CRL används med larm om hämtningen misslyckas.
  - Klartext med larm när mottagarcertifikat saknas (T A.3.2.1).
  - Mottagarcertifikat uppdateras proaktivt.
  - Nyckelcache.
  - `openssl` verifieras i bygget, eller byts mot ren JS bakom samma gränssnitt.
- **Cron och transport**
  - Ediel-cronerna får `maxDuration`, och leasen blir kortare än den.
  - IMAP arkiveras. SMTP stryps per motpart.
  - From är brevlådans adress.
  - Testbrevlådan pollas av cron, och testflaggan styr inte korrelationen.
- **Larm och operatörsåtgärder**
  - Larmen och de fem operatörsåtgärderna. Beredskapen blockerar bara på poster som en åtgärd kan stänga.
  - `platformGoLive.ts` visar läsfel.
  - Gallringen får golv och tak.
  - Motorversionen läses ur registret.
- **Native CI** körs på main med tester för flera bolag.

**Fel-ID:** A-CRL-HAMTNING, G2-TLS-KLARTEXT, A-CERT-SERIAL, A-CERT-POLICY, G2-A-KATALOG-IDENTITET, A-SMTP-FROM, A-TESTFLAGGA-KORR, G2-A-OMSANDNING-UNB, plus nytt B.

**Klart när**
- En deploy med oförändrat fingeravtryck stoppar inget.
- CRL förnyas utan människa.
- Kvittenser går ut i pilotläge.
- Alla sex grindindata har en skrivare.
- Varje larm har utlösts i test.

### Steg 5. Matris omgång 20 (startas i bakgrunden från steg 2 och avslutas här)

**Ändringar**
- M1–M11 och N01–N22 rättas:
  - polaritet;
  - syntaxfel ger CONTRL;
  - omöjliga intervall;
  - 26.A-rader får slutdatum 2027-03-31;
  - S17 gäller januari–mars;
  - sistahand från 2027-07-01;
  - nätets, BRP:s, eSetts och gasens krav flyttas till UTANFÖR.
- Två oberoende granskare.
- Låst export på main. Jämförelsen körs om och ger en ny baslinje.
- Kvittensens version under övergången 04-01 till 04-14 avgörs ur källan (D35).

**Klart när**
- Inga omöjliga intervall och inga 26.A-rader utan slutdatum.
- Ingen rad har både "ingen kontroll" och ERC 41/42.
- Generatorn kan torrköras med bara granskade `overrides`.

### Steg 6. Generering, en fältkälla och SQL-utgåva

**Ändringar**
- **Generator och självkontroll**
  - `scripts/generate-ediel-rules.cjs` skriver `generated/*.json`.
  - `ediel-conformance` och tabelldrivna TF1, TF2 och TF3 körs mot de riktiga tolkarna och byggarna.
- **En fältkälla.** Följande ersätts av registret och tas bort i samma PR:
  - `fieldMatrix.ts` (drift i S06 och S08);
  - `prodat26AFieldMatrix.ts`, `prodatProductScope.ts` och `canonicalPolicyFieldValidator.ts`;
  - kodlistorna för UTILTS och `mapEdielError.ts`;
  - `deadlinePolicy.ts` och versionerna i `guideRegistry.ts` och `versionSelector.ts`;
  - `validatorLegacy.ts`.

  Ordningen följer antalet anropare: `deadlinePolicy` först och `prodat26AFieldMatrix` (77 anropare) sist. Avvisningar på fysisk nivå blir ett tabelldrivet register.
- **SQL**
  - De cirka 13 funktionerna med E2SE6A och de cirka 18 med BPI läser `param()`.
  - Ersatta definitioner tas bort.
  - Varje SECURITY DEFINER får ett native test med två bolag.
- **Utrullning:** en regel som ger fler negativa kvittenser körs först i läget `logg` och blir `aktiv` efter jämförelse.
- **Kriterium för omslag `logg` → `aktiv`:** regeln har mätts i minst 14 dagar i `ediel_rule_log_measurements` (adminsidan `/admin/ediel/rule-log`), och varje "skulle avvisa" i perioden är granskat som ett verkligt fel. Annars får regeln en rad i `MOTSAGELSER.md` och stannar i `logg`.

**Fel-ID**
- **PRODAT mottagning:** C2-217-254-KOD, V2-KODLISTA-MOTT, V2-313, V2-Z15-C829, C2-X1131, C2-Z02-MOTTAG, V2-Z06-A904, G2-REG2-242, G2-FELKOD-41-42, G2-233-209, V2-205, V2-227, C1-SE2, V2-260, G2-PRODAT-BILAGA4, G2-SG14-KARDINALITET, C2-GEMEN, C2-L654Q, G-26A-REVISION, V2-311-312, G-UTGANGEN-VERSION, V2-Z14-MOTT, V2-SEND-KODLISTA, G2-STRUKTUR-MAX, G2-Z06-210, G2-Z10M-214, C2-Z10M, E-Z10-224-225.
- **UTILTS mottagning:** F-313, F-OANVANT-X, F-202, F-311, F-311-BPI, F-312, F-223, F-254-513, F-264, F-502, F-506, F-509, F-511, G2-UTILTS-UNH-KATALOG, G2-UTILTS-BILAGA1, G2-ELEMENT-MOTT, E-UTILTS-KODLISTOR, G2-UTILTS-508-UPPLOSNING, G2-UTILTS-FRAMTID, G2-S05-PROCESSTYP, G-E16-E31T-BPI.

**Klart när**
- Literalvakten visar 0 för E2SE6A, BPI och ERC utanför `rules/` och genererade SQL-block.
- De gamla katalogerna är borttagna.
- Alla byggbara 26.A-rader är OK eller undantagna med skäl.
- DB-utgåvan är lika med kodens utgåva.

### Steg 7. PRODAT 27.A

**Ändringar**
- **Versionsregeln BD-01 har tre perioder:**

  | Period | Gridex sänder | Gridex tar emot |
  |---|---|---|
  | Till och med 2027-03-31 | E2SE6A | E2SE6A |
  | 2027-04-01–04-14 | E2SE7A | E2SE7A och E2SE6A |
  | Från 2027-04-15 | E2SE7A | E2SE7A |

- Kvittensens version enligt steg 5.
- Fältdata för 27.A aktiveras via perioder.
- S19 och Z13S–Z18S finns, men spärras av förmågan tills DGI är verifierad.
- `buildProdat.ts:194` och `versionSelector.ts:45,61` läser bara registret.
- Provregistret rättas.
- TGT körs innan perioden aktiveras.
- **Reservplan:** en felaktig regel sätts i läget `logg`, och meddelandet hålls med larm.

**Fel-ID:** 27A-GLOBAL, G-PROVREGISTER, G2-A-BILAGA5-PROV. G-S19-ENERGIDELNING-PRODAT och V2-ED-DGI förbereds.

**Klart när**
- Tidsresan 03-31, 04-01, 04-14 och 04-15 är grön för X, Y och Gridex.
- 27.A-raderna är OK i STATUS.
- TGT är godkänd.
- Det finns ingen `if (date >= …)` i någon motor.

### Steg 8. En inkommande kedja med en ägare per steg

**Ändringar**
- **Tolkning och CONTRL**
  - `ParsedInterchange` ersätter 14 tolkare. SQL läser sparade tokens, så de 5 tokeniserarna blir en.
  - Flera UNH delas upp. CONTRL ges på ombudsnivå. Bolaget väljs en gång per UNH.
- **S1 blir bara transport**
  - Bort: `updateBusinessStatusFromInbound`, `productionInboundDecisionEngine` och skuggan och spåret i `decisionEngine`.
  - S2 blir enda effektägare. En kvittenstillämpare. UTILTS-runtime körs en gång.
- **Register och städning**
  - Ett register för födelseprofiler.
  - En matchare.
  - `kernelLegacy` och `inboundBusinessStateMachineLegacy` går upp i sina ersättare.
  - Grenar som inte går att nå tas bort, liksom tabeller som bara finns i migreringar, efter kontroll av `pg_depend`.
- **Utgående:** validering en gång och förseglat vittne.

**Fel-ID:** A-UNB-DUBBLETT, A-BLANK-CRLF, A-NUM-NOLLOR, G2-UNA-SAKNAS, A-UNB-ELEMENT, V2-UNOC, A-CONTRL-UNH, A-CONTRL-0026, E-FEL-MOTTAGARE-208, V2-BLANDADE, G2-D-ACK-ERC-KATALOG, G2-UTILTS-DOKID-UNIK, A-KVITTENSKLOCKOR (3 min).

**Klart när**
- Prestandabudgetarna håller i testerna.
- Importvakten är grön.
- Spärrhakarna har minskat.
- E2E-fall 1–7 är gröna.

### Steg 9. Dataattribution

**Ändringar**
- **Fullmakt**
  - `company_id` NOT NULL och FK till mätpunkt eller anläggning, med backfill och avvikelserapport.
  - Livscykeln får `revoked_at` och återkallade scope.
  - DB-kontrollen för Z03 prövar scope, utgång och mätpunkt.
  - Nätägarens bevispaket väljer ett giltigt dokument från samma anläggning.
- **Identitet**
  - Befintliga värden normaliseras i en backfill.
  - Dubbletter listas för manuell sammanslagning, utan automatik.
  - Normaliserad identitet blir unik per bolag.
- **PRODAT:** varje objekt stämplas för sig.
- **Mätvärden**
  - Kunden kopplas via leveransperiod, DGI via tillståndsperiod.
  - Värdet knyts till perioden vid lagring. Utanför en period blir det E50 eller karantän.
  - En ny kund på samma mätpunkt fungerar.
  - UTILTS utan E66 kräver entydig matchning med period.
- **Avdrag för energidelning:** min(andel × inmatning, uttag) per kvart, med de fyra undantagen. Retroaktivt från 2027-01-01, med rättelsefaktura.
- **Kontroller:** daglig mätvärdeskontroll och efterlysning av saknade serier.

**Fel-ID:** G2-UTILTS-E10-E50, G2-DGI-HOLD, G2-ELHANDEL-KONTROLLER, G2-SAKNADE-SERIER, G2-D-Z15-DYGNSSKIFTE, G2-RADERING-TILLSTAND, V2-ED-DDQ (avdrag), plus nytt D.

**Klart när**
- E2E-fall 4, 5 och 8 är gröna.
- Inga mätvärden utan period och inga fullmakter utan bolag.
- Identitetsdubbletterna är lösta eller listade.
- Ägaren har godkänt dataskyddsnoteringen för backfillen.

### Steg 10. Kvittenser och mottagningsbeslut

**Ändringar**
- APERAK byggs ur `vidFel`, utan strängheuristik.
- APERAK-innehåll:
  - A903 100–110;
  - A905 kortas till 70 tecken;
  - DTM51 kvitteras;
  - 327 som period ger 40/109;
  - fältfel i Z05H ger negativ APERAK;
  - korrelationsfel ger 42/226, 42/325 eller 42/223;
  - DTM137 i normaltid och SG4 begränsas i dubblettsvaret.
- UTILTS-APERAK får rätt DOC och A509.
- UTILTS-ERR får rätt ordning och 531 per IDE.
- AI-listor med avslutande semikolon tas emot.

**Fel-ID**
- **PRODAT:** E-A903-KODER, G2-E6-A905-KAPNING, G2-DTM51-DUBBEL, G2-D-327-PERIOD-109, G2-Z05H-FALTFEL, V2-KORRELATION, G2-DUBBEL-LI, E-A905-KUNDID, E-DUBBLETT-SG4, E-DTM137-SOMMARTID, V2-Z14VH-321, G2-E22-302, G2-D-Z15C-693.
- **Masterdata, produktion och BRP:** E-AI-HUVUD-SEMIKOLON, G2-AI-TACKNING, G2-Z06E-ICKEDOD, V2-Z06E-UD, G2-Z04D-319, G2-GRIDEX-319, G2-Z05-BRP.
- **UTILTS och avräkning:** E-UTILTS-DOC-SVK, E-UTILTS-A509-ROLL, G-E7-UTILTS-531-ORDNING, F-ERR-MOTTAG, F-ERR-531, G2-KVITTENS-PER-IDE, F-516-AGG, F-E87, F-SG5-999, F-E10, F-PRODKATALOG, F-VILLKOR, G2-S05-532, G2-S05-VALUTA, G2-S02-AVTAL, G2-S02-BILATERAL-DRIFTVAL, G2-206-OFFSET.

**Klart när**
- Inga vägar där ett meddelande går till intern granskning utan kvittens.
- Varje fel har ett test som anropar koden.
- Andelen negativa kvittenser har mätts i läget `logg` innan regeln blir `aktiv`.

### Steg 11. Sändning och processflöden

**Ändringar**
- **Byte och flytt**
  - Skyddad identitet anges med kod 1 eller 89.
  - Z04LK godtas med avvikande datum inom ±15 dagar.
  - Z03C-spärren rättas.
  - Tvist blir ett eget spärrbegrepp.
- **Z13–Z18**
  - Z13 får inte begäras om inom 21 dagar, och treveckorsregeln gäller (prövas mot D21).
  - Z13 kan avse en framtida start och en start som nätavtalet fastställer.
  - Z18 får en utlösare, och E37 tas bort som orsak.
- **BRP och frister**
  - Z09B kräver månadsstart.
  - Sändfrister för Z08H, Z09D och Z09F/G.
  - SG14 skrivs i stigande ordning, och F327-klockan rättas.
- **E73**
  - 223, 502, 509, 513 och 260a blir rätt, och BGM skiljer sig från IDE.
  - Begäran sänds tidigast fem vardagar efter perioden, och svaret registreras.
- **Övrigt**
  - E66-utkast och UTILTS-subadress.
  - Påtal inom tre vardagar och de interna fristerna.
  - E74 och S07 blir regler med `lage: manuell`.
- **Städning:** kopiorna i `utiltsDataRequest.part-2.ts` tas bort.

**Fel-ID**
- **Byte och flytt:** G2-SKYDDAD-ID, G2-Z04LK-DATUM, G2-Z03C-SPARR, G2-TVIST, G2-Z09D-SLUT-Z03.
- **Z13–Z18:** V2-Z13-21D, G-Z13-TREVECKOR, D-Z13-FRAMTIDSSTART, G2-D-Z13-NATAVTALSSTART, G2-D-Z18-UTLOSARE, V2-Z18-E37, G2-D-KUNDINFO-MINASIDOR.
- **BRP och frister:** G2-Z09B-MANADSSTART, C2-SANDFRIST, G2-SANDKONTROLL, G2-E1-SG14-ORDNING, G2-F327-KLOCKA, G-BEVAKNING-PATAL, G-INTERN-BEVAKNING.
- **E73 och E66:** F-E73-BYGG, G2-E73-260A, G2-E73-BGM-IDE, G2-E73-TIDPUNKT, G2-E73-SVAR, G2-E66-BYGG-SKALAR.
- **Transport:** A-UTILTS-SUBADRESS, G-E48-MIME-FILNAMN.
- **Manuellt beslut:** F-E74, F-S07.

**Klart när**
- Varje egen meddelandetyp byggs av en enda byggare som läser registret.
- TF3-testerna är gröna.
- E73-autopiloten håller fristen i tidsresa.

### Steg 12. Ny elhandlare bakom ombudet: onboarding och go-live

**Ändringar**
- **Atomisk RPC.** Den skriver i en transaktion:
  - `tenant_ediel_profiles`, `tenant_actor_identifiers` och `tenant_actor_roles`;
  - `tenant_counterparty_relations`, med avtal och mandat;
  - `ediel_brp_settings` och `tenant_message_capabilities`;
  - `tenant_bilateral_agreements`;
  - aktörens medlemskap.
- **Adminsidan "Ny elhandlare bakom ombud"** har en checklista:
  - identitet, relation, roller och BRP;
  - delade rutter och delat förtroende;
  - Svk-anmälan med kvitto;
  - AGT via ombudets kuvert (21660);
  - provkörning med två bolag.
- `routeMaterializer.ts` läser rollen ur `tenant_actor_roles`.
- Engångsbackfillen tas bort.
- Go-live sker per bolag via grindarna från steg 4.

**Klart när**
- X och Y skapas genom sidan och klarar hela E2E-sviten utan SQL.
- AGT är godkänd för ombudet.

### Steg 13. Sistahand, DGI och återstoden

**Ändringar**
- Sistahandsleverantören som en period från 2027-07-01.
- DGI och energidelning som DGI släpps först när rollen är verifierad.
- Kund- och lagkrav utanför Ediel: G2-ANGERFUNKTION, G2-AVTALSSLUT-INFO, G2-DYNPRIS-SAMTYCKE, G2-FAKTURAINFO, G2-HAVNING-SOCIALNAMND, G2-PRELFAKT-8M, G2-SLUTFAKTURA, G2-VILLKORSANDRING, G2-DODSBO-KONKURS, G2-NATAVTAL-ORDNING.
- Testverktygen: G2-ACKRAD-TEST och G2-TESTLANK.
- Resterande LÅG-fel.
- De 33 EJ PRÖVAD-raderna prövas vid motpartsprov.

**Klart när**
- Felregistret är tomt, med varje fel stängt av ett test som anropar koden.
- Literalvakten och spärrhakarna visar 0.
- Alla byggbara rader är OK eller undantagna med skäl.

## Hur ägarens krav uppfylls

| Krav | Steg |
|---|---|
| Steg i ordning utan datum | 1–13, med beroenden och "klart när" |
| Central regelkälla med metadata, `explainRule`, generering, SQL-utgåva, självkontroll och inga dubbletter | 2, 5, 6, 7, och städning i varje steg |
| Fullmakter, meddelanden och mätvärden kopplas rätt för alla elhandlare | 1, 8, 9, 12 |
| Effektivitet och drift | 1, 4, 6, 8, 12 |
| Ägarbesluten | 2 (TR-09, Z14, Z04L, EU), 3 och 9 (energidelning), 7 och 13 (DGI), 11 (E74/S07), 4 (delat förtroende) |

## Verifiering

**E2E med flera elhandlare i CI från steg 1.** Bolagen är Gridex EL AB, X och Y bakom 21660. Fall som ännu inte går igenom markeras som förväntat fel, och den markeringen får bara tas bort.

1. **Z04L till X:**
   - meddelandet finns bara hos X;
   - CONTRL kommer från 21660;
   - APERAK har vänd UNB och NAD från originalet.
2. **E66 till Y:** värdena lagras bara hos Y, inom Y:s period.
3. **APERAK och CONTRL på Z03 från X och från Gridex:** båda går till rätt bolag, och samma referensnummer krockar inte.
4. **Byte av samma mätpunkt från X till Y:**
   - Y får Z04 och X får Z05;
   - E66 delas vid bytesdagen;
   - X kund ser i portalen bara värden fram till bytet.
5. **Ny kund på samma mätpunkt hos X:** båda kunderna finns, och värdena delas efter period.
6. **Okänt juridiskt id:**
   - positivt CONTRL och APERAK 42/208;
   - meddelandet ligger i förvaring utan affärseffekt;
   - tilldelningen loggas.
7. **Två UNH, till X och Y:** de delas upp och varje bolag ser bara sin egen.
8. **Fullmakt där undertecknaren inte är kunden:** Z03 spärras. Personnummer med 10 siffror, med bindestreck och med 12 siffror räknas som en identitet.
9. **Tidsresa:** 2026-12-28/30/31, 2027-01-01, 03-31, 04-01, 04-14, 04-15, 06-30 och 07-01.
10. **X försöker läsa Y:s data:** BRP, meddelanden, förvaring och register nekas av RLS.
11. **Deploy med oförändrat fingeravtryck:** sändningen fortsätter.
12. **Utgången CRL:** föregående CRL används och larm går. Efter tidsgränsen stoppas krypterad sändning, men kvittenser går över TLS.

**Självkontroll:** `scripts/ediel-conformance.cjs` mot den låsta exporten. `STATUS.json` med spärrhake: OK får inte minska och FEL/SAKNAS får inte öka. Felstatus räknas ur `// ediel-defect: <ID>`.

**Prestandabudgetar** (räknare i testerna):

| Mått | I dag | Budget |
|---|---|---|
| Tokeniseringar per meddelande | 25–35 | 1 |
| Tolkare i TS / SQL | 14 / 5 | 1 / 1 |
| Bolagsval per UNH / effektägare / kvittenstillämpningar | 2 / 2 / 2 | 1 / 1 / 1 |
| UTILTS-runtime per meddelande | 4–5 | 1 |
| Namnrymdstrigger | full genomsökning | indexuppslag |
| Kvittensuppslag | utan index | p95 < 50 ms; timeout ger hållning |
| S/MIME-nycklar per brev | upp till 50 avkodningar | 1, ur cache |
| CONTRL | ingen mätning mot 3 min | p95 < 3 min |
| Cron | ingen `maxDuration` | `maxDuration` satt |

**Per PR:**
- `npm run typecheck`, `npm run lint` och berörda `npx vitest run`;
- `quality:large-file-budget`;
- literalvakten, registerkontrollen och `ediel-conformance`;
- spärrhakarna för död kod och tabeller;
- native SQL med flera bolag;
- diff av `pg_policies`.

## Processregler för varje ändring

- **Gren och claim.** Gren från färsk main och claim på #766. PR:er på under cirka 400 rader exklusive genererade filer. En skrivare per fil.
- **Test först:**
  1. ett karakteriseringstest;
  2. ett test som visar felet;
  3. rättelsen.

  Gammal kod tas bort i samma PR.
- **Utrullning och återställning** sker genom regelperiod och läge (`logg` eller `aktiv`) i utgåvan, inte genom flaggor i kod.
- **Granskning.** Två oberoende granskare: en för regel och källa, en för tenant, SQL och säkerhet. Grön CI, sedan merge.
- **Migreringar** bara framåt. Varje ny tabell får RLS per bolag. SECURITY DEFINER har låst `search_path` och obligatoriskt `company_id`.
- **Personuppgifter.** Nya tabeller med personuppgifter får ändamål, gallring, roller och revisionslogg. Testerna använder syntetiska personnummer.
- **Det jag inte gör:** ingen produktionsdeploy, inga MCP-anrop och inga marknadsutskick. Native-tester körs mot lokal Supabase eller Supabase i CI.

## Kända risker och hur de hanteras

1. **Bevis bundet till SHA.** Fram till steg 4 måste ägaren återställa beviset manuellt efter varje deploy. Main deployas inte automatiskt.
2. **CRL och förtroende.**
   - **Problem:** CRL ligger inbakad i den oföränderliga förtroendeutgåvan och skulle kräva en ny utgåva varje dygn.
   - **Lösning:** CRL skiljs ut i steg 4.
   - **Risk:** ett fel i den delade förtroendeutgåvan slår mot alla bolag. Det motverkas med larm och fyra ögon.
3. **27.A beror på steg 5 och 6.** Omgång 20 körs därför i bakgrunden från steg 2. Om 27.A inte är verifierat i tid används reservplanen i steg 7.
4. **Om en ny elhandlare behövs före steg 12.** Minimikravet är steg 1, 4, 8 och 9 plus onboarding-RPC:n. RPC:n kan i så fall flyttas fram.
5. **Retroaktivt avdrag** kräver att mätvärdena är kopplade till rätt period (steg 9). Rättelsefakturor och kundinformation planeras.
