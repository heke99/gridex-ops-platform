# Spår FT: fakturamånaden och marknadens dygn på sommaren

## Vilken klocka och varför
- En leverans som är bekräftad via Ediel faktureras i svensk normaltid (00:00 +01:00, klockan 01:00 svensk tid på sommaren). Det gäller både före och efter slutet.
- Detta var redan bestämt för pågående leverans: ägarbeslutet 2026-10-23 (F108), migrering 20270120627100 (21.4), 20.7 och docs/ediel/r4456-21-3.md. Felet var att slutade leveranser bytte till svensk kalender.
- Manuella perioder och månader där mätvärdena är begärda för svensk kalendermånad följer svensk kalender som förut.
- Slutar leveransen i timmen mellan de två midnatterna hör timmen till leveransens sista månad.

## Rättat
1. Fakturaunderlaget (680500): samma månad före och efter slutet. En gräns som ett sparat underlag har satt flyttas aldrig. Sparade underlag ändras inte.
2. Mina sidor (680501): samma månad och samma timmar som underlaget. Både kundens översikt och varje anläggning respekterar sparade månadsgränser. Vid juni med svensk kalender mellan två månader med normaltid gav provet 743, 720 och 217 timmar. Innan det finns sparade underlag räknas timmarna sammanhängande från föregående månads slut. Då gav provet 744, 719 och 217 timmar.
3. Ersättning för produktion (680502): marknadens dygn läses rätt på sommaren. Avbrutna dygn hålls för granskning som förut.
4. Kundens val om negativt spotpris (680503): gäller från leveransens första timme på sommaren.
5. Månadskörningen: en kund vars uppgifter databasen nekar blir ett ärende, och bolagets övriga kunder får sina underlag. Fel bolag, behörighet, tappad anslutning och okända fel stoppar fortfarande körningen. En körning som en person startar sparar allt eller inget.

## Att veta
- Har en timme redan fakturerats två gånger i sparade underlag rättas den inte här. Sparade underlag ändras inte.
- En rest som är kortare än ett dygn blir ett ärende och faktureras inte automatiskt.
- Vid prisbyte så nära månadens gräns att en del är kortare än ett dygn hålls perioden för granskning.

## Kontrollsummor
- `20270120680500_billing_month_same_clock_after_end.sql`: eba276d2f2b70cc3b93184f7041e3d2d0050fd90195a711c3f021665fa0a82df
- `20270120680501_portal_month_same_clock_after_end.sql`: bc663285b72d3525beb3a15a3bc098c43b9922569bb752412cca547100c9e072
- `20270120680502_production_market_day.sql`: c16b4a5015500fe9a2baa1654ee44b65636f04404416009ab37a8b40e1d27990
- `20270120680503_negative_spot_market_day.sql`: 8cbdf401c2be6569615363e74670170861c11dbe0a64330698a323ae9ac5cae1
