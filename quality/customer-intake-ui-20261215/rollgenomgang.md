# Rollgenomgång: vad varje roll ser och kan göra, sida för sida

Datum: 2026-12-15. Ingen ändring i systemet; bara läsning och nedskrivning.

Hör ihop med:

- `oversyn-enkelhet.md` – helheten, målbilden och vägen dit.
- `rollmatris.md` – tabell över vilka sidor varje roll kan öppna och om de finns i menyn.
- `role-review.md` – det som rättades tidigare i dag och kända öppna fynd.

Så gjordes genomgången: först togs en tabell fram ur koden över vilka sidor varje roll kan öppna. Sedan gick fyra granskare igenom varje roll, sida för sida: är sidan meningsfull för rollen, fungerar knapparna, visas knappar som nekas, finns länkar som leder fel, och vilka ord möter rollen. De viktigaste fynden kontrollerades sedan i koden. Ingen har loggat in och klickat. Genomgången utgår från rollernas behörigheter så som de står i koden; om en roll har fått andra behörigheter i databasen gäller databasen.

Ordförklaring i texten: **"nekas"** betyder att knappen syns men att systemet säger nej när man trycker. **"Död länk"** betyder att länken leder till en sida rollen inte får öppna, och att man då tyst skickas tillbaka till startsidan.

---

## 1. Det viktigaste, tvärs över alla roller

### 1.1 Vardagsuppgifter som ingen vanlig roll kan göra

Det här är det allvarligaste fyndet. Knapparna är oftast korrekt dolda, så ingen ser ett fel – men jobbet går inte att göra utan att plattformsägaren eller en bolagsadmin går in.

| Uppgift | Vem borde kunna | Vem kan i dag |
|---|---|---|
| Skicka ett avtal till kunden för signering | Kundtjänst, sälj, drift | Bara bolagsansvarig och admin (och plattformen). Övriga får ett kvitto med en teknisk kod och en hänvisning till en sida de inte får öppna |
| Ändra kundens e-post, adress eller namn | Kundtjänst | Ingen kundtjänstroll. Bara drift och admin |
| Skriva en anteckning på kunden, ta emot en ånger | Kundtjänst | Ingen kundtjänstroll |
| Publicera eller pausa ett avtal i en säljkanal | Prisansvarig | Ingen roll i bolaget |
| Godkänna priser | Prisgodkännare | Ingen – det finns ingen godkännandefunktion, och prisgodkännaren får inte röra avtal alls |
| Sätta status på ett ärende från nätbolaget | Drift | Ingen driftroll (formuläret visas, men nekas) |
| Registrera bortfall av balansansvar (lagkrav från 2027-01-01) | Drift | Ingen roll i bolaget |
| Rätta saknade mätvärden och fakturaunderlag | Drift, fakturerare | Ingen roll i bolaget |
| Stänga av en användare som slutat | Bolagsansvarig | Ingen roll i bolaget – bara plattformen |
| Spara marknadsdatapolicyn | Prisansvarig | Formuläret visas och godtas av sidan, men databasen säger troligen nej för prisrollerna |

### 1.2 Knappar och formulär som visas men nekas

- **Webbansökan, "Skapa kund från ansökan"**: visas för kundtjänstchef och sälj på ansökans egen sida, nekas (kräver bolagsadmin). Listsidan gör rätt; de två sidorna beter sig olika.
- **Slå ihop dubbletter**: visas för kundtjänstchef och sälj, nekas.
- **"Ny kund"**: visas för kundtjänst, partneransvarig och efterlevnad. Leder till en sida som säger att "en behörig handläggare" måste göra det.
- **Ladda upp signerat avtal** vid registrering: erbjuds alla, nekas för den som inte får skapa avtal.
- **Fakturaimport och granskning av inskannade dokument**: formulären visas för ledning, ekonomi och efterlevnad. Skickar man in hamnar man på en felsida.
- **Avtalsoriginal**: tre formulär visas, alla nekas för alla roller i bolaget. Felen visas som engelska koder.
- **Status på nätbolagsärenden**: visas för drift, nekas.
- **Test och omsändning av anslutningar** (webhookar): nekas för partneransvarig, med texten "en behörig anslutningsansvarig behöver utföra tester" – fast det är just den rollen.

### 1.3 Döda länkar

