# Del 34 – underlag för ett senare gallringsprov

**Spärren är kvar.** Vid en läsning av den lokala databaskopian till och med 680646 gav `audit19_source_contract_v1` felet `audit19_unowned_or_changed_semantic_consumer` för `ediel.retention.decision_original_submitted`. Inga loggrader lästes eller raderades. Inga funktioner, tillstånd, scheman eller godkännanden har ändrats av kontrollen.

[Inventeringen](AUDIT19.json) innehåller 305 funktioner med signaturer och kontrollsummor för respektive funktionskropp. Av de 137 tidigare namnen är 119 oförändrade och 18 ändrade. Ytterligare 168 omfattas av sökningen. Alla 305 namn är unika i denna kopia. **De 186 avvikelserna är granskningsuppgifter.** En träff i en kommentar kan också ge utslag.

1. Kör [läsfrågan](AUDIT19.sql) i en isolerad kopia av den kommande samlingen. Den följer nuvarande sökning i funktionskroppar och databasberoenden, undantar kontraktets egna funktioner och tar även med tidigare namngivna funktioner som kontrolleras separat. Jämför på namn och full signatur. Läs om underlaget om själva kontraktets kontrollsumma ändrats.
2. För varje ny eller ändrad funktion ska en granskare fastställa vad den läser och skriver, om en referens behöver bevaras och hur bolag och tidigare beslut hålls isär. Kontrollera även användning i programkod och metadata. En katalogsökning täcker inte alla sådana läsningar.
3. Först efter denna prövning kan en separat ändring föreslås. Kopiera aldrig hela inventeringen till godkännandelistan. Behåll spärrar för okända funktioner, nya signaturer, databasregler och ändrad normalisering. Prova att en oväntad ändring fortfarande stoppar körningen.
4. Nästa prov behöver syntetiska poster, separata roller, rätt bolag, återställningsprov och avstämning av kvitto och kvarvarande länkar. Kör ingen gallring med detta underlag.

Källan är basen före 680647. Läsfrågan behöver köras om när Claude har samlat alla ändringar. Underlaget innehåller enbart databasens funktionsnamn, versioner och kontrollsummor.
