# Arkiv för överlämning

Grenen är en separat arbetskopia för överföring av underlag. Slå aldrig ihop den med en programgren. Den saknar applikationskod och arbetsflöden. Den ska inte byggas eller driftsättas.

De fyra numrerade arkiven är krypterade med GnuPG. Kontrollera versionsnumret mot den privata överlämningen. Stäm av de krypterade filerna och de lokala verktygen med `sha256sum -c SHA256SUMS`. Läs instruktionerna i den privata överlämningen innan du öppnar arkiven. Förvara nycklar, arbetsfiler och öppnade arkiv utanför Git. Publicera aldrig deras innehåll i loggar eller ärenden.

## Överföring av större ZIP-filer

Spara `Dela-byggpaket.html` på datorn och öppna den i en modern webbläsare. Välj den ursprungliga ZIP-filen och hämta alla delar. Verktyget läser filen lokalt och skickar inga data över nätet. Delfilerna är vanliga ZIP-filer med delar av originalets byte och kontrolluppgifter. De är inte krypterade. Lämna dem endast via en godkänd privat kanal.

Mottagaren sparar en komplett serie i en separat privat katalog utanför Git. Kontrollera källkoden och använd Python 3 i den katalogen. Ange sökvägen till skriptet, ett nytt namn för resultatet och alla delar.

```sh
python3 -I /sökväg/till/sammanfoga.py original.zip Gridex-*-del-*.zip
```

Programmet kontrollerar alla delar före återställning, skriver aldrig över en befintlig fil och packar inte upp innehållet på disk. Jämför om möjligt den utskrivna SHA-256-summan med avsändarens original.
