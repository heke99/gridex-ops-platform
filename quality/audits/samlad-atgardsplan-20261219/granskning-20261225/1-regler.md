# 1. Regelgrunden: vad ett elhandelsbolag måste, får och inte får göra
Granskat 2026-12-25. **main** = `bas-main` 5eb5f351fe. **vår** = `granska`. Bara läsning av källor och kod; inga tester körda.
[L] = läst i originalkällan. [A] = andrahandskälla (citat i repot) eller antagande.
Domar: **följer / följer inte / oklart**. "Oklart" betyder att jag inte har följt hela vägen.

Källor (alla lästa om inget annat anges)
- DAL = distansavtalslagen, https://data.riksdagen.se/dokument/sfs-2005-59.text
- EL = ellagen (t.o.m. 2026-12-31), https://data.riksdagen.se/dokument/sfs-1997-857.text
- EML = elmarknadslagen (från 2027-01-01), https://data.riksdagen.se/dokument/sfs-2026-1281.text
- Införandelag, https://data.riksdagen.se/dokument/sfs-2026-1282.text
- F23 = förordning 2023:242 (upphör 2026-12-31), https://data.riksdagen.se/dokument/sfs-2023-242.text
- F26 = elsystemförordningen (från 2027-01-01), https://data.riksdagen.se/dokument/sfs-2026-1522.text
- EIFS 2025:1 (anmälan och återtag), EIFS 2024:2 (sammanfattning, faktura), EIFS 2024:6 (besked före avtalsslut): ei.se, föreskrifter el
- MFL 2008:486, AVLK 1994:1512, KuL 1973:1173, inkassolagen 1974:182, inkassokostnadslagen 1981:739, bokföringslagen 1999:1078: samma länkmönster
- **Inte läsbara i original:** EU 2026/855 (eur-lex gav tomt svar) och Elmarknadshandboken 26B (nätet blockerat). De återges från repots citat och är märkta [A]. konsumentverket.se svarade 403.

**Gäller från 2027-01-01?** Ja. EL ersätts av EML, F23 av F26 (införandelagen 1–2 §§, F26 övergångsbestämmelser 1–2). Undantag från **2027-07-01**: sistahandsleverantör (EML 12:4–6), F26 11:2 och 12:1. DAL, MFL och AVLK ändras inte. [L]

---
## A. Huvudfrågan: main varnar i stället för att stoppa
Main: `lib/customer-operations/switchReadiness.ts:27` (`WITHDRAWAL_REVIEW_BLOCKS = false`) och `:450` (hamnar i `warnings`).

**Svar: rätt att inte stoppa anmälan. Fel att låta startdatumet stå kvar med bara en varning.**
1. **Anmälan ska skickas direkt.** "Elleverantören ska skicka meddelandet omedelbart efter att en elanvändare, som är en konsument, lämnat skriftlig accept av avtalet" (EIFS 2025:1 10:1). EL 9:2 och EML 12:3 säger också omedelbart. Att vänta ut ångerfristen följer alltså inte reglerna. [L]
2. **Ingen svensk regel förbjuder start under ångerfristen.** Följden är ekonomisk: bolaget får betalt för levererad el bara om kunden *uttryckligen* begärt tidig start och fått informationen (DAL 2:15 p.3–4). [L] EU 2026/855 räknar med annullering under ångerfristen efter anmälan. [A]
3. **Main sätter själv ett start som ligger i fristen.** Utan önskat datum blir start dagens datum + 14 dagar, utan ångergolv (`lib/operations/switchStartDate.ts:134-200`). Ångerfristens sista dag är dag 14 eller senare. Tidigaste start blir alltså normalt i fristen, utan att kunden bett om det.
4. **Varningen saknas helt för uppladdade avtal.** `switchWithdrawal.ts:19` ger "ingen ånger" när `is_distance_agreement` är falskt och ingen frist är lagrad. Importen (`importSignedAgreement.ts`) sätter inget av dem. Telefon- och hemförsäljning får därför ingen varning.

**Rätt lösning:** skicka Z03 direkt, men sätt startdatumet rätt.
| Typ | Start utan kundens begäran | Varför |
|---|---|---|
| Z03L (byte) | sista ångerdag **+4** | Återtag ska så långt möjligt vara nätföretaget till handa senast fyra kalenderdagar före start (EIFS 2025:1 10:3 [L]) |
| Z03LK (inflytt) | sista ångerdag **+1** | Återtag kan gå fram samma dag (10:3 [L]). Start första dagen efter fristen |
| Tidigare datum | bara med sparad uttrycklig begäran och bevisad information | DAL 2:15 [L] |

