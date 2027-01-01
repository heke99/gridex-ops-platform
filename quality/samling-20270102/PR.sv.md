# Samla Ediel-kedjan och följdvågen efter stora vågen

## PR-text

`codex/samling-20270102` samlar vägen från certifikat och registrerad mottagare till godkänt första mejl, nätägarsvar, larm och fakturaunderlag. Samlingen innehåller även rättningar i bolagsformuläret, behörighetskontrollen för bolagets egna lagtexter och prov för svenska datumgränser. Den bygger på runda 7 med provrättningarna från runda 8 (71cde6baa) och förutsätter att stora vågen är godkänd och ute. [Samordning i #1655](https://github.com/heke99/gridex-ops-platform/issues/1655#issuecomment-8268313653).

Underlaget omfattar del 2–8 och 21, inklusive samtliga 38 tillkommande migreringar efter stora vågens 106. Vid ändring av urvalet behöver kontrollfrågorna uppdateras och granskningen göras om. Webbens dagval ligger separat på `codex/avt-015-web-20270101` (471e35f03), ovanpå webbens tre tidigare delar. Aktivera dagmallar först efter verifiering i båda systemen.

| Del | Omfattning att kontrollera i slutdiffen |
|---|---|
| 6 | Första kundens väg till utkast. Administrativ utflytt kräver rätt Z05 för slutavräkning. Ordinarie utkast och äldre export får tillsammans bara omfatta varje timme en gång. |
| 7 | [Elva lokala läsprofiler och tolv mätplaner](PRESTANDA.sv.md). Kontrollvyn delar på en räkning i stället för 27 anrop. Mätningen avser syntetisk SQL. |
| 8 | Uppsägningstid i dagar genom mall, erbjudande och webb. OPS-016 hör ihop med del 7. Kontrollera också exportbevis och driftsättningsväg, osäkert leverantörssvar, tvistläge i API, giltighetsdagar för aktörer och omtag av adressändring. |

Webben har en egen leverans. [Ägarguiden](AGARGUIDE.sv.md) och [återstående Capway-frågor](CAPWAY.sv.md) kompletterar underlaget. Samlingen ger inget klartecken att skicka mejl, Ediel-meddelanden eller fakturor.

## Checklista före beslut

- [ ] Ange bas-SHA, slut-SHA, ingående delar och länkar till CI, testmiljö samt två oberoende granskningar A och B på samma slut-SHA. Kontrollera diffen mot aktuell main efter stora vågen. Ta med eventuell senare rättning från den vågen.
- [ ] Bekräfta noll typfel även i prov och skript. Redovisa fulla webbläsarprov, native-prov och SQL-proven i ops-hardening inklusive uppgradering och samtidighet. Ange avbrutna, överhoppade och röda prov separat.
- [ ] Repetera från huvudgrenens schema och från redan installerad stor våg i isolerade databaser. Jämför överlappande funktioner och tabeller enligt [tidigare generalrepetition](../rattningsplan-2026-12/GENERALREPETITION.sv.md). Den omfattade 106 + 9 + 22 filer till och med 680561. Med samtliga sju tillägg blir det 144 totalt och 38 efter stora vågen.
- [ ] Stäm av exakt filurval, nummer och SHA-256 i manifest och [KONTROLL.sql](KONTROLL.sql) mot slutlig Git-version. Claude tar fram schemaexport, typer, OpenAPI och bevis för den faktiska leveransvägen. Kontrollera även efter export att slut-SHA är granskad. Ett grönt separat arbetsflöde bevisar inte vad GitHub-kopplingen hos Vercel har lagt ut.
- [ ] Dokumentera senast kompatibla kodversion, databasens återställningspunkt, provad återläsning och ansvarig för beslut om stopp och återstart. Repetera stegen i testmiljö med spärrad extern leverans och syntetiska uppgifter.

## Ordning för den som ansvarar för leveransen

1. Kör hela KONTROLL.sql före och efter respektive Ops-våg. Spara tidsstämplade resultat för väntande mejl, Ediel-kö, larm, migreringskvitton, rättigheter och tabellklassning. Före vågen ska kommande filer vara väntade, efteråt ska varje installerad fil kunna styrkas. Avbryt vid avvikelse.
2. Verifiera den stora vågen till och med 680052. Kör aldrig om redan införda migreringar. När stora vågen är ute gör Claude webbens `api:sync` mot den publicerade API-versionen och granskar diffen. Kontrollera synken på nytt om samlingen ändrar kontraktet.
3. För samlingen ska kod, databasfiler och återgång vara färdigprovade innan fönstret börjar. Håll berörda skrivflöden och jobb stilla under versionsbytet. Följ nummerordningen i manifestet för kedjan 680220–680243 och följdvågen 680260–680561. Installera **680370 före bolagsformuläret** så att ett omtag aldrig får upprepa inbjudan eller städning. Lägg ut slutavräkning, uppskattning och mejlvärden i samma fönster som deras migreringar.
4. **680561 stänger den äldre arkiveringen.** Kör endast godkända tillägg nedan i samma följd och lägg ut matchande Ops-kod direkt efter sista filen. Lämna ingen mellanversion i trafik. Prova arkivering med aktör via v2 och att obehörig nekas i testmiljö.

| Tillägg i nummerordning | Kontroll i testmiljö |
|---|---|
| 680562 | Saknad eller felaktig Z05 stoppar sista månaden. Rätt besked tillåter utkast. Upprepad export ger inga dubbla timmar. |
| 680563 | Samma antal uppsägningsdagar i mall, erbjudande och beställning. Kontrollera Nordfins stöd för NoticeDays separat före överföring. |
| 680564 | Förlorat adresskvitto följt av omtag skriver inte över en senare adress. |
| 680565 | Kontrollsummor hör till samma leverans som kvittot. Kontrollera sändspärrarna utan utskick. |
| 680569 | Kontrollvyn avgränsar bolag, kräver uttryckligt plattformsval och visar spärr vid saknad räkning. |
| 680570 | Kontrollera att globalt stopp och kanalspärrar är oförändrade. Bara ägaren får besluta att öppna efter avstämning av köerna. Kontrollera granskningsloggen och att första mejlet fortfarande kräver eget godkännande. |
| 680571 | Bara aktiv superadmin får reparera publicerade avtal, även för ett enda bolag. Kontrollera nekande före förhandsvisning och oförändrade rättigheter. |

5. Jämför efterkontrollen med utgångsläget, verifiera faktisk kodversion och kontrollera fel i loggar. Släpp bara godkända flöden efter separat beslut. Använd inga riktiga utskick som prov.
6. Granska webbens `codex/webbsamling-20270102` med utgångspunkt i `c59878720402e9013daf3a91e5ac1c1351bb9519`. Ordningen är betalning, portal och API. Kontrollera ändringar efter synk och eventuell daghantering på webbens slut-SHA. Kör webbens egen `20270101100000_signed_checkout_portal.sql` före portaljobbet i webbens databas. Verifiera prov för betalning, signerad portal, samtycke, uppsägningstid och kompatibilitet med publicerat Ops-API före release.

## Stopp och återgång

| När | Åtgärd |
|---|---|
| Före första ändringen | Stoppa vid ofullständigt underlag, schemaavvikelse, oklara kvitton, fel i behörigheter eller saknad klassning. Behåll nuvarande version. Kedjan på `codex/kedjan-20270101` är ett separat reservalternativ som kräver egen granskning mot rätt bas. |
| En migrering stannar | Avbryt vid första fel, även när en förväntad tidigare funktionstext saknas. Spara felet och fastställ sista fullbordade fil samt eventuella deländringar. Hoppa aldrig över kontrollen. Prova en framåträttning från exakt samma läge i isolerad databas före nytt beslut. |
| Ny kod fallerar | Håll berörda flöden stängda. Återställ tidigare kod endast vid visad kompatibilitet med installerat schema. Efter 680561 krävs stöd för arkivering v2. Återge aldrig tjänsterollen den gamla rättigheten. Behåll spärren vid saknat releasebevis. |
| Köer växer oväntat, leverans är osäker eller timmar dubbleras | Stoppa berört jobb och bevara kvitton, köposter och utkast. Stäm av försök mot kända utfall före omtag. Varken töm köer eller spela om externa anrop. |
| Dataskada misstänks | Säkra tidslinjen och återläs återställningspunkten i separat miljö. Identifiera senare giltiga skrivningar och externa händelser innan ansvarig fattar ett särskilt återställningsbeslut. Undvik blind nedmigrering. |
| Webbsläppet fallerar | Håll portaljobbet pausat. Återgå enbart till en webbversion som provats med aktuellt API och signerade kvitton. Bevara betalningar och kvitton. Stäm av dem före omstart. |

Återstart kräver ny jämförelse med KONTROLL.sql, godkända riktade omprov, dokumenterad kompatibilitet och ansvarigs beslut i #1655. Ange berörd version, tidsfönster, kvarstående risk och vem som följer upp.
