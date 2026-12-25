# Anslut ett nytt uppdragsbolag med egen balansansvarig

Använd den här vägen när ett nytt elhandelsbolag anlitar plattformen som ombud. Kontrollera bolag och miljö varje gång du byter vy. Bolagets Ediel-id identifierar elhandlaren. Ombudets Ediel-id används för transporten. Bolaget har egna nätområden, balansansvariga och affärsvillkor.

## Från bolagskort till godkännande

| Steg och vy | Vem | Vad som ska fyllas i eller kontrolleras |
| --- | --- | --- |
| 1. **Bolag** på `/admin/companies` | Plattformsadministratör | Välj nytt bolag. Ange namn, organisationsnummer och primär kontaktadress. Ange vid behov eget kortnamn, kundnummerprefix, kontaktperson, telefon och webbplats. Fälten för första administratör hör till inbjudan och var tomma i provet. Kontrollera att bolaget står under anslutning. |
| 2. **Aktörstester** på `/admin/platform/actor-testing/[companyId]` | Behörig administratör | Kontrollera bolag och roll. Spara bolagets eget Ediel-id för rätt miljö. Kontrollera att motsvarande aktör har verifierad identitet och rätt roll på startdagen. Annars kan guiden inte registrera elhandlaren. |
| 3. **Anslut elhandlare** på `/admin/ediel/ny-elhandlare` | Plattformens handläggare | Välj bolag, miljö och **Visa**. Kontrollera gemensamma uppgifter. Superadministratören sparar ombudets verifierade id för hela miljön om det saknas. Kontrollera adresser för PRODAT och UTILTS och ett giltigt certifikat för miljön. |
| 4. **Identitet och roller** | Plattformens handläggare | Kontrollera bolagets id. Välj **Nytt bolag**, startdag och **Elhandlare**. Spara vid behov ett utkast. Välj **Registrera avstängt**. Uppdraget är ännu avstängt. |
| 5. **Uppdrag och bevis** på `/admin/ediel/ombud` | Plattformens handläggare | Spara avtalets referens och datum, roller, omfattning, biträdesavtalets referens och funktioner. Spara anmälningsdatum och kontrollera startdag. Kontrollera ombudets gemensamma EDI-avtal och beslut från Svenska kraftnät med datum. Ange för bolaget referens till anmälan och uppdragsavtal samt datumen för uppdragsavtal och biträdesavtal. |
| 6. **Balansansvar** | Plattformens handläggare och bolagets handläggare | Spara förväntade nätområden, en kod per rad. Kontrollera även upptäckta områden. Välj **Registrera balansansvarig** vid ett sparat område som saknar uppgift. Byt först till rätt bolag om det efterfrågas. |
| 7. **Bolagets balansansvarig per nätområde** på `/admin/ediel/signed-brp-declarations` | Bolagets handläggare och en annan granskare | Följ anvisningarna nedan. Ett saknat godkännande för någon riktning lämnar området ofullständigt. |
| 8. **Uppdrag och bevis** | Superadministratör | När underlagen och balansansvaret är klara, ange skälet och aktivera ombudet. Ett nytt godkänt aktörstest behövs. |
| 9. **Bolagets inställningar** | Bolagsadministratör och superadministratör | Kontrollera kontakt, faktureringsvillkor, verifierad avsändardomän, publicerat giltigt pris och aktiv faktureringspartner. Kontrollera bolagets egna inställningar på bolagskortet och under `/admin/company-settings`. Superadministratören väljer driftkontakt. Kontrollera primär BRP, giltighet, eSett-status och tillämpliga avtalsvillkor. Den primära BRP-inställningen kan inte ersätta granskningen per nätområde. |
| 10. **Förbered rutter** | Superadministratör | Förbered båda meddelandefamiljerna när uppdraget gäller. Ett annat bolags rutter eller ett avstängt uppdrag räcker inte. |
| 11. **Aktörstest** och **Godkännande för drift** | Bolaget och superadministratör | Kontrollera gemensamma prov och aktuella bevis för rätt roll och båda familjerna. Kontrollera bolagets eget id i aktörsbeviset. Slutför bolagets avtal och aktivera bolaget i bolagslistan. På `/admin/platform/go-live/[companyId]` kontrollerar superadministratören godkända roller och rutter, väljer provfall och rutt och genomför slutprövningen. Kontrollera resultatet för varje meddelandefamilj. |

## Så undviker du dubbel inmatning

Länken vid ett nätområde fyller i miljö och kod som synliga förslag. Kontrollera dem. Välj uttryckligen **Förbrukning och produktion med samma underlag** bara om samma nätägare, balansansvarig, datum och underlag gäller för båda. Om något skiljer sig, registrera en riktning i taget.

Ange nätägarens och den balansansvariges femsiffriga Ediel-id, första giltighetsdag och eventuell sista dag. Fyll i underlagets beteckning och version eller datum. Bifoga PDF eller textfil på högst 10 MB. Flera områden med samma uppgifter kan registreras tillsammans.

En annan person granskar originalet, anger skäl och fattar ett eget beslut för varje område och riktning. En godkänd riktning räcker inte för två. Om bara en del sparades, kontrollera listan innan du kompletterar. Ett nytt försök med samma väntande uppgifter ska inte ge dubbletter.

## Vad provet mäter

Från bolagsvalet i guiden till godkännandet i Chromium användes fyra olika sidvägar. Det var anslutningsguiden, ombudssidan, registret för balansansvariga och driftprövningen. Ett steg är en länk eller en formulärknapp som ger en ny sida. Omval, tangenttryckningar i fält och omladdningar räknas inte. Provet inkluderar frivilligt sparat utkast och registrering av ombudets gemensamma uppgifter.

| Prov med ett nätområde | Sidor | Steg | Fältåtgärder för registrering av balansansvarig | Granskningsbeslut |
| --- | ---: | ---: | ---: | ---: |
| Två olika balansansvariga och underlag | 4 | 25 | 18 | 2 |
| En balansansvarig med gemensamt underlag | 4 | 24 | 7 | 2 |

Antalen gäller de provade delarna av guiden. Upplägg av bolaget, separat inloggning och bolagsval för granskaren, externa prov och arbete i andra system tillkommer. Uppgifterna i tabellen avser ett påhittat bolag utan pågående ärenden eller tidigare ombud.

## Upprepa lokalt

```sh
node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-new-principal.test.ts __tests__/r4456-onb-joint-brp.test.ts
RUN_ONB_BROWSER=1 ONB_CHROMIUM=/usr/bin/chromium node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-onb-browser.test.ts
```

Databasprovet börjar i bolagets sparfunktion. Det följer ett nybildat bolag i en lokal PGlite-databas tillsammans med egen elhandel och två andra uppdragsbolag. Webbläsarprovet skapar bolagen via databasens ordinarie funktion och visar de fyra sidvägarna från en lokal provserver. Sessionerna simuleras. Marknadsregister, användarkonton, gemensamma prov, certifikat, testmiljö och delar av bolagsinställningarna tillförs som provdata. Portalens svar representeras av lokala registreringar och godkännanden. Varken inbjudningar eller marknadsmeddelanden skickas. Läge `live` gäller bara i provdatabasen.
