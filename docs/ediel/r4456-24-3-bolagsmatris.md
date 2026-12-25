# 24.3 – bolagsval och behörigheter i samling 11–13

Bas 656cf9166 till a33d35409. Lokala funktionsprov med syntetiska data.
Tolv provfiler gav 113 gröna fall. Med tillägget för bolagsbyte och avslutat
medlemskap gick anslutningsstatus från sex till åtta gröna fall.
Sidproven använder simulerad användarkontext. Ett streck betyder att
provet inte styrker utfallet. Inga försök med gissade identifierare ingår.

| Sida eller API | Kontrollerat beteende | Två medlemskap | Inaktiv medlem | Avslutat uppdrag |
| --- | --- | --- | --- | --- |
| anslutningsstatus | Bara valt bolag och dess frist | Alfa → Beta → Alfa | Nytt val utan läsning | Avslut visas |
| bi-list | Rätt bolag, roll och period krävs | – | – | – |
| kontaktprofil | Senast godkända kontakt bevaras vid upphörd behörighet | – | – | – |
| metering-archive/access | Ägarbeslut och bolag kontrolleras | – | – | – |
| metering-archive | Läsrätt, anläggning och kvitto kontrolleras | – | – | – |
| prodat-varden | Tre bolag läses parallellt med skilda resultat | – | – | – |
| transportkontroller | Formuläret kräver källunderlag för spärrkontroll | – | – | – |
| cron/gdpr/ai-retention | Behörig körning arbetar separat per bolag | – | – | – |
| ediel/regulated-supply-sources/[artifactId]/link | Servern bestämmer bolag och handläggare | – | – | – |
| Ombudsvy och uppdragsbeslut | Visar antal och nästa åtgärd | – | – | Nya affärer stoppas |

## Jobb och databas

| Jobb | Provnivå |
| --- | --- |
| analytics/daily | Gemensam period- och omstartskontroll |
| analytics/monthly | Gemensam period- och omstartskontroll |
| forecast/run | Gemensam period- och omstartskontroll |
| data-quality/scan | Gemensam period- och omstartskontroll |
| metering/deadline | Även återtag efter avbrott och kontroll av kvitto |

Jobbproven omfattar bland annat bolagsbundna larm och manuell omstart
med global administratör, skäl och period. De ger inget individuellt
rollutfall för varje jobb. Jämförelse av lokala SQL-signaturer gav 367
tillkomna signaturer, 157 i public och 210 i projektets övriga jämförda
scheman. Migreringskedjans bolagskontroller gick igenom lokalt.
Rollutfall per signatur är inte verifierade.

## Reproduktion

Kör Vitest med följande filer i `__tests__` på Node 22.

```bash
node_modules/.bin/vitest run --maxWorkers=1 --hookTimeout=180000 --testTimeout=180000 __tests__/r4456-{onb-2-status,bi-list,contact-authority,metering-archive-access-ui,metering-archive-read,prodat-value-tasks,transport-form,ai-retention-cron,internal-job-periods,agent-departure-view,onb-mandate}.test.ts __tests__/ediel-regulated-supply-ground-api.test.ts
```

## Rollprov för sidhandlingar

Sex fall i `operational-action-access.test.ts` kör sidhandlingarna och den
ordinarie behörighetskontrollen med simulerad inloggning i valt bolag.
Tomma formulär avbryter före läsning av fil eller lagring av resultat.

| Roll | BI-lista | Transportkontroll med standardprofil | Med uttrycklig communication.write |
| --- | --- | --- | --- |
| operations_agent | Fil efterfrågas | Nekad | Referens efterfrågas |
| company_admin | Fil efterfrågas | Nekad | Referens efterfrågas |
| Tidigare company_admin utan aktivt medlemskap | Nekad | Nekad | Nekad |

Medlemskap som upphört representeras av att det saknas i den aktiva listan.
Rollproven gäller det egna bolaget. Resultaten omfattar inte andra
sidhandlingar eller individuella RPC-anrop. Kör med
`node_modules/.bin/vitest run __tests__/operational-action-access.test.ts __tests__/r4456-onb-2-status.test.ts`.
