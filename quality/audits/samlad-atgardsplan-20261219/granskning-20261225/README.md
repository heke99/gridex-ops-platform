# Ny granskning av alla områden, 2026-12-25

Jämför main `5eb5f351fe` med vår gren `60690029a5` (utgår från main `8f26edb089`). Sju granskare har läst koden. Lite är provkört, och ingen hopslagen version finns än. Detaljer med fil och rad finns i 1–7. Där rapporterna skiljer sig gäller det här dokumentet.

Läget i ops-dev samma dag: 0 kunder, 0 avtal, 0 ångerbegäran.

## A. Hål i main som måste stängas före första riktiga kunden
| | Fel | Kontrollerat av samordnaren | Rättning |
|---|---|---|---|
| A1 | Webbansökan kopplar på personnummer (`link_unique`, `update_existing: true`) och skriver över kundens namn, e-post och telefon. Skickas ett inloggningskonto med får det tillgång till Mina sidor. | Ja, i kod | Vår: matchning blir ett ärende, `830000` och `833000` |
| A2 | Ånger på Mina sidor sparas men stoppar inte bytet och syns inte för personalen. | Ja, i kod | Vår ångerväg, och flytta öppna rader |
| A3 | "Krediterad" godtas utan kredit, så kunden kan faktureras två gånger. | Nej | Vår `999998` |
| A4 | En återkallad fullmakt kan bli giltig igen vid ny synkning. | Nej | Vår rättning i `tenantSync.ts` |
| A5 | Knapptext, sammanfattning, ångerkvitto, betalsätt och förbud mot fakturaavgift följer inte lagen. | Delvis | Vår |

## B. Hopslagningen
105 filer krockar. Sju migreringar har samma nummer på båda sidor, och minst 14 databasfunktioner ändras på båda håll. Omnumrering räcker inte: våra filer måste skrivas om så att de utgår från main:s nyaste funktion och bara lägger till vår del. Varje sådan funktion behöver ett prov som visar att main:s regel finns kvar.

- **Main vinner:** spärr och väntan för nya affärer, månadskörning, månadslås, marknadsdygn, slutfaktura vid kundbyte, arkivbevis, skyddade kunder, sammanslagning av kunder, startmotor, omförsök och all Ediel-kod.
- **Vår vinner:** teckning, sammanfattning, ånger, fullmakter, mallar, pris och avgifter, förlängning, omfakturering, betalningar, betalsätt, kundmejl, roller, kundmatchning och adressen räcker.
- **Byggs ihop:** startdatum, begäran om tidig start (main:s tabell, vår insamling, även enskild firma), underlagsmotorn, avtalsimporten och webbansökan.

## C. Regler för byte och ånger
1. Anmäl bytet direkt när avtalet är giltigt. Ångerfristen stoppar inte anmälan.
2. Start: sista ångerdagen + 4 dagar för byte och + 1 dag för inflytt.
3. Tidigare start bara om kunden uttryckligen har begärt det och det är sparat.
4. Ånger stoppar eller återtar bytet direkt, ger kvitto med tid och skapar ett ärende.
5. Kund som inte bevisligen fått ångerinformation nekas aldrig automatiskt.
6. Telefon- och hemförsäljning: skriftlig accept efter samtalet ska vara styrkt innan byte.
7. Från 2027-01-01 gäller elmarknadslagen (2026:1281) och förordning 2026:1522. Hänvisningar till ellagen uppdateras.

## D. Byggordning
1. **Slå ihop** main och vår gren, databasen först, och stäng A1–A5.
2. **Byte och ånger** enligt C.
3. **Registrering i fyra steg:** kund, adress och start, avtal och signering, kontroll.
4. **Import i fyra steg:** fil, koppla kolumner, rätta rader, importera. Samma regler som registreringen.
5. **Kundkortet:** en rad per anläggning med läge, vad som saknas och en knapp.
6. **API och dokumentation:** tidig start, ånger, uppsägning, fullmakt, betalsätt och PDF-filer. Meddela integratörer.
7. **Faktura:** samlingsfaktura, startavgift och läget `void`.
8. **Resten av de 102 punkterna:** AVT-050 och 054 öppna. AVT-005, 007, 029, 071, 073 och 091 delvis. AVT-101 inte belagd.
9. **Hela testsviten, två oberoende granskare och driftsättning** efter ägarens besked.
10. **DEL B** (avtalsmallar) därefter. Avsnitt 5 i den planen uppdateras: spärren för nya affärer finns nu i main.

## E. Inte granskat
Mobil i webbläsare, uppsägning och utflytt hela vägen, filformat för Capway och Nordfin, delar av personal-API:t, 02–05 i signeringsplanen och cirka 60 filer som slås ihop utan krock. EU 2026/855, Elmarknadshandboken och Konsumentverket kunde inte läsas i original.
