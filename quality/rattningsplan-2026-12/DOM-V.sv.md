# Dom för paket V: handläggare, listor och texter

Utgångspunkt: main afa164973. Id utan "PROD". Historiska fall (PROD) utreds av andra och står inte här.

## Gemensamt mönster för listor

`lib/db/completeRead.ts`. En hel lista läses sida för sida, många id läses i delar om 100 och sökningen görs i databasen innan listan begränsas. Nås en gräns blir det ett fel, aldrig en kortare lista.

| Id | Dom | Vad som ändrats | Bevis |
|---|---|---|---|
| SIM-22, OPS-011 | RÄTTAD | Arbetskön läser alla kunder och uppgifter och har sidor | work-queue-read-state |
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
| OPS-171 | RÄTTAD | Ett kommando gäller bara beslutet som visas. Medan ett nytt läses är knapparna stängda | message-content-retention-target |
| OPS-023, 024, 025, 026 | RÄTTAD | Radbrytning i citat läses rätt. Två e-postkolumner och andra tvetydiga filer ger fel, inget tyst val | import-table-reading |
| OPS-029 | MÄTT, INTE ÄNDRAD | 10 000 rader växer från 0,98 till 10,07 MB i anropet. Importen sparas i en enda transaktion och delas inte upp utan ett beslut om hur halva importer hanteras | mätning |

## Vyer

| Id | Dom | Vad som ändrats | Bevis |
|---|---|---|---|
| SIM-60 | RÄTTAD, fem filer VÄNTAR PAKET A | 71 ställen använder `formatSwedishTime`. Ett prov stoppar ny tid utan tidszon | swedish-time |
| SIM-73 | RÄTTAD | Mätvärden, uppgiftsbegäran och bortfall av balansansvarig har sök och välj. Bara valt bolag. En skyddad kund hittas inte på namn | customer-point-search |
| SIM-24 | RÄTTAD | Ett pågående anrop svarar att det går att försöka igen om två sekunder | staff-api-retryable-completion |
| SIM-72 | RÄTTAD | Se mätningen nedan | complete-lists, platform-company-counts-sql |
| SIM-74 | RÄTTAD i filer vi får röra, sex filer VÄNTAR PAKET A | Koder och tekniska ord är borta ur leverantörens vyer och menyn. Ett prov stoppar nya | supplier-plain-words |
| SIM-75 | FÖRSLAG | Se nedan | |

### SIM-72: antal databasanrop

Före, uppmätt med 138 bolag: bolagsstatistik 2 851, bolag 2 590, arbetskö 2 048, driftstart 972, analys 965.

Efter: antalen för 50 bolag läses i ett anrop (`gridex_platform_company_counts_v1`). Provet kräver högst sex anrop för 230 bolag i bolagsöversikten. Övriga sidor är inte mätta mot en riktig databas efter ändringen.

Migreringen `20270120679450` måste vara körd för att vinsten ska märkas. Saknas den används den äldre läsningen med högst fyra bolag åt gången. Schemafil, databastyper och fingeravtryck är inte uppdaterade. Det görs i ordinarie exportflöde.

### SIM-74: kvar

- Paket A: `switches/[id]/page.tsx` 17 texter, `switch-actions.ts` 3, `grid-owner-requests/[id]/page.tsx` 7, `ContractOfferAdminForm.tsx` 2, `CustomerEdielOperationsCard.tsx` 51. `prepare-outbound-action.ts` 1: texten låses av ett native-prov som paket A äger. Talen står i provet och får bara minska.
- Titlar på uppgifter och en del felmeddelanden skapas i `lib/ediel` och i databasen, till exempel "Hävning: granska och sänd Z08H i dag". De kan fortfarande visas med kod. Provet täcker bara texterna i vyerna.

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
