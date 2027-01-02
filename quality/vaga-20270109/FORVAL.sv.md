# 46. Förval för nya bolag

Det första mejlet och den första anmälan kräver fortfarande personens eget godkännande. Avtalsmejl kräver fortfarande en verifierad domän.

## Varför uppgifterna var tomma

Migrering 680630 väntar på en ensam aktiv ägare. Den första inbjudan till bolaget ger rollen bolagsansvarig. Migrering 680646 skapar uppstartslistan med elva steg. Den väljer varken en godkännare eller en mejladress. När systemet skapade mejlinställningarna fyllde det endast i namn och adresser för svar och support.

## Vad som ändras

[680652](../../supabase/migrations/20270120680652_initial_company_contact.sql) kopplar den ursprungliga inbjudan till bolagets registrering, registreraren, rätt person och exakt det medlemskap som accepterades. Formuläret skapar inbjudan i ett separat steg. Leveransjobbet ersätter uppgiften om varifrån inbjudan kom. Därför använder vi registreringens och inbjudans sparade kvitton. Även det äldre anropet som skapar båda i ett steg stöds.

Den första bolagsansvariga med färdigt konto och rätt att hantera byten blir godkännare och driftkontakt om ingen annan har valts. Personens roll ändras inte. En vanlig inbjudan till samma roll räcker inte. Uppdraget gäller bara första utskicken för det bolaget. Inga tidigare accepterade inbjudningar läses in i efterhand. Tidigare val och separata driftadresser har företräde. Förvalet prövas på nytt när lösenordet är satt eller bolaget aktiveras.

[Mejlinställningarna](../../lib/email/companyEmailSettings.ts) föreslår bolagets supportadress eller i andra hand bolagets primära kontaktadress, med samma domän. Finns ingen giltig adress måste bolaget ange en. Vi använder aldrig den inbjudnas privata inloggningsadress som reserv. Befintliga inställningar bevaras även vid samtidiga försök att skapa dem. Domänens ägarskap behöver fortfarande bekräftas via den vanliga kontrollen. Ett personligt inloggningskonto kan inte bekräfta en domän.

## Lokala prov

Kör med Node 22 från projektets rot.

```sh
export NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs
node_modules/.bin/vitest run --maxWorkers=1 __tests__/gridex-el-second-company.test.ts __tests__/initial-company-contact.test.ts __tests__/first-mail-owner-ui.test.ts
```

I provet med två bolag har båda en egen driftkontakt, en utsedd godkännare och egna uppgifter för mejl. Ingen har blivit ägare, inga beslut finns och signeringslänken är fortfarande spärrad tills domänen har verifierats. Val av balansansvarig kräver varken avtal eller dokument.

Provet med formulärets separata inbjudan jämför med en vanlig inbjudan till samma roll. Det kontrollerar även att förvalet väntar på eget lösenord, att ett upprepat försök inte ersätter en ändrad avsändare, att ett uttryckligt nej till att hantera byten gäller och att skyddet för den sista administratören ligger kvar.

Sammanlagt 16 av 16 lokala prov gick igenom med ordinarie tidsgränser när varje prov fick en egen kopia av den tomma databasen. Det första försöket från grunden överskred fem minuter under hög belastning. Provet för administratörens konto rättades efter att databasen stoppat ett försök att stänga det enda aktiva kontot.