+4 och +1 är **marginaler, inte lagkrav**. Main räknar −4 även för inflytt (`switchWithdrawal.ts`, `assessWithdrawalDay`): för strängt. Vår räknar +1 även för byte (`supplyStartWithdrawalHold.ts`): för kort.

**Tre veckor:** bytet ska vara klart inom tre veckor från kundens begäran (EL 9:11, EML 12:7 [L]). +4 kan krocka runt helger. Exempel: signering 2027-03-12, dag 14 är långfredag, fristen går till 30/3, +4 = 3/4 = 22 dagar. Då måste kunden välja: tidigare start med uttrycklig begäran, eller eget senare datum.

---
## B. Tabell steg för steg

### 1. Marknadsföring, telefon, hemförsäljning
| | Regel | Källa |
|---|---|---|
| Måste | Telefon på bolagets initiativ: säga vem, varför och för vilket bolag direkt; bekräfta anbudet i varaktig form; få **skriftlig accept efter samtalet**. Annars är avtalet ogiltigt och kunden ska inte betala | DAL 2:3 a [L] |
| Måste | Hemförsäljning: information och avtalskopia på papper, eller annan varaktig form om kunden samtycker | DAL 2:5 [L] |
| Måste | Samtycke före e-post, sms och automatiska samtal (undantag befintlig kund, liknande vara); avanmälningsadress | MFL 19–20 §§ [L] |
| Får | Ringa om personen inte tydligt sagt nej | MFL 21 § [L] |
| Får inte | Låta kunden "tacka ja" i samtalet, eller kalla en signatur före anbudet för accept | DAL 2:3 a [L] |
| 2027 | Ingen ändring | |
- main: **följer inte.** Säljkanal saknas i avtalsflödet (bara prisfält: `lib/pricing/offerQuote.ts`). Import kräver ingen kontroll av samtal och accept: `importSignedAgreement.ts:43`.
- vår: **följer.** `lib/customer-contracts/salesChannel.ts:164-206`; import kräver kanal `importSignedAgreement.ts:101`; anbudet som PDF `telephoneOffer.ts`.
- Marknadsföringssamtycke: ingen funktion i någon av dem. **Oklart** (behövs bara om plattformen skickar reklam).

### 2. Kundregistrering och import
| | Regel | Källa |
|---|---|---|
| Måste | Rättslig grund och minsta data; informera kunden | GDPR art. 5, 6, 13–14 [A, ej läst om] |
| Får | Registrera signerat avtal i efterhand | ingen spärr i DAL [L] |
| Får inte | Starta leverans utan giltigt avtal | EL 9:1, EML 12:2 (avtal), EIFS 10:1 [L] |
- main: **följer inte** för uppladdade telefon- och hemavtal, se 1. vår: **följer.**

### 3. Kreditupplysning
Måste: legitimt behov, till exempel att kredit ska lämnas (KuL 9 §); den omfrågade får kopia (11 §). Får inte: ta upplysning för säkerhets skull. KuL 3 och 5 a §§ ändras **2027-01-11**. [L]
- Båda: ingen kreditfunktion finns. **Inget att bryta mot.**

### 4. Identitet och fullmakt
Måste: anmälan ska ha kundens person- eller organisationsnummer, namn och adress (EIFS 2025:1 10:1 [L]). Från **2026-12-31**: kontroll av identitet och tillstånd från kunden, registrering på avtalat datum (EU 2026/855 art. 5 a, d, e [A]).
Får: använda fullmakt för att fråga nätägaren. Handboken: Z01 kräver avtal eller fullmakt [A].
- Båda: **följer.** Databasen kräver giltig fullmakt vid varje Z03: `supabase/migrations/20261208550000_supplier_switch_power_of_attorney_send_gate.sql`.
- Fel kontrollsiffra ger bara varning i båda (main `switchReadiness.ts:371`). **Oklart** mot EU-kravet på identitetskontroll. Till Ediel-sessionen.

