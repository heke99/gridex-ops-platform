# Gridex Ops · 117–127

Utgångspunkt `codex/gridex-109-116-20270114` vid `0a6620ca78107256e6357d58e5aaef4416fa4d2e`. Koden i denna översikt är läst på `bbab1b902c8662781b9e0c4c28b10b403bd47725`. Ingen PR, sammanslagning, databasändring i drift eller extern leverans ingår.

## Verifieringsläge

**Körning i repots miljö återstår.** Körmiljön startade inte och inga GitHub Actions för push hade körts vid kontrollen. Det finns därför inga uppmätta sidtider, inga körda Vitest- eller PGlite-sviter och inget bevis för en komplett kundresa. Ingen av grupperna är markerad grön.

| Del | Vad har kontrollerats | Vad återstår |
| --- | --- | --- |
| 117 | Genomgång av radvisning och felaktiga listor. JavaScript-prov av radläsaren med testdubbel för schemakontrollen. Visningslistor kan hoppa över rader med larm. Enskilda beslut, mätserier, signeringsunderlag och fullständiga urval för sparning behåller strikta villkor. | Kör blandade svar genom riktiga Zod-scheman och sidkomponenter. Ingen garanti för alla indirekta läsare. |
| 118 | Gemensam syntetisk rådata gav 350 nätägare, 5 000 kunder och tre id-fel per lista. Vid isolerad körning av avstämningsplanen nåddes sista ägaren två gånger med samma resultat. Hashfunktionen var ersatt i det provet. | Kör jobb och sidor med verkliga beroenden. Felaktiga import-id provas vid inläsning. Databasprovet använder giltiga primärnycklar. |
| 119 | 214 adminsidor identifierade. 31 dynamiska vägar har provparametrar, fem omdirigeringar har egna målkontroller, elva laddningsvyer har synlig väntetext. Två miljöläsningar görs parallellt och gallringsklasser läses tre i taget. | Mät de 209 sidornas rendering. Fel, saknad provrad eller nekad behörighet får inte räknas som godkänd tid. Optimera kvarvarande frågor över 2 000 ms och jämför innehåll före och efter. |
| 120 | Isolerade JavaScript-prov av fem typer av råd och 265 anrop med fast text. Loggen innehåller kod och typ av råd. Nya koder börjar med GX-. | Prova felvägar i gränssnittet och kontrollera mottagen logg. All text utanför admin, interna fel och reserverade filer omfattas inte av kontrollen. |
| 121 | Fasta råd för rätt typ av konto utan återgivning av sökväg, person eller bolag. | Prova olika roller, inloggning och bolagsbyte genom proxy och sidvakter. |
| 122 | Isolerad kontroll av jobbkvitton, inklusive 129 stopp, blandade skäl, pågående arbete och verkliga framsteg. | Verifiera i jobbkedjan. Där ett jobb bara rapporterar antal kan ett totalt stopp larma även om orsakerna skiljer sig. |
| 123 | 79 listuttryck i 51 funktioner och sex datumfunktioner har avgränsats efter schemagenomgång. Manifestet innehåller 2 524 migreringsnamn och tidigare poster är oförändrade. Kontrollsumman för 680730 stämmer efter återläsning. | Kör båda typerna och dubbel applicering i lokal databas. Se [KOLUMNTYPER.sv.md](KOLUMNTYPER.sv.md). |
| 124 | Saknad testbrevlåda kunde ge konfigurationsfel i kvittot trots att tom konfiguration var tillåten. Nu skiljs styrkt frånvaro från fel på kö, ägare och behörigheter. | Verifiera schemaläggarens fullständiga prov. Driftens händelse 08.43 UTC är inte bekräftad mot körlogg. |
| 125 | Statisk kontroll av 28 avtalsmoduler, 19 mejlmallar och motsvarande regler. Bolagets status och egna beslut hålls skilda från gemensamma godkännanden. | Kör registrering, aktivering och motprov enligt [NYTT-BOLAG.sv.md](NYTT-BOLAG.sv.md). |
| 126 | Fyra åtgärdsgrupper på aktörssidan med ansvar och nästa steg. Okända orsaker får inget nytt beslut. | Kontrollera visning för behörig personal. Ingen ändring av certifikatrutan. |
| 127 | Simulerade förlorade svar med parallell körning, överhoppade steg och ett giltigt respektive utgånget lås. | Kör kedjan och Z03-provet enligt [OMSTART.sv.md](OMSTART.sv.md). En tappad bekräftelse simulerar inte alla former av processavbrott. |

## Lokal efterkontroll

Kör i en isolerad provmiljö med installerade projektberoenden och lokal Chromium. Använd inga driftuppgifter. Kommandona nedan är avsedda för Bash i repots rot.

```bash
npm run typecheck
npm run db:migrations:check
base=0a6620ca78107256e6357d58e5aaef4416fa4d2e
git diff --check "$base" HEAD
git diff --name-only -z "$base" HEAD -- '__tests__/*.test.ts' |
  xargs -0 ./node_modules/.bin/vitest run --maxWorkers=1
```

Kör de två utökade proven var för sig med ny lokal databas. Sidprovet går från behörighetskontroll till renderad HTML efter modulimport. Det mäter inte nätet eller webbläsarens interaktivitet.

```bash
GRIDEX_ALL_ADMIN_TIMES=1 ./node_modules/.bin/vitest run __tests__/r4456-admin-page-workload.test.ts --maxWorkers=1 -t 'mäter varje adminsida'
GRIDEX_RESTART_SWEEP=1 ./node_modules/.bin/vitest run __tests__/first-customer-followup.test.ts --maxWorkers=1
./node_modules/.bin/vitest run __tests__/r4456-z03-production-environment.test.ts __tests__/r4456-new-principal-lifecycle.test.ts --maxWorkers=1
```

Sök efter `gridex_admin_render`, `gridex_admin_redirect` och `gridex_restart_checkpoints`. Kontrollera att listan över körda vägar och stopp är fullständig innan resultaten används.
