# Domar för spår U: uppskattad förbrukning

Proven kör lokalt med påhittade uppgifter. Inget är driftsatt, ingen riktig databas är läst och inget är skickat.

## Så fungerar det

1. Saknas mätvärden väntar fakturan först ut fristen (förval 10 dagar efter månadens slut) och tills nätägaren är påmind. Övriga kunder faktureras som vanligt.
2. Därefter uppskattas bara det som saknas. Ordning: samma period föregående år (52 veckor bakåt, samma veckodag och timme), kundens senaste fyra veckor med mätvärden omräknade till fakturamånadens årstid, årsförbrukning från nätägaren, avtalet eller kunden, och sist schablon. Årsförbrukning från en ansökan, en import eller ett API-anrop räknas som kundens uppgift. Den kallas nätägarens eller avtalets bara när den kommer ur ett mottaget meddelande eller är registrerad av en medarbetare.
3. Saknas årsförbrukning skapas en begäran till nätägaren på den vanliga vägen. Sändningen styrs av samma brytare som i dag. För företag skapas en uppgift, och fakturan väntar tills en medarbetare har angett eller bekräftat ett värde. Privatpersoner får schablonen utan bekräftelse.
4. Priset räknas per timme eller kvart på uppskattningens timmar, med samma avtal, skatt och moms som annars. Produktion uppskattas inte.
5. Fakturan får "Uppskattad förbrukning" på raderna och en förklarande rad på 0 kr. Raderna följer med till fakturafilen, Nordfins XML, Capways rader och Mina sidor. PDF:en skapas av partnern ur samma rader, så dess utseende är inte provat här. Metod, källa, årsförbrukning och inställningsversion fryses med raden.
6. När periodens riktiga värden är kompletta räknas hela perioden om. Skillnaden blir en egen rad per momssats på nästa faktura. Är avdraget större än fakturan blir fakturan inte negativ, utan resten dras på nästa.
7. En ny värdeversion rättar bara det som skiljer mot vad som redan är rättat. Låsningen av priset hindrar att två körningar använder samma rättelse.
8. Kunden som inte får någon mer faktura får en uppgift om slutlig rättelse i det befintliga rättelseflödet. En medarbetare skapar krediten eller debiteringen där.
9. Efter två uppskattade månader stannar fakturan och en uppgift skapas. Bara en månad med riktiga värden börjar om räkningen. En månad som stannade och saknar underlag gör det inte. Taket är två i både kod och databas.
10. Varje fakturerad uppskattning har en enda väg: rättelse på nästa faktura. Ändras ett riktigt värde i en delvis uppskattad månad öppnas inget ärende om kredit. Krediteras originalet ändå (kund som slutat) återförs det som redan är rättat, på omdebiteringen, så att summan blir exakt den verkliga månaden.
11. Har anläggningen flera underlag i månaden bär bara det första rättelsen, så att en samlingsfaktura kan låsas.
12. Ett fel i en kunds uppgifter blir ett ärende för kunden. Fel i anslutning, behörighet eller lås stoppar körningen som förut.

## Motprov efter granskning av 1cdfaa4b0

- Årsuppgift från PRODAT kräver mottaget original i produktion, godkänd bedömning för anläggningen och rätt mängd. Prov med 44 000 kWh omfattar testmiljö, aktörsprov, avslag, saknad mottagning, ändrad mängd, annan kund och annat bolag.
- Kontroll av månadstaket sker även vid bindning under månadskörningens lås. Med januari bunden och februari och mars redan förberedda stoppas den sista i båda ordningarna. Månadsprovet prövar att en annan kund går vidare.
- Båda listorna döljer namn och anläggningsnummer för skyddade kunder. Även påminnelsens beskrivning döljs.
- Påminnelsen kräver ett skickat mejl för kundens eget ärende efter periodens slut. Proven omfattar kundbyte på samma mätpunkt, annan period, tidigt utskick, fel bolag, testmiljö och studs.

## Förval (antaganden, inte officiella uppgifter)

| Inställning | Förval |
|---|---|
| Privatperson, årsförbrukning | 5 000 kWh |
| Privatperson i lägenhet | 2 000 kWh |
| Företag, förslag som måste bekräftas | 20 000 kWh |
| Uppskattade månader i rad | 2 |
| Väntan efter månadens slut | 10 dagar |

Schablonvärdena är version 1 av plattformens förval. Godkännandet av plattformens ägare den 31 december 2026 är sparat i databasen med version, datum och kontrollsumma, enligt uppgift från samordningen. En ny version används inte förrän den har ett eget godkännande för samma innehåll. Ett bolag kan spara egna värden under Fakturainställningar → Uppskattad förbrukning, och då sparas vem och när. Månader i rad kan sättas till 1 eller 2. Huvudsäkring och elområde används inte, eftersom det saknas underlag för siffror.
Fördelningen över året är den månadsprofil som redan fanns i koden.

## Domar

