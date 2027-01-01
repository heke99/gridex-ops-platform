# Del 7 och OPS-016

## Lokalt prov

Kör `node quality/samling-20270102/mat-lokalt.mjs` från projektroten med Node 22. PGlite i minnet kör ett uppvärmningsvarv och nio mätvarv med växlande ordning. Underlaget har 1 500 bolag i bolagsurvalet och 18 000 rader per större provtabell, varav 6 000 för valt bolag.

Tabellen rangordnar de provade SQL-läsningarna i sex adminvyer och fem jobb. Tiderna omfattar seriell SQL med förenklade kolumner och index. Nätverk, samtidiga HTTP-anrop, rendering, externa tjänster och jobbens skrivningar ingår inte. Urvalet bygger på kodens upprepade läsningar, sorteringar och sidstorlekar. Vilka sidor och jobb som tar längst tid i drift är okänt.

| Sökväg | SQL i provet | Median ms | Omfång ms | Vad som mättes och vad som behöver följas upp |
|---|---:|---:|---:|---|
| /admin/ediel/control-tower före | 27 | 58,15 | 36,17–133,06 | Separata räkningar, flera på samma bolags meddelanden med index för status, familj och tid. |
| /api/cron/analytics/daily | 5 | 46,59 | 38,56–741,35 | 1 000 bolag och fyra historiksidor à 500 kontrakt för ett bolag. Kontrollera kostnaden för exakt antal per sida samt bolag och id i läsordning. |
| /admin/ediel/control-tower efter | 1 | 24,21 | 19,07–70,36 | Samma datamängd med funktionen i migration 680569. Antalet rader per bolag och fördelningen av händelser kan påverka resultatet. |
| /api/cron/ediel/ack-deadlines | 3 | 16,10 | 11,35–47,72 | Tre urval om högst 200 med status och tid. Kontrollera sortering på updated_at utöver befintligt status- och förfalloindex och arbetet per timer. |
| /admin/ediel/actors | 1 | 9,07 | 7,75–25,55 | Senaste 500 efter ändringstid. Mät separat hur många roller som hämtas utan sidgräns. |
| /admin/pricing/portfolio-settlements | 1 | 4,67 | 4,14–19,30 | 240 efter månad, område och revision. Kontrollera om partiella index kan användas vid hämtning av flera versioner. |
| /admin/ediel/anslutningsstatus | 1 | 2,67 | 2,43–3,80 | 50 bolag efter namn och id med exakt antal. Mät också relationer och beredskapsrader för hela sidans id:n. |
| /admin/data-quality | 2 | 2,53 | 2,09–3,17 | Antal misslyckade leveranser och senaste 50. Kontrollera sortering över två statusvärden med bolags- och statusindex. |
| /api/cron/pricing/spot-prices | 4 | 2,51 | 2,18–12,10 | Fyra områdens intervall för ett dygn, med områdes- och tidsindex. |
| /api/cron/billing/monthly | 1 | 2,50 | 2,00–15,85 | Urval av högst 200 aktiva bolag med automatik. Se OPS-017 för arbetet per mätpunkt. |
| /admin/work-queue | 1 | 1,96 | 1,71–2,51 | 100 händelser som kräver åtgärd. Kontrollera sortering vid samma tid eftersom id går åt olika håll i fråga och index. |
| /api/cron/reconciliation/daily | 1 | 1,70 | 1,28–9,84 | Första sidan om 250 bolag efter id med borttagna testbolag uteslutna. |

## Ändring och avgränsning

Endast kontrollvyn ändrades. Det blev 26 färre räkneanrop och 58 procent lägre median i provet. Föreprovet modellerar de 27 räknarnas avsedda filter. De gamla kolumnerna status för ruttprofiler och dedupe_status för meddelanden saknas i schemat. Provet använder is_enabled och dubbletthändelser för att kunna köra frågorna. De tidigare extra listläsningarna av manuella händelser ingår inte i tidsvinsten.

Den nya funktionen använder en gemensam ögonblicksbild. Den räknar försenade kvittenser via befintlig vy, skiljer konflikter från dubbletter och räknar samtliga relevanta händelser inom valt omfång. En framtida frist räcker inte för försening. Händelser begränsades tidigare innan bolaget valdes. Incidentlistor och den separata behörighetsstyrda kontrollen av poster utan bolag finns kvar. Inga nya index. Migrationen behövs för att visa räknarna. Saknade eller felaktiga svar spärrar statusen.

