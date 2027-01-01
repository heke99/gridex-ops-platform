# Nästa våg

Utgångspunkt är Ops `d4fe4f3fbd06f1e656bcaa3d4e4a6ecb934d8d62`. Migreringarna 680600–680602 tillhör enbart nästa våg. Ta alltid 680601 och 680602 tillsammans i nummerordning. Båda behövs för nattlarmen. Alla prov använder påhittade uppgifter.

## Fynd och förslag

| Prioritet | Fynd | Åtgärd och kontroll |
|---|---|---|
| Hög | Ett bekräftat svar strax före midnatt kunde ge ett falskt larm om saknat svar. | Migrering 680601 behåller driftlarmet när eget kvitto visar positivt eller delvis svar. Vid uteblivet svar kl. 23.45 ska svarslarmet synas kl. 00.15. Osäkra svar ska fortfarande larma. |
| Hög | När ett separat riskärende fortfarande är öppet kan 680601 ensamt ge två larm för samma svar. | 680602 ska behålla svarsärendets frist och länk och hindra ett extra mottagningslarm. Kontrollera hela kön före och efter kvittens, även om ärendet stängs. En annan adress eller en misslyckad leverans får inte räknas som kvittens. |
| Hög | E66 kunde stoppas efter avslutad leverans när databasens tidszon skilde sig från UTC. | Migrering 680600 låter läsaren jämföra det signerade avtalet i samma tidszon som när Z04 sparade kvittot. Samma 24 timvärden ska godtas i UTC, Stockholm och New York. Fel bolag, ändrad signeringstid och tid efter slutet ska fortfarande nekas. Befintliga kvitton och behörigheter lämnas orörda. |
| Hög | Ett läsfel kunde få en sparad priskälla att se avstängd ut. Det gick att spara fel prioritet och ålder. | Rättat här. Visa fel och en knapp för ny läsning. Inga inställningar kan sparas eller testas på felsidan. Visa standardvärden endast när båda listorna lästs och källan saknar bolagsval. |
| Medel | De första 100 meddelandena krävde fem anrop för status. | Rättat här. Visa de första 25 och läs sedan högst 100 åt gången. Behåll valda filter, bolag och kontroll av varje meddelande. Prova att alla rader går att nå en gång även vid identiska klockslag. |
| Medel | Arkivet gav rådet att välja bolag även när åtkomsten inte gick att bekräfta. | Rättat här. Förklara att åtkomsten inte kunde bekräftas. Behåll arkivet stängt. Skilj fortfarande nekad behörighet från fel vid listning. |
| Medel | Två äldre funktioner för nätägares underadresser och en underhållsfunktion med valfri SQL behöver bedömas. | Gå igenom uppdrag och tillåtna anrop i [registret](../samling-20270102/TJANSTEFUNKTIONER.sv.md). Inget konstaterat bolagsfel. Ändra först efter ett reproducerbart fel. |
| Låg | Tekniska ord vid driftstart, kundregistrering, energidelning och på översikten. | Rättat här. Behåll samma fältvärden för sommar- och vintertid. Se [menyprovet](MENY.sv.md) för de ursprungliga fynden och avgränsningarna. |
| Låg | Tomma listor visar bara en del av knapparna. | Komplettera med fyllda vyer, behörighetsbyten och lokala svar på formulär när en isolerad inloggning finns. Kontrollera återgång efter nätfel utan verklig leverans. |

## Lokal mätning av meddelandelistan

PostgreSQL 17.6 med 150 nätägare, 500 kunder och 500 meddelanden. Välj de senaste meddelandena med nyast först och fallande id vid lika klockslag. Anropa `gridex_message_list_status_v1` med högst 20 id i taget. Sex mätningar per storlek i växlande ordning efter uppvärmning. Tabellen gäller den sammanlagda tiden för statusfrågorna. De utvalda id-värdena sorterades före gruppering precis som i appen. Maskinen delades med andra prov. Tiderna omfattar varken hela sidladdningen eller driftmiljön.

| Antal rader | Anrop | Median i ms | Min–max i ms |
|---:|---:|---:|---:|
| 25 | 2 | 200 | 138–332 |
| 50 | 3 | 500 | 325–682 |
| 100 | 5 | 936 | 755–1 731 |

Kontrollera sidgränsen, byte av bolag, felaktig sidmarkör och de enskilda svaren med `admin-ediel-message-primary-pagination.test.ts` och `r4456-admin-page-workload.test.ts`. Det senare provet har en större datamängd. Första sidan ska göra två statusanrop och följande helsida fem. Prova priskällor och arkiv med `r4456-swedish-feedback.test.ts` och `r4456-metering-archive-ui.test.ts`.

## Separata villkor före släpp

Den nya dokumentationen för uppsägning i dagar behöver publiceras och synkas innan dagmallar öppnas. Följ [webbprovet](../samling-20270102/WEBB.sv.md). Kontrollera även den rena databasstarten i samlingens CI. Inget av dessa steg genomförs av den här grenen.
