# 5. API, dokumentation och Mina sidor

**Svar: nej.** En webbplats som bara följer dokumentationen klarar inte hela kundresan i någon version. Vår gren klarar lagenlig teckning. Ånger, uppsägning, återkallad fullmakt och byte av betalsätt saknas i kund-API:t i båda.

Läst i kod, inget testkört. "Läst" = läst i lagtexten.

| Steg via webb-API | main | vår gren |
|---|---|---|
| Produkter, priser | ja | ja |
| Förhandsinformation, sammanfattning | nej | ja |
| Kund, avtal, fullmakt | ja, svagt bevis | ja |
| Signeringslänk vid saknat intyg | nej | ja |
| Starta byte, följa status | ja, en status saknas i dokumentationen | ja |
| Tidig start | ja, bara i guiden | trasigt |
| Ånger | nej | personlig länk i mejl |
| Uppsägning, återkalla fullmakt, byta betalsätt | nej | nej (Mina sidor: fullmakt och betalsätt) |
| Se fakturor | ja | ja |
| Hämta avtals-PDF, villkor, faktura-PDF | nej | nej (Mina sidor: ja) |

## 1. Fungerar
- Båda: bolaget styrs av API-nyckeln, omsändning ger inte dubbletter, hastighetsgräns ger 429 med `Retry-After`.
- Vår gren: ångersida utan inloggning med kvitto, rätt knapptext, sammanfattning före och efter signering. Anläggnings-ID krävs inte i `/teckna-avtal`.

## 2. Fynd

**P0 – main: lagenlig information saknas.** API:t ger ingen samlad förhandsinformation, ingen sammanfattning och kräver inget bevis för knappen. Signeringssidan säger "Signera avtal" och visar ingen sammanfattning (`app/sign/contract/[token]/page.tsx`). Regel: lag 2005:59 2 kap. 2, 4, 9 §§ (läst). Rättning: vår gren.

**P1 – vår gren: tidig start lovas men uteblir.** Prisförfrågan med `early_start_requested` svarar med ett tidigt datum (`lib/pricing/websiteQuoteStart.ts`). Ansökan sparar aldrig begäran; koden sätter `false` (`lib/website/customerApplicationCommunication.ts:548`). Leveransen hålls då till efter ångerfristen (`supplyStartWithdrawalHold.ts`). Den som flyttar in inom 14 dagar får inte el i tid från bolaget. Regel: 2 kap. 15 § (läst). Rättning: ta in mains samtycke i ansökan och i OpenAPI.

**P1 – båda: ångerfunktion saknas för bolag med egna Mina sidor.** Vår guide (rad 173) säger att "Ångra avtalet här" ska gå till Gridex Mina sidor med inloggning. Har bolaget egna Mina sidor finns bara mejllänken. Regel: 2 kap. 10 a § (läst): funktionen ska vara lätt att nå där avtalet tecknades, under hela fristen. Rättning: en öppen ångersida hos Gridex som webbplatsen länkar till, eller ett API-anrop.

**P1 – båda: uppsägning, fullmaktsåterkallelse och betalsätt saknas i kund-API:t.** Kund-API:t visar inte ens valt betalsätt. Bara personal-API:t i vår gren gör det. Ditt beslut säger att valet ska synas i API:t. Rättning: visa det, och lägg till anropen med bevisad kundinloggning.

**P1 – båda: dokument går inte att hämta.** `/customer/documents` ger bara `public_url` (`lib/customer-portal/publicDto.ts:369`), som bara fylls när en extern länk har skickats in. Från 2027-01-01 ska sammanfattningen vara lätt åtkomlig under avtalstiden (elmarknadslagen 2026:1281 12 kap. 15 §, läst). Rättning: skyddade PDF-rutter.

**P1 – main: status "väntar på godkännande" är odokumenterad.** `next_step: waiting_company_approval` ges med lyckat svar fast avtalet inte är tecknat (`lib/website/customerApplicationCommit.ts:125-170`). Webbplatsen kan felaktigt visa "avtal tecknat". Rättning: dokumentera.

