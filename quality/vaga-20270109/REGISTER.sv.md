# 76. Registerbyte för flera bolag

Två källor ändrar olika delar av registret. Ediels granskade XML innehåller marknadsaktörer och mottagaradresser. Nätområden kommer från egna underlag. En ny XML-fil får därför inte ensam flytta en anläggning eller ge ett bolag rätt att skicka meddelanden.

## Manuell nätområdesfil

`POST /api/platform/energy/import/grid-areas` kräver filens tidpunkt i `generated_at` eller `generatedAt`, med datum, klockslag och tidszon. Anrop som tidigare bara lämnade en lista behöver nu ange källans tid. Använd aldrig uppladdningstiden som ersättning. Filens tid är en uppgift från plattformsadministratören. Någon oberoende kontroll av utfärdarens tid finns inte för manuella filer.

Den nya funktionen i 20270120680700 låser den gemensamma importen, kontrollerar behörigheten igen och skriver hela filen i samma transaktion. Den senaste filen kan spelas om med samma normaliserade rader. Äldre tid eller annat innehåll på samma tid ger HTTP 409. Saknad eller framtida tid och dubbletter ger HTTP 422. För varje version bevaras tidigare nätområdesvärden, inkommande registerfält och kvitton. En utelämnad kod tas inte bort.

`grid-area-document.test.ts` kör vägen från begäran genom de riktiga SQL-funktionerna och läser sedan nätområde och ägare med energitjänsten i tre bolag. Ett nytt område och en ändrad ägare syns i alla tre utan bolagsvis import. En gammal fil får inte heller lägga till en ny kod. Ett avsiktligt fel på andra raden rullar tillbaka första raden. Vanlig användare, återkallad administratör och direkt åtkomst till historiken provas separat.

## När kartans ägare redan finns i Ediel

I omprovet ovanpå 680670–672 bytte HOF, TOR och XZ9 felaktigt ägare i den gamla importen. Det räckte att filen innehöll en tidigare ägare, ett okänt namn eller namnet på en annan giltig nätägare.

Radfunktionen för både manuell import och kartimport behåller nu områdets ägarkoppling när den leder till en elnätägare i den gällande publicerade filen. Den får uppdatera områdets namn och elområde. Kvittot för manuell import visar filens ägarnamn i `submittedOwnerName`, kartans registerkopplade namn i `registryOwnerName` och en avvikelse i `ownerMismatch`. Utan registerkoppling är `registryOwnerName` tomt och den tidigare matchningen gäller.

`ediel-settle-registry-grid-owners.test.ts` provar även en matchande ägare, oförändrade kopplings-id, uppdaterade områdesnamn och elområden, upprepad import och ny prövning med ordinarie jobb. XZ9 saknas i den granskade listan. Provet anropar även radfunktionen med kartans källa.

I PostgreSQL 17.10 med tre lokala anslutningar höll en session låset för `ediel_registry_atomic_apply_v1`. Medan importen väntade visade `pg_locks` att den redan höll registergrafens lås på administratörstabellen och ännu inte hade låst områdestabellen. I två fortsatta prov fick en äldre fil som väntade på en nyare felkod 22000 och en administratör som förlorade sin roll under väntan fick 42501. Bara de två godkända filerna fanns kvar.

## Aktörer och mottagaradresser

Följande befintliga prov täcker granskning, byte och läsning av Ediel-registret.

- `ediel-registry-file-decision`, `ediel-registry-publication` och `ediel-registry-approved-source` provar äldre och motstridiga underlag, ändrad adress, tidigare versioner och återgång vid fel.
- `ediel-registry-publication-owner-state`, `ediel-registry-publication-records` och `ediel-registry-publication-plan` provar nya, borttagna och spärrade aktörer.
- `ediel-registry-recipient-history` och `ediel-registry-published-route` kontrollerar att en gammal adress inte får gälla efter bytet och att en ny mottagare inte ärver den gamlas bevis.
- `r4456-grid-owner-onboarding`, `r4456-shared-grid-owner-lookup` och `reality-f114-grid-area-registry-grid-owner` kontrollerar gemensam och bolagsspecifik läsning. Ett bolag får aldrig ett annat bolags privata nätägare.

## Avgränsning

153 godkända prov i tolv filer och 21 i filen för registerjobben, med lokal nätspärr. En arbetare överskred först starttiden och hela den berörda serien kördes om utan fel. De nya proven använder PGlite, tabell- och funktionsdefinitioner från projektets schema och ett lokalt transportlager för databasfrågor. Inloggning och bolagets privata uppslagskvitto ersätts i provet. Ediel-proven är separata delprov. En uppladdning behöver fortfarande granskas och nya adresser och kopplingar behöver verifieras innan de får användas för utskick. En nätområdeskod ensam räcker inte för att ändra en kunds anläggning. Ingen extern leverans, omprövning av sparade kundärenden, hämtning av kartgeometri eller samtidig inläsning från externa källor har provats.

Kontroll av 2 514 migreringsfiler, databasens avtalskontroller och ESLint godkändes. Den som förvaltar schemaexporten behöver fånga nya genererade typer efter 680700. Före den fångsten är `db:types:check` röd. Den äldre kontrollen `energy-resolver-grid-owner-regression.cjs` saknar fyra söktexter i oförändrade filer.