- **Arbetskön**: uppgiften om blockerat leverantörsbyte har knappen "Öppna kundkort", men den leder till en plattformssida.
- **Registrera kund**: "Fler alternativ → Avtalsmallar" går till avtalssidan, som de flesta roller inte får öppna.
- **Driftöversikten och sidan "Operations"**: korten och köknapparna saknar rollkrav och leder tyst tillbaka till startsidan för roller som inte får öppna målet (bland annat partnerplattform och teknisk integration).
- **Kundsynk** (sida utan ingång i menyn): "Nytt kundintag", "Till operations" och "Avtal/kampanjer".
- **Listorna från elmarknaden och rättelse av anläggningsdata** (nås bara via adress): flera länkar.
- **Länkar till plattformssidor** skickar bolagsroller först till Bolagsinställningar, och den som inte får öppna den sidan skickas vidare till startsidan – två hopp utan förklaring.

### 1.4 Roller som ser mer än de borde

Inget av detta gäller andra bolags uppgifter; det handlar om att en roll ser mer inom det egna bolaget än rollen är tänkt för.

- **Sälj ser fakturor och mätvärden** på kundkortet (fliken Fakturor och översikten), trots att rollen saknar läsrätt för båda. Fliken visas för alla roller i bolaget, och uppgifterna hämtas utan att rollens läsrätt kontrolleras.
- **Teknisk integration** (ett systemkonto) kommer in i personaldelen och kan öppna 8 sidor, bland annat bolagets nyckeltal och en sida med **kundernas namn, e-post och telefon**. Partnerexporterna döljer medvetet samma uppgifter för samma roll.
- **Prisgodkännare** kan troligen se kunders e-post på sidan Kundsynk, utan kundläsrätt (beror på databasreglerna).
- **Handläggare drift** kan godkänna och skicka fakturor, byta fakturaleverantör, stänga av alla fakturautskick och verkställa GDPR-radering. Det kan vara avsiktligt, men det är ett beslut värt att ta medvetet.

### 1.5 Revisionsloggen svarar inte på "vem gjorde vad"

Bolagets revisionslogg visar tid, händelse och "berörd uppgift" – men inte **vem** som gjorde ändringen och inte **vilken kund** det gäller. Bara nio händelsetyper har namn; byten, utskick och mätvärden visas som "Händelse registrerad". Filtret har tre val. För efterlevnad, bolagsansvarig och driftchef (för vilken loggen är det enda extra menyvalet) är sidan nästan oanvändbar.

### 1.6 Plattformsägarens "bolagsvy" visar inte ett bolag

När plattformsägaren byter till bolagsvy och väljer ett bolag följer bara kundregistret valet. 33 sidor (arbetskö, händelser, supportärenden, meddelanden, utskick, datakvalitet, byten, revisionslogg) visar fortfarande alla bolag. Översikten visar alltid hela plattformen. Avtal kräver ett eget bolagsval. Bara bolag där plattformsägaren själv är medlem går att välja. Bolagsvyn är alltså inte en förhandsvisning av vad bolaget ser.

### 1.7 Läsroller möts av arbetsspråk

Ledning, ekonomi och efterlevnad landar på "Dagens åtgärder" och ser "Det som behöver din åtgärd", "Öppna kunden och rätta fältet" och en tom ruta "Snabbåtgärder". Rollen "Admin" erbjuds "Hantera bolagsprofil", men sidan är skrivskyddad för den.

---

## 2. Roll för roll

Antal sidor gäller sidor i personaldelen enligt `rollmatris.md`.

### Bolagsansvarig — 83 sidor, 28 i menyn

**Så upplevs det:** rollen kan nästan allt bolaget kan göra, och nästan alla knappar fungerar. Problemen är mängden sidor och språket, inte spärrar.

**Fungerar:** kunder och kundkort, registrering med signering, byten, utskick, fakturor, inställningar, inbjudan av användare, GDPR, energidelning.

**Fel för rollen:**
- Kan inte stänga av en användare som slutat.
- Revisionsloggen visar inte vem eller vilken kund.
- Når 17 tekniska sidor om meddelanden med nätbolagen via adress; sidan för avtalsoriginal visar formulär som alltid nekas.
- Fakturaimport och dokumentgranskning fungerar, men är skrivna för utvecklare (exempelrader med tekniska id, rå data, "Kör Batch 4C-migrationen först").
- Kan inte publicera eller pausa avtal i säljkanaler.

