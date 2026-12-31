# Dom för paket V: handläggare, listor och texter

Utgångspunkt: main afa164973. Fallen ur historiken står i ett eget avsnitt.

## Gemensamt mönster för listor

`lib/db/completeRead.ts`. En hel lista läses sida för sida, många id läses i delar om 100 och sökningen görs i databasen innan listan begränsas. Nås en gräns blir det ett fel, aldrig en kortare lista.

| Id | Dom | Vad som ändrats | Bevis |
|---|---|---|---|
| SIM-22, OPS-011 | RÄTTAD | Arbetskön läser alla kunder och uppgifter och har sidor. Bolagets egna uppgifter utan kund visas med länk till uppgiften och fäller inte kön | work-queue-read-state, work-queue-operation-scope |
| SIM-23 | RÄTTAD | Användarlistan visar rätt roll även efter 1 000 rader | complete-lists |
| OPS-160 | RÄTTAD | Varje sorts lucka i perioder läses för sig | complete-lists |
| OPS-126 | RÄTTAD | Lagkrav läser alla uppgifter, en sort i taget | ediel-r443-notice-registration |
| OPS-002, 009, 076 | RÄTTAD | Kundlistan söker i databasen, räknar alla anläggningar och hoppar inte över kunder med samma tid | complete-lists |
| OPS-010 | RÄTTAD | Avtalsregistret söker och bläddrar i databasen | complete-lists |
| OPS-007 | RÄTTAD | Alla bolag visas. Ett läsfel visas som fel, inte som noll | complete-lists |
| OPS-062 | RÄTTAD | Revisionslogg, fullmakter och supportärenden når alla rader | complete-lists |
| OPS-114 | RÄTTAD | Sökning i underlag och exporter görs i databasen | complete-lists |
| OPS-157, 158, 159 | RÄTTAD | Dubbletter jämför alla kunder, visar inte redan sammanslagna kort och bygger grupper utan omkopiering | complete-lists |
| OPS-155 | RÄTTAD | Avstämningen läser alla prisversioner. Ett läsfel blir inte "pris saknas" | complete-lists |
| OPS-016 | RÄTTAD för regelloggen | Alla mätningar i perioden räknas, annars sägs det tydligt. Kontrollvyns 27 räkningar är inte ändrade | ediel-rule-log-measurements |

## Import och beslut

| Id | Dom | Vad som ändrats | Bevis |
|---|---|---|---|
| OPS-171 | RÄTTAD | Ett kommando gäller bara beslutet som visas. Medan ett nytt läses är knapparna stängda. Id med versaler gäller samma beslut | message-content-retention-target |
| OPS-023, 024, 025, 026 | RÄTTAD | Radbrytning i citat läses rätt. Två e-postkolumner och andra tvetydiga filer ger fel, inget tyst val | import-table-reading |
| OPS-029 | MÄTT, INTE ÄNDRAD | 10 000 rader växer från 0,98 till 10,07 MB i anropet. Importen sparas i en enda transaktion och delas inte upp utan ett beslut om hur halva importer hanteras | mätning |

## Vyer

| Id | Dom | Vad som ändrats | Bevis |
|---|---|---|---|
| SIM-60 | RÄTTAD, fem filer VÄNTAR PAKET A | 71 ställen använder `formatSwedishTime`. Ett prov stoppar ny tid utan tidszon | swedish-time |
| SIM-73 | RÄTTAD | Mätvärden, uppgiftsbegäran och bortfall av balansansvarig har sök och välj. Bara valt bolag. En skyddad kund hittas inte på namn. En borttagen kund visas inte. Utan läsrätt till kunder visas bara anläggnings-id. Ett manuellt mätvärde kan kopplas till kundens begäran, vald i klartext | customer-point-search |
| SIM-24 | RÄTTAD | Ett pågående anrop svarar att det går att försöka igen om två sekunder | staff-api-retryable-completion |
| SIM-72 | RÄTTAD | Se mätningen nedan | complete-lists, platform-company-counts-sql |
| SIM-74 | RÄTTAD i filer vi får röra, elva filer VÄNTAR sin ägare | Koder och tekniska ord är borta ur leverantörens vyer och menyn. Ett prov stoppar nya | supplier-plain-words |
| SIM-75 | FÖRSLAG | Se nedan | |

