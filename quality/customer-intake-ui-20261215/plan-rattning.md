# Plan för rättning – roller, gränssnitt och texter

Datum 2026-12-15. Det här dokumentet samlar allt som har granskats, mina förslag till beslut B1–B20 och en plan för hur vi rättar i små, säkra steg. **Inget i planen påbörjas förrän du har sagt ja.**

Läs gärna i den här ordningen:
1. Det här dokumentet – beslut och plan.
2. `oversyn-enkelhet.md` – vad som är fel, målbild och de 35 stegen.
3. `rollgenomgang.md` och `rollmatris.md` – roll för roll och sida för sida.
4. `textlista-personal.md` (260 texter) och `textlista-kund-och-plattform.md` (339 texter) – varje text som bör ändras, med förslag.

---

## 0. Läget just nu – och ett misstag från min sida

Jag tolkade ditt förra meddelande som att jag skulle börja rätta. Det var fel. Innan du hann säga ja gjorde jag tre ändringar, och de är redan sparade och uppladdade på grenen:

| Ändring | Vad den gör | Ändrar den vem som får göra vad? |
|---|---|---|
| `bc20a56b` Dölj knappar och döda länkar | Knappar som ändå nekas döljs. Länkar visas bara till sidor rollen får öppna. Startsidan och kvittot efter registrering får vanlig svenska. | Nej |
| `5e965121` Stänga av användare | Bolagsansvarig kan stänga av och återaktivera en kollega i det egna bolaget. Den befintliga funktionen används, med skydd för sista administratören. | Ja: förslag B15 |
| `71b6f68a` Revisionsloggen | Loggen visar "Vem" och "Kund". Namn visas bara för personer i det egna bolaget. | Nej, men den lägger till en databasändring |

Allt är testat: typkontroll, kodgranskning med verktyg, behörighetskontroll och berörda tester gick igenom. Men det är gjort utan ditt ja, och ingen oberoende granskning har gjorts.

**Ägarens besked 2026-12-15: behåll ändringarna.** De granskas oberoende tillsammans med etapp 1.

En agent hann också börja skriva om texter i kundportalen. Den är stoppad. Det den hann ändra är sparat vid sidan av och **inte** inlagt i koden.

---

## 1. Hur ett elbolag arbetar – utgångspunkt för besluten

Ett elhandelsbolag har i grunden sex sorters arbete:

| Arbete | Vem gör det i verkligheten |
|---|---|
| Ta emot och hjälpa kunder: frågor, ändrade uppgifter, ånger, skicka avtal för signering | Kundtjänst |
| Sälja och registrera nya kunder | Sälj |
| Få leveransen att fungera: byten, nätbolag, mätvärden, ärenden från nätbolaget | Drift |
| Fakturera: underlag, export, rättelser | Ekonomi och fakturering |
| Sätta priser och erbjuda avtal, med en andra person som godkänner | Prisansvarig och prisgodkännare |
| Följa upp utan att ändra | Ledning och efterlevnad |

Två principer gäller överallt:
- **Fyra ögon där det handlar om pengar och juridik.** Den som förbereder ett pris godkänner det inte själv.
- **Minsta möjliga rätt.** Varje roll får exakt det jobbet kräver, varken mer eller mindre.

---

## 2. Mina förslag till beslut B1–B20

"Förslag" betyder att du bestämmer. Där jag är osäker står det.