### Admin — 83 sidor, 28 i menyn

**Så upplevs det:** som bolagsansvarig, men bolagsinställningarna är skrivskyddade och rollen kan inte bjuda in användare.

**Fel för rollen:** startsidan säger "Hantera bolagsprofil" och kortet "Här hanterar du … användare", men sidan säger "Du har läsbehörighet". Namnet "Admin" får en att vänta sig mer än rollen får. Övrigt som för bolagsansvarig.

### Driftchef — 65 sidor, 23 i menyn

**Så upplevs det:** arbetskö, leverantörsbyten, utskick, uppgiftsbegäran och anläggningsuppgifter fungerar. Rollen kan också godkänna och skicka fakturor, byta fakturaleverantör, verkställa GDPR-radering och registrera kunder.

**Fel för rollen:**
- Registrerade kunder får ingen signeringslänk; kvittot säger "behörighet contracts.write saknas" och hänvisar till en sida rollen inte får öppna. På kundkortet saknas "Skicka ny länk".
- Kundkortet saknar fliken Avtal: driften ser inte startdatum eller villkor, trots att det är driften som startar bytet. "Registrera kontakt" och supportärenden saknas.
- Status på nätbolagsärenden: formuläret visas, nekas.
- Mätvärden är skrivskyddade trots att rollen har rätt att ändra mätvärden; knappen kräver en behörighet ingen roll har.
- Registrering av bortfall av balansansvar går inte.
- Döda länkar: arbetskön ("Öppna kundkort"), registrering ("Avtalsmallar"), kundsynk och listorna från elmarknaden.
- Revisionsloggen – rollens enda extra menyval jämfört med handläggaren – säger nästan ingenting om driften.
- Kortet "Bolagsinställningar" på startsidan lovar användarhantering som rollen inte har.

### Handläggare drift — 64 sidor, 22 i menyn

**Så upplevs det:** som driftchefen, med samma fel. Skillnaden är liten: handläggaren saknar revisionsloggen, kan inte skicka om kundmejl, kan inte förbereda vissa förfrågningar till nätbolaget (knappen försvinner utan förklaring), ser inte importhistorik och kan inte skicka från listorna från elmarknaden.

**Är skillnaden mot driftchefen meningsfull?** Nej. Driftchefen har inga ledarverktyg: kan inte se teamet, fördelar inte uppgifter, äger inget godkännande. Samtidigt kan handläggaren allt som är riskabelt (fakturor, fakturaleverantör, GDPR-radering, byten). Skillnaden ser ut att ha uppstått av en slump.

### Kundtjänstchef — 79 sidor, 26 i menyn

**Så upplevs det:** hitta och läsa kunden fungerar, supportärenden fungerar fullt ut, kundmejl kan skickas om, fullmaktsfrågor kan besvaras, GDPR-begränsning och revisionslogg finns. Rollen kan registrera nya kunder.

**Fel för rollen:**
- Kan inte ändra kundens uppgifter, skriva anteckningar, ta emot ånger, ladda upp fullmakt eller lägga till avtal på kundkortet. Chefen kan registrera en kund men sedan inte rätta ett felstavat namn.
- "Skicka för signering" vid registrering stannar; kvittot innehåller en teknisk kod och hänvisar till en sida där det står "Signering hanteras av behörig handläggare".
- Webbansökan och dubbletter: knappar visas men nekas.
- "Inställningar" och "Kundinloggning" i menyn är skrivskyddade och hör inte till rollens jobb.

### Kundtjänst — 72 sidor, 21 i menyn

**Så upplevs det:** en läs- och ärenderoll. Supportärenden fungerar fullt ut; resten är läsning.

**Fel för rollen:**
- Kan inte göra kundens vanligaste ändringar (e-post, adress, ånger) – och inte heller kundtjänstchefen kan. Kundtjänst kan bara skapa ett ärende som en driftroll eller admin måste utföra.
- Kan inte skicka om kundmejl.
- "Ny kund" visas men leder till ett nej.
- Rollens "dokumenthantering" används bara på en dold sida med tekniskt namn ("AI/OCR-granskning") under fakturering.

### Sälj — 55 sidor, 19 i menyn

**Så upplevs det:** menyn domineras av drift (arbetskö, lagkrav, händelser, anläggningsuppgifter, meddelanden, utskick, datakvalitet). Det säljnära är att registrera kund (utan signering), ta supportärenden, skicka om kundmejl och läsa avtal.

