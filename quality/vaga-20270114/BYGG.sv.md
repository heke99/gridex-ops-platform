# 111. Minnesåtgång för hela bygget

Mätbas e24e97d22. [Den publicerade basen för 106–108](https://github.com/heke99/gridex-ops-platform/tree/39cca75b469fb5ce738d6aef83eebd84cb7b81de) innehåller också slutjusteringen i 108. Lokalt visar `git diff --stat e24e97d22 afc3ec126` ändringar enbart i r4456-two-company-chain.test.ts samt rapporterna AVSLUT.sv.md och SLUTFAKTURA.sv.md. Ingen bygginställning eller applikationskod ändrades mellan dessa lokala revisioner.

Linux x64, Node 22.24.0 och Next 16.4.6 med Webpack. Källträdet innehåller 249 page.tsx och 362 route.ts under app. Testet gäller den vanliga produktionsbyggnaden. Bygget av ett fristående startpaket med GRIDEX_RUNTIME_PACKAGE=1 är en separat kontroll.

## Upprepa mätningen

Använd två rena arbetskopior med samma låsta beroenden, den första från basen och den andra med ändringen. Kör på en maskin i taget utan andra tunga jobb. Kopiera byggminne.py från den här grenen till samma plats i den första kopian. Välj ett nytt loggnamn för varje körning.

```sh
python3 quality/vaga-20270114/byggminne.py /tmp/gridex-fore.log
```

Byt till den andra arbetskopian.

```sh
python3 quality/vaga-20270114/byggminne.py /tmp/gridex-efter.log
npm run quality:bundle-budget
```

Mätaren kräver att .next saknas och kör npm run build utan urval av sidor. Den stänger av telemetri, sätter RAYON_NUM_THREADS=1 och ger Node-processerna samma gräns på 6 144 MiB för V8:s äldre objekt. Projektets lokala nätspärr följer med till barnprocesserna. Inga driftuppgifter behövs.

Loggen innehåller kommandots utdata. En separat jsonl-fil innehåller PID och RSS i MiB per process med ungefär en halv sekund mellan mätpunkterna. Toppen är det högsta samtidiga uppmätta värdet i hela byggträdet. Delade minnessidor kan räknas flera gånger och korta toppvärden mellan mätningarna kan saknas. RSS omfattar även minne utanför JavaScript-heapen. Loggraden för varje byggsteg bestämmer fasen. I Next 16.4.6 med sekventiell kompilering är Webpacks ordning server, edge-server, klient.

## Vad mätningen visar

Före ändringen hade maskinen 8 050 MiB tillgängligt av totalt 9 967 MiB. Vid sista mätpunkten före avbrottet var byggträdets RSS 6 583 MiB, varav 6 485 MiB i Webpacks första arbetare. Next rapporterade SIGKILL efter 230,9 s och npm avslutades med kod 1. Serverkoden upptog då 83 MiB på disk. Manifestet innehöll 613 sökvägar. Webpacks katalog för serverns produktionscache var skapad men tom. Varken typkontroll eller sidgenerering hade börjat. Signalen anger inte vem som avslutade processen.

I den installerade Next-versionen får Webpack en filcache med obegränsat antal minnesgenerationer för produktionsbyggen. Arbetaren behåller material som ska skrivas till disk när kompileringen stängs. Dessutom begränsar en Next-arbetare åt gången inte hur många moduler Webpack kan behandla samtidigt i just den processen. Dessa är två möjliga bidrag till toppen.

Försöket stänger av Webpacks byggcache vid produktion och begränsar antalet samtidiga moduler till fyra. En lägre inställd gräns bibehålls. Utvecklingsservern, React-kompilatorn, den befintliga uppdelningen av klientkod, spårning av körfiler och typkontrollerna lämnas kvar. Nackdelen är att nästa produktionsbygge inte kan återanvända Webpacks filcache. Det påverkar inte cache för sidinnehåll i drift.

## Resultat efter ändringen

Den andra körningen startade med 7 781 MiB tillgängligt på samma maskin. Hela bygget slutfördes med kod 0 på **670,0 sekunder**. Det finns ingen fullständig tid att jämföra med före ändringen. Båda körningarna saknade .next vid start. I slutet av andra körningen, efter typkontrollen, tilläts andra lokala prov igen. Tabellen omfattar enbart byggprocesserna.

| Högsta samtidiga RSS i MiB | Före | Efter |
| --- | ---: | ---: |
| Webpack för server | 6 583 vid avbrott | 4 945 |
| Webpack för Edge | Ej nått | 1 003 |
| Webpack för klient | Ej nått | 2 753 |
| Typkontroll | Ej nått | 6 023 |
| Insamling av siddata | Ej nått | 1 405 |
| Generering av sidor | Ej nått | 1 709 |
| Slutlig filspårning | Ej nått | 1 345 |

Serverkompileringen klarade sig med 1 638 MiB lägre uppmätt topp, en minskning med 24,9 procent. I det färdiga bygget krävde typkontrollen mest minne. Dess topp var 560 MiB under den avbrutna körningens högsta uppmätta värde. De två ändringarna provades tillsammans. Det går därför inte att dela upp vinsten mellan dem eller ange en säker minsta maskinstorlek från detta prov.

Next rapporterade 3,9 minuters kompilering och 5,5 minuters typkontroll. Manifestet innehöll åter 613 sökvägar. Alla 18 statiska sidor genererades. Filen BUILD_ID var ifylld. Storlekskontrollen godkände samtliga tre ruttbudgetar och den största JavaScript-filen var 203 728 byte.

## Riktade prov

Alla 15 fall godkändes. De omfattar utvecklingsbyggets oförändrade inställningar, server och klient med olika gränser, befintlig uppdelning av klientkod samt spårning av mejlarbetaren och regelfilerna. Lint godkändes.

```sh
export NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
node_modules/.bin/vitest run --maxWorkers=1 __tests__/webpack-production-memory.test.ts \
  __tests__/ediel-rule-route-tracing.test.ts __tests__/runtime-mail-traces.test.ts
node_modules/.bin/eslint next.config.ts __tests__/webpack-production-memory.test.ts
```

Bygget omfattar hela projektet på den angivna basen med ändringen av bygginställningarna. Det är inte en körning av alla provfiler, ett startprov av ett separat driftpaket eller ett produktionsbesked.
