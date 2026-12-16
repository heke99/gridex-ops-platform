# Fyndregister – nya fel som hittas medan arbetet pågår

Hör till `huvudplan.md` del M. Här förs varje nytt fel in som hittas under rättningarna och genomgångarna H170–H176, liksom varje kandidat för borttagning (del N).

## Allvar
- **Kritisk:** ett bolag kan se eller ändra ett annat bolags uppgifter, eller någon kan göra något utan inloggning eller behörighet.
- **Hög:** en roll kan göra eller se mer än rollkontraktet tillåter, eller data kan bli fel.
- **Medel:** en roll kan inte göra sitt jobb, eller något visar fel sak.
- **Låg:** text, utseende eller annat som inte påverkar data eller behörighet.

## Status
- **Misstänkt:** inte kontrollerat än.
- **Bekräftat:** kontrollerat i koden eller med ett test.
- **Falsklarm:** kontrollerat och inte ett fel. Skälet står i raden.
- **Planerat:** har fått en punkt i huvudplanen.
- **Rättat:** inne i huvudgrenen med test.
- **Ej vår zon:** rapporterat till ägaren av zonen (till exempel Codex-agenten i #840).

## Fel

| Id | Hittat (datum, genomgång) | Område | Allvar | Status | Belägg (fil:rad) | Roll och bolag som berörs | Åtgärd och punkt i huvudplanen |
|---|---|---|---|---|---|---|---|
| F001 | 2026-12-15, kontroll av elmarknadens gränssnitt | Elmarknaden, inkommande post | Medel | Ej vår zon | `scripts/ediel-inbound-tenant-resolution-regression.cjs` har 4 fel, även på huvudgrenen `cd2a1d49` | – | H143: meddelas Codex-agenten |
| F002 | 2026-12-16, förberedelse av våg 0 | Webbansökan och juridisk e-post | Medel | Misstänkt | `scripts/gridex-batch-8-operations-regression.cjs` fallerar med 5 fel, även på huvudgrenen `cd2a1d49`. Kontrollerna läser koden som text | – | Utreds i H116 och H170: är koden fel eller är kontrollen inaktuell? |
| F003 | 2026-12-16, förberedelse av våg 0 | Avtalssidan, juridiskt läge | Låg | Misstänkt | `scripts/gridex-tenant-legal-profile-structured-sync-regression.cjs`: "Contracts page does not expose read-only legal status". Fallerar även på huvudgrenen | – | Utreds i H116 |

## Kandidater för borttagning (del N)

| Id | Vad | Bevis för att det är oanvänt (kod / länkar / loggar 90 dagar / alla miljöer) | Status | Punkt |
|---|---|---|---|---|