**P1 – vår gren: avtal kan bli bindande utan bolagets telefonnummer.** `missing_company_details` listar bristen, men `checkPreContractInformationShown` stoppar inte (`preContractInformation.ts:97,143`). Rättning: stoppa publicering tills uppgifterna finns.

**P1 – vår gren: `remaining_amount` har bytt betydelse** men släpptes som ren dokumentation (2026-12-19.1). Kreditfakturor dras inte längre av. Rättning: meddela, eller använd nytt fält.

**P1 – vår gren: uppsägning borta från Mina sidor.** Mains text "Vill du säga upp ett avtal?" (`app/portal/avtal/page.tsx:139`) saknas. Rättning: behåll den.

**P2**
- Båda: `Prefer`-värdena `earliest-switch-start`, `contract-start-dates` och `separate-variable-fee` saknas i dokumentationen.
- Vår gren: partnerrutten `/contracts` med godkänt avtal saknas i partnerns OpenAPI.
- Båda: fel i `/teckna-avtal` tömmer formuläret och läses inte upp av skärmläsare.
- Båda: Mina sidor markerar inte aktiv sida och har dubbla huvudrubriker.
- Vår gren: texterna hänvisar till ellagen 9 kap., som ersätts 2027-01-01.

## 3. Main och vi gör olika
- **Teckning, ånger, sammanfattning, betalsätt:** vår vinner. Den följer lagen.
- **Tidig start:** mains samtycke vinner, kopplat till vår leveransspärr. Ett bevisformat.
- **Väntan på aktörstest:** mains vinner. Den saknas hos oss och måste vävas ihop med vårt `sign_contract`.
- **Bolagsnamn i portalen** (`displayBranding.ts`), **lista över vem som får ångra** (`withdrawalCustomerIds`) och **guiden om omförsök:** mains vinner. De saknas hos oss.
- **`remaining_amount`:** vår betydelse följer ditt beslut.

## Måste meddelas integratörer före release
1. Utan `pre_contract_information` blir avtalet osignerat. Kunden får länk i 14 dagar. Visa inte "klart". Nycklar låsta till 2026-10-02.3 eller 2026-10-04.1 hamnar alltid här.
2. Nya fel: saknad fullmakt, felaktigt anläggnings-ID, saknat samtycke till dynamiskt pris, passerat startdatum, flera anläggningar i en ansökan.
3. `remaining_amount` har ny betydelse.
4. Partner måste skicka `sales_channel` för godkända avtal och signeringslänkar.
5. Nya bolag utan kundinloggning får 503 från kundportal-API:t.
6. `waiting_company_approval` betyder inte tecknat.
7. Lägg en synlig ångerlänk på webbplatsen.

## 4. Beslut för ägaren
1. Ånger för bolag med egna Mina sidor: öppen Gridex-sida eller API? **Förslag: öppen sida först.**
2. Hur länge får gamla webbplatser på sig? **Förslag: meddela nu och erbjud test, men behåll signeringslänken från dag ett**, eftersom lagen går först.
3. Ska `remaining_amount` behålla namnet? **Förslag: ja, med tydligt meddelande.**

## 5. Hann inte, och frågor
- Mobil och kontrast är inte provade i webbläsare.
- Personal-API, interna rutter och inkommande webhooks är bara delvis lästa.
- Fråga: gäller mains väntan på aktörstest också partneravtal? Jag såg ingen hantering i partnerkoden, men databasen kan stoppa dem.
- Fråga: ser kunden bolagets alla betalsätt i början av beställningen? Förhandsinformationen visar bara ett (2 kap. 2 § p. 7).
- Fråga: vår sammanfattning säger att fast pris fortsätter "utan ny bindningstid". Stämmer det med beslutet om förlängning till nytt fast pris?

Lagar: [2005:59](https://data.riksdagen.se/dokument/sfs-2005-59.html), [2026:1281](https://data.riksdagen.se/dokument/sfs-2026-1281.html)