### 5. Information och sammanfattning före avtal
| | Regel | Källa |
|---|---|---|
| Måste | 21 uppgifter samt standardblankett för ånger före avtalet | DAL 2:2, 2:2 a [L] |
| Måste | Kort sammanfattning **skild från villkoren**, innan avtalet ingås eller förlängs; på inloggad sida under löptiden | EL 9:18 → EML 12:15; EIFS 2024:2 8 § [L] |
| Måste | Tolv avtalsuppgifter; totalpris uppdelat; risker med fast respektive dynamiskt pris; särskilt samtycke till dynamiskt | EL 9:17, 9:23 a–b → EML 12:14, 12:23–24; F23 19 a § → F26 12:3 [L] |
| Får inte | Ta betalt för kostnader som inte angavs | DAL 2:7 [L] |
- main: **följer inte.** Ingen sammanfattning i avtalsflödet. Dynamiskt samtycke finns (`dynamicPriceConsent.ts:29`).
- vår: **följer.** `agreementSummary.ts:244`, `preContractInformation.ts:85`; signering stoppas utan sammanfattning `app/sign/contract/[token]/page.tsx:256`; inloggat `app/portal/avtal/[contractId]/sammanfattning/page.tsx`.

### 6. Signering
Måste: på webb ska det framgå att beställningen medför betalningsskyldighet, och kunden ska uttryckligen åta sig den (DAL 2:9 [L]).
- main: **följer inte.** Knappen heter "Signera avtal": `app/sign/contract/[token]/SignSubmitButton.tsx:15`.
- vår: **följer.** `SignSubmitButton.tsx:6` "Teckna elavtal med betalningsskyldighet".

### 7. Bekräftelse efteråt
Måste: bekräftelse med all information i varaktig form inom rimlig tid, senast när leveransen börjar (DAL 2:4 [L]). En länk som kan ändras räcker troligen inte [A].
- main: **oklart.** Avtals-PDF skickas (`onlineSigning.ts:573`), men om ångerblanketten alltid följer med är inte visat. vår: **följer** (information krävs redan före signering, `salesChannel.ts:81-84`).

### 8. Ångerfrist
| Fall | Regel | Källa |
|---|---|---|
| Konsument | 14 dagar från avtalets ingående. Dag 14 på helg eller helgdag → nästa vardag. Avsänt i tid räcker | DAL 2:10, 2:12; lag 1930:173 2 § [L; 1930 via citat] |
| Information saknas | Fristen **börjar inte löpa**. Rätten upphör senast ett år efter det att fristen skulle ha löpt ut | DAL 2:12 st. 4 [L] |
| Enskild firma | Ingen lagstadgad rätt när köpet gäller näringen. Bolaget får ge den frivilligt | DAL 1:2 [L] |
| Aktiebolag | Ingen rätt | DAL 1:2 [L] |
| I bolagets lokal | Ingen lagstadgad ångerrätt | DAL 2 kap. gäller distans och utanför lokal [L] |
| Ångerfunktion | Knapp på webben under hela fristen, tvåstegsbekräftelse, mottagningsbevis med tidpunkt i varaktig form. Gäller sedan **2026-06-19** | DAL 2:10 a [L] |
- Räknesättet: båda **följer** (`lib/time/withdrawalDeadline.ts`).
- main, utebliven information: **följer inte.** Saknas informationen sätts ingen frist (`20261028091248…sql:349-355`). Då visas ingen knapp (`app/portal/avtal/page.tsx:205`) och servern svarar `portal_withdrawal_no_withdrawal_right` (`portalWithdrawal.ts:30`). Den som har *längst* ångerrätt kan alltså inte ångra.
- main, mottagningsbevis: **följer inte.** Bara kvittonummer på sidan, ingen tidpunkt, inget mejl från denna väg (`portalWithdrawal.ts:38-46`, `page.tsx:73`).
- main, enskild firma: följer lagen men **inte ägarbeslutet** (bara `private` får frist, samma SQL rad 350).
- vår: **följer.** `withdrawalRequests.ts:239`; enskild firma `portalWithdrawal.ts:94-103`; länk utan inloggning `app/sign/anger/[token]/page.tsx`.