| Id | Dom | Bevis |
|---|---|---|
| Uppskattad förbrukning | RÄTTAD | Migrering 680510. `ratta-u-estimate-sql`, `ratta-u-estimate-calculation`, `ratta-u-estimate-group`, `ratta-u-correction-lock-refusal`, `ratta-u-task-links`, `r443-billing-month-held-points` |
| OPS-142 | RÄTTAD | De tre valen är borta ur gränssnittet och sparade värden rörs inte. `r4456-swedish-feedback` |
| AVT-015 | KLAR för kundavtal, mallar kvar | Migrering 680511, `ratta-u-notice-days`, `customer-contract-unsigned-edit-sql`, `s-sign-page-behaviour`. Se nedan om mallar |
| PROD-302 | RÄTTAD (från spår F) | `ratta-f-self-billing-selection` |
| Delbetalning under tvist | RÄTTAD | Sparas i kvittot utan att tvisten ändras. `billing-provider-event-transitions` |
| Månadslås före prisskrivning | RÄTTAD | `ratta-f-spot-day-write-order` |

## Rättsligt

Inget hinder hittat. Energimarknadsinspektionens vägledning godtar uppskattning bara när mätvärden saknas, och rättelse normalt på nästa faktura. För mycket betalt ska tillbaka till kunden.
Lagtextens slutliga ordalydelse (elmarknadslagen 2026:1281) gick inte att öppna härifrån och är därför INTE kontrollerad.
Fakturan stannar när gränsen för preliminär fakturering i åtta månader nås, som tidigare.

## Kvar

- **AVT-015, uppsägningstid i dagar.** Kundavtalet har `notice_days` (1 till 365, aldrig tillsammans med månader). Dagarna väljs när ett kundspecifikt avtal skapas och när ett osignerat avtal ändras. De fryses i den prisbild kunden signerar och visas på signeringssidan, i avtals-PDF:en, på kundkortet, i Mina sidor, i kund-API:t, vid namnbyte och i fakturans avtalsuppgifter. Dagarna ingår i kontrollsumman bara när de är satta, så redan signerade avtal är oförändrade. De kan inte ändras efter signering.
  - Kvar: avtalsmallar, erbjudanden och webbplatsens försäljning anger fortfarande månader. Där ligger uppsägningstiden i låsta versioner och i det publika API-kontraktet, som kräver ett antal månader. Ett avtal som skapas från en mall kan ändras till dagar innan kunden signerar.
  - Nordfins fil får ett nytt fält, `NoticeDays`, bara när dagar är satta. Att Nordfin läser det är inte bekräftat. Bekräfta det innan ett avtal med dagar faktureras.
- **Före driftsättning:** nattjobbet använder personen i `GRIDEX_AUTOMATION_USER_ID`. Den måste vara plattformsadministratör eller aktiv medlem i varje bolag. Annars nekar databasen underlagen och nattkörningen stannar. Kravet fanns redan för att starta månadskörningen, men måste kontrolleras i produktion.
- **Årsförbrukning vid avtal och byte:** uppgiften sparas inte som egen rad när avtalet tecknas. Den läses ur avtalet, anläggningen eller nätägarens sparade meddelande när en uppskattning behövs, och nätägarens uppgift sparas då.
- **Slutlig rättelse** för en kund som slutat skapas av en medarbetare, inte automatiskt.
- Prov som bygger databasen direkt ur `schema.sql` och kör månadskörningen behöver vågens nya schemafil med migrering 680510. Annars saknas `gridex_read_correctable_estimates_v1`.
- Koden och migreringen måste driftsättas tillsammans, migreringen först.

## Bolagsgränser

Migreringen skapar inga tabeller i `public`. De sju tabellerna ligger i det stängda schemat `gridex_billing_source`, utan rättigheter för någon roll och med tvingad radsäkerhet. `platform_table_classification` och grinden i `tenant-isolation-invariants.sql` gäller bara `public`, så inga rader läggs till där. Alla sammansatta unika nycklar börjar med `company_id`. Två av tabellerna är plattformens schablonversioner och har inga bolagsuppgifter. Raderna kan inte ändras eller raderas. Provet kontrollerar det.

## Vem som får spara fakturaunderlag

`gridex_store_billing_underlay` prövade inte om den angivna personen hör till bolaget. Anroparna är genomgångna och ingen öppen väg finns: sidrutten tar bolaget ur den inloggades behörighet, månadsknappen prövar behörighet i bolaget, testcentret kräver plattformsbehörighet och nattjobbet kräver sin hemlighet. Migrering 680510 lägger ändå in kontrollen i databasen: medlem i bolaget, plattformsadministratör, eller ingen person alls (nattjobb). Samma kontroll finns i alla U:s funktioner som tar en utförare. Bolagsprovet har fall för dem.

## Kontrollsummor

| Migrering | sha256 |
|---|---|
| 20270120680510_estimated_consumption_billing.sql | c2fb84f1ff06b0472039ad1830bd5c931ad9312d03b7a6d473d2d60e1e33db3b |
| 20270120680511_contract_notice_days.sql | d757c9c98421982ab922ce662b53e315fb530464e1b9451afed10007cbac5fd9 |