## Läsande plan för samtliga tolv poster märkta Mät först

Ingen mätning har gjorts i drift. Använd endast redan insamlad telemetri och befintlig läsbehörighet. [mat-drift.sql](mat-drift.sql) har provats mot lokala provtabeller i PostgreSQL 17. Den använder en skrivskyddad transaktion med tidsgräns och aggregerade resultat. Ta separata bilder före och efter ordinarie körningar. Starta inga jobb, gör inga uppslag och ändra inga inställningar. Vid saknad mätpunkt eller otillräcklig behörighet anges okänt.

Spara tidsfönster i UTC, byggversion, underlagsstorlek, antal observationer och median samt p95 per grupp när underlaget räcker. Jämför samma veckodag och last över två veckor. Separera misslyckade och avbrutna körningar. Använd differenser mellan kumulativa räknare bara vid oförändrad statistikstart och utan minskande räknare. Ta bort bidrag från annan last endast om den kan hänföras säkert. Redovisa annars osäkerheten. Spara inga råfrågor, adresser, XML-filer, kvitton eller kundidentifierare.

| Post | Befintlig källa och jämförelse | Vad som avgör nästa steg |
|---|---|---|
| EX-13 | Webbläsarspår för aktörsgranskningen. Gruppera efter filstorlek och antal aktörer. Skilj tiden från filval till visning från tiden fram till beslut. | Jämför långa uppgifter vid stängda avsnitt med öppna. Lokal referens för 2 000 aktörer är 747 808 byte XML och 5 219 497 byte HTML. Mät renderingskostnad före ändring. |
| OPS-017 | Månadsjobbets spår per mätpunkt, antal historikrader, SQL-anrop och tid. Dela efter om motsvarande månad finns föregående år. | Jämför samma volym i båda fallen, även 40 punkter med 9 504 timvärden där underlag finns. Identifiera vilket delsteg som dominerar. |
| OPS-020 | Portföljberäkningens körspår per månad, portföljstorlek, områden och revisioner. | Jämför lästa intervall, beräkningstid och omräkning av oförändrat underlag vid samma antal punkter. |
| OPS-021 | Portalens befintliga anropsspår per tidsintervall och antal punkter. Separera eventuell cacheträff från miss. | Jämför svarstid, SQL-tid och antal upprepade beräkningar för samma underlag inom giltighetstiden. |
| OPS-059 | Jämför planerade tider i vercel.json med ordinarie start, slut och utfall per jobb. | Redovisa avvikelser och samtidiga körningar per UTC-timme. |
| OPS-072 | Gruppera samma jobb efter noll respektive minst en behandlad rad. Håll fel och okänt antal separat. | Beräkna tomandel, anrop och sammanlagd tid per dygn för tomma körningar. |
| OPS-074 | Jämför köernas äldsta väntetid och tid till första behandling med ordinarie intervall, även under toppdygn. | Bedöm marginal till gällande frister innan någon ändrar schemat. |
| OPS-101 | Följ nya rader i energy_geodata_versions per startdag och status samt importspår för samma period. | Jämför antal fel per startad version och sista lyckade steg efter tidigare rättning. Håll äldre fel utanför. |
| OPS-105 | Befintliga uppslagsspår och träffar i gridex_get_fresh_partner_address_resolution_v1 inom giltighetstiden. | Räkna upprepningar per bolag och klient för exakt samma underlag separat från olika adresser med samma postnummer. Behåll adressens eget kvitto. |
| OPS-136 | Jämför aktörsimportens körstatistik och befintliga spår för avkodning, läsning av tidigare värde och skrivning. | Mät antal XML-läsningar, ändrade rader, skrivningar, tid och WAL per aktör. Jämför med 100 respektive 500 skrivningar vid 101 och 501 aktörer lokalt. |
| OPS-149 | Använd redan tillgänglig frågestatistik för kända schemafrågors queryid. Jämför differenser i calls och total_exec_time mot befintliga klientspår under samma tidsfönster. | Tillskriv en klient en fråga bara när anropsspåret binder dem samman. Samtidighet räcker inte. Installera inga tillägg. |
| OPS-151 | Läs pg_stat_wal runt två ordinarie nätter med samma version, omfattning och övrig last. Kontrollera stats_reset. | Jämför differenser i wal_bytes och wal_records per behandlad rad med tabellernas ändringsräknare. WAL gäller hela klustret. Vid störande samtidiga jobb behövs ett nytt jämförbart par. |
