# Åtgärdsplan v2: seriell kedja utan krockar (2026-12-17)

Den här versionen ersätter tidplanen och parallelliseringen i `atgardsplan-2026-12-16.md`. Innehållet per åtgärd gäller fortfarande. Fynd-ID (F1, V1, E1 och så vidare) syftar på de två granskningsrapporterna.

Läget den 2026-12-17: main `91471dc7`, samordning i #840 (#766 är full).

---

## 1. Arbetsregler

1. **En PR i taget, hela vägen till main.** Nästa steg börjar först när föregående är mergat och de egna reservationerna är släppta. Inga parallella grenar och inga staplade PR:er.
2. **Kortare steg i stället för veckor.** Varje steg är ett litet kluster som klaras på några timmar: test först, rättning, CI, två oberoende granskningar och merge. Stora punkter delas i fler steg, de förlängs inte.
3. **Före varje steg:**
   - läs färsk main och de senaste kommentarerna i #840;
   - kontrollera att ingen öppen Codex- eller Claude-PR rör samma filer;
   - kontrollera att det inte finns någon aktiv reservation (`refs/tags/agent-claims/masterplan/file-<sha256>`);
   - reservera med `.agents/tools/masterplan-claim.py`, bara de exakta filerna;
   - posta ett kort CLAIM i #840.
