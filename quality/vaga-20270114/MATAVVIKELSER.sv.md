# 115. Mätvärden och månadskörningen

[Provet](../../__tests__/r4456-metering-anomaly-month.test.ts) följer åtta kundavtal i tre testbolag. Leveransen omfattar dygnets 24 timmar den 30 november 2026. Vi använder mottagning av E66, den vanliga månadskörningen och fakturautkast i PGlite. Ingen faktura lämnar provet.

## Vad ska handläggaren få?

| Händelse | Utfall för berörd kund |
| --- | --- |
| Hela dygnet saknas i A | Först två skilda uppgifter på samma mätpunkt. Begär november månads mätvärden och kontrollera den saknade historiken. Automatisk begäran är avstängd. |
| 3 000 kWh per timme när årsprognosen är 2 000 kWh i A | En uppgift om överskriden årsförbrukning, `annual_limit`. |
| Samma E66 läses igen i A och B | De 24 ursprungliga raderna ska behålla id, källa, perioder, enhet och kvantiteter. Inga extra uppgifter eller fakturor. |
| −1 kWh varje timme i B | En uppgift om negativt dygn, `negative_day`. Ingen automatisk kreditering. |
| MWh på rader som kräver kWh i B | Granskning av fakturaunderlaget med uppmaning att kontrollera enheten mot originalet. Ingen antagen omräkning. |
| Nytt E66 i C två dagar efter utkastet | En uppgift kopplad till det fakturerade underlaget och leveransperioden. Det aktuella dygnet har 72 kWh. Utkastet med 96 kWh och 216,00 kr ligger kvar för beslut. |

I enhetsprovet ändras den sparade enheten efter korrekt inläst E66 för att pröva faktureringens egen kontroll. Första körningen stoppade rätt kund men visade bara en allmän uppmaning att kontrollera leveransperioden. [Ärendets förklaring](../../lib/billing/monthlyReview.ts) anger nu fel eller saknad enhet när det finns en sådan avvikelse bland den aktuella kundens mätvärden för samma leveransperiod. Ett ensamt decimalfel ger inte detta besked.

## Kontrollkunder

Ett utkast per övrig kund, utan öppna uppgifter eller utskick. Beräkningen använder kundens fasta pris och 25 procent moms.

| Bolag | Energi | Pris före moms | Utkast inklusive moms |
| --- | ---: | ---: | ---: |
| A | 48 kWh | 140 öre/kWh | 84,00 kr |
| B | 72 kWh | 160 öre/kWh | 144,00 kr |
| C | 96 kWh | 180 öre/kWh | 216,00 kr |

## Omprov före och efter fristen

Första provet fick rätt utkast i alla tre bolag. I ett utökat prov låg två körningar i samma frysta ögonblick. [Månadsvakten](../../supabase/migrations/20270120000001_billing_month_preparation_guard.sql) kräver att rätt körning är den senaste och att den fortfarande håller låset. Provet ger därför varje körning en egen starttid.

I A och B läses samma meddelande igen den 10 december. Uppgifter och utkast jämförs direkt efter dubbletten och efter en ny körning fem minuter senare. Den 11 december ska den saknade leveransen i A få en separat påminnelse, `metering_reminder_required`. [Regeln för uppskattad förbrukning](../../supabase/migrations/20270120680510_estimated_consumption_billing.sql) kräver då en skickad begäran eller en avslutad påminnelse innan uppskattning tillåts. Den 12 december ska samma påminnelse ligga kvar en gång. Provet jämför även uppgifternas id, utkastens id, belopp och de ursprungliga mätvärdena.

## Kör om lokalt

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-metering-anomaly-month.test.ts
```
