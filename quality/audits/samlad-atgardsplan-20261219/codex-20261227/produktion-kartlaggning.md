# 8. Produktion: avtal, villkor och avgifter

Läst i bas-main `917d34dbaf` och granska `60690029a5`. Inget är ändrat. M = `supabase/migrations/`, PS = `M20261229100000`, P66 = `M20270120660001`.

## Viktigast
1. **Produktion är redan av från början**, men av stoppar bara nya avtal. Menyn syns ändå, och ett nytt bolag stoppas utan mottagningsvillkor.
2. **Det finns en standardtext men ingen standard för pris, avgifter eller självfaktura.** Allt fylls i för hand.
3. **Fel: prismodellen kommer aldrig med i avtalet.** Avtal med månadsavgift, påslag/avdrag eller kvartspris får ingen ersättning uträknad.
4. **Lagen gäller även bolag med produktion av.** Den som levererar el till en kund måste ta emot kundens överskott. "Inget krav" kan därför bara gälla produktionsavtal.

## 1. På och av i dag
- Beslut sparas i `offer_decisions` (PS:14). Inget beslut betyder av (PS:76–81).
- Bara plattformen slår på/av (PS:203). Bolaget ändrar pris och villkor med `billing.settings.manage` (P66:9–13).
- För på krävs mall, villkorstext, prismodell, självfakturatext och balansansvarig (PS:116–128).
- Av: databasen stoppar nya avtal (PS:291–307). Löpande avtal fortsätter.
- Go-live stoppas utan mottagningsvillkor, pris och balansansvarig (PS:131–138, `lib/ediel/productionReadiness.part-2.ts:592`). Bolag i drift får bara en varning.

## 2. Avgifter och ersättning

| Uppgift | Var |
|---|---|
| Fast pris eller kvartspris, påslag/avdrag, månadsavgift, negativt pris (0 öre som golv, eller kunden betalar) | `lib/production/priceModel.ts:8–24` |
| Kundens moms: per kund och datum | `lib/production/vatStatus.ts` |
| Moms på bolagets avgift: ska bekräftas med namn | `compensation.ts:161` |
| Avdrag på fakturan eller utbetalning, minsta utbetalning | `companySettings.ts:63` |
| Självfaktura: kundens val och version | `M20270120400000:28` |

- Ersättning = kWh × (pris ± påslag/avdrag). Månadsavgiften är en egen rad med egen moms (`compensation.ts:96–172`).
- Inmatningsavgift och valfritt minimipris saknas. Skattereduktion finns inte i koden, vilket är rätt.
- **Felet i detalj:** erbjudandet sparar bara fast ersättning (`lib/pricing/contractPricingVersioning.ts:1230–1254`). Uträkningen läser `production.price_model` (`compensationMonth.ts:73`), men ingen kod skriver det. Vid avgift, påslag/avdrag eller kvartspris stoppas månaden med `contract_price_unconfirmed` (`:77–85`).

## 3. Sidorna och vad som är otydligt
- **Meny:** "Produktion" visas utan kontroll av om den är på (`lib/admin/navigation.ts:87`).
- **Bolagets sida** (`app/admin/billing/production/page.tsx:70–121`): nio delar i rad. Den säger inte om produktion är på. Avgifterna är hopfällda och blandade med avtalstext.
- **Erbjudande** (`ContractOfferAdminForm.tsx:915–962`): frågar om momssats och "Kreditunderlag/Självfakturering", trots att momsen styrs per kund och självfaktura av kundens val. Månadsavgift och påslag saknas i produktionsdelen.
- **Registrering** (`CustomerIntakeForm.tsx:906`): "Produktion" går att välja även när den är av; stoppet kommer vid sparning (`app/admin/customers/actions.part-2.ts:843`). "Förbrukning och produktion" sparas som förbrukning (rad 837).
- **Kundkort** (`page.part-4.tsx:973–975`): tre rutor. Momsrutan visas för alla kunder.
- **Mina sidor:** produktionssidan är tydlig. Avtalssidan (`app/portal/avtal/page.tsx:230–245`) visar "Påslag" och månadsavgift men inte ersättningen.
- **Faktura:** egen produktionsdel finns.

## 4. Mallar och signering
- Standardtexten `production_terms` finns och är låst (`M20260716223000:521–545`).
- Regeln "bolagets egen text, annars standard" finns redan i vyn `gridex_tenant_effective_legal_sources_v` (samma fil:584).
- Bolagets villkorstext i `term_versions` läses bara av formuläret. **Kunden får den aldrig.**
- Produktionsavtal kan signeras i samma flöde som förbrukning. Jag hittade ingen egen sammanfattning.
- Kundens godkännande av självfaktura registreras för sig på kundkortet, inte vid signeringen.
- **Granska:** sju produkter, ingen för produktion (`lib/contract-documents/registry.ts:10–18`). `documentProduct.ts` tittar inte på riktningen, så ett produktionsavtal riskerar förbrukningsmall. Bolagets ägare publicerar mallarna, men DEL B säger plattformsstandard och superadmin.
- PB.05, PB.07, PB.11, PB.13, PF.15 och PF.16 väntar enligt granska på ägarens bekräftelse.