**Fel för rollen:**
- Kan inte skicka avtal, inte se priser och inte följa leverantörsbyten. Kan inte lägga ett nytt avtal på en befintlig kund.
- Ser fakturor och mätvärden på kundkortet utan läsrätt för dem (se 1.4).
- Webbansökan och dubbletter: knappar visas men nekas.
- Når 14 tekniska sidor via adress.

**Meningsfull som byggd?** Nej. Rollen är i praktiken kundtjänstchefen utan läsrätt för drift och fakturering – en "registrera kund och ta ärenden"-roll, inte en säljroll.

### Partneransvarig — 59 sidor, 20 i menyn

**Så upplevs det:** inget av de 20 menyvalen är en partnersida. Menyn är kunder, byten, mätvärden, fakturaunderlag och drift i läsläge.

**Fel för rollen:**
- Partnerexporter – rollens egentliga arbete – finns bara i plattformens meny. Enda ingången är en länk på en annan sida utan menyval. Väl där fungerar uppdatering av exportstatus.
- Test och omsändning av anslutningar nekas, med en text som säger att någon annan ska göra det.
- Rollens rätt att ändra integrationer ger ingen fungerande knapp.
- Kundkortets grupp heter "Avtal & anläggningar" men innehåller bara anläggningar (rollen får inte läsa avtal).
- "Ny kund" leder till ett nej; "Avtalsmallar" är en död länk.

**Meningsfull som byggd?** Nej. De två behörigheter som skiljer rollen från en läsroll ger en enda fungerande knapp, på en sida utan menyval.

### Prisansvarig — 23 sidor, 10 i menyn

**Så upplevs det:** fem av tio menyval handlar om kunder. Gruppen "Avtal & pris" lovar "avtalsmallar, priser och publicering". Avtalssidan säger "du kan styra tillåtna försäljningskanaler och publiceringsperiod", men det finns ingen knapp och inget fält för det. Inget pris visas för avtalen.

**Fel för rollen:**
- Kan inte skapa, ändra, publicera eller pausa något avtal (säkert).
- Marknadsdatapolicyn: formuläret visas, men sparandet stoppas troligen av databasen och användaren hamnar på en felsida. "Testa anslutning" gör då ingenting och säger ingenting.
- Det enda pris rollen kan röra är "Skapa avtal" på ett kundkort – men rollen kan inte skicka avtalet för signering.
- Rollen beskrivs på två olika sätt i systemet, och ingen av beskrivningarna stämmer med vad rollen kan.
- Prismotor, kampanjer och prisversioner finns bara för plattformen; försöker man öppna dem skickas man två steg tillbaka utan förklaring.

### Prisgodkännare — 14 sidor, 6 i menyn

**Så upplevs det:** ingen kö "att godkänna", ingen knapp "Godkänn" eller "Publicera". Rollen kan bara läsa.

**Fel för rollen:**
- Rollen finns inte med bland de roller som får hantera avtal, så den kan aldrig publicera – inte ens med extra behörigheter.
- Något godkännande i två steg finns inte.
- Formuläret för marknadsdatapolicyn visas (godkännaren skulle kunna ändra policyn direkt), men sparandet stoppas troligen i databasen.
- Kan troligen se kunders e-post på sidan Kundsynk utan kundläsrätt.
- Beskrivningen "Kan granska och godkänna pricing" har ingen motsvarande funktion.

### Efterlevnad — 74 sidor, 24 i menyn

**Så upplevs det:** rollen ska "läsa hela kontrollspåret". I praktiken är menyn handläggarsidor i läsläge, med arbetsspråk.

**Fel för rollen:**
- Revisionsloggen – rollens kärna – visar inte vem eller vilken kund.
- GDPR-ärendena syns inte alls, inte ens för att läsa.
- "Ny kund", "Skapa kund" och "Ny import" visas och leder till ett nej.
- Underlagssidorna för juridiska original finns inte i menyn; den som öppnas visar formulär som nekas.
- Fakturaimport och dokumentgranskning visar formulär som ger felsida.

### Ekonomi (läsa) — 47 sidor, 19 i menyn

**Så upplevs det:** fakturor, fakturainställningar och fakturaintegrationer fungerar bra som läsvy; knapparna för att godkänna och exportera är korrekt dolda. Men av 19 menyval är bara cirka 7 ekonomi.

