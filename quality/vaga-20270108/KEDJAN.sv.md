# Första kunden med den ordinarie rättighetslistan

**Stopp vid signering.** Den inbjudna får lägga upp en kund och spara ett avtalsutkast. Personen får inte själv begära signering. Det gamla stoppet vid kundintaget med tom rättighetslista är borta i detta prov.

## Prov på 2701a2ace9b484e3df79c7413e6dc01a73bdca65

Vi körde [kundprovet](../../__tests__/customer-start-catalog.test.ts) med [ordinarie grunddata](../../__tests__/helpers/customerStartCatalog.ts) i en tom, lokal minnesdatabas. Vi använde påhittade uppgifter. En separat plattformsadministratör registrerade bolaget. Provets lokala inloggning och kö för inbjudan ersatte kontakten med omvärlden. Plattformsadministratören gjorde inga kundåtgärder. Ingen tilldelade den inbjudna extra rättigheter eller godkännanden.

1. Vi laddade rollnamn, ordinarie koppling till medlemskap, produktens rättighetslista för kundflödet från `20260522_customer_flow_access_repair.sql` och tilläggen från `20270120680634_first_switch_role_permissions.sql`. Detta provar kundflödets katalog i schemaexporten, inte en uppspelning av alla äldre installationer.
2. Bolaget fick de vanliga förvalen för mejl och uppstart. Den inbjudna accepterade och blev bolagsansvarig (`company_admin`). Den vanliga kontrollen för kundintaget läste rätt person och bolag. Personen fick `customers.write`, `contracts.write`, `communication.write`, `ediel.source.review` och `billing_underlay.write`.
3. Katalogen hade inga säljbara avtal. Kundintaget med det syntetiska fasta priset från del 31 sparade ett osignerat utkast. Provets anläggning hade ingen verifierad nätägare. Kundintaget visar att nätägaren saknas.
4. Signeringsåtgärden nekade begäran redan vid kontrollen av rättigheter. [Regeln](../../app/admin/customers/%5Bid%5D/contracts/%5BcontractId%5D/signature/policy.ts) kräver både `contracts.write` och `contracts.create`. Den inbjudna saknar den senare. Även databasen kräver den när begäran ska köas, se `supabase/schema.sql` vid rad 184852.
5. Separata kontroller visade ytterligare två villkor. Bolaget var fortfarande under uppstart. De vanliga mejlförvalen gav ingen klar avsändare för avtalsmejl. Dessa hinder kvarstår även om en person med rätt behörighet tar vid.

Ingen signeringsbegäran, anmälan, leveransperiod, mätserie, fakturaunderlag eller faktura skapades. Bekräftelse, mätvärden, fakturering, rättelse och avslut är därför **inte verifierade** för det nya bolaget.

## Vad behöver göras?

Bestäm vem i bolaget som ska få begära en signering. Att ge alla bolagsansvariga rätt att skapa avtal berör fler åtgärder än signeringen. Behåll nuvarande spärr tills den avsedda rollen eller en särskild rätt för signering har prövats i både gränssnitt och databas. Verifiera nätägaren, färdigställ bolagets avtal och avsändare och slutför den ordinarie uppstarten. Gör sedan om provet med produktens egen tilldelning.

Kör lokalt med `NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs node_modules/.bin/vitest run --maxWorkers=1 __tests__/customer-start-catalog.test.ts`. Det gröna provet bekräftar även väntade stopp. Ingen faktisk leverans eller signatur ingår.
