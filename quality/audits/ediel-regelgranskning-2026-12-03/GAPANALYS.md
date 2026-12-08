# Gap-analys: kravspecifikationen mot koden i Gridex OPS

**Datum:** 2026-12-03. **Underlag:** [KRAVSPEC_OCH_SYSTEMDESIGN.md](KRAVSPEC_OCH_SYSTEMDESIGN.md) (regelmatrisen i avsnitt 1.2 och 1.3) mot koden på `main` så som den såg ut i arbetskatalogen. Inga ändringar är gjorda i koden. Ingen sändning, inga anrop mot produktion, bara syntetiska data.

Varje krav har en status mot koden, med fil och rad, i fyra delrapporter:

| Del | Område | Rapport |
|---|---|---|
| G1 | Kuvert, syntax, CONTRL, transport, bolagsbindning och isolering | [gap/G1](gap/G1_kuvert_kvittens_transport_isolering.md) |
| G2 | Elhandelsföretagets PRODAT-flöden, APERAK på PRODAT, AI-lista | [gap/G2](gap/G2_PRODAT_elhandel.md) |
| G3 | Energitjänsteföretagets flöde och beredskap för system- och aktörstest | [gap/G3](gap/G3_ESCO_och_testberedskap.md) |
| G4 | UTILTS, mätvärden, APERAK på UTILTS och UTILTS-ERR | [gap/G4](gap/G4_UTILTS_matvarden.md) |

Proven som kördes och deras utfall ligger under `bevis/gap/`.

## Hur långt bevisen räcker

- **Kört:** TypeScript-koden — tolkning, regelbeslut, byggare, kvittensbyggare, bindning mot en databasattrapp i minnet.
- **Bara läst:** allt som avgörs i databasfunktioner, triggrar, index och radnivåskydd. Schemat kräver Postgres 17 och gick inte att starta lokalt. Det gäller ärendets tillstånd, tillståndsobjektet, revisioner av mätvärden, dubblettkontroll och fakturaspärr.
- Fynd märkta **bekräftat** är lästa i koden och körda. Fynd märkta **troligt** är bara lästa.
- Granskarna avgjorde vilken väg som är levande från API-rutterna och de schemalagda jobben. Kod som bara nås från tester räknas inte som uppfylld.

## Sammanlagt

| Del | Krav | Uppfyllt | Delvis | Avviker | Saknas | Gäller inte | Ej prövat |
|---|---|---|---|---|---|---|---|
| G1 | 119 | 29 | 56 | 12 | 2 | 10 | 10 |
| G2 | 134 | 22 | 59 | 12 | 5 | 7 | 29 |
| G3 | 100 | 21 | 28 | 8 | 9 | 14 | 20 |
| G4 | 128 | 36 | 47 | 22 | 11 | 6 | 6 |
| **Alla** | **481** | **108** | **190** | **54** | **27** | **37** | **65** |

Ungefär vart fjärde krav är uppfyllt, fyra av tio delvis, och vart sjätte avviker eller saknas. **Ingen väg till korsning mellan bolag hittades** i något av områdena; felen leder till stopp, utebliven kvittens eller fel lagrat värde inom det egna bolaget. Den slutsatsen vilar på läst kod och en databasattrapp, inte på körd databas.

## Avvikelser i prioritetsordning

### 1. Mätvärden kommer inte in, eller lagras fel

