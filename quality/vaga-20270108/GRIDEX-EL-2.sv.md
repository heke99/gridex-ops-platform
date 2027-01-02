# Gridex El 2 i en lokal torrkörning

**Det räcker ännu inte att välja balansansvarig, skriva kundavtal och godkänna.** Den första inbjudan skapar en bolagsansvarig. Förvalen för godkännare och driftkontakt förutsätter en aktiv ägare. Det är två olika roller.

## Så gjorde vi

Vi skapade först Gridex El 1 och därefter Gridex El 2 i [samma lokala prov](../../__tests__/gridex-el-second-company.test.ts). Vi använde skilda påhittade organisationsnummer, användare och adresser. Inga verkliga bolag eller driftuppgifter lästes. Registrering, inbjudan, uppstartslista och val av balansansvarig kördes mot den lokala databasen. Vi läste formulären i koden för att beskriva klicken. Vi körde ingen webbläsare mot ett verkligt bolag.

## Det en superadministratör behöver göra

| Var | Vad som behövs |
| --- | --- |
| Bolag → Nytt bolag | Skriv namn, organisationsnummer och kontaktuppgifter. Välj elhandlare och bjud in bolagsansvarig. Personen måste själv acceptera. |
| Bolaget → Användare | Kontrollera vem som faktiskt är ägare. Välj Ägare för rätt person och spara först efter beslut om vem som har den rollen. Kontrollera sedan vem som får godkänna första utskicket och ta emot driftlarm. En bolagsansvarig blir inte automatiskt ägare. |
| Bolaget → Balansansvarig | Välj miljö och ange den verifierade aktörens nummer och namn. Markera **Används för bolaget** och välj **Spara balansansvarig**. Varken avtal, bilaga eller ett andra godkännande krävs för det valet. |
| Bolaget → Hantera juridik och Hantera interna avtal | Kontrollera bolagets egna uppgifter, villkor och fullmakt. Skapa och aktivera det kundavtal som ska användas. Någon som har rätt att begära signering måste kunna ta över från den bolagsansvariga. Se [provet med första kunden](KEDJAN.sv.md). |
| Bolagets mejl och marknadsuppgifter | Verifiera avsändare och kontrollera att bolaget har rätt aktörsuppgifter, brevlåda, certifikat och mottagarvägar. En gemensam tjänst behöver inte byggas på nytt när den redan finns, men bolagets koppling till den måste fungera. |
| Driftstart → Välj bolag → Kör driftkontroll | Läs vilka villkor som återstår. Ansvarig godkänner när kraven är uppfyllda. Den utsedda personen godkänner första mejlet och den första anmälan separat. Dessa steg utfördes inte i provet. |

## Mätning och avgränsning

I provet var alla elva punkter på startlistan öppna i båda bolagen. Det andra saknade utsedd godkännare, driftkontakt och färdig avsändare. Den andra användaren fick bara sitt medlemskap och den första användaren fick ingen åtkomst till det andra bolaget via bolagsvalet.

En påhittad verifierad balansansvarig fanns i provregistret. Vi sparade valet i provläget och därefter i den lokala databasens separata kopia av driftläget. Inget nätanrop gjordes. Båda valen registrerades utan dokument. Uppstartslistan räknade bara valet för driftläget. Därefter var en punkt klar och tio öppna. Det första bolaget hade fortfarande inget sådant val.

Öppna punkter är inte samma sak som tio nödvändiga manuella klick. Listan omfattar även webbplats, inloggad kundsida och externa integrationer. Ett internt kundavtal kräver inte att alla försäljningskanaler publiceras. Provet visar startläget utan förberedda bolagsbeslut. Det bevisar inte att ett bolag kan öppnas för drift.

Kör lokalt med `NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs node_modules/.bin/vitest run --maxWorkers=1 __tests__/gridex-el-second-company.test.ts`.