## 5. API
- Webb- och avtals-API döljer produktionserbjudanden när den är av (`app/api/v1/contracts/route.ts:160`, `website/public-contracts/route.ts:183`).
- Partner-API tar emot produktion och svarar 422 när den är av (`lib/partner-api/offerDirection.ts:39`).
- Utöver avdraget på fakturan hittade jag inget API för ersättning, saldo eller självfaktura.

## 6. Regler

**Läst**
- Elmarknadslagen gäller från 2027-01-01 och ersätter ellagen (2026:1282 1–2 §§).
- **12 kap. 13 §** (förut ellagen 9 kap. 16 §): leverantören ska ta emot elen på skäliga villkor. Undantag: avtal med någon annan eller egen energidelning.
- 11 kap. 2 §: punkten måste ha balansansvarig.
- 12 kap. 17 §: ändring av tillsvidareavtal kräver besked två månader före för konsument, annars två veckor.
- 12 kap. 3, 14 och 15 §§ (anmälan, avtalsinnehåll, sammanfattning) nämner bara **uttagspunkt**. Jag hittade ingen motsvarande regel för byte i inmatningspunkt.
- Momslagen 17 kap. 15 §: självfaktura kräver avtal i förväg och ett sätt för kunden att godkänna varje faktura. 18 kap. 4 §: undantag till 120 000 kr per år.
- [Skatteverket](https://www.skatteverket.se/privat/fastigheterochbostad/mikroproduktionavfornybarelprivatbostad.4.12815e4f14a62bc048f41a7.html): ingen skattereduktion för el levererad efter 2025.
- Distansavtalslagen 2 kap. 1 §: ångerrätten gäller när företaget säljer till konsumenten.

**Antaget, jurist avgör**
- Ångerrätt när konsumenten säljer är oklar. Förslag: ge 14 dagar.
- 12 kap. 17 § gäller även produktionsavtal.

## 7. Ombyggnad

**Data**
1. **Text:** återanvänd `legal_templates`. Lägg till modulerna `production_receipt_terms` och `production_self_billing`. Fria `terms_text` blir läsbar historik.
2. **Pris:** ny tabell för plattformens standardversion, bara superadmin. `term_versions` får `source` (standard/egen) och `standard_version_id`.
3. **När produktion slås på:** samma transaktion skapar bolagets första rad från standarden. Egen version behålls. En ny standard ändrar aldrig bolagets pris.
4. **Mottagningsvillkor:** standarden gäller alla elleverantörer, även med produktion av. Då försvinner det stoppet.
5. **Vilken text gäller:** bolagets publicerade, annars standard. Saknas båda stoppas nya avtal.
6. **Signering:** lås hela `price_model`, textversion och självfakturaversion i avtalet. Kunden godkänner självfaktura i en egen ruta.
7. **Erbjudande:** hämta prismodellen från bolaget. Ta bort momssats och avräkningsval.
8. **Granska:** en mallprodukt `produktion` för privat och företag. Riktningen avgör före pristypen.

Löpande avtal ändras inte. De utan låst modell listas för kontroll.

**Skärm**
```
Produktion   [ AV ]
Ni säljer inga produktionsavtal. Får en kund solceller
tar ni emot elen enligt standardvillkoren.   [Slå på]

Produktion   [ PÅ sedan 1 feb ]
Så får kunden betalt
  Elpris per kvart (snitt)    60,00 öre/kWh
  Ert avdrag                  –4,00 öre/kWh
  Kunden får                  56,00 öre/kWh före moms
  Månadsavgift                0 kr
  Negativt pris               Aldrig under 0
  Betalas                     Avdrag på elfakturan
  [Ändra pris]
Villkor: Gridex standard v3   [Visa] [Använd egna]
Flikar: Pris och villkor | Utbetalningar | Rapporter
```
- Exempelsiffror. Samma ruta i erbjudande, signering, kundkort och Mina sidor.
- Menyn döljs när produktion är av och bolaget saknar produktionspunkt, avtal, saldo och öppet ärende.
- Registreringen döljer då valet "Produktion".

**Tester (ett godkänt och ett stoppat per regel)**
- Av: inget i menyn, inget villkorsstopp vid go-live, men mottagning fungerar.
- På ger standard direkt. Egen version vinner och skrivs aldrig över.
- Ny standard ändrar varken pris eller signerade avtal.
- Kvartspris, avdrag och månadsavgift: signera → rätt ersättning → rätt faktura.
- Bolag A ser aldrig B:s villkor. Självfaktura stoppas utan kundens godkännande.

**Ediel-sessionen äger**
- Z04D, Z09B, Z09D, Z03, balansansvar per nätområde och `productionReadiness`.
- Om saknad balansansvarig ska stoppa go-live utan produktionskunder. Förslag: varna, och stoppa först när en punkt ska tas emot.

**Ordning:** 1) lås prismodellen, 2) standard och på-knapp, 3) skärmar, 4) mall och signering, 5) API-fält.

**Ägaren beslutar**
- Standardpriset. Förslag: kvartspris, 0 öre avdrag, 0 kr avgift, aldrig under 0.
- Om bolaget självt får slå på.
- Vem som publicerar bolagets egen text.
- Jurist och redovisningsansvarig godkänner texterna före drift.
