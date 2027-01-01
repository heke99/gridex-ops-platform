# 37. Tid för automatiska prov

**Målet under 35 minuter är inte verifierat.** Basen 2701a2a i #1657 hade fortfarande pågående jobb när arbetet började. Mätningen nedan kommer från den färdiga körningen på 2cc2b93 i #1658. Tiderna omfattar även avslutade jobb med fel. Ett rött resultat räknas aldrig som godkänt.

| Moment | Uppmätt före | Ny fördelning av samma uppmätta arbete |
| --- | ---: | ---: |
| Längsta del av de åtta databasgrupperna, enbart provtid | 59 min 22 s | 22 min 50 s beräknat |
| Längsta hela gruppen med uppstart | 66 min | Ny körning krävs |
| Ren databas från början, med separata bevis | 68 min | Kvarstår |
| Längsta delen med täckning | 52 min | Ny körning krävs |
| Längsta vanliga provdelen | 47 min | Ny körning krävs |

## Hur vi räknade

[Databasproven](https://github.com/heke99/gridex-ops-platform/actions/runs/53151240505) gav åtta rapporter med 140 filer. Summorna av filernas tider i sekunder var 1303, 363, 3250, 611, 963, 1238, 3562 och 2533. Samma tal per fil finns i [mätunderlaget](../../scripts/native-proofs-ci-times.json). Jobbtider kommer från GitHubs start- och sluttider, inklusive [ren körning](https://github.com/heke99/gridex-ops-platform/actions/runs/53151240886/job/164590831176). Kötiden före start ingår inte.

Fem långa filer får egna rena databaser genom samma befintliga jobb som övriga isolerade filer. Det ökar behovet av samtidiga körplatser. Filen för H05 och H08 tog ensam 2 834 sekunder. Vi fördelar dess 102 prov på tre separata databaser. I en lokal Vitest-körning med de verkliga namnen och tomma provkroppar fick vi 37, 31 och 34 träffar. Det kontrollerar urvalet, inte affärsflödet. Varje enskild del visar de andra delarnas prov som ej körda. Slutkvittot kräver samma hela namnlista i alla tre delarna och ett godkänt resultat exakt en gång per namn. Uteblivet, dubbelt eller felaktigt resultat stoppar kvittot. Kör även `python3 scripts/native-proofs-ci-verify.py` för motproven.

Resten fördelas med den längsta filen först till den för stunden kortaste kön. En ny fil får vikten 60 sekunder tills en ny mätning finns. Med de ursprungliga tiderna hamnar alla åtta på 1 369–1 370 sekunder. Detta är en beräkning. Samtidiga jobb, uppstart och ändrad ordning kan påverka verklig tid.

## Återanvändning och kvarvarande arbete

Vanliga prov och täckning kan bygga den tomma databasen en gång per jobb och öppna egna kopior. Vi har provat att en tabell från första kopian inte finns i nästa. Historiska databaser laddas fortfarande direkt ur rätt version. Inga uppgifter från en annan körning används.

Vanliga prov kräver kvitton per fil för exakt jobb, försök och källversion med nätverksgräns. Täckningen kräver ett annat underlag med sammanräknade gränsvärden. De körs fortfarande separat. Att dela resultat mellan de två arbetsflödena kräver en gemensam körning som bevarar båda bevisen. Den rena databaskörningen har också en särskild följd av prov med gemensamt tillstånd och bundna källversioner. Dess 817 prov tog 3 003 sekunder i huvudrapporten. Enbart bättre fördelning av de åtta grupperna räcker därför inte för tidsmålet. Kör om hela förloppet på den samlade versionen innan någon tidsvinst anges som uppmätt.

## Nästa steg för den rena databasens 60 filer

[Fördelningen av 817 prov](CI-60.json) bygger på varje fils tid i huvudrapporten. Alla 60 filer i `scripts/ediel-source-owner-native.config.ts` finns med en gång. Fyra separata databaser skulle få 282, 159, 110 respektive 266 prov, cirka 751 sekunder i varje grupp. Med de övriga 18 minuterna oförändrade blir det cirka 30,5 minuter före extra väntan, start och insamling. Detta är en plan, inte en uppmätt körtid.

Kör inte alla fyra mot samma databas. Bland annat skapar och tar rättelseprovet bort regler på gemensamma tabeller. Varje grupp behöver en egen lokal uppstart med egna portar och egen slutkontroll. Behåll de sammanhängande webbläsarstegen före och efter, samla in exakt en rapport per fil, verifiera samma källversion och stoppa vid saknad rapport, avbruten körning, fel eller dubbla resultat. Utgivningskontrollen i `scripts/gridex-full-production-e2e.cjs` binder bevis till arbetsflöde, provinställningar och jobb. En ny producent behöver godkännas och köras med nya bevis innan den kan ersätta en befintlig. Inga sådana bevis har utfärdats här.

## Lokal mätning av tre separata provdatabaser

Vi startade en ny process per databas på samma processorkärna med Node 22. Först byggdes databasen från början tre gånger. Därefter byggdes en tom databas en gång och sparades komprimerad. Tre nya processer öppnade varsin kopia. Varje process kontrollerade tre inställningar, antalet databasobjekt, funktioner och bolag samt skapade samma nya tabell. Alla sex svar var lika och ingen ärvde tabellen från föregående prov.

| Metod | Byggtid för gemensam kopia | Första | Andra | Tredje | Summa |
| --- | ---: | ---: | ---: | ---: | ---: |
| Från grunden | – | 311,3 s | 104,1 s | 117,6 s | 533,0 s |
| Egen kopia | 86,5 s | 23,4 s | 22,7 s | 20,4 s | 153,0 s |

Den första uppstarten var ovanligt lång och belastningen varierade. Skillnaden på 380 sekunder gäller detta lokala prov. Minnet kan begränsa hur många kopior som kan öppnas samtidigt. Ett tidigare försök med okomprimerad databas avbröts under hög belastning. Med den komprimerade databasen klarade även de två riktade proven för nytt bolag och oberoende kopior den ordinarie provkonfigurationen lokalt på 122,90 sekunder. Hela körningen på GitHub återstår.

Kör från projektets rot på en tillgänglig kärna (här nummer åtta).

```sh
export NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs
taskset -c 8 node --experimental-strip-types quality/vaga-20270108/ci-prov.mjs
```
