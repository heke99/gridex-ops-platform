# Bolagets egna villkor och pris i bekräftelsen

Granskat 2026-12-17 mot 91471dc7f615675a3e89399c29db5e2f5bb86830. Riktad källkodsgranskning och lokala tester med syntetiska data. Inga ändringar i produktion.

## Fynd och rättningar

- Hög. I 20260716183000_contract_canonical_finalization.sql valde gridex_create_tenant_legal_override en träff på bolag, modul och innehåll även vid ett annat versionsnamn, annat läge eller arkiverat utkast. legal-actions.ts förlitade sig på beställt statusvärde. Ett nytt publiceringsförsök kunde därför lämna ett utkast opublicerat. Den nya migreringen behåller befintliga ID och textkontrollsummor, serialiserar försök per bolag och modul och hanterar identiska försök med samma versionsnamn. Ändringar kräver ny version. Servern läser tillbaka resultatet för samma företag och visar fel vid avvikelse eller misslyckad loggning.
- Medel. Bolagssidan förvalde ersättning, erbjöd publicering av arkiverade versioner och länkade råa tillägg som om de kunde skickas fristående. Administratören måste nu välja modul och läge, kan läsa texten före publicering och får inga kopieringslänkar för tillägg eller texter med mallfält. Endast plattformsadministratören hanterar publiceringen. Publiceringsvalet avser hela bolagets modul.
- Hög. I frozenPriceDisplay.ts medförde en lista över grundpriser att separata påslag och avgifter försvann ur bekräftelsen. Tre reproducerade testfel före rättning. Avgifter hämtas nu från samma låsta underlag om komponentlistan saknas. En uttryckligt tom avgiftslista gäller fortfarande. Berör både onlineSigning.ts och customerApplicationCommunication.ts. Ingen omräkning av fakturor.
- Avgränsning. Att agreementPdf.ts bara visar hänvisningar är ett befintligt testat beteende. Behåll bekräftelsen separat från det fullständiga signerade dokumentet. Publicerade bolagsvillkor och ett redan låst erbjudande kan ha olika versioner.

## Kontroll och leverans

- Lokalt kördes npx vitest run på agreement-pdf, tenant-legal-override-identity, contract-intake-price-projection, consolidated-invoice-delivery-intake och admin-followups-website-info-pricing-portal. 51 godkända tester. Databasanrop från hjälpfunktioner i administrationssviten blockeras med en lokal testdubbel.
- PGlite 0.3.14 kör den nya migreringen två gånger på en minimal modell med befintliga SQL-funktioner och två bolag. Testet av avtalspaket använder 20260716183000 som isolerad bas och en SHA-256-adapter. Hela migrationskedjan, samtidiga anslutningar och driftmiljön återstår.
- node scripts/gridex-platform-legal-templates-regression.cjs godkänd. npx tsc -p tsconfig.terms.json godkänd i den isolerade testmiljön med endast de tre första testfilerna och importer. Separat syntaxkontroll av de två adminfilerna. Full Next-byggning återstår.
- Inför driftsättning, kontrollera index, eventuella dubbletter av versionsnamn och låstid i staging. Migrera före uppdatering av admin. Kör om test med samtidiga anrop och kontrollera loggning. Ingen automatisk ompublicering av erbjudanden. Ändra aldrig historiska kundgodkännanden.

## Nästa separata verifieringar

1. Lägg till explicit val per bolag, produktversion, kundtyp och modul. Lås referens till standardversion och eventuell egen version vid publicering. Valet egna villkor ska stoppa publicering om dokument saknas. Kontrollera samma val i förhandsgranskning, intern försäljning, webb och ny publicering. Visa verksamma erbjudanden per version. Behåll originalfil och godkänd text separat vid filimport.
2. Generera nytt huvudavtal från den accepterade versionen. Koppla godkända fullmaktsomfattningar, leveransval och ångervillkor till samma kund och anläggning. Validera att den signerade filen och dess kontrollsumma bevaras vid omsändning. Testa de fyra produkterna för båda kundtyperna. Skicka inga skarpa meddelanden i tester.
3. Följ vald momsbasis och enhet genom formulär, prisversion, PDF och lib/billing/underlayEngine.ts. Stäm av påslag för fast respektive förvaltad andel, nollpriser, rabattgränser, 20 dagar och delmånad mot varje bolags uttryckliga villkor. Ändra inga globala standardpriser på grund av en enskild kunds villkor. Staging med syntetiska underlag krävs för att verifiera hela kedjan.
