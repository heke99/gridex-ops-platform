# Från tom bolagslista till godkänd elhandlare

Prova med en tom lokal databas och simulerade mottagare. Miljövalet i guiden avser provdatabasens kopia av driftläget. Inga riktiga konton, registerutdrag, adresser eller certifikat behövs.

## Vad ett nytt bolag får

Skapandet ska knyta inbjudan till bolaget. Först när rätt person accepterar får personen medlemskap, administratörsroll och ansvar för de första godkännandena. Kontrollera även driftkontakt, elva startuppgifter, mejlmallar och avsändare med verifiering kvar. Uppgifterna får inte hämtas från ett annat bolag.

En tom lista med nätvägar, erbjudanden och mätpunkter är korrekt direkt efter registrering. Den gemensamma katalogen ersätter inte ett eget uppdrag. En annan elhandlares godkännande, kundavtal, fullmakter eller mätvärden får aldrig ärvas.

## Vem behöver ingripa

| Var | Åtgärd | Varför |
| --- | --- | --- |
| Bolagslistan | Plattformens administratör väljer verksamhet, kontrollerar organisationsnummer och anger kontakt och första ansvarig. | Rätt juridisk person ska få arbetsytan. |
| Inbjudan | Den inbjudna personen loggar in och accepterar. Administratören bjuder sedan in handläggare och driftansvarig med rätt roller. | Behörighet och rätt att godkänna får inte följa en obekräftad inbjudan. |
| Aktörer och anslutningsguiden | Kontrollera bolagets egen identitet, miljö, roll och startdag mot underlag. Välj egen transport eller ombud. | Ett gemensamt ombud bevisar inte vem som säljer elen. |
| Uppdrag och bevis | Spara avtal, omfattning och giltighet. Registrera startanmälan, eventuellt tidigare ombuds slutdag och granska uppdraget före aktivering. | Undvik luckor och överlapp. |
| Balansansvar | Välj primär balansansvarig och nätområden. Registrera underlaget per område och låt en andra behörig person godkänna det. | Ett val i bolagskortet räcker inte som bindande bevis. |
| Avsändare och mottagare | Domänägaren verifierar avsändaren. Kontrollera svarsväg, brevlåda, filpartner, mottagare och certifikat. Två behöriga personer granskar nya gemensamma certifikat. | En adress som fungerar tekniskt behöver inte tillhöra rätt mottagare. |
| Avtal och priser | Bolaget bekräftar kontaktuppgifter, betalningsvillkor och mottagningsvillkor. Granska lagtexter och fullmakt, publicera rätt prisversion per elområde och försäljningskanal. | Gemensamma texter behöver rätt avtalspart och pris. |
| Webbplats | Koppla rätt bolag och kontrollera att publicerat erbjudande och villkor visas innan kunden beställer. Gör om kontrollen efter aktivering. | Fel bolag eller version får inte gå till underskrift. |
| Systemprov och aktörsprov | Registrera gemensamma systembevis och separata prov för byten och mätvärden. En annan behörig person prövar resultaten. | Ett godkänt meddelandeslag får inte öppna ett annat. |
| Nätvägar | Förbered vägar och kvittenser. Gå igenom alla gällande nätägare per riktning och meddelandeslag. Utred luckor, dubbla mottagare och saknad kontaktadress. | Vissa nätägare tar bara emot delar elektroniskt. En väg för mätvärden räcker inte för byte. |
| Driftprövningen | Aktivera bolaget i bolagslistan. Välj rätt förmåga och prövad väg och godkänn först när samtliga bevis gäller i rätt miljö. | Bolagsstatus ensam ger ingen sändrätt. |
| Första kund | Kontrollera identitet, anläggning, avtal och fullmakt. Kunden undertecknar. Ägaren granskar första mejlet i respektive kanal och första anmälan. Invänta kvitto. | Godkännandet gäller exakt innehåll och mottagare. |
| Mätvärden och fakturaunderlag | Kontrollera avvikelser i mätmetod, period, startbesked och mätserie. Granska rättelser och saknade intervall före fakturering. | Underlag ska avse rätt kund, tidsintervall och avtalat pris. |

## Körning

Sätt `GRIDEX_LOCAL_CHROMIUM` till en körbar lokal Chromium och kör `bash quality/vaga-20270109/bolagsprov66.sh` från repots rot. Körningen väljer det isolerade läget med `GRIDEX_COMPANY_SCREENS=1`. I den längre resan sker registrering, accepterande av inbjudningar, granskning av juridikprofilen, godkännande av båda aktörsproven, aktivering och slutligt godkännande i webbläsaren för samma bolag. Mellanstegen använder skärmarnas serveråtgärder. Inga verkliga mottagare anropas.

## Så skiljs bevisen åt

- `new-company-screen-start.test.ts` börjar utan bolag. Chromium skickar bolagsformuläret och inbjudan samt öppnar guiden. Läsningar från databasen kontrollerar resultatet.
- `r4456-onb-browser.test.ts` använder den verkliga guiden fram till driftprövningen med simulerade förutsättningar. Den har tre varianter för egen elhandel, ombud och gemensamt underlag. Förberedda beslut i det provet räknas inte som klick i webbläsaren.
- `r4456-new-principal-lifecycle.test.ts` prövar formulärens serveråtgärder och återgivna sidor för ett nyregistrerat bolag, inklusive granskningar och överlämningar. Det är ett eget prov med en egen databas.
- Provet räknar alla aktiva nätägare i provkatalogen. En har två verifierade vägar och den andra saknar väg. Detta visar inte täckningen i det aktuella externa registret. Bedöm varje nätägare separat och redovisa saknade vägar, även när en annan väg är godkänd.