### 9. Begäran om byte
| | Regel | Källa |
|---|---|---|
| Måste | Anmäla omedelbart. Byte klart inom tre veckor, gratis för konsument och små företag | EIFS 10:1, EL 9:2, 9:11 → EML 12:3, 12:7 [L] |
| Måste | Z03L senast 14 dagar före start, tidigast 14 månader före | Handbok 26B [A] |
| Får | Skicka under ångerfristen | se A |
| Får inte | Anmäla när avtalets giltighet är tvistig | EIFS 10:1 [L] |
| 2027 | "Får överta fjorton dagar **efter** anmälan" blir "ska ges möjlighet att överta **senast** 14 dagar efter". Kortare byten blir möjliga | EML 12:3 [L] |
| 2026-12-31 | Tekniskt byte inom 24 timmar, alla arbetsdagar | EU 2026/855 art. 1, 3 [A] |
- Skicka direkt: båda **följer**; fönstret är öppet från 14 månader före (`supplierSwitchScheduler.ts:142` / `:143`).
- Tvist: båda **följer** (`switchLifecycleBlocks.ts:35`).
- Startdatum: main **följer inte** 2:15:s förutsättning för betalning men bryter inte mot ett förbud. vår **följer**, men +1 är för kort för Z03L.
- 14-dagarsgolvet i båda bygger på handboken 26B. **Oklart** efter 2027-01-01. Till Ediel-sessionen.

### 10. Inflytt
Måste: avtal bara med den som har nätavtal (EL 9:1 → EML 12:2 [L]). Anmälan senast inflyttsdagen [A]. Återtag senast samma dag (EIFS 10:3 [L]). Uttrycklig begäran behövs även här om inflytten ligger i ångerfristen.
- main: varnar med fel mått (−4). vår: **följer** (+1), men en kund som flyttar in om en vecka måste göra ett tydligt val.

### 11. Saknat anläggnings-ID
Anmälan **måste** innehålla anläggnings-ID och områdes-ID (EIFS 10:1 [L]). Inget hindrar att avtalet tecknas utan dem [L]. Ägarens beslut är alltså lagligt: teckna på adress, hämta ID med fullmakt, skicka sedan.
- main: **följer.** Signeringssidan säger att ID hämtas med fullmakt (`page.tsx:315`).
- vår: **följer.** Bara när ett signerat avtal laddas upp utan både ID och fullmakt blir det nej (`salesChannelStore.ts:93`). Fullmakt i själva avtalet räcker. Utan den får bolaget ändå inte fråga nätägaren.

### 12. Ånger före och efter anmälan, och efter start
| Läge | Måste | Källa |
|---|---|---|
| Före anmälan | Stoppa anmälan | DAL 2:10 [L] |
| Efter anmälan | Återta via Ediel **omedelbart** | EIFS 10:3 [L] |
| Efter start | Betalning bara med uttrycklig begäran och information, i proportion till levererad el. Annars 0 kr | DAL 2:15 [L] |
| Alltid | Betala tillbaka inom 14 dagar, samma betalsätt. Anknutna avtal upphör | DAL 2:14, 2:16 [L] |
| Får inte | Ta brytavgift vid ånger. Använda Z08H för att ångra | DAL 2:15; handbok [A] |
- main, via kundtjänst: **följer** (Z03C från kundärende, `lib/customer-cases/engine.ts:87-155`).
- main, via **Mina sidor: följer inte.** Ångern sparas i `customer_legal_records` (`portalWithdrawal.ts:41`). Enda triggern på tabellen skriver revisionslogg (`20261212510000_customer_legal_records.sql:73`). Ingen annan kod i `lib` eller `app` läser posten, inte heller sidan Lagkrav: inget ärende, ingen uppgift, inget stopp av bytet, inget Z03C. (Enda läsaren är sammanslagning av kunder, `20270110167000…sql:25`.)
- main, ersättning: **följer inte.** `withdrawalCompensationOre` (`obligations.ts:34`) anropas aldrig.
- vår: **följer.** Ångern skapar ärende som spärrar bytet (`20261231100000_portal_withdrawal_case.sql`), `withdrawalSettlement.ts`, återbetalning med datum `withdrawalDecision.ts:51-55`.

### 13. Bindningstid, förlängning, prisändring
| | Regel | Källa |
|---|---|---|
| Måste | Besked 90–60 dagar före tidsbestämt avtals slut, skilt från reklam, med pris och uppsägningstid | EL 9:15 → EML 12:11; EIFS 2024:6 [L] |
| Måste | Ändrade villkor i tillsvidareavtal: särskilt meddelande, skäl, rätt att säga upp. Konsument två månader, andra två veckor | EL 9:18 b → EML 12:17 [L] |
| Måste | Ny sammanfattning före förlängning | EL 9:18 → EML 12:15 [L] |
| Får | Förnya till nytt fast eller rörligt pris om avtalet tydligt säger det. Oklara villkor tolkas till kundens fördel, oskäliga jämkas | AVLK 10–11 §§ [L] |
| 2027 | Ändringen måste ha "stöd av avtalet" | EML 12:17 [L] |
- main: besked blir en uppgift till personal med rätt frist, **följer** om den utförs (`contractEndNotices.ts:38-62`). Automatisk förnyelse saknas.
- vår: **följer.** `lib/contract-renewals/noticeDeadline.ts:12-25` (både två månader och 60 dagar).

