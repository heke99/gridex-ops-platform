# 112. Tid för kontrollerna

Förslaget utgår från 39cca75b4. Mätningarna gjordes före den sista sorteringsändringen i provet för 108. Ändringen berör varken fördelning, arbetsflöden eller antal provfiler. Det ligger som en separat patch för granskning. Grenen ändrar inga aktiva arbetsflöden. Inget GitHub-jobb eller skarpt utskick har startats här.

## Var tiden går åt

I OPS väntar quality-release-gates på de sex ordinarie delarna innan bland annat lint, typkontroller, bygge och storlekskontroll startar. I full-e2e väntar full på sina egna sex delar. En vanlig ändringsbegäran kör inte full. Den kör bland annat separat V8-täckning och inväntar andra bevis. En snabbare del i OPS kapar bara sluttiden om den ligger på den längsta kedjan av beroenden.

* Fem fokuserade Vitest-anrop i OPS verify omfattar tolv olika filer som också körs i den ordinarie sviten. De ger ett eget tidigt resultat. Att bara stryka dem eller slå ihop dem skulle ändra ordningen, processgränsen eller villkoren för verify. De lämnas kvar.
* Täckningsjobbet kräver V8-resultat, en komplett fillista och gränsvärden för helheten. Ett grönt ordinarie kvitto kan inte styrka täckningen. Vid push till main kan både OPS och full köra ordinarie prov. Full kräver kvitton från samma körning och försök. OPS kan återanvända gröna delar från ett tidigare försök i samma körning. De bevisen kan inte bytas mot varandra.
* OPS och full-e2e har fem respektive nio jobbdefinitioner med npm ci. Jobben får separata maskiner. PR- och nattcertifikatet i full-e2e saknade npm-cache. Förslaget lägger till samma cache för hämtade paket som i de andra jobben. Installation från låsfil och befintliga kontroller körs fortfarande, utan delad node_modules. Ingen överflödig installation inom de två flödena har kunnat tas bort säkert.
* Prov före och efter webbläsarkörning i databasjobbet kontrollerar olika tillstånd. De får ligga kvar i nuvarande ordning.

## Förslag att prova med ledig kapacitet

Dela de ordinarie proven i åtta delar. Behåll åtta delar för täckningen. Använd befintlig fördelning, identitetskontroll, krav på godkända deljobb och spärr mot saknade eller dubbla filer. Sammanslagningen för full kräver 17 filer för ordinarie prov, ett samlat kvitto och två per del. Den historiska provmiljön för Ediel kontrollerar både det nya exakta OPS-avtrycket och att återställning av enbart de två ändrade uttrycken ger föregående avtryck. Det nya avtrycket för full-e2e gäller enbart den föreslagna filen. Granska båda filerna och deras avtryck tillsammans.

| Lokalt uppmätt fördelning | Sex delar | Åtta delar |
| --- | ---: | ---: |
| Antal provfiler, varje fil exakt en gång | 3 540 | 3 540 |
| Filer per del | 584–592 | 432–445 |
| Lägsta vikt i sekunder | 5 536 | 4 151 |
| Högsta vikt i sekunder | 5 538 | 4 153 |
| Summa vikter i sekunder | 33 222 | 33 222 |

För 548 filer används tidigare uppmätta vikter från scripts/lib/ordinary-unit-durations.json. Övriga 2 992 filer får två sekunder enligt den befintliga fördelaren. Den tyngsta delen minskar med 1 385 viktsekunder, cirka 25 procent. Vikterna summerar tid per fil och tar inte hänsyn till samtidiga arbetare, kö, maskinhastighet eller installationer. Resultatet visar inte att en körning på 80–115 minuter blir 25 procent kortare.

Två extra maskiner med var sin installation och databasförberedelse behövs per ordinarie matris för full parallellitet. Om bara sex maskiner är lediga kan sista två delarna få vänta ett helt varv. Mät kötid, sammanlagda maskinminuter, installationstid, långsammaste del och tid till sista obligatoriska resultat för samma kod och samma händelse. Behåll sex delar om kostnad eller kö äter upp vinsten. Gör första jämförelsen i avskild godkänd CI efter granskning.

## Kontroll på egen dator

Kör med Node 22, låsta beroenden och en ren tillfällig arbetskopia. Första mätningen läser ordinarie plan, andra läser förslaget.

```sh
cd "$(git rev-parse --show-toplevel)"
export NODE_OPTIONS="--max-old-space-size=1500 --require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
export VITEST_MAX_WORKERS=1 RAYON_NUM_THREADS=1 GOMAXPROCS=1 NEXT_TELEMETRY_DISABLED=1
node quality/vaga-20270114/ci-fordelning.cjs
git apply --check quality/vaga-20270114/ci-atta.patch
git apply quality/vaga-20270114/ci-atta.patch
git diff --check
node quality/vaga-20270114/ci-fordelning.cjs
node_modules/.bin/vitest run --maxWorkers=1 __tests__/ci-suite-parts.test.ts __tests__/ediel-ops-03-code-release-evidence.test.ts
```

Lokalt gick patchen att applicera i en separat provkopia med de berörda källfilerna. git diff --check och syntaxkontroll av de ändrade Node-skripten godkändes. De två provfilerna gav 183 av 183 godkända fall på 127,47 sekunder. Proven kör en liten syntetisk svit och kontrollerar bland annat att avbrutna, dubbla, främmande och saknade delar underkänns. De mäter inte den fulla CI-körningen.

Ett separat försök med Node-kompileringscache på tolv små provfiler gav 145/145 gröna och samma fall varje gång. I ordningen utan, med, med, utan blev tiderna 52,97, 62,87, 51,87 och 56,08 sekunder. Andra lokala jobb pågick samtidigt. Ingen stabil vinst syntes. Därför ingår ingen sådan ändring. Upprepa försöket med bash quality/vaga-20270114/ci-mat.sh.