| Nr | Fråga | Mitt förslag | Varför |
|---|---|---|---|
| B1 | Vem publicerar och pausar avtal i säljkanaler? | **Prisgodkännaren och bolagsansvarig publicerar. Prisansvarig får pausa.** | Fyra ögon: den som förbereder publicerar inte själv. Att pausa är en säkerhetsåtgärd och får göras snabbt. |
| B2 | Fakturerarroll, och vem sköter köerna för mätvärden och fakturaunderlag? | **Ingen ny roll nu. Driften sköter köerna; ekonomi läser och exporterar.** | Köerna är driftarbete. En ny roll gör systemet större i stället för enklare. |
| B3 | Färre roller (16 → 8)? | **Inte nu.** Ge först varje roll ett tydligt svenskt namn och rätt innehåll. Slå ihop i en senare etapp. | Att slå ihop påverkar alla användare och ska göras när rollerna redan fungerar. |
| B4 | Stänga tekniska sidor för bolagens roller? | **Ja.** Tekniska sidor för meddelanden med nätbolagen öppnas bara av Gridex. | Bolagen kan ändå inte använda dem, och de visar internt språk. |
| B5 | Kunna hålla tillbaka en enskild faktura? | **Ja, men senare.** Det är en ny funktion, inte en rättning. | Behövs vid tvister, men är större än övriga steg. |
| B6 | Får personal kryssa i "Villkor accepterade" och "Fullmakt finns" åt kunden? | **Nej.** Personal kan bara registrera ett *uppladdat* signerat dokument. | Juridisk risk: kunden ska ha godkänt själv. |
| B7 | "Teckna avtal" på webben | **Döp om till "Ansök om avtal"** tills ett riktigt avtal skapas. | Kvittot får inte lova något som inte har hänt. |
| B8 | De gamla filerna i projektets entré | **Arkivera** dem i en egen mapp. | Historiken finns kvar ändå. |
| B9 | Bevisarkivet (447 MB) | **Flytta ut, men först efter samråd** med dem som äger kontrollerna. | Andra kontroller läser därifrån. |
| B10 | Teknisk integration i personaldelen | **Stäng ute.** Rollen är ett systemkonto och ska bara använda kopplingen, inte skärmarna. | I dag ser den kunders namn, e-post och telefon. |
| B11 | Vem skickar avtal för signering? | **Kundtjänst, kundtjänstchef, sälj och drift** – med en ny, smal rätt "skicka för signering". | Den rätt som krävs i dag öppnar också för egna priser och engångsavtal. Den smala rätten ger bara själva utskicket. |
| B12 | Kundtjänst: ändra uppgifter, anteckna, ta emot ånger? | **Beslutat: ja – e-post, telefon och adress (på kundens begäran), anteckningar och ånger** – med en ny, smal rätt. **Personnummer och fullmakter stannar hos drift och bolagsansvarig.** | Det är kundtjänstens kärnjobb. Den rätt som krävs i dag ger nästan hela driftens makt. |
| B13 | Vad godkänner prisgodkännaren? | **Publiceringen av avtal och pris i säljkanal** (se B1). Systemet nekar om samma person förberedde avtalet. | Ger rollen en verklig uppgift och skapar fyra ögon. |
| B14 | Drift: status på nätbolagsärenden och bortfall av balansansvar | **Beslutat: ja. Driften får också svara kunder i supportärenden.** Drift får sätta status och registrera bortfall. **Först stängs två luckor** så att rätten inte öppnar plattformens verktyg (se 3.4). | Driftens jobb och lagkrav från 2027-01-01. |
| B15 | Bolagsansvarig stänger av användare | **Ja** (redan gjort, se avsnitt 0). | En som slutar måste kunna stängas av utan att Gridex kontaktas. |
| B16 | Fliken Fakturor på kundkortet | **Ja, kräver läsrätt för fakturor eller mätvärden.** Sidan med kundkontaktuppgifter kräver läsrätt för kunder. | Sälj ska inte se fakturor. Kundtjänst har redan läsrätt och ser dem fortsatt, vilket behövs för fakturafrågor. |
| B17 | Driftchef mot handläggare | **Beslutat för fakturor: handläggare, driftchef och bolagsansvarig får alla skicka fakturor.** Förslag för resten: driftchefen godkänner radering enligt GDPR, byte av fakturaleverantör och att stänga av alla fakturautskick, och ser teamet och revisionsloggen. Handläggaren gör det dagliga. | I dag kan handläggaren allt riskabelt, och skillnaden ser ut att vara en slump. |
| B18 | Sälj och partneransvarig | **Sälj:** registrera kunder, skicka för signering, se byten och priser, inga fakturor. **Partneransvarig:** exporter och anslutningar i menyn, och får testa anslutningar. | Rollerna ska göra det namnet säger. |
| B19 | Revisionsloggen visar vem och kund | **Ja** (redan gjort, se avsnitt 0). | Efterlevnad måste kunna följa upp. |
| B20 | Plattformsägarens bolagsvy styr alla sidor | **Ja, men i en senare etapp.** | Stor ändring som berör 33 sidor; påverkar inte bolagen själva. |

---

## 3. Vad undersökningarna visade – därför är vissa rättningar större än de ser ut

Fem saker undersöktes i koden och databasen innan något bestämdes.