### 14. Uppsägning och brytavgift
Får: brytavgift bara vid **fast pris och bestämd tid**, skälig, högst direkt förlust, tydlig i avtalet (EL 9:12 → EML 12:8 [L]). Får inte: vid rörligt avtal. **Nytt 2027:** bolagets egen uppsägning anmäls **samma dag** till systemansvarig (EML 12:12 [L]).
- Anmälan: båda **följer** (`terminationGridNotice.ts`). Main riktar den till "nätföretaget"; lagen säger systemansvarig. Rätta ordet.
- Brytavgift: vår **följer** i sammanfattningen (`agreementSummary.ts:155`); fakturaspärr ej följd. main: **oklart.**

### 15. Anvisat avtal
Nu: nätföretaget anvisar; uppsägning högst 14 dagar, inte dynamiskt pris, information varje kvartal (EL 9:3–10 [L]). 2027-01-01–06-30: systemansvarig anvisar. Från **2027-07-01**: befintliga anvisade kunder flyttas till ordinarie utbud, högst 14 dagars uppsägning (införandelagen 21–26 §§ [L]).
- Båda: flöde finns i `lib/ediel/lastResort/` (main). **Oklart** om omställningen 2027-07-01 är byggd. Till Ediel-sessionen.

### 16. Betalsätt, faktura, slutfaktura
| | Regel | Källa |
|---|---|---|
| Får inte | **Ta betalt för fakturan** | EL 9:27 → EML 12:28 [L] |
| Måste | Flera betalsätt, inget missgynnande, avgift högst kostnaden | EL 9:29 → EML 12:30 [L] |
| Måste | Faktura minst kvartalsvis (fjärravläst), på uppmätt el; uppgifter enligt lista | F23 7, 9 §§ → F26 12:10, 12:12 [L] |
| Måste | Slutfaktura inom sex veckor | EL 9:13 → EML 12:9 [L] |
| Får | Påminnelse högst 60 kr, bara om det avtalats i förväg. Krav 180 kr | 1981:739 2, 4 §§ [L] |
- Fakturaavgift: main **följer inte.** Fältet finns (`components/admin/customers/contracts/ContractForms.tsx:721, 830`), alla belopp ≥ 0 godtas (`canonicalInvoiceFee.ts:69`) och debiteras (`priceSourceResolver.ts:962`). vår **följer** (`lib/pricing/electricityInvoiceFee.ts`).
- Betalsätt: main **följer inte**, inget val finns. vår **följer** (`paymentMethods/companySettings.ts`, minst två).
- Kvartal: main ingen bevakning hittad, **oklart**; vår **följer** (`invoiceDeadlineControl.ts`).
- Slutfaktura: båda bevakar datumet (`20261212520000…sql:31-40`). **Oklart** om någon får larm före sex veckor.

### 17. Frånkoppling
Måste: väsentligt avtalsbrott, uppmaning, sedan tre veckor från delgivning, samtidigt besked till socialnämnden, information om alternativ. Får inte: vid tvistig skuld eller risk för personskada (EL 11:2–3 → EML 16:1–4, 6 [L]).
- Båda **följer** (`lib/customer-legal/disconnection.ts:64-106`, spärr i `supplyRescissionOperation.ts:4`).

### 18. Klagomål
Måste: ha rutiner. Får inte: säga upp eller bryta när klagomål är obesvarat eller tvist prövas (EL 9:19, 9:23 c → EML 12:18, 12:25 [L]). Båda **följer** (`complaintBlock.ts`).

### 19. Bevarandetid och skyddad identitet
Måste: räkenskapsinformation i sju år (bokföringslagen 7:2 [L]); lämna leveransavtalsuppgifter på begäran (F26 15:6 [L]). Skyddad identitet: använd nätföretagets kundidentitet, annars födelsedatum (EIFS 10:1 allmänt råd [L]). Får inte: spara längre än ändamålet kräver (GDPR art. 5 [A]).
- Bevarande: båda **följer** i kod (`20261207200000_customer_retention_until_fiscal_year_end.sql`); gallringen kan vara avstängd i miljön (`customer-data-purge/route.ts`), **oklart** i drift.
- Skyddad identitet i läsning: main **följer** (`protectedCustomerMask.ts`); i Z03-innehållet: **oklart.** Till Ediel-sessionen.