| # | Avvikelse | Säkerhet | Krav | Rapport |
|---|---|---|---|---|
| 1.1 | Felfria mätvärden kvitteras och lagras inte utan ett handinlagt avsändarunderlag per meddelande. Ingen levande kod skriver underlaget; bara testhjälpare gör det | troligt | ACK-16, ACK-17 | G4 |
| 1.2 | E66 till ett renodlat energitjänsteföretag binds aldrig: koden jämför två olika namn på samma roll. Filen hålls utan kvittens | bekräftat | ID-02, ES-17 | G1 |
| 1.3 | Delmånad med månadsupplösning stoppar hela meddelandet före lagring och kvittens. Drabbar varje leverantörsbyte, flytt och mätarbyte mitt i en månad | bekräftat | UTL-N44, MV-H08 | G4 |
| 1.4 | Produktion lagras som förbrukning: typ av anläggning läses aldrig och ingår inte i seriens nyckel | bekräftat | MV-N53 | G4 |
| 1.5 | Rättelser: en rättelse som återanvänder transaktions-id skrivs inte men kvitteras positivt; en omsändning med oförändrad registreringstid blir ny aktuell version | troligt | MV-06, MV-U38, MV-N51 | G4 |
| 1.6 | Aggregerade serier: nyckeln saknar balansansvarig, leverantör och tidsserieprodukt, så olika parters andelstal ersätter varandra | troligt | UTL-N61 | G4 |
| 1.7 | Riktiga slutliga andelstal i E31 avvisas: minustecken underkänns och plustecken godkänns, tvärtom mot regeln | bekräftat | UTL-U17, UTL-N60 | G4 |
| 1.8 | Fakturaspärren stoppar även beräknade värden (kod 56), som ska vara fakturerbara | troligt | UTL-11, MV-H02 | G4 |
| 1.9 | Kund-API och portal filtrerar inte på aktuell revision | troligt | MV-06 | G4 |
| 1.10 | Den äldre importvägen lagrar ett feltolkat värde (tidigare fynd F1) | bekräftat tidigare | — | RAPPORT.md |

### 2. Fel eller utebliven kvittens

| # | Avvikelse | Säkerhet | Krav | Rapport |
|---|---|---|---|---|
| 2.1 | Mail som behandlas sent får ingen kvittens: kvittenssteget körs bara för mail hämtade i samma körning. Jobb som går om efter fel, eller hamnar över gränsen 50 per körning, når aldrig dit | troligt | GOV-04, ACK-01, ACK-04 | G1 |
| 2.2 | Kvittenser krypteras i produktion, fast bara PRODAT ska krypteras. Saknas certifikat sänds kvittensen inte alls | troligt | TR-03 | G1 |
| 2.3 | Z06 och Z10 får bara CONTRL automatiskt; APERAK först efter manuell granskning | läst kod | ACK-04 | G2 |
| 2.4 | Okänd anläggning i PRODAT ger tystnad; koden som bygger ERC 40/105 nås bara från tester | läst kod | ACK-T25, ACK-T33 | G2 |
| 2.5 | PRODAT som inte kan knytas till något bolag får inget negativt APERAK | troligt | ID-05, ACK-30 | G1 |
| 2.6 | Blandat PRODAT: det negativa APERAK:et byggs inte förrän den godkända anläggningens effekt är bokförd; hålls den uteblir all kvittens | bygget bekräftat, följden läst | ACK-06 | G2 |
| 2.7 | Z14 som inte kan knytas till eget Z13 hålls i stället för att få negativt APERAK | läst kod | ACK-T26 | G3 |
| 2.8 | E66 utan tillstånd (energitjänsteföretag) ger ingen UTILTS-ERR; meddelandet blir okvitterat. Sena rapporter för tid inom ett avslutat tillstånd nekas | läst SQL | UTL-08, 2.4 beslutstabellen | G3, G4 |
| 2.9 | UTILTS: framtida period, framtida registreringstid, flera dygn i en transaktion och mätarställning utanför perioden godkänns; slut före start ger undantag utan kvittens | bekräftat | UTL-03, UTL-04, UTL-N66 | G4 |
| 2.10 | Fyra fall ger undantag i stället för kvittens: reaktiv energi, ogiltig kvalitetskod, fel version i UNH, samma transaktions-id två gånger i ett meddelande | bekräftat för funktionerna | UTL-07, UTL-11, MV-11 | G4 |
| 2.11 | Tre syntaxfel ger positivt CONTRL: styrtecken, avslutande blanktecken, inledande nollor i numeriska fält | bekräftat | ENV-07–09 | G1 |
| 2.12 | Upprepad UNB-referens ger inte negativt CONTRL | troligt | ENV-10 | G1 |
| 2.13 | APERAK på E66 byggs med `DOC+E66:SVK:260` i stället för `DOC+E66::260` | bekräftat | ACK-U33 | G4 |
| 2.14 | Saknad kvittensbegäran avvisar hela PRODAT-meddelandet | läst kod | ACK-24 | G2 |
| 2.15 | Sent negativt svar skriver över ett godkänt ärende | troligt | ACK-05 | G1 |
| 2.16 | Flera meddelanden i samma kuvert slås ihop (tidigare fynd F2; delvis åtgärdat för UTILTS i regelmotorn) | bekräftat tidigare | ENV-11, ENV-12 | RAPPORT.md, G4 |