## Fall ur historiken

Proven ligger i `history-cases-v` om inget annat står.

| Id | Dom | Vad som ändrats | Bevis |
|---|---|---|---|
| PROD-11 | RÄTTAD, migreringen ska köras | Hälsan och den dagliga avstämningen räknar inkommande meddelanden vars frist har passerat. Ett läsfel visas som fel | history-cases-v, inbound-review-and-prefix-sql |
| PROD-86 | RÄTTAD | Avtal läses och visas bara med rätt att läsa avtal. Det gäller även filter och antal | ui0105-company-view-customer-registry |
| PROD-87 | RÄTTAD | Kundsökningen hittar anläggning, mätpunkt och gatuadress i det egna bolaget. Sökordet ska innehålla en siffra. En skyddad kund hittas inte så | history-cases-v |
| PROD-110 | RÄTTAD | Text som inte är ett organisationsnummer ger fel och raderar inte det sparade numret | history-cases-v |
| PROD-155 | RÄTTAD, migreringen ska köras | Databasen kontrollerar kunder efter att bolaget har låsts | inbound-review-and-prefix-sql |
| PROD-207 | RÄTTAD | Inmatning räknas inte som mätt förbrukning. En lucka i ett av flera samtidiga register syns. Register som turas om, dag och natt, räknas ihop. Kontrollen av dubbla värden är oförändrad | history-cases-v |
| PROD-296 | RÄTTAD | Bara gällande regler åt samma håll räknas som konkurrerande | history-cases-v |
| PROD-303 | RÄTTAD | Testdata med en kolumn per testobjekt ger ett objekt per kolumn. En tom cell flyttar inget värde | history-cases-v |
| PROD-304 | RÄTTAD | Datum från Excel läses som ÅÅÅÅ-MM-DD | history-cases-v |
| PROD-305 | RÄTTAD | Filer i UTF-8 och Windows-1252 läses rätt. Text som inte går att läsa säkert avvisas | history-cases-v |
| ONB-14 | RÄTTAD | Alla aktiva bolag går att välja | history-cases-v |

Förslag från spår T och W:

| Id | Dom | Vad som ändrats | Bevis |
|---|---|---|---|
| PROD-142 | RÄTTAD | Hälsan räknar webbmeddelanden där leveransen är oklar | history-cases-v |
| PROD-145 | RÄTTAD | Kunden ser "Mottaget" när svaret har kommit in | history-cases-v |
| PROD-165 | RÄTTAD | En avstängd ägare får ingen knapp som databasen nekar | company-user-role-labels |
| PROD-269 | RÄTTAD här | Formulären skickar plattformen som visades. Kontrollen finns i spår T | history-cases-v |
| PROD-309 | RÄTTAD | Läsrollen ser plattformens bolag men får inte ändra | history-cases-v |
| PROD-52 | RÄTTAD i `governance.ts`, resten VÄNTAR PAKET A | Ett läsfel stoppar räkningen före radering. Testmärkningen i `deleteTestCompanyAction` är kvar | complete-lists |
| PROD-200 | VÄNTAR PAKET A | `companies/actions.ts` måste ta emot versionen. Lägg då `expected_version` i formuläret i `companies/page.tsx` | |
| OPS-068 | INTE ÄNDRAD | De 13 läsningarna på ansökans detaljsida går redan samtidigt. Dela sidan först när en mätning visar vilken läsning som fördröjer den | kodläsning |

`app/admin/operations/page.tsx` och `lib/cis/db-data.ts` låstes av spår F efter att ändringarna här redan var sparade. Ändringarna ligger på andra rader, men slå ihop dem med eftertanke.

### SIM-72: antal databasanrop

Före, uppmätt med 138 bolag: bolagsstatistik 2 851, bolag 2 590, arbetskö 2 048, driftstart 972, analys 965.

Efter: antalen för 50 bolag läses i ett anrop (`gridex_platform_company_counts_v1`). Provet kräver högst sex anrop för 230 bolag i bolagsöversikten. Övriga sidor är inte mätta mot en riktig databas efter ändringen.