### 3.1 Skicka för signering (B11)
- I dag krävs två avtalsrättigheter. Databasen kontrollerar den ena ("skapa avtal") en gång till.
- Att ge dessa två till kundtjänst skulle också låta dem skapa avtal med egna priser och engångsavtal som publiceras direkt. Det är för mycket.
- **Rätt lösning:** en ny smal rätt, "skicka för signering", både i appen och i databasen. Databaskontrollen sitter i en låst funktion och måste bytas på det kontrollerade sätt projektet redan använder för låsta funktioner.
- Kvittot efter registrering kontrollerar i dag en annan rätt än själva utskicket. Det ska bli samma.

### 3.2 Kundtjänst ändrar uppgifter (B12)
- I dag krävs driftens rätt "ändra kunddata". Den öppnar för leverantörsbyten, begäran till nätbolag, export, fullmakter och mer – nästan 70 ställen.
- **Rätt lösning:** en ny smal rätt för kontaktuppgifter. Anteckningar kan använda kundtjänstens befintliga ärenderätt. Ånger ändras på ett ställe i databasen.
- **Viktigt:** när kundtjänst sparar kontaktuppgifter får de inte samtidigt kunna ändra kundens status, till exempel till "uppsagd". Det spärras i samma steg.
- Personnummer och fullmakter ändras inte.

### 3.3 Priser och avtal (B1, B13)
- I dag kan **ingen roll i ett bolag** publicera eller pausa: koden släpper bara in två rolltyper, och ingen av dem har rätten.
- Appen och databasen kräver olika rättigheter för publicering. Det ska bli samma.
- **Säkerhetsfynd som ska rättas oavsett beslut:** kontrollen hämtar rättigheterna från det bolag användaren har valt, men handlingen gäller det bolag som står i formuläret. En person i två bolag skulle kunna använda rättigheter från bolag A i bolag B. Rättningen gör att kontrollen alltid gäller samma bolag som handlingen.
- Sidan för marknadsdatapolicy nekas troligen av databasen för prisrollerna. Den ska få en egen, smal väg i stället för att bolagets allmänna skrivregel vidgas.

### 3.4 Driften (B2, B14, B17)
- Rätten "förbereda meddelanden" behövs för bortfall av balansansvar och för kön med saknade mätvärden. Ingen bolagsroll har den.
- Samma rätt öppnar i dag två saker som bara Gridex ska göra:
  - godkännande av certifikat;
  - några inläsningsgränssnitt.
  Dessa två stängs **först**. Sedan ges rätten till drift.
- Driften får också läsa avtal (fliken Avtal på kundkortet) och sätta status på ärenden.
- Bolagsansvarig och admin måste få samma nya rättigheter. Annars kan de inte längre tilldela driftrollerna.

### 3.5 Användare och revisionslogg (B15, B19)
- Avstängning fanns redan och var säker; bara knappen saknades. Den är nu tillagd.
- Revisionsloggen fick "Vem" och "Kund" utan att data från andra bolag kan visas.

---

## 4. Planen – små steg, ett i taget

Varje steg blir en egen liten ändring. Varje steg testas automatiskt och granskas av två oberoende granskare innan nästa börjar. Inget steg ändrar mer än det beskriver.

### Etapp 1 – Det som säger fel (ingen ändrad behörighet)
1. Dölj knappar och formulär som ändå nekas. Rätta de döda länkarna. *(Gjort i `bc20a56b`, väntar på granskning.)*
2. Fliken Fakturor och sidan med kundkontaktuppgifter följer rollens läsrätt (B16). Teknisk integration stängs ute (B10). Tekniska sidor stängs för bolagens roller (B4).
3. Rätta säkerhetsfyndet i 3.3, så att kontrollen gäller samma bolag som handlingen.

### Etapp 2 – Texter
4. Personalens texter enligt `textlista-personal.md`. Börja med menyn och sidtitlarna, sedan knappar, sist hjälptexter.
5. Kundportalens texter enligt del 1 i `textlista-kund-och-plattform.md`. Kunden ser dem, så de går före plattformens texter.
6. "Teckna avtal" blir "Ansök om avtal" (B7).
7. Plattformens texter (del 2), lägst prioritet.

### Etapp 3 – Rollerna får göra sitt jobb (ändrar vem som får göra vad)
Varje punkt ger en ny rättighet i databasen och i appen, ett test som visar att rollerna i databasen och appen stämmer överens, och ett test som visar att ett annat bolag nekas.