**Fel för rollen:**
- Resten av menyn är arbetskö, lagkrav, anläggningsuppgifter, uppgiftsbegäran, meddelanden, utskick och datakvalitet, med texter som uppmanar till åtgärder.
- Fakturaimport och dokumentgranskning visar formulär som nekas.
- Länken till helkreditgranskning kan aldrig visas (kräver en behörighet ingen roll har).
- Analysen saknar fakturerat belopp och intäkt.
- Kortet "Bolagsinställningar" på startsidan har ingen knapp.

### Ledning (läsa) — 71 sidor, 23 i menyn

**Så upplevs det:** ledningen landar på "Dagens åtgärder" och har mest handläggarköer i menyn. Det ledningen behöver – ekonomiska nyckeltal – saknas.

**Fel för rollen:**
- Fakturaimport och dokumentgranskning visar formulär som ger felsida.
- Kundsynk-sidan har en död länk.
- Driftöversikten har en tom ruta "Snabbåtgärder".
- "Hantera bolagsprofil" leder till en läsvy.

### Partnerplattform (white-label) — 27 sidor, 11 i menyn

**Så upplevs det:** menyn blandar två saker. Fyra val gäller "min plattform" med flera bolag (portföljöversikt, mina bolag, go-live, aktörstester). Sju gäller ett enda bolag – det som kontot råkar vara medlem i. Rubriken visar det bolagets namn och "Bolagsyta". Partnern kan följa sina bolag men inte göra något med dem.

**Fel för rollen:**
- Två menyval heter "Portföljöversikt".
- "Go-live" öppnar en sida som heter "Produktionsstatus".
- Inställningar och utskick gäller ett annat bolag än de i "Mina bolag".
- Inloggningen kräver troligen ett vanligt bolagsmedlemskap; utan det skickas kontot tillbaka till inloggningen utan förklaring. Medlemskap i partnerplattformen kan inte skapas i systemet.
- Driftsidor via startsidan ger döda köknappar; fem tekniska sidor går att öppna via adress.

### Teknisk integration — 8 sidor, 3 i menyn

**Så upplevs det:** ett systemkonto som enligt sin beskrivning inte ska använda personaldelen, men släpps in ändå. Menyn har Översikt, Utskick och Datakvalitet. Den enda relevanta sidan, Partnerexporter, finns inte i menyn.

**Fel för rollen:**
- Ser hela bolagets nyckeltal på startsidan.
- Når en sida med kundernas namn, e-post och telefon (se 1.4).
- Driftöversikten och "Operations": åtta respektive sex döda länkar.
- Sidan för villkorsändring öppnas utan någon kontroll när bolag inte anges.
- Varje kort på partnerexporterna har rubriken "Kunduppgifter kräver kundläsbehörighet".

### Plattformsägare — 193 sidor

**Plattformsläge (80 menyval):** se `oversyn-enkelhet.md` 2.1 och 2.5.

**Bolagsläge (31 menyval):**
- Bolagsvalet följs bara av kundregistret (se 1.6). 33 sidor visar alla bolag, 25 följer valet, avtal kräver ett eget val.
- Bara bolag där plattformsägaren själv är medlem går att välja; utan medlemskap står det "Välj bolag" men ingen väljare visas.
- Bannern om att anslutningen till elmarknaden inte är aktiverad visas aldrig, och alla skrivknappar finns kvar – vyn visar inte vad bolaget ser.
- Vybytet behåller sidan man står på, även om den inte finns i den nya menyn.
- Supportärenden, GDPR, lagkrav, meddelanden och inställningar finns bara i bolagsmenyn; plattformsägaren måste byta vy för att hitta dem. Ett plattformsverktyg (certifikat och spärrlistekällor) finns bara i bolagsmenyn.
- Villkorsändring i plattformsmenyn är en återvändsgränd: ingen länk skickar med vilket bolag det gäller.
- Sidfoten säger "Platform Control Center" även i bolagsläge.

---

## 3. Nya beslut som behövs

Utöver B1–B10 i `oversyn-enkelhet.md`:

| Nr | Fråga | Varför |
|---|---|---|
| B11 | Vilka roller ska kunna skicka avtal för signering? | I dag bara bolagsansvarig och admin; kundtjänst, sälj och drift fastnar efter registreringen |
| B12 | Ska kundtjänst kunna ändra kunduppgifter, skriva anteckningar och ta emot ånger? | Kärnuppgifter för kundtjänst som ingen kundtjänstroll kan utföra |
| B13 | Vad ska prisgodkännaren godkänna, och hur? | Det finns ingen godkännandefunktion, och rollen får inte röra avtal |
| B14 | Ska driften kunna sätta status på nätbolagsärenden och registrera bortfall av balansansvar? | Formuläret visas men nekas; lagkrav från 2027-01-01 |
| B15 | Ska bolagsansvarig kunna stänga av användare? | I dag bara plattformen |
| B16 | Ska fliken Fakturor på kundkortet kräva läsrätt för fakturor och mätvärden? | Sälj ser i dag uppgifter rollen saknar rätt till |
| B17 | Vad ska skilja driftchef från handläggare? | I dag fyra till sex småsaker; handläggaren kan allt riskabelt |
| B18 | Ska Sälj och Partneransvarig byggas om, eller tas bort? | Som de är byggda gör de inte det namnet säger |
| B19 | Ska revisionsloggen visa vem och vilken kund? | Utan det kan efterlevnad inte följa upp |
| B20 | Ska bolagsvyn för plattformsägaren styra alla sidor? | I dag följer bara kundregistret valet |

---

## 4. Var det passar in i vägen framåt

Stegen i `oversyn-enkelhet.md` avsnitt 5 gäller fortfarande. Det här tillkommer:

- **Etapp 1 (namn och texter):** kvittot efter registrering utan rätt att skicka länk ska säga vad som händer och vem som gör det, utan tekniska koder. Texterna "Hantera bolagsprofil", "du kan styra kanaler och publiceringsperiod" och "Snabbåtgärder" ska bara visas när de stämmer.
- **Etapp 2 (det som säger fel):** dölj knappar och formulär som nekas (webbansökan, dubbletter, "Ny kund", dokumentgranskning, fakturaimport, avtalsoriginal, ärendestatus, uppladdat signerat avtal). Rätta de döda länkarna i 1.3. Inget av detta ändrar vem som får göra vad.
- **Etapp 3 (en översikt):** läsroller får en egen startsida utan arbetsspråk.
- **Etapp 5 (samla):** plattformsägarens bolagsvy styr alla sidor (B20).
- **Etapp 7 (roller):** besluten B11–B18 tas tillsammans med B1–B3, så att rollerna kan göra sitt jobb.
- **Skilt från etapperna, kräver beslut (B16):** fliken Fakturor och sidan med kundkontaktuppgifter följer rollens läsrätt; teknisk integration stängs ute från personaldelen (B10).

---

## 5. Bilaga: var i koden

"S" = kontrollerat i koden. "T" = troligt. Radnummer gäller commit c4cc98b1 på grenen `claude/happy-albattani-uq13mu`.

**Signeringslänk**
- Kvittotext med kod `lib/customer-contracts/autoSendSigningLink.ts:19-20,152`; anrop `app/admin/customers/actions.part-3.ts:210` (S).
- Kräver två avtalsbehörigheter `app/admin/customers/[id]/contracts/[contractId]/signature/policy.ts:4-6` (S); `contracts.create` bara för plattform, prisansvarig och avtalsansvarig i databasen `supabase/migrations/20260726090000_contract_create_delete_runtime_alignment.sql:87-104` (S).
- "Skicka ny länk" saknas för drift `app/admin/customers/[id]/layout.tsx:44-48` (S).

**Kundkortets ändringar** kräver `masterdata.write`: `app/admin/customers/[id]/page.part-4.tsx:719,776,1344,1377`, `app/admin/customers/actions.part-1.ts:948`, `actions.part-4.ts:448`, `app/admin/customers/[id]/identity-actions.ts:45`, `app/admin/customers/actions.part-2.ts:40`; text "Kräver behörighet att ändra kunddata" `components/admin/customers/CustomerBusinessActionsCard.tsx:208-209` (S).