---
## C. Vad som fungerar
Fristens räknesätt, fullmaktsspärr, direkt sändning, tvistspärr, klagomålsspärr, frånkoppling, anmälan av uppsägning och bevakning av slutfakturadatum finns i båda.

## D. Fynd
**P0**
1. **main: ånger på Mina sidor når ingen.** Kunden får kvitto men bytet fortsätter. Bryter mot EIFS 10:3 och DAL 2:10. Rättning: ta vår väg (ärende + spärr + Z03C).

**P1**
2. **main: kund utan ångerinformation kan inte ångra på Mina sidor.** DAL 2:12. Ta vår `withdrawalRequests.ts`.
3. **main: automatiskt startdatum hamnar i ångerfristen utan begäran.** Bolaget kan få leverera gratis. Sätt +4/+1.
4. **main: telefon- och hemavtal kan laddas upp utan kontroll, och utan ångervarning.** DAL 2:3 a, 2:5. Ta vår säljkanal.
5. **main: fakturaavgift kan tas ut.** EL 9:27. Ta vår spärr.
6. **main: ingen sammanfattning och fel knapptext.** EL 9:18, DAL 2:9. Ta vår signeringssida.
7. **main: mottagningsbevis saknar tidpunkt och varaktig form.** DAL 2:10 a.
8. **main: ersättning efter start räknas aldrig.** DAL 2:15. Ta vår `withdrawalSettlement.ts`.
9. **main: inga valbara betalsätt.** EL 9:29.
10. **vår: +1 för Z03L räcker inte för återtag.** Ångrar kunden sista dagen hinner återtaget inte fram fyra dagar före. Ändra till +4 för L, behåll +1 för LK.

**P2**
11. **main: −4 även för inflytt** ger onödiga varningar.
12. **main: enskild firma saknar ångerfrist**, mot ägarbeslutet (inte mot lagen).
13. **main: "nätföretaget"** bör vara "systemansvarig" från 2027-01-01.

**Frågor (ingen belagd felväg)**
- Båda: 14-dagarsgolvet för byte efter EU 2026/855.
- Båda: larm före slutfakturans sexveckorsdag.

## E. Vilken ska vinna
| Område | Vinner | Varför |
|---|---|---|
| Stoppa inte anmälan | **main** | EIFS 10:1 kräver omedelbar anmälan |
| Startdatum | **ny kombination** | Vår automatiska flytt, men +4 för L och +1 för LK |
| För tidigt datum utan begäran | **vår** (hindra), med ett tydligt val | Skyddar betalningen. Hindret gäller datumet, inte anmälan |
| Tidig begäran | **slå ihop** | Main sparar den även från webb och operatör (`earlyStartRequest.ts`); vår binder den till signeringen |
| Ånger på Mina sidor, kvitto, ersättning | **vår** | Main når inte fram |
| Säljkanal, sammanfattning, knapp, betalsätt, fakturaavgift | **vår** | Main saknar dem |
| Ediel, skyddad identitet | **main** | Nyare och ägs av Ediel-sessionen |

## F. Beslut för ägaren
1. **När +4 går över tre veckor:** ska kunden få välja mellan tidigare start (med uttrycklig begäran) och ett eget senare datum? *Jag föreslår ja.*
2. **Kund utan vald tidig start som vill börja tidigare:** får personal registrera kundens uttryckliga begäran i efterhand? *Jag föreslår ja, men bara i skriftlig form från kunden* (krävs vid hemförsäljning, DAL 2:15).
3. **Enskild firma:** behålla ångerrätten trots att lagen inte kräver den? Beslutet finns; det gäller då även main:s kod.

## G. Hann inte / inte verifierat
- EU 2026/855, Elmarknadshandboken och Konsumentverket i original. GDPR-artiklarna lästes inte om.
- Brytavgift hela vägen till faktura, fakturans alla uppgifter mot F26 12:12, ursprungsmärkning, prisinformation på webben, anvisade avtal efter 2027-07-01.
- Om gallringen är påslagen i drift. Inga databaser lästa.