### 3. Roll, miljö och ombud

| # | Avvikelse | Säkerhet | Krav | Rapport |
|---|---|---|---|---|
| 3.1 | Rollen i filen prövas inte mot bolagets roll: ett E66 märkt för energitjänsteföretag binds till ett bolag som bara är elhandelsföretag, och ett Z14 med elhandelsföretagets Application Reference binds utan anmärkning | bekräftat | ID-02, ENV-24 | G1 |
| 3.2 | Miljö saknas i tabeller och unika nycklar för tillstånd, anläggningar, mätvärden och utskick; test och produktion delar rader inom ett bolag | bekräftat i schemat | ID-04 | G1 |
| 3.3 | Kvittenser som kommer via ombud binds aldrig; när ombudet företräder flera bolag sänds inget CONTRL | bekräftat / troligt | ID-03, TR-11 | G1 |
| 3.4 | Rätten till perioden prövas inte för elhandelsföretag: det räcker att anläggningen finns hos bolaget | troligt | UTL-08 | G4 |

### 4. Flöden som inte går att genomföra

| # | Avvikelse | Säkerhet | Krav | Rapport |
|---|---|---|---|---|
| 4.1 | Z13 kan inte byggas i produktion: byggaren stoppar på två villkorade fält (slutdatum och syfte). Samma underlag ger en riktig fil i testmiljön | bekräftat | ES-01, ES-18 | G3 |
| 4.2 | Z15 utan föregående eget Z18 (kunden återkallar, utflytt) verkställs inte; tillståndet förblir aktivt | läst SQL | ES-12, ES-13 | G3 |
| 4.3 | Aktörs- och systemtest går inte att köra: koden kräver testflagga som portalen aldrig sänder, förbjuder 91100 som motpart i produktionsmiljön, och stoppar kvittens dit | bekräftat / läst kod | ID-07, TEST-20, TEST-21 | G1, G3 |
| 4.4 | Z04A (anvisad leverans) går utan bilateral inställning till intern granskning, utan kvittens och utan att leveransen skapas | bekräftat i regelbeslutet | EL-14, Q24 | G2 |
| 4.5 | Sändfönstret för Z03 (14 dagar till 14 månader) kontrolleras inte i den levande vägen; två adminåtgärder anropar sändningen direkt | läst kod | EL-04, EL-20 | G2 |
| 4.6 | AI-listan: anvisningens eget exempel avvisas, eftersom avslutande semikolon i huvudposten inte godtas (anvisningen tillåter det uttryckligen) | bekräftat | AI-02, AI-03 | G2 |
| 4.7 | Koden är låst till en äldre revision av PRODAT-anvisningen (tidigare fynd F8); databasfunktionen för Z08 kräver revision 3 | bekräftat tidigare | GOV-02 | RAPPORT.md, G2 |

### 5. Kontroller som saknas

- **Kund-id:** varken checksiffra, längd eller giltigt födelsedatum kontrolleras; vid sändning väljs bara person- eller organisationsnummer (nätföretagets kund-id, födelsedatum och skyddad identitet saknas). Bekräftat. Krav EL-29, EL-30, EL-H16, EL-H17.
- **Energitjänsteföretag:** syfte krävs även för företag; Z18 kan byggas med fel orsakskod och utan tillståndets id; ett Z14 godkänt efter tre veckor stoppas inte. Bekräftat. Krav ES-02, ES-13, ES-25, D11.
- **Elhandel:** Z10 med samma nya och gamla mätarnummer godtas; Z09B kontrolleras inte mot månadsskifte; tillståndet "bevakas" finns inte. Krav EL-T21, EL-37, EL-H11.

