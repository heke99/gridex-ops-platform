# Simulering 2026-12: rapport

Allt är påhittade uppgifter i en avskild lokal miljö. Ingen produktkod, migrering, prov eller CI-fil är ändrad.

## Steg 0: uppsättning (klart)

| Kontroll | Resultat |
|---|---|
| Main som provas | `206e96ead0d924cf971ac67209b93c79149343f1` (sammanslagningen av #1650) |
| `npm ci` | klart utan fel |
| Databas från tomt läge | klart: `scripts/gridex-aud-003-clean-replay.sh` gav PASS, schemats kontrollsumma stämmer |
| Migreringar | 2 168 tidsstämplade filer plus återskapad grund. Skriptet ersätter 17 och utesluter 3 äldre filer enligt repots egen lista. |
| Appen når inte internet | bevisat före första fallet, se nedan |
| Riktiga nycklar i miljön | inga; kommandona startar med tom miljö |

**Så är spärren bevisad.** Alla körningar går genom `miljo/sim-exec.sh`. `miljo/sparr.sh` släpper bara fram lokala portar för databas, app och provbrevlåda. `miljo/bevis-sparr.mjs` gjorde riktiga försök: webb, SMTP 25/465/587, IMAP, Postgres, DNS och den lokala utgående proxyn nekades alla. Lokala tjänster svarade. Databasens container nekades också utåt. Utfall: `bevis/steg0-sparr.txt` och `bevis/steg0-databas.txt`.

**Ersatt lokalt:** e-post går till GreenMail i samma dator. Lås och certifikat är egna provcertifikat.

Facit för alla 20 fall skrevs före körningen: `FACIT-steg1.sv.md`.

## Steg 1: 20 fall (klart 2026-12-30)

**Resultat: 12 godkända, 8 fel, 0 blockerade.** Steg 2 är inte påbörjat.

| Fall | Dom | Vad som hände | Underlag |
|---|---|---|---|
| N01 Rätt roll i mätvärden | **FEL** | Ett bolag utan elleverans fick mätvärden i rollen elhandlare. 96 värden lagrades. | `N01.json` |
| N02 Avsändarens id | GODKÄND | `id:ZZ` utan tredje del i PRODAT, CONTRL och APERAK. | `N02.json`, `AT-32.json` |
| N07 Från byte till fakturautkast | GODKÄND med anmärkning | Hela kedjan gick. 720 kWh, 437,40 + moms 109,35 = 546,75 kr, vilket stämmer med egen räkning. Facit sade 571,00, se nedan. | `N07.json` |
| N08 Bytet avvisas | **FEL** | Bytet blev avvisat och en brådskande uppgift skapades, men orsaken syns inte. | `N08.json`, `N08b.json` |
| N09 Energitjänst, start till slut | **FEL** | Start och mätvärden fungerar. Avslutet Z18V köas men lämnar aldrig systemet. | `N09.json`, `AT-28-fortsatt.json` |
| N10 Mätvärden från fel nätägare | **FEL** | Fick positivt svar. 96 värden lagrades och godkändes för faktura. | `N10.json` |
| N11 Byte mellan två av våra bolag | GODKÄND | A har 1–15 november, B 16–30 november. Ingen timme finns i båda underlagen. | `N11.json` |
| AT-01 Kvittens på Z04 | GODKÄND | Rätt CONTRL och APERAK. Se felet i AT-01b. | `AT-01.json` |
| AT-04 Samma fil två gånger | **FEL** | Bolagets egen brevlåda: inget svar andra gången. Delad brevlåda: rätt svar. | `AT-04.json`, `AT-04b.json` |
| AT-07 Fel mottagare | **FEL** | CONTRL gick ut men inte det negativa APERAK. | `AT-07.json` |
| AT-09 Samma referens i två bolag | GODKÄND | Två svar, två ärenden, ingen sammanblandning. | `AT-09.json` |
| AT-13 Tid före start | **FEL** | Sändknappen släpper igenom 13 dagar och över 14 månader. 14 dagar sänds rätt. | `AT-13.json`, `AT-13b.json` |
| AT-14 Innehåll i Z03 | GODKÄND | Alla uppgifter finns. | `AT-14.json` |
| AT-19 Z04 före APERAK | GODKÄND | Sent APERAK ändrar inget. | `AT-19.json` |
| AT-21 Leveransen avslutas | GODKÄND | Slut 16 november kl. 00.00. Underlaget slutar där. | `AT-21.json` |
| AT-28 Mätvärden med tillstånd | GODKÄND med anmärkning | Med tillstånd: positivt svar, 96 värden, syns för rätt mottagare. Tid före tillståndet: E50. | `AT-28-fortsatt.json`, `N09.json` |
| AT-32 Sommar- och vintertid | GODKÄND | 96 värden båda dagarna, första kvarten rätt. | `AT-32.json`, `AT-32b.json` |
| AT-35 Rättade mätvärden | **FEL** | Rätt värde gäller och gammalt utkast spärras, men ingen uppgift skapas. | `AT-35.json` |
| AT-41 Stopp före sändning | GODKÄND | Efter omstart gick exakt ett CONTRL och ett APERAK ut, oförändrade. | `AT-41.json` |
| AT-45 Andra bolagets uppgifter | GODKÄND | B:s id ger 403, 404 eller omledning utan innehåll. Tabellerna ger 0 rader. | `AT-45.json` |

Underlagen ligger i `bevis/`. Tre extra fall visade fel utanför listan: AT-01b, N11b och E66 utan register.

### Felen, viktigast först

**1. Mätvärden från fel nätägare godkänns (N10). Stoppar start.**
- Hände: en annan registrerad nätägare än anläggningens sände E66. Svaret blev CONTRL 1 och positivt APERAK. 96 värden lagrades, blev klara för faktura och kopplades till den rätta nätägaren. Ingen uppgift skapades.
- Rätt: UTILTS-ERR `E01::260+41+E55::260` och inget lagrat. Källa: KS UTL-U27, U 25-A-5 bilaga 2 s. 130.
- Trolig plats: `lib/ediel/utilts/consumptionPreparation.ts:169`. Nätägaren hämtas från vår egen anläggning. Kontrollen E55 i `gridex_e66_intake.unstorable_code_v1` jämför därför anläggningen med sig själv. Avsändaren jämförs aldrig.
- Återskapa: `sim/a4-leverans.sim.test.ts`, test `N10`.

**2. Mätvärden för tid utan leverans godkänns (N11b och N01). Stoppar start.**
- Hände i N11b: B:s leverans började 16 november. E66 för 15 november, som är A:s dag, fick positivt APERAK. 24 värden lagrades på B:s kund. De blev inte klara för faktura, men ingen uppgift skapades.
- Hände i N01: ett energitjänstbolag utan elleverans fick E66 i rollen elhandlare. 96 värden lagrades och syntes för bolagets användare. Något slutligt svar hann inte ses.
- Rätt: UTILTS-ERR `E50` och inget lagrat. Källa: KS UTL-08 och tabellen för roll DDQ, rad 3.
- Trolig plats: samma fil, `consumptionPreparation.ts`, skriver utan att pröva leveransperioden. E50 finns i `gridex_e66_intake.unstorable_code_v1`, men ser ut att nås först när lagringen redan har misslyckats.
- Återskapa: `sim/a5-faktura.sim.test.ts`, test `N11`, och `sim/a6-tillstand.sim.test.ts`.

**3. Giltigt Z04 utan mätarfält får inget svar (AT-01b). Stoppar start om nätägare sänder så.**
- Hände: Z04 utan fält 214, 218 och 259 fick bara CONTRL. Inget APERAK och ingen leveransperiod. Det blev en manuell uppgift.
- Rätt: positivt APERAK. Fälten krävs bara när mätarställningar kommer i UTILTS. Saknas 259 kommer inga. Källa: KS EL-27.
- Trolig plats: `lib/ediel/rulebook/prodatRegisterPolicy.ts:142`.
- Återskapa: `sim/a2-svar.sim.test.ts`, test `AT-01b`.

**4. Sändknappen saknar kontroll av startdag (AT-13). Viktigt.**
- Hände: Z03 med start om 13 dagar och med start 2028-03-15 lämnade systemet. Prövat genom den riktiga serveråtgärden. Vägen "starta byte" stoppar rätt.
- Rätt: stopp med orsak under 14 dagar och över 14 månader.
- Plats: `app/admin/cis/actions.ts:789` och `app/admin/ediel/actions.part-4.ts:539` anropar `prepareAndQueueEdielZ03` utan kontrollen i `lib/ediel/outbox/ownSendDeadline.ts`. Bara den första är körd. Den andra är läst.
- Återskapa: `sim/a8-koll.sim.test.ts`, test `AT-13b`.

**5. Rättade mätvärden efter fakturautkast ger ingen uppgift (AT-35). Viktigt.**
- Hände: rättelsen lagrades och utkastet spärrades (`billing_source_correction_required`). Ny beräkning svarar att underlaget väntar "tills någon har beslutat i uppgiften om rättad mätuppgift". Den uppgiften finns inte. Underlaget visas fortfarande som klart.
- Rätt: en synlig uppgift så att någon kan besluta. Källa: KS MV-06.
- Plats: rättelsen skrivs bara i `gridex_billing_source.correction_journal`. `open_correction_task_v1` anropas inte på den här vägen (`supabase/migrations/20261223820000_billing_underlay_corrections.sql:267`, `:387`, `:418`). Texten finns i `lib/billing/underlayPeriodOverlap.ts:42`.
- Återskapa: `sim/a5-faktura.sim.test.ts`, test `N07`.

**6. Avslutet Z18V fastnar i testmiljön (N09). Viktigt för provning med motpart.**
- Hände: Z18V köades och blockerades med `prodat_receiver_not_ready:missing_prodat_route`, fast nätägaren hade en aktiv och kontrollerad PRODAT-väg för test.
- Rätt: ett testmeddelande ska prövas mot vägar för test.
- Plats: vyn `public.actor_readiness_status` räknar bara vägar och certifikat för drift. `lib/ediel/outbox/readinessGuard.ts:49` frågar utan miljö. Vyn: `supabase/migrations/20260615190000_batch_o6_4_role_aware_readiness_grid_owner_cleanup.sql:131`.
- Hör ihop med det kända om PRODAT-vägar, men orsaken i test är egen. Med en påhittad väg för drift stoppades meddelandet i stället av saknad underadress och saknat certifikat.

**7. Negativt APERAK vid fel mottagare går inte ut i testmiljön (AT-07). Viktigt.**
- Hände: texten säger "Vi svarar med negativt APERAK", men bara CONTRL gick ut. Felet är `ediel_prodat_ack_physical_scope_required`.
- Rätt: APERAK 42 för fält 208.
- Plats: `ediel_decide_prodat_wrong_recipient_v1` i `supabase/migrations/20261227200000_ediel_wrong_recipient_negative_aperak.sql:258` sparar inte testmarkeringen. `lib/ediel/ack/wrongRecipientAck.ts:110` och `:130` bygger därför svaret som drift. Drift ser rätt ut enligt koden, men är inte körd här.
- Återskapa: `sim/a3-fel-mottagare.sim.test.ts`.

**8. Samma fil igen i bolagets egen brevlåda får inget svar (AT-04). Viktigt.**
- Hände: texten säger "Svaret köas nu", men CONTRL 4 sänds inte. Ingen dubbel effekt uppstod. I delad brevlåda fungerar det.
- Plats: `lib/inbound-mail/edielInboundProcessor.ts:780`. Bara grenen utan bolag köar svaret.

**9. Orsaken till avvisat byte syns inte (N08). Viktigt.**
- Hände: nätägaren svarade fält 227 "Felaktigt Kund-id". Uppgiften och ärendet nämner inte det. Sidan visar en allmän text.
- Samma ärende kan inte sända ett rättat Z03. Ett nytt bytesärende gick att skapa. Där stoppades Z03 med tydlig text om saknad faktureringsadress i min startdata, så ett rättat Z03 är inte visat hela vägen.
- Plats: `components/admin/OperationFailure.tsx` och `lib/ediel/production/registeredBasisText.ts:49`.

### Anmärkningar

- **N07, facit:** facit räknade med fakturaavgift 19 kr och spotpris exakt 0,50. Systemet tar bort avgiften med hänvisning till lag (`lib/customer-contracts/invoiceFeeRule.ts`), och provpriset avviker fem timmar. Facit är inte ändrat. Kontrollräkningen med rätt priser och utan avgift stämmer på öret. Lagregeln är inte kontrollerad av mig.
- **N07, upplägg:** godkänd körning hade timvärden och kvartar för en dag, i fyra filer. En fil med en hel månads kvartar (2 880 värden) tog över åtta minuter att lagra och var inte klar för faktura när jag avbröt. Bara 142 av 2 880 värden var då prövade. Mätt lokalt, se `N07-hastighet.txt`. Bör mätas i en miljö som liknar driften.
- **AT-28:** väntar uppdraget på beslut får filen bara CONTRL, enligt ägarbeslut M-06. Godkänt uppdrag men inget tillstånd från nätägaren är inte visat: filen hann inte prövas innan tillståndet kom.
- **N09:** mätvärden för tid efter avslutet är inte provade. Den tiden låg i morgon och klockan ändrades inte.
- **N11b:** en fil som delvis låg före leveransstarten fick bara CONTRL under provet. Ingen dom.
- **Delad brevlåda:** systemets automatiska användare måste ha behörighet i varje bolag. Saknas den prövas brevet fem gånger och blir sedan manuellt, utan svar till motparten.
- **Vyer:** sidor öppnades i AT-45 och N08. Övriga fall är prövade på meddelanden, databas och uppgifter.

### Känt sedan tidigare, bekräftat

- Utan nätägaren i registret får E66 bara CONTRL och inget lagras. En granskningspost öppnas (`E66-grund.json`).

### Vad som var ersatt lokalt

- E-post: riktiga brev, men till GreenMail i samma dator och utan kryptering med S/MIME.
- Motparten: egen byggare och läsare i `sim/motpart.ts`. Den använder inte systemets funktioner.
- Aktörsregister, certifikat, bolag, kunder och spotpriser: påhittade.
- Miljö: test, med tillåtna affärseffekter och driftens väg för E66 påslagen. Driftens schemalagda jobb kördes för hand.
- För startad leverans sändes Z03 direkt som startläge. Kvittenser, Z04, Z05 och E66 gick som brev.
- AT-09: samma referens i två bolag sattes som startläge.
- AT-28: mätvärdena behandlades i en egen körning, eftersom repots provhjälp har attrapper som störde. Därför visar `AT-28.json` avvikelser som inte är systemfel. `AT-28-fortsatt.json` gäller.
- Ingen faktura skickades.

### Text till Codex

> Simuleringen steg 1 är klar: 12 av 20 fall godkända, 8 fel. Provad main: `206e96ead0d9`. Rapport, facit, prov och bevis finns på grenen `simulering/2026-12` i `quality/simulation-2026-12/`.
>
> Rätta i den här ordningen. En liten PR per fel, med prov som först visar felet.
> 1. N10: E66 från fel nätägare får positivt APERAK och lagras. Jämför avsändaren med anläggningens nätägare. Svara `E01+41+E55` och lagra inget. Börja i `lib/ediel/utilts/consumptionPreparation.ts:169`.
> 2. N11b och N01: E66 i rollen DDQ för tid utan egen leverans får lagras. Pröva leveransperioden före lagring. Svara `E50` och lagra inget.
> 3. AT-01b: Z04 utan fält 214, 218 och 259 får inget APERAK. Fälten krävs bara när mätarställningar kommer i UTILTS (KS EL-27). Se `lib/ediel/rulebook/prodatRegisterPolicy.ts:142`.
> 4. AT-13: vägen `prepareAndQueueEdielZ03` saknar gränserna 14 dagar och 14 månader. Lägg kontrollen där alla vägar går.
> 5. AT-35: rättade mätvärden efter fakturautkast skapar ingen uppgift, men texten hänvisar till en.
> 6. N09: `actor_readiness_status` räknar bara vägar för drift. Testmeddelanden, till exempel Z18V, stoppas därför.
> 7. AT-07: spara testmarkeringen i `ediel_decide_prodat_wrong_recipient_v1`, så att negativt APERAK går ut i test.
> 8. AT-04: sänd CONTRL 4 även när brevlådan ägs av bolaget.
> 9. N08: visa nätägarens fält och orsak i uppgiften och på ärendet.
>
> Kontrollera också hur lång tid ett E66 med 2 880 kvartar tar i en miljö som liknar driften. Lokalt tog det över åtta minuter. Försvaga inga spärrar. Säg till när rättningarna är på main, så körs fallen om.