4. **Efter merge:** posta en kvittens i #840, skriv en rad i `.agent-memory/handover.md` och släpp de egna reservationerna enligt protokollet. Först därefter startar nästa steg.
5. **Fil som är aktivt ägd av Codex eller en annan Claude-agent:** jag skriver inte i den. Antingen väntar steget på ägarens merge eller så begär jag en avgränsad handoff i #840. Gamla reservationer (oktober och november) kan vara inaktiva, men jag släpper dem aldrig själv. Jag frågar ägaren eller hanterar ändringen i ett nytt eget steg i SQL.
6. **Migreringar:** bara nya framåtriktade filer, med tidsstämpel efter senaste main och efter Codex migreringar 709–722 (#1499). Genererade typer och manifest uppdateras via den befintliga GEN-tjänsten, aldrig parallellt.
7. **Ediel-ID i `coverage.json`:** inga ändringar om inte ID:t är reserverat i samma steg. Redan godkända ID får inte regrediera (`ediel:masterplan-v2:test-coverage -- --check` i varje steg).

---

## 2. Krockkarta mot pågående arbete

| Område i planen | Pågående arbete | Hantering |
|---|---|---|
| J1 avisering om avtalsslut (`contractEndNotices.ts`, `records.ts`) | **Codex #1529 (A01)** rättar den falska utskicksbekräftelsen. Aktiv reservation sedan 2026-12-14. | **Ingår inte i min kedja.** Jag kontrollerar bara att #1529 också täcker saknade mallvariabler (`company_name`, `support_email`). Gör den inte det lämnar jag fyndet som kommentar på #1529. |
| E1 statusändring i inkommande (`edielInboundProcessor.ts`) | **Codex #1491** (utkast). Aktiv reservation sedan 2026-12-16. | Steget väntar tills #1491 är mergad, eller rättas i en ny SQL-funktion utan att TS-filen ändras. |
| Go-live-grinden (`productionReadiness.part-1/2.ts`) | **Codex #1481** (utkast). Aktiv reservation sedan 2026-12-15. | Väntar på #1481, eller handoff. |
| Utgående transport (`lib/ediel/transport/index.part-2.ts`, `smtpFromMailbox.ts`, `smime.ts`) | **Codex #1478, #1519–#1522** och flera reservationer. | **Inga ändringar i transport-TS.** Spärrar vid sändning läggs i SQL-funktionen `mutate_v1`, som ingen öppen PR rör. S/MIME-signaturverifiering skjuts till sist och tas med Codex via handoff. |
| Svar på fullmaktsbegäran (`manualReplyAssessment.ts`) | **Codex #1483 (IN.05)** | Mina mejlsteg rör inte filen. |
| Tolkning av manuella svar (`manualFacilityResponseParser.ts`, `manualFacilityFacts.ts`, `manualInboundRouting.ts`) | Äldre reservationer (oktober). | Frågas i #840 om de fortfarande är aktiva innan steget startar. |
| Partner-API (`lib/partner-api/core.ts`) | **Claude API-plan #1468 och #1469** (klara för merge) samt en reservation från november. | Steget körs efter att #1468 och #1469 är mergade, i samarbete med den Claude-sessionen. |
| Sammanslagning och behörigheter (`lib/customers/mergeAccess.ts`) | **Claude #1512** | Rörs inte. Sammanslagningsfrågan om fullmakter läggs i SQL. |
| Leverantörsbyte (`switchLifecycleBlocks.ts`) | Reservation från november. | Ändringen av öppna statusar görs via SQL eller efter handoff. |
| Signering (`onlineSigning.ts`) | Reservation från november. | Frågas i #840 före steget. |
| Juridiska skyldigheter (`obligations.ts`) | **Codex #1487, #1531** | Rörs inte. |

Lediga i dag: `lib/operations/db.part-1.ts`, `app/admin/customers/[id]/actions.part-1.ts`, `lib/customers/poaVerificationReview.ts`, `facilityLookupEdifactDispatch.ts`, `gridOwnerRequests.ts`, `external-contracts/intake.ts`, `matchingService.ts`, `portalWithdrawal.ts`, `customerApplicationRepair.ts`, `inboundMatcher.ts`, `meteringPointMatcher.ts`, `parsedInterchange.ts`, `documentAiExtraction.ts`, `eventVariableContracts.ts` och `emailTemplates.ts`.

---

## 3. Den seriella kedjan

Ordningen bygger på två saker: det som ger störst skada först, och det som är fritt från andras arbete först. Varje rad är en PR som mergas innan nästa påbörjas.

| # | Steg | Filer (inga krockar) | Beroende |
|---|---|---|---|
| 0 | Baslinje: `npm ci`, typecheck, vitest och SQL-sviterna som CI kör. Read-only-mätning i produktion efter ditt godkännande. | inga ändringar | – |
| 1 | **F1, slutlägen för fullmakt.** Migrering med terminala lägen och oföränderliga bevisfält. `revoked_at` nollställs inte längre. `restorePowerOfAttorneyIfRevoked` tas bort. | ny migrering, `db.part-1.ts` | 0 |
| 2 | **"Verifiera" och formuläret återaktiverar inte.** Spärr för terminala lägen. Formuläret skickar bara ändrade fält. | `actions.part-1.ts`, `poaVerificationReview.ts` | 1 |
| 3 | **Gemensam fullmaktsgrind i SQL** (`gridex_assert_message_power_of_attorney_v1`). Z03 skrivs om att använda den, med oförändrat beteende. | ny migrering | 1 |
| 4 | **V1, fullmaktsbegäran kan skickas.** Länken tas fram, eller går till granskning med tydlig orsak (B1). Mallkontraktstest för alla anropare. | `customerApplicationRepair.ts`, `eventVariableContracts.ts`, `emailTemplates.ts` | 3 |
| 5 | **Z01 för anläggningsuppslag kräver fullmakt.** Grind i TS-utskicket och vid sändning i `mutate_v1`. Utan matchning går det till granskning, aldrig `rows[0]`. | `facilityLookupEdifactDispatch.ts`, `gridOwnerRequests.ts`, ny migrering | 3, 4 |
| 6 | **Spärrar vid sändning och avbrytning av köade meddelanden.** H-grenen kör beredskapskontrollen. En trigger markerar köade meddelanden som `superseded` vid ånger, återkallelse eller livscykelbeslut. | bara ny migrering | 5 |
| 7 | **J2, ånger i portalen.** Skapar ett ångerärende som utlöser steg 6, och kvitto per e-post. | `portalWithdrawal.ts` | 6 |
| 8 | **Publik intake kopplar aldrig automatiskt.** | `external-contracts/intake.ts`, `matchingService.ts` | – |
| 9 | **V2, bekräftelse utan startdatum.** Ångerinformationen skickas oberoende av bekräftelsen. | `onlineSigning.ts` (efter OK i #840), mall | 4 |
| 10 | **Matchningsfilter** (E2/E3): `postgrestEq` och krav på unik träff. | `inboundMatcher.ts`, `meteringPointMatcher.ts` | – |
| 11 | **Flera UNH i samma överföring:** barnradsmodell och dubblettkontroll. | `parsedInterchange.ts`, ny migrering | – |
| 12 | **AI och dokumentextraktion:** kunden valideras mot bolaget och OCR-fält går till granskning. | `documentAiExtraction.ts` | – |
| 13 | **Identitetsmodul** `lib/identity/swedish.ts` (personnummer, organisationsnummer, GSRN). Bara ny fil plus anrop från filer som redan är mina. | ny fil | 8 |
| 14 | **E1, status först efter validering.** | `edielInboundProcessor.ts`, `inboundStatusUpdater.ts` | **efter Codex #1491** |
| 15 | **Go-live-grinden.** | `productionReadiness.part-1/2.ts` | **efter Codex #1481** |
| 16 | **Partner-API:** scope från transaktionstyp och validering. | `lib/partner-api/core.ts` | **efter Claude #1468/#1469** |
| 17 | **Tolkning av manuella svar** (nätområde, förbrukning, etiketter). | `manualFacility*.ts`, `manualInboundRouting.ts` | OK i #840 |
| 18 | **Signeringsbevis på kort sikt:** obligatorisk hemlighet, rå IP och personnummer i avtalet, maskerad bekräftelse. | `onlineSigning.ts`, ny migrering | 9 |
| 19 | **S/MIME-signatur, Z13-lås, sändfönster och köa om.** | transport-TS | **handoff från Codex**, sist |
| – | **BankID** (B6) | egen kedja när leverantören är vald | B6 |

Steg 1–13 går att köra direkt efter varandra eftersom filerna är lediga. Steg 14–19 startar i kedjan när respektive beroende är mergat. Blir ett beroende inte klart hoppar kedjan till nästa lediga steg i stället för att vänta, men det blir aldrig två steg samtidigt.

---

## 4. Samarbete med Codex och Claude-agenterna

- **CLAIM i #840 innan något skrivs**, med exakta filer och steg. Kvittens efter merge och release.
- **Fynd som rör Codex pågående PR:er** lämnas som korta kommentarer på deras PR i stället för att jag rättar själv. Det gäller J1 på #1529, och E1 på #1491 om det passar där.
- **Granskning:** två oberoende slutgranskare per steg. Codex eller en annan Claude-session får gärna vara den ena. Den som skrev ändringen granskar aldrig sin egen slutversion.
- **Merge** sker via den befintliga seriella leveransägaren efter grön CI, aldrig genom att någon pushar direkt till main.
- **Delat minne** (`handover.md`, `current-task.md`) uppdateras med role-memory-låset. En rad per merge.

---

## 5. Tid

Varje steg är byggt för att bli klart samma dag: rättning och tester på 1–3 timmar och därefter CI och granskning. Steg 1–13 blir då ungefär 1,5–3 arbetsdagar i följd. Hur fort steg 14–19 kan gå beror på när Codex och API-planens PR:er mergas.

---

## 5b. Avstämning 2026-12-18 (main `f837323c`, Codex besked om delade filer)

- **Main sedan baslinjen:** tre Claude-PR:er är mergade (#1510, #1511, #1512). Ingen av dem rör filer, migreringar eller typer i kedjan. Fynd F1 gäller fortfarande på main (triggern nollställer `revoked_at` och `restorePowerOfAttorneyIfRevoked` anropas fortfarande).
- **Codex #1483 (IN.05) i `manualReplyAssessment.ts` och `manual-mail-automatic-ingestion.test.ts`:**
  - Ett uttryckligt besked från motparten ("Fullmakten är återkallad/ofullständig") går till granskning före AI.
  - Beskedet återkallar aldrig själv fullmakten. Ingen kod ändrar `powers_of_attorney` utifrån mejlsvar.
  - Det stämmer med steg 1, där terminala lägen bara sätts av handläggare och återkallelse-RPC. **Kedjan rör inte dessa två filer** (båda är reserverade).
- **Codex #1536 (H-original och AV05 vid Z03)** ändrar hur historiska och aktuella H-original skiljs åt i TS. **Steg 6** (H-grenen i `ediel_require_switch_original_current_v1`) väntar tills #1536 är mergad och anpassas efter den.
- **Migreringsordning:** Codex #1499 lägger till `20261216000709`–`722` och uppdaterar typmanifestet, och #1537 lägger till `20261217201500`. Mina migreringar får senare tidsstämpel. Genererade typer och typmanifest committas inte av mig. Ändras typerna går det via befintlig GEN-tjänst och handoff i #840.
- **Ingen parallell databasproducent:**
  - Lokala, kastbara Supabase-stackar används bara för mina egna tester och stoppas efter körning (ingen kör nu).
  - Ingen GEN-publicering, ingen insamling och inget bevis som original.
- **Testfiler som rörs av många Codex-PR:er:** `customer-legal-flow-wiring.test.ts` (cirka 15 PR:er) och `portal-withdrawal-owner-only.test.ts` (#1499, #1526, #1536). Kedjan lägger nya egna testfiler i stället för att ändra dessa. Steg 7 väntar tills #1526, #1499 och #1536 är mergade.
- **Steg 1, justering:**
  - `lib/operations/db.ts` har en gammal reservation (2026-11-16), så den rörs inte.
  - `restorePowerOfAttorneyIfRevoked` behåller sin export men återställer aldrig, och anropet i `setCustomerAuthorizationDocumentAsActive` tas bort. Bara `db.part-1.ts` (ledig) och en ny migrering ändras.
- **Avtalsslut:** Codex #1529 är fortfarande öppen och är fortfarande inte med i kedjan.

## 6. Beslut som behövs innan respektive steg

| Steg | Beslut |
|---|---|
| 0 | Godkännande av read-only-frågorna i produktion. |
| 4 | B1: fullmaktslänk för kunder vars avtal redan är signerat. Annars går de till granskning tills vidare. |
| 19 | B2 (krav på S/MIME-signatur) och B4 (SMTP per bolag). |
| BankID | B6. |
| Efterhantering | B3 (fullmakter utan slutdatum) och B7 (redan skadade fall). |