**Knappar som nekas**
- Webbansökan `app/admin/website-applications/[id]/page.tsx:459-460,488` mot `actions.ts:199-201,1175` (S).
- Dubbletter `app/admin/customers/duplicates/page.tsx:27` mot `actions.ts:56` (S).
- "Ny kund" `app/admin/customers/page.part-2.tsx:75,289`; nej-text `app/admin/customers/intake/page.tsx:60,188` (S).
- Fakturaimport `app/admin/billing/import/page.tsx:10,46,50-56` mot `actions.ts:31`; dokumentgranskning `app/admin/billing/ai-parser/page.tsx:61-103` mot `actions.ts:14,38` (S).
- Avtalsoriginal `app/admin/ediel/contract-originals/page.tsx:10-14`, `lib/ediel/production/contractOriginalSourceIntake.ts:24` (S).
- Ärendestatus `app/admin/ediel/operational-cases/page.tsx:147,189` mot `actions.ts:14-15` (S).
- Anslutningstester `app/admin/webhooks/actions.ts:21`, text i `app/admin/webhooks/deliveries/page.tsx:75-80` (S).

**Döda länkar**
- Arbetskön `lib/customer-operations/automation.part-3.ts:216`, `app/admin/work-queue/page.tsx:394,857-859` (S).
- Avtalsmallar `app/admin/customers/intake/page.tsx:145` (S).
- Driftöversikten `app/admin/controltower/page.tsx:145-153,158,168`; Operations `app/admin/operations/page.tsx:361,610-670,973` (S).
- Kundsynk `app/admin/operations/sync/page.tsx:133-146` (S).
- Elmarknadslistor `app/admin/ediel/ai-list/page.tsx:382,419,441`; rättelse `app/admin/ediel/prodat-recovery/page.tsx:17` (S).
- Två hopp: `lib/admin/guards.ts:224-226` (S).

**Ser för mycket**
- Fakturafliken för alla bolagsroller `app/admin/customers/[id]/page.part-1.tsx:415-424`, data utan läsrättskontroll `page.part-4.tsx:144,203-214`, `lib/cis/db-data.ts:185-196` (S).
- Teknisk integration in i personaldelen `lib/admin/guards.ts:182-184`, `lib/admin/accessModel.ts:590-593`; kundkontaktuppgifter `app/admin/operations/integrity/page.tsx:538-555,637`; partnerexporter döljer dem `app/admin/partner-exports/page.tsx:64,142` (S).
- Villkorsändring utan kontroll `app/admin/contracts/villkorsandring/page.tsx:12-13` (S).
- Kundsynk läser e-post `app/admin/operations/sync/page.tsx:36-40` (T att den visas för prisgodkännare).

**Prisroller**
- Avtalsåtgärder `app/admin/contracts/actions.ts:157-160,709-713,821-822`; roller som får hantera avtal `lib/contracts/permissions.ts:4-7` (S).
- Löftestext `app/admin/contracts/page.tsx:324-327`; inget pris `:351-357` (S).
- Marknadsdatapolicy `app/admin/pricing/market-sources/actions.ts:22,52,72-86`; bolagsroll `lib/tenant/companyUserRoles.ts:66-75`; databasregel i migreringen `20260814162500_*` (T).

**Revisionsloggen** `app/admin/audit/page.tsx:64-65,117,156-176`; namn på händelser `supabase/migrations/20261123220900_project_audit_business_read.sql:7-37` (S).

**Användare** bara två åtgärder i `app/admin/company-settings/actions.ts:88,245` (S).

**Bolagsvyn** `lib/tenant/adminWorkspaceScope.ts:14-23` (används bara i `app/admin/customers/page.part-2.tsx:62`), `lib/tenant/adminScope.ts:56-60`, `app/admin/page.tsx:235-241,339`, `app/admin/contracts/page.tsx:958-971`, `app/admin/layout.tsx:38,83,101`, `app/admin/navigation-mode/actions.ts:26-38` (S).

**Partnerplattform** `lib/admin/navigation.ts:50,126`, `app/admin/whitelabel/go-live/page.tsx:17`, `lib/admin/guards.ts:211-215` (T för inloggningen).

**Driftchef och handläggare** behörigheter `lib/admin/accessModel.ts:367-432`; mätvärden `app/admin/metering/page.tsx:43-70`; bortfall av balansansvar `app/admin/ediel/brp-bortfall/page.tsx:29,55`; fakturaleverantör `components/admin/billing/BillingIntegrationBusinessView.tsx:36-48` (S).

**Rättelse i rollmatrisen:** `/admin/company-actor-status` räknades först som öppen för bolagsroller, men sidan skickar alla utom plattformsägaren vidare (`app/admin/company-actor-status/page.tsx:19-21`). Matrisen är uppdaterad.
