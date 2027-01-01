# R. Larm för mottagen Z04D

Underlag är Ops `2431a03164af738d16a378a7932bf9b0a1adef58`. Det nya provet
[`supply-reception-answer-clock.test.ts`](../../__tests__/supply-reception-answer-clock.test.ts)
använder PGlite med samlingens schema, regelutgåvans rader och påhittade uppgifter.
En lokal provfunktion tar emot alla mejl. Inga verkliga meddelanden lämnar provet.

## Förväntad svarstid när svar saknas

| Mottagning i Stockholm | Senast svensk tid |
|---|---|
| 31 december 2026 kl. 23.25 och 23.45 | 23.55 respektive 00.15 nästa dag |
| 1 januari 2027 kl. 00.05 | 00.35 |
| 14 juli 2027 kl. 23.25 och 23.45 | 23.55 respektive 00.15 nästa dag |
| 15 juli 2027 kl. 00.05 | 00.35 |
| 28 mars 2027 kl. 00.05 och 01.45 | 00.35 respektive 03.15 efter vårens omställning |
| 31 oktober 2027 kl. 00.05 | 00.35 |
| 31 oktober 2027 kl. 02.45 första gången, UTC+2 | 02.15 efter omställningen till UTC+1 |
| 31 oktober 2027 kl. 02.45 andra gången, UTC+1 | 03.15 |

Vid varje klockslag läses ett helt, delvis eller uteblivet svar från lokala meddelanden
och utkorgsrader. Provet följer registreringen av uppgiften genom larmkön, utkorgen
och leveranskvittot. Det kontrollerar att databasens klocka följer provtiden.

- Godtaget eller delvis godtaget svar på väg ger bara ett registreringslarm.
  Fristen är slutet av det svenska mottagningsdygnet, även när dygnet är 23 eller 25 timmar.
- Uteblivet svar ger inget larm efter 44 sekunder och ett första larm efter 45.
  Påminnelsen syns med exakt tio minuter kvar, aldrig en sekund tidigare.
  Efter kvitterad påminnelse förblir kön tom även vid fristens slut.
- Provet kontrollerar bolag, mottagare, länk, tid i mejlet och att de märkta
  kunduppgifterna inte följer med.

## Gamla ärenden vid versionsbyte

På underlaget ovan gav en obesvarad Z04D utan tidigare kvitto efter två dygn
ett nytt registreringslarm i slutkön. Svarslarmet försvann efter 24 timmar,
men då släpptes samma uppgift fram i den ordinarie kön. Med ett levererat
svarslarm till samma adress förblev kön tom.

[Migrering 680620](../../supabase/migrations/20270120680620_keep_answer_task_covered.sql)
håller kvar öppna svarsuppgifter i `covered_v1` även när svarslarmets tidsfönster
har löpt ut. Den ändrar varken uppgifter, mottagare eller kvitton. Provet kör
migreringen två gånger med befintliga ärenden och kontrollerar att funktionens
identitet och rättigheter är kvar.

- En sekund före 24 timmar kan ett uteblivet svar fortfarande ge ett första
  svarslarm. Vid 24 timmar och efter två dygn är slutkön tom.
- En separat registrering efter godtaget svar syns fortfarande efter ett köstopp.
- För ett omatchat byte gäller det obligatoriska ägarlarmet även efter två dygn.
  Ett äldre leveranskvitto för samma uppgift och adress hindrar en dubblett.

## Resultat

Alla 39 fall gick igenom med svensk värdtid. Den nya testfilen klarade också
ESLint och riktad typkontroll.

## Lokal omkörning

Node 22.24.0 och Vitest 4.1.9. Kör i projektroten med nätspärr.

```bash
export NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
for zon in Europe/Stockholm UTC
do
  TZ="$zon" node_modules/.bin/vitest run --maxWorkers=1 __tests__/supply-reception-answer-clock.test.ts || exit 1
done
```
