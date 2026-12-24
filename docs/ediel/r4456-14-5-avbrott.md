# Schemalagda körningar efter avbrott

Underlag för 14.5 på 00a013831. Alla 36 scheman i `vercel.json` ingår.
Adresser, intervall och lås per körning finns i [drifthandboken](../production-runbook.md).
Proven använder lokal databas och ersatta yttertjänster. Ingen körning
beställs från en driftmiljö.

## Vad sex timmars bortfall innebär

Måndag 1 februari 2027 kl. 01.00–07.00 UTC, med den senare tiden undantagen,
uteblir minst en start för 35 av 36 scheman. Exempelvis försvinner 72
utkorgsstarttider, 360 fristkontroller och en fakturaförberedelse. Poster
som ligger kvar i en kö kan tas vid nästa hämtning. En bevakning som görs
sent kan däremot inte återställa en förlorad svarstid.

| Utebliven körning | Nästa schematid UTC | Vad som behöver följas upp |
|---|---|---|
| Månadsanalys 1 februari kl. 04.50 | 1 mars kl. 04.50 | Den förvalda månaden har då ändrats. Dagsanalysen uppdaterar också föregående månad. Kontrollera särskilt omräkningen av förbrukning tolv månader bakåt. |
| Prognos 1 februari kl. 04.05 | 8 februari kl. 04.05 | Kontrollera att underlaget för veckan finns. En ny prognos behöver inte återskapa den tidigare. |
| Mätvärdeskontroll vid ett annat avbrott, kl. 03.00–09.00 UTC | Följande dag kl. 08.00 vintertid eller 07.00 sommartid | Båda anropen uteblir. Endast det som träffar kl. 09 svensk tid arbetar. En omstart strax efter avbrottet missar också tidsfönstret. |

`r4456-cron-gaps.test.ts` räknar UTC-tiderna och prövar båda årstiderna.
`ediel-r443-metering-deadline-cron.test.ts` prövar själva tidsvillkoret.
Tiderna visar nästa möjlighet i schemat. De säger inget om huruvida
schemaläggaren levererar ett missat anrop senare.

## Överlapp och avbrutet arbete

Läs i varje rad först vad som begränsar överlapp och därefter vad som ska
kontrolleras efter omstart. Antalet inkluderar olika miljöer och körlägen.

| Grupp | Antal | Överlapp | Efter avbrott eller sen start |
|---|---:|---|---|
| Inkommande post i två miljöer och manuella svar | 3 | Lås per postlåda, avgränsade jobb | Kontrollera sista lästa post och oavslutade jobb per låda. Respektera kvarvarande låstid. |
| Ediel-utkorg | 1 | En reservation och ett försöks-id per post | Stäm av osäker leverans mot journal och kvittens. Endast bevisat ostartade försök kan återtas via ordinarie återhämtning. |
| E-post och manuell e-post | 2 | Statusbyte vid hämtning | Avbrutet utskick kan vara levererat. Kontrollera leveransutfallet innan en ny sändning övervägs. |
| Webhook | 1 | Leveransstatus och unik nyckel | Stäm av påbörjade anrop med mottagarens utfall. Behåll osäkra utfall för granskning. |
| Driftlarm, kvittensfrister och larmmejl | 3 | Unik händelse, statusvillkor och kvitto tillsammans med köpost | Kontrollera passerade frister, öppna larm och mottagare. Ett skapat kvitto bevisar inte leverans. |
| Aktörskontroll i två lägen, spärrlista, källförslag och mottagarcertifikat | 5 | Kontroll av aktuellt tillstånd, sparade versioner per källa | Verifiera ålder per bolag, miljö och källa. En ny kontroll beskriver nuläget. |
| Kundjobb, nyregistrering av bolag och import av nätområden | 3 | Reservation av jobb respektive importposition | Följ upp gamla reservationer och senaste bekräftade position. Jämför kvarvarande jobb per bolag. |
| Spotpriser och månadspris | 2 | Datum och område respektive månadslås | Kontrollera prisluckor och misslyckade områden även vid delvis lyckad körning. |
| Månadsförberedelse, exportförsök, filavstämning och utskicksperiod | 4 | Körlås, historik, periodlås och statusvillkor | Kontrollera period och bolag, särskilt vid månadsskifte. Stäm av partnerns kvitto före återförsök. Kontrollera även uppskjutna perioder. |
| Dagsanalys, månadsanalys, prognos, datakvalitet och mätvärdeskontroll | 5 | Delresultat per bolag, inget gemensamt skydd som garanterar en körning per period | Jämför sista lyckade period för varje bolag med tabellen ovan. Kontrollera vad som hann sparas. |
| Hälsokontroll och två avstämningar | 3 | Läsning respektive körlås | Kontrollera enskilda fel i svaret. Ny hälsostatus bevisar inte att tidigare kontroller gjordes. |
| Kundgallring, AI-gallring, portalgallring och lagringsrensning av testkunder | 4 | Körlås eller radreservation, särskild bekräftelse för filer | Stäm av kvarvarande poster, frister och filkvitton. Bevara ordinarie förhandsläge och urval. |

## Provgräns

`r4456-cron-recovery.test.ts` provar låsbyte och en avbruten transaktion
i PGlite. Nästa arbetare tar en annan post efter fem minuter. Efter sex
timmar finns två äldre försöks-id kvar för avstämning och det tredje
bolagets köpost kan hämtas precis en gång. Testet flyttar låstiderna i
provdata. Arbetarnas anrop görs i följd.

Detta visar hur reserverat arbete överlever i databasen. Kalenderprovet
täcker samtliga scheman. Det finns inget heltäckande prov av samtidig
körning, avbrott vid varje extern effekt eller återläsning av varje
utebliven period. Ägaren behöver besluta hur missade tidsfönster ska
upptäckas och återtas innan automatisk omkörning införs.
