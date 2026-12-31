# Domar för spår U: uppskattad förbrukning

Proven kör lokalt med påhittade uppgifter. Inget är driftsatt, ingen riktig databas är läst och inget är skickat.

## Så fungerar det

1. Saknas mätvärden väntar fakturan först ut fristen (förval 10 dagar efter månadens slut) och tills nätägaren är påmind. Övriga kunder faktureras som vanligt.
2. Därefter uppskattas bara det som saknas. Ordning: samma period föregående år (52 veckor bakåt, samma veckodag och timme), kundens senaste fyra veckor med mätvärden omräknade till fakturamånadens årstid, årsförbrukning från nätägaren, avtalet eller kunden, och sist schablon.
3. Saknas årsförbrukning skapas en begäran till nätägaren på den vanliga vägen. Sändningen styrs av samma brytare som i dag. För företag skapas en uppgift, och fakturan väntar tills en medarbetare har angett eller bekräftat ett värde. Privatpersoner får schablonen utan bekräftelse.
4. Priset räknas per timme eller kvart på uppskattningens timmar, med samma avtal, skatt och moms som annars. Produktion uppskattas inte.
5. Fakturan får "Uppskattad förbrukning" på raderna och en förklarande rad på 0 kr. Raderna följer med till PDF, fakturafil och Mina sidor. Metod, källa, årsförbrukning och inställningsversion fryses med raden.
6. När periodens riktiga värden är kompletta räknas hela perioden om. Skillnaden blir en egen rad per momssats på nästa faktura. Är avdraget större än fakturan blir fakturan inte negativ, utan resten dras på nästa.
7. En ny värdeversion rättar bara det som skiljer mot vad som redan är rättat. Låsningen av priset hindrar att två körningar använder samma rättelse.
8. Kunden som inte får någon mer faktura får en uppgift om slutlig rättelse i det befintliga rättelseflödet. En medarbetare skapar krediten eller debiteringen där.
9. Efter två uppskattade månader i rad stannar fakturan och en uppgift skapas.

## Förval (antaganden, inte officiella uppgifter)

| Inställning | Förval |
|---|---|
| Privatperson, årsförbrukning | 5 000 kWh |
| Privatperson i lägenhet | 2 000 kWh |
| Företag, förslag som måste bekräftas | 20 000 kWh |
| Uppskattade månader i rad | 2 |
| Väntan efter månadens slut | 10 dagar |

Ändras under Fakturainställningar → Uppskattad förbrukning. Varje ändring sparas med vem och när. Huvudsäkring och elområde används inte, eftersom det saknas underlag för siffror.
Fördelningen över året är den månadsprofil som redan fanns i koden.

## Domar

| Id | Dom | Bevis |
|---|---|---|
| Uppskattad förbrukning | RÄTTAD | Migrering 680000. `ratta-u-estimate-sql`, `ratta-u-estimate-calculation`, `r443-billing-month-held-points` |
| OPS-142 | RÄTTAD | De tre valen är borta ur gränssnittet och sparade värden rörs inte. `r4456-swedish-feedback` |
| AVT-015 | VÄNTAR V, S, A och F | Inte byggd, se nedan |
| PROD-302 | RÄTTAD (från spår F) | `ratta-f-self-billing-selection` |
| Delbetalning under tvist | RÄTTAD | Sparas i kvittot utan att tvisten ändras. `billing-provider-event-transitions` |
| Månadslås före prisskrivning | RÄTTAD | `ratta-f-spot-day-write-order` |

## Rättsligt

Inget hinder hittat. Energimarknadsinspektionens vägledning godtar uppskattning bara när mätvärden saknas, och rättelse normalt på nästa faktura. För mycket betalt ska tillbaka till kunden.
Lagtextens slutliga ordalydelse (elmarknadslagen 2026:1281) gick inte att öppna härifrån och är därför INTE kontrollerad.
Fakturan stannar när gränsen för preliminär fakturering i åtta månader nås, som tidigare.

## Kvar

- **AVT-015, uppsägningstid i dagar.** Kolumnen `notice_months` läses på ungefär 60 ställen, och formulär (V), avtals-PDF (S), erbjudanden och signering (A) och fakturadokument (F) är låsta av andra spår. Bara en ny kolumn skulle dessutom lämna dagarna utanför avtalets signerade kontrollsumma, så den är inte tillagd. Förslag: `notice_days integer check (notice_days between 1 and 365)` på mall och kundavtal, aldrig samtidigt med månader. Den ska med i `contract_fingerprint_v1`, i listorna över låsta fält efter signering, i `gridex_customer_contracts_auto_renew_guard` och i avtalets signerade innehåll. `lifecycle.ts` och `commitment.ts` räknar då `noticeDays ? addDays(datum, noticeDays) : addMonths(datum, noticeMonths)`. Formulären får ett tal och valet dagar eller månader. PDF och Mina sidor skriver "14 dagar". Allt behöver gå in samtidigt.
- **VÄNTAR V:** länk från Mätvärden till Fakturainställningar → Uppskattad förbrukning. Listan över uppskattade kunder finns där i dag.
- **Årsförbrukning vid avtal och byte:** uppgiften sparas inte som egen rad när avtalet tecknas. Den läses ur avtalet, anläggningen eller nätägarens sparade meddelande när en uppskattning behövs, och nätägarens uppgift sparas då.
- **Slutlig rättelse** för en kund som slutat skapas av en medarbetare, inte automatiskt.
- Prov som bygger databasen direkt ur `schema.sql` och kör månadskörningen behöver vågens nya schemafil med migrering 680000. Annars saknas `gridex_read_correctable_estimates_v1`.
- Koden och migreringen måste driftsättas tillsammans, migreringen först.

## Bolagsgränser

Migreringen skapar inga tabeller i `public`. De fem tabellerna ligger i det stängda schemat `gridex_billing_source`, utan rättigheter för någon roll och med tvingad radsäkerhet. `platform_table_classification` och grinden i `tenant-isolation-invariants.sql` gäller bara `public`, så inga rader läggs till där. Alla sammansatta unika nycklar börjar med `company_id`. Provet kontrollerar det.

## Vem som får spara fakturaunderlag

`gridex_store_billing_underlay` prövade inte om den angivna personen hör till bolaget. Anroparna är genomgångna och ingen öppen väg finns: sidrutten tar bolaget ur den inloggades behörighet, månadsknappen prövar behörighet i bolaget, testcentret kräver plattformsbehörighet och nattjobbet kräver sin hemlighet. Migrering 680000 lägger ändå in kontrollen i databasen: medlem i bolaget, plattformsadministratör, eller ingen person alls (nattjobb). Bolagsprovets listor (`rpcCompanyCases`, `rpcCompanyExceptions`) är låsta av A. Funktionen ska tas bort ur undantagslistan och U:s nya funktioner läggas in där när A är inne.

## Kontrollsummor

| Migrering | sha256 |
|---|---|
| 20270120680000_estimated_consumption_billing.sql | 0b0e0153e85a0f8409635c4bf2f2594922436e695cd715be313994138ed688cb |
