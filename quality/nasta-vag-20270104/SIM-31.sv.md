# SIM-31 – precision i E66

[Svenska kraftnäts UTILTS/APERAK 25-A-5](https://www.ediel.se/Portal/Document/3364), kontrollerad mot `docs/ediel/utilts-25a5/source-manifest.json`.

- Avsnitt 3.6.4, s. 36, anger högst tre decimaler för kvartsmätta anläggningar och för aggregerade tim- och kvartsvärden.
- Bilaga 2, s. 132, SG11/QTY (fält 515–517) anger E51 vid fel antal decimaler. Tabellen anger ingen entydig gräns för enskild timenergi. Regeln för en mätarställning är en annan.
- DTM 354 uttrycker minuter med 806. Anvisningen visar 60:806 för en timme.

För en enskild serie med faktiska timvärden (60:806) behålls därför mottagningen och det ordinarie positiva svaret om övriga kontroller går igenom. Ingen avrundning, inget E51 och ingen arbetsuppgift på grund av precisionen. Kvartsvärden, aggregerade värden och äldre format har oförändrade regler.

Migrering 680624 skriver en informationsrad per ny sådan serie med mer än tre decimaler i kWh efter normalisering. Efterställda nollor som redan försvunnit i normaliseringen räknas inte. Loggen på källmeddelandet innehåller serie-id och antal berörda värden. Den innehåller inga mätvärden.

Det lokala provet SIM-31 i `__tests__/r4456-e66-steg.test.ts` läser in samma dygn två gånger och kontrollerar 24 aktuella värden, exakt 1,2345 kWh, en loggrad för ett värde, ett positivt svar och inga öppna ärenden.