8. Skicka för signering med en ny smal rätt (B11).
9. Kundtjänst: kontaktuppgifter, anteckningar och ånger (B12).
10. Publicera och pausa med fyra ögon (B1, B13), inklusive marknadsdatapolicyn.
11. Drift: först stängs de två luckorna i 3.4, sedan ges rätten att förbereda meddelanden, fakturaunderlag, ärendestatus och att läsa avtal (B2, B14).
12. Driftchef mot handläggare (B17), och sälj och partneransvarig (B18).

### Etapp 4 – Senare
13. Stänga av användare (B15) och revisionsloggen (B19). *(Gjort, väntar på granskning.)*
14. Bolagsvyn styr alla sidor (B20).
15. Hålla tillbaka en enskild faktura (B5).
16. Färre roller (B3), städning av entrén (B8) och bevisarkivet (B9).

### Hur varje steg kontrolleras
- Automatiska tester för det som ändras, plus de befintliga testerna för samma sidor.
- För rättigheter: test i en riktig databas i minnet som kör migreringarna och jämför med appens roller. Testet kontrollerar också att ett annat bolag nekas.
- Typkontroll, kodgranskning med verktyg och behörighetskontroll.
- Två oberoende granskare innan något läggs in i huvudgrenen.
- Ingen gammal databasändring skrivs om. Bara nya läggs till.

---

## 5. Det jag behöver från dig

1. **Avsnitt 0:** behålla eller backa de tre ändringarna?
2. **Beslut B1–B20:** ja till mina förslag, eller vilka du vill ändra?
3. **Ordningen:** börja med etapp 1 och 2 (inga ändrade behörigheter) och ta etapp 3 punkt för punkt efter ditt ja?
4. **Besvarat 2026-12-15:** kundtjänst ändrar adress på begäran; driften svarar i supportärenden; handläggare, driftchef och bolagsansvarig skickar fakturor. De tre ändringarna i avsnitt 0 behålls.
5. Strukturen, arkitekturen och samordningen med andra arbeten beskrivs i `arkitektur-och-samordning.md`.

---

## 6. Bilaga – var i koden (för den som rättar)

- Signering: `app/admin/customers/[id]/contracts/[contractId]/signature/policy.ts:4-6`, `app/admin/customers/actions.part-3.ts:9-11,210`, `components/admin/customers/contracts/actions.ts:358-359`. Databas: `20261124041100…:70` och den låsta funktionen från `20260818165847…:60`.
- Kundtjänst: `app/admin/customers/[id]/page.part-4.tsx:719`, `profile-actions.part-1.ts:128`, `CustomerContactsAddressesCard.tsx:34`, `[id]/actions.part-1.ts:948`, `actions.part-4.ts:395,448`. Databas: `gridex_case_confirmation.withdrawal_impact_actor_v1` (`20261124095453…:11-19`). Kontaktfunktionen `gridex_customer_contact_change_v1` är låst (`20261004084204…:192-195`).
- Priser: `lib/contracts/permissions.ts:4-7,21-30`, `app/admin/contracts/actions.ts:690-760`, `app/admin/pricing/market-sources/actions.ts:22-86`. Databas: publicering `20260731152000…:1137-1138` (låst), paus `20260727160000…:1209`, skrivregel `20260814162500…:56-82`.
- Drift: rätten att förbereda meddelanden används bl.a. i `app/admin/ediel/brp-bortfall/actions.ts:22`, `app/admin/outbound/missing-meter-values/page.tsx:40`, `lib/ediel/core/kernel.ts:121,356`. Luckor: `app/admin/ediel/certificate-trust/page.tsx:10`, `actions.ts:12`, `lib/admin/navigation.ts:98`, databas `20261208810000…:66-72`; `lib/ediel/production/requestedChangeHttp.ts:44`.
- Roller: `lib/admin/accessModel.ts` (rollprofiler) och den senaste databasdefinitionen av rollprofilerna i `20261208700100…`. Tilldelningstaket finns i `20261202190000…:1-8`.
- Fakturafliken: `app/admin/customers/[id]/page.part-1.tsx:415-447`, `page.part-4.tsx:144,203-214`, `lib/cis/db-data.ts:185`.
- Teknisk integration: `lib/admin/guards.ts:182-184`, `app/admin/operations/integrity/page.tsx:538-555,637`.