### 6. Saknas helt

21-dagarsspärren för ny Z13; bevakning av rapporteringsstart och av väntade mätvärden; avgifter och frister per nätföretag; energidelning; godkännandestatus per meddelandetyp; särregel för testtrafik; register över bilaterala överenskommelser som bara styr sändning.

## Det som håller

- **Fältmatrisen** för PRODAT stämmer med anvisningen: 962 celler, inga avvikelser (kört).
- **CONTRL-bygget:** rätt kod, referensen kapad till 14 tecken, subadresser bevarade (kört).
- **APERAK på PRODAT:** rätt struktur, koder, texter och referenser, även vid flera fel per anläggning; löpnummerfel avvisar hela meddelandet (kört).
- **Aldrig kvittens på kvittens**, men CONTRL på APERAK (kört).
- **Utgående kuvert:** rätt teckenuppsättning, lokal tid, testflagga bara i test (kört).
- **Bindningen för PRODAT:** både juridisk och teknisk mottagare måste stämma; postlådan avgör aldrig ensam (kört).
- **Kvittensmatchning** inom bolaget med omvända parter (befintligt beteendetest, kört).
- **Z13 och Z18** stämmer segment för segment i testmiljön; tidsreglerna för begäran håller i 14 körda fall; Z15 med ogiltiga koder avvisas med rätt felkod och fältnummer (kört).
- **Radnivåskydd** är påslaget med bolagspolicy på alla femton granskade tabeller (läst).
- **TLS 1.2** tvingas (läst).

## Tidigare fynd

| Fynd | Läge |
|---|---|
| F1, F5, F9, F10, N4 | Stämmer fortfarande. F5 preciseras: bakvänd period ger undantag utan kvittens, inte lagring |
| F2 | Stämmer; delvis åtgärdat för UTILTS i regelmotorn |
| F4, F7, F8, F11, N3 | Stämmer fortfarande. F8: även databasfunktionen för Z08 kräver den gamla revisionen |
| F6 | Justeras: jämförelsen mellan testflagga och miljö finns, men leder bara till utebliven CONTRL |
| N1 | Koden finns kvar men nås inte från den levande Z13-vägen |
| N2 | Mildrat: Z03 utan balansansvarig byggs utan fel, men sändvalideringen stoppar det |

Två utfall i den tidigare provkörningen berodde på ett felskrivet segment i provdatan, inte på koden (se G4).

## Förslag till rättningsordning

1. **Kvittens för allt som tas emot** (2.1, 2.2, 2.3, 2.4, 2.5, 2.10): utan det klaras varken 30-minuterskravet eller testerna.
2. **Mätvärden in och rätt lagrade** (1.1–1.5, 1.8, 1.9): avgör fakturering.
3. **Rollprövning vid bindning och miljö i nycklarna** (3.1, 3.2, 1.2).
4. **Testberedskap** (4.3) och omlåsning till gällande revision (4.7): förutsättning för system- och aktörstest.
5. **Energitjänsteföretagets flöde** (4.1, 4.2, 2.7, 2.8).
6. **Periodkontroller och syntaxkontroller** (2.9, 2.11, 2.12).
7. Övrigt i avsnitt 4–6.

Varje rättning bör börja med att fyndet reproduceras mot en körande databas, eftersom ungefär hälften av fynden bara är lästa.

## Inte prövat

65 krav kunde inte bedömas, de flesta för att de avgörs i databasen: ärendets tillstånd för leverantörsbyte (bekräftad, återtagen, bekräftad igen), tillståndsobjektets livscykel, revisionsregeln för mätvärden och dubblettkontrollerna. De behöver en körande Postgres 17 med schemat inläst.