Migreringen `20270120679450` måste vara körd för att vinsten ska märkas. Saknas den används den äldre läsningen med högst fyra bolag åt gången. Schemafil, databastyper och fingeravtryck är inte uppdaterade. Det görs i ordinarie exportflöde.

### Ett bolag som är för tungt att räkna

Tar räkningen för lång tid halveras gruppen tills bara det tunga bolaget är kvar. Det läses då för sig. Går det inte heller visas "Okänt", aldrig 0, och bolaget kan inte raderas från listan. Andra fel döljs inte bakom den äldre läsningen. Aktörstestens lista läser det tunga bolaget för sig, men ett läsfel där stoppar fortfarande den listan.

### Kontrollsummor (sha256)

| Migrering | Summa |
|---|---|
| 20270120679450_platform_company_counts.sql | `cc47e4d5979768bf36fe2a44a9d496f13d2ac8c17e52ef38536b1fb7f88c94a4` |
| 20270120679451_inbound_review_overdue_and_prefix_lock.sql | `bb6989ff2977ca35b8d03389a9ab5abca4104be845cd327b62dea2d1373b80bb` |

### Frågor med full behörighet

Spåret ligger på 2 335 direkta frågor, taket är 2 336. Nya frågor går genom den bolagsbundna klienten. En ny fråga finns kvar i `lib/cis/db-data.ts`, eftersom spår F äger filen: `listBillingUnderlaysByIds`, som filtrerar på bolag. Den vägs upp av en minskning i andra filer.

### Vem får ändra bolagets uppgifter

Funktionen som sparar bolagets uppgifter tog emot vilken person som helst. Migrering 79451 nekar nu alla utom en medlem i bolaget med rätt att hantera användare och inställningar, och plattformens administratör. Tomt svar nekas. Båda sidåtgärderna krävde redan rätt behörighet: bolagssidan plattformens administratör, bolagets inställningar en administratör i bolaget med samma rätt. Bevis: inbound-review-and-prefix-sql.

### SIM-74: kvar

Provet läser nu också startsidan, gemensamma delar i `components/admin`, leverantörssidor som ligger under en plattformssida och ord i villkor. Ordlistan har fått fler ord. Färdiga rättningar för filerna nedan är lämnade till samordnaren som patchar, en per ägare.

| Ägare | Fil | Texter kvar |
|---|---|---|
| A | app/admin/billing/page.tsx | 1 |
| A | app/admin/contracts/actions.ts | 1 |
| A | app/admin/customers/[id]/switch-actions.ts | 5 |
| A | app/admin/operations/grid-owner-requests/[id]/page.tsx | 7 |
| A | app/admin/operations/switches/[id]/page.tsx | 18 |
| A | app/admin/operations/switches/prepare-outbound-action.ts | 1 |
| A | components/admin/contracts/ContractOfferAdminForm.tsx | 2 |
| T | app/admin/customers/[id]/actions.part-2.ts | 1 |
| F | app/admin/operations/page.tsx | 3 |
| S | components/admin/customers/document-card/DocumentHistoryList.tsx | 3 |
| Samordnaren (ingen ägare) | components/admin/customers/CustomerEdielOperationsCard.tsx | 61 |

Texter som skapas i `lib` och i databasen omfattas inte av provet och kan fortfarande visa koder.

### SIM-75: förslag till kortare meny

Inga sidor tas bort. De slås ihop under en ingång och skiljs åt med flikar eller filter.

| I dag | Förslag |
|---|---|
| Arbetskö, Händelser, Uppgifter | Arbetskö med flikarna Att göra och Historik |
| Ediel kontrollvy, Ediel-meddelanden, Operativ meddelandevy, Ediel arbetsyta | Meddelanden med filter på bolag, riktning och läge |
| Osäkra Ediel-matchningar, Osäkra matchningar, Mejlgranskning, Manuella förfrågningar | Att granska med filter på källa |
| Kommunikationsvägar, Kopplingar som saknas, Aktörsberedskap, Beslut om sändningsväg | Kopplingar med flikarna Alla, Saknas och Beslut |
| Tio sidor under Ediel-underlag | Underlag, en lista med typ som filter |
| Certifikat och spärrlistor, Larm vid överföring | Flyttas från leverantörens dagliga meny till inställningar |

Hopslagningen är inte gjord. Den behöver ägarens val av namn och ordning.
