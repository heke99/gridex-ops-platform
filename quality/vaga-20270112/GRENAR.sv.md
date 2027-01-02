# 97. Äldre grenar och PR i Gridex Ops och Gridex Web

**Börja med tre avgränsade jämförelser i Ops.** Använd de äldre proven på dagens kod innan någon rättning hämtas. I webben är fokus vid sidbyte i laddhistoriken den tydligaste fristående kandidaten. Inga gamla grenar eller förslag har ändrats, stängts eller raderats.

| Källa | Vad är värt att ta vara på? | Så avgör vi om det behövs |
| --- | --- | --- |
| [Ops #1544](https://github.com/heke99/gridex-ops-platform/pull/1544) och `claude/contract-plan-20261219` | Prisrader och rabatt genom avtal, offert och faktura. Den äldre grenen har egna prov för både rabatt och fakturaexempel. | Kör samma priskomponent med båda stavningarna av fältnamnen i det frysta avtalet. Kontrollera slutsumman, rabatten och att en egen rad bara debiteras en gång. Samordna med nya prisändringar. |
| [Ops #1002](https://github.com/heke99/gridex-ops-platform/pull/1002) | Prov för mätvärden exakt vid leveransens start och slut. | Jämför mot nuvarande leveransperiod och slutdygnsprov 73. Behåll de fall som fortfarande skiljer första eller sista intervallet. |
| [Ops #1537](https://github.com/heke99/gridex-ops-platform/pull/1537) | Samtidig publicering av bolagets villkor och prisrader i bekräftelsen. | Öppna två redigeringar av samma version. Spara den första, kontrollera att den andra får ett begripligt besked och att kundens bekräftelse visar rätt version. |
| [Webb #88](https://github.com/heke99/gridex-web/pull/88) | Komponenten ChargingHistoryNavigation och prov för återförsök efter sidbyte. | Kontrollera med tangentbord att fokus går till rätt historik, att kontot är kvar och att fokus på ett annat aktivt fält aldrig flyttas. #91 finns redan i historiken. |

## Övriga öppna förslag före 25 december

| Ops | Rekommendation |
| --- | --- |
| #915, #1030, #1046 | Bevara prov för inkommande filer, kontrollerad testkälla och beviskedja. Källägaren avgör vad som fortfarande gäller. Återstarta inga gamla körningar. |
| #1086, #1128 | Jämför prioritering mellan kvartspris och timpris samt felbesked vid upptagen priskälla. #1128 har få kvarvarande skillnader. |
| #1174, #1427, #1430, #1525 | Kontrollera genväg för signering, bolagsval i CSV, aktuell startberedskap och arbetsytan i registreringsformuläret. Ta enbart in kvarvarande beteendeskillnader efter omprov med dagens roller. |
| #1215, #1260 | Två mätbara idéer för parallell statusläsning och begränsat antal lästa mätpunkter. Mät med dagens sidindelning, bolagsgräns och komplett resultat. |
| #1299, #1505 | Jämför spårbarhet för administratör, aktör och kund med aktuell databas. Äldre migreringar ska inte återanvändas rakt av. |
| #1403, #1404, #1406–1408, #1463 | Separat beroendegranskning. #1403 föreslår en ny huvudversion av ldapts. Övriga ändrar verktyg i byggkedjan, flera i samma arbetsflöden. |
| #1465, #1513 | Behåll prov som skiljer simulerat underlag från riktiga kvitton och prov för synligt tangentbordsfokus. Jämför stilar mot 80 och 92 innan någon global CSS ändras. |
| #1468–1471 | En serie med överlapp. Börja med bolagsvisa API-behörigheter och aktivitetslogg från #1468. Bedöm modulval och utfasning separat med dagens OpenAPI och kundklienter. Återinför inget historiskt slutdatum automatiskt. |

| Webb | Rekommendation |
| --- | --- |
| #54, #55, #98, #106, #107 | Låg prioritet. #54 har dokumentationsskillnader, #55 inga unika längre kodrader i jämförelsen och expo-system-ui från #98 finns redan. CSV- eller API-filer från gamla versioner ska inte ersätta nyare kontrakt. #106–107 avser en äldre dokumentversion. |
| #59, #61, #65, #66 | Granska isolerade mobilprov och förbättringar för kontobyte. #66 innehåller ett separat demobolag. Håll dess konfiguration utanför kundflödet. |
| #74, #76, #90, #92, #96, #104 | Överlapp kring Energiguiden, kampanjlänkar och vald laddportal. Jämför med #105 som ingår i main. Installationsstöd från #76 kräver eget beslut om tjänstearbetare och cache. |
| #86, #88, #94, #95 | CSV-exporten i #86 finns med kortare länktext. Ta fokusprovet från #88 först. Pröva kontots omläsning efter avslag och betalningsbesked från #94–95 mot dagens laddorder. |
| #77–85, #87, #89, #91, #93, #97, #99–103, #105 | Alla 20 öppna förslagens senaste commit finns redan i webbens main. Ingen ny kod behöver hämtas från de versionerna. |

## Grenar att behålla som provunderlag

- `claude/r4456-2-24-z02-negativt` på `0b2bcede94` innehåller ett ofärdigt förslag för negativ kvittens efter Z04. Behåll provet för att kontrollera att en redan startad leverans ligger kvar och att handläggaren får rätt råd. Granska tillsammans med 95.
- `codex/r443-e74-462` på `d1fa642f35` innehåller egna prov för E74, identitet och giltighet hos avtal och mandat. Jämför med dagens källkontroll innan kod hämtas.
- `claude/r4456-2-3-kvittens-pausat-bolag` på `d04abeea3f` har en äldre migrering om svar vid ändrad bolagsstatus. Behåll scenariot för granskning av när ett redan mottaget meddelande behöver besvaras.
- Webbens `codex/mobile-customer-polish-20261110` på `ce315d6446` har annan prisnavigation. Jämför dygn med 23 och 25 timmar mot nuvarande marketPriceData innan något återanvänds.

## Underlag och avgränsning

Urvalet jämför alla synliga grenhuvuden och PR-huvuden med Ops `6635ede3273514b722f1c4584929ff2aa35215af` och Web `120b9fa86c03a911c532bd7815de6f55d153a597`. Körningen läste totalt 2 672 respektive 152 grenar och 1 655 respektive 124 PR-huvuden. Gränsen är 25 december 2026 kl. 00.00 svensk tid. Git saknar säkra skapandedatum för grenar, så urvalet använder senaste commit före gränsen. För öppna PR används även GitHubs skapandedatum. Det fångade fem äldre Ops-förslag med senare botuppdateringar.

| Repo | Äldre referenser | Redan i main via historiken | Grenar utanför | PR utanför |
| --- | ---: | ---: | ---: | ---: |
| Ops | 3 893 | 2 024 | [1 181](ops-grenar.tsv) | [688](ops-pr.tsv) |
| Webb | 248 | 158 | [48](web-grenar.tsv) | [42](web-pr.tsv) |

En gren och en PR kan peka på samma commit. Läs kolumnen SHA för att undvika dubbelarbete. Listorna innehåller också stängda förslag vars huvud finns kvar. Saknade eller raderade referenser utan läsbart huvud ingår inte.

För varje huvud utanför historiken jämfördes filerna från gemensam bas till förslaget med dagens main. Identiska filobjekt, även flyttade, räknas bort. Borttagna filer särredovisas. För de fem senare botuppdateringarna jämfördes samma sökvägar. En divergerad fil kan redan ha fått en motsvarande rättning på annat sätt. För öppna förslag har också tillagda kodrader jämförts med nuvarande källor utan hänsyn till blanksteg och vissa skiljetecken. Bedömningarna ovan är urval för omprov. Gamla tester har inte körts och varje äldre gren har inte granskats manuellt.
