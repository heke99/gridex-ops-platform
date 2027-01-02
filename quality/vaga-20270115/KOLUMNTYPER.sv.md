# 123 · Kolumner som kan ha två lagringsformer

## Underlag och avgränsning

I det sparade databasschemat på 0a6620ca hittade en statisk genomgång 1 224 tabeller och 4 800 funktionsdefinitioner. Sökning i funktionskropparna gav 823 med datumuttryck, 880 med listuttryck och 3 422 med JSON-uttryck. Grupperna överlappar. 629 anrop av bland annat unnest, cardinality och jsonb_array_elements hade en kvalificerad kolumn eller ett fält i en post som argument. Även ANY och datum i kundportföljen granskades. Det här är sökträffar i källkod. De säger inget om vilka typer som finns i kundernas miljöer.

En textlista i PostgREST kommer normalt som en JSON-array med båda lagringsformerna. Tjänstefunktioner som använder en sådan lista direkt i SQL är däremot typbundna. En tidsstämpel strax före midnatt UTC kan höra till nästa svenska dag. En strängklippning eller en kontroll som endast accepterar datum ger då fel månad eller en tom nyckeltalspanel.

## Ändringar

- Migrering 680730 innehåller 79 granskade listuttryck i 51 namngivna funktioner för 23 kolumner. Den läser den lokala typkatalogen och byter endast vid motsatt typ, rätt ägare, rätt tabell och exakt träff på uttrycket. Vid en JSON-lista i stället för en textarray krävs enbart strängar. Felaktiga element ger fel före en behörighetsbedömning. SQL NULL behålls och samma villkor gäller för tomma listor, ordning och dubbletter.
- Sex portföljfunktioner läser leveransdagar i svensk tid när något av start- eller slutdatumen är en tidsstämpel med tidszon. Övriga kolumner, bolagsurval och kontroller ligger kvar. Normala kolumntyper ger ingen omskrivning.
- I applikationen läses leveransperioderna, prognosmånaden, utfallsmånaden och kohorterna som svenska kalenderdagar. Ogiltiga perioder ger fortsatt okända nyckeltal. Indata från användare är fortsatt strikt validerade.
- Inflyttningsbevakningen och förhandsvisningen av bytesdagen visar samma dag för ett datum och en tidsstämpel. Ogiltiga sparade datum ger granskning respektive utebliven förhandsvisning. Signerade villkor, bevis, ångerfristen och sändningsbeslut är oförändrade.

## Kontroll och återstående arbete

En isolerad körning av funktionen för kundantal gav samma nya kunder, avslut och utgående antal (1, 0, 1) för kalenderdatum och UTC-tidsstämplar över sommartidsbytet. Ett omöjligt slutdatum gav okända tal. Samtliga 79 uttryck matchades statiskt mot rätt funktionskropp och tabell i schemat.

Vitest och PostgreSQL kunde inte köras under arbetet med denna ändring. Kör `vitest run __tests__/column-read-shapes.test.ts __tests__/analytics-activity-metrics.test.ts __tests__/customer-portfolio.test.ts __tests__/r4456-ny16-watch.test.ts __tests__/r4456-switch-warning.test.ts` samt vanliga migreringsprov före införande. Databasprovet använder små fristående funktioner med samma läsuttryck, båda lagringsformerna, annan sessionstidszon, ogiltiga värden, oförändrad åtkomst och dubbel applicering.

Detta är ingen garanti för samtliga läsvägar i drift. Sammansatta JSON-objekt, listor av objekt, skrivningar, okända ägare, ändrade funktionskroppar och datum som avser exakta tidpunkter kräver egen granskning. En annan typ som införs efter migreringen kräver ny kontroll. De separata rättningarna för mejlsvar, radering och fullmakt är inte med här.
