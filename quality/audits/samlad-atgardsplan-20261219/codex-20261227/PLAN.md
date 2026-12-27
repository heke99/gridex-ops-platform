# Samlad plan till Codex, 2026-12-27

Allt som är gjort men inte finns i main, och allt som återstår. Läs hela filen innan du skriver kod.

- **Main när planen skrevs:** `917d34dbaf` (sista migrering `20270120679071`). Kontrollera alltid dagens main först.
- **Källan med färdig kod:** grenen `claude/quirky-bell-lr6qc0` (utgår från main `8f26edb089`). Den är pushad men **inte i main och inte körd i ops-dev**. Det finns ingen PR.
- **Produktion:** bara `gridex-ops-dev`. Där fanns 0 kunder och 0 avtal den 25 december.
- **Bilagor i samma mapp:** `krockar.txt`, `databasfunktioner.txt`, `vara-migreringar.txt`, `produktion-kartlaggning.md`.
- **Detaljer med fil och rad:** `../granskning-20261225/1-regler.md` till `7-avstamning.md`. De gäller main `5eb5f351fe`. Skiljer de sig från den här filen gäller den här filen.

---

## 1. Arbetssätt

1. **Slå inte ihop hela källgrenen.** 169 filer krockar och 32 databasfunktioner ändras på båda håll. Skapa en ny gren från dagens main för varje paket nedan och flytta över bara det paketets kod och tester. Ett paket kan delas i flera små PR:er.
2. **Kopiera aldrig en hel databasfunktion från källgrenen.** Flera av våra filer bygger på äldre versioner. Utgå från main:s senaste funktion, lägg till vår del i en ny migrering efter main:s sista nummer och skriv ett prov som visar att main:s regel finns kvar. Ändra aldrig en migrering som är körd.
3. **Pröva först om main redan löst punkten.** Main växer snabbt. Är den löst: bocka av med fil och test, bygg inget dubbelt.
4. **Test först.** Varje regel ska ha ett fall som godkänns och ett som stoppas, och ett prov mot ett annat bolag.
5. **Ediel-koden ägs av en annan session:** `lib/ediel/**`, `lib/inbound-mail/**`, `docs/ediel/**`, `quality/audits/ediel-masterplan-v2/**`, `__tests__/ediel-*`. Följ `AGENTS.md` och reservationsprotokollet. Behövs en ändring där: lämna över den, ändra inte själv.
6. **Sänk inga skydd:** RLS, behörighet, spärrar, revisionslogg, idempotens och typer. Inga hemligheter eller kunduppgifter i Git.
7. **Merge till main:** gröna obligatoriska kontroller och två oberoende granskare. **Migrering i ops-dev, riktiga mejl och driftsättning kräver ägarens ja varje gång.**
8. Språket mot personal och kunder är enkel svenska. Inga tekniska koder, id:n eller råa feltexter i gränssnittet.

---

## 2. Reglerna som koden ska följa

Elmarknadslagen (2026:1281) ersätter ellagen 2027-01-01. Källor och paragrafer står i `1-regler.md`.

| Steg | Bolaget måste eller får | Bolaget får inte |
|---|---|---|
| Före avtal | Ge full förhandsinformation och en kort sammanfattning | Binda kunden utan dem |
| Teckning | Knappen ska heta "Teckna elavtal med betalningsskyldighet" | Använda bara "Signera avtal" |
| Telefon och hemma | Sälja, med kundens skriftliga ja efter samtalet och uppladdat avtal | Starta bytet på enbart ett muntligt ja |
| Efter avtal | Skicka avtal, fullständiga villkor och ångerblankett i varaktig form | Bara länka till en sida som kan ändras |
| Byte | Anmäla direkt när avtalet är giltigt, även under ångerfristen | Skicka vid tvist om giltigheten eller utan rätt till anläggningen |
| Start | Börja efter ångerfristen, eller tidigare om kunden uttryckligen begärt det | Ta betalt för el vid ånger utan sådan begäran |
| Ånger | 14 dagar för konsument. Ta emot, ge kvitto med tid och stoppa eller återta bytet direkt | Neka automatiskt om full ångerinformation inte kan bevisas |
| Aktiebolag | Ingen ångerrätt som standard | – |
| Enskild firma | Behandlas som konsument (ägarbeslut, inte lagkrav) | – |
| Saknat anläggnings-ID | Ta emot kunden på adressen och fråga nätägaren med fullmakt | Kräva anläggnings-ID, områdes-ID eller elområde |
| Fastpris som löper ut | Förlänga enligt avtalet, med besked i rätt tid | Skapa ny bindning eller ny avgift genom tystnad |
| Faktura | Lagstadgad information och minst två betalsätt | Ta betalt för själva fakturan |
| Produktion | Den som levererar el till en kund ska ta emot kundens överskott på skäliga villkor, om kunden inte har avtal med någon annan | Neka det för att "produktion är av" |

---

## 3. Ägarens beslut

**Bestämt:**
- Lagen går före allt annat.
- Sammanfattning visas före signering och skickas efteråt.
- Fast pris förlängs till nytt fast pris eller rörligt månadspris enligt bolagets val. Aldrig automatiskt till tim- eller kvartspris.
- Kundtjänst, sälj, ägare och bolagsadmin får starta byten och registrera signerade avtal. Sälj och kundtjänst får skicka signeringslänkar.
- Bara ägare och bolagsadmin får kreditera, fakturera om, registrera betalning och återbetalning samt godkänna manuella rader. En annan person än den som skapade raden godkänner.
- Varje bolag väljer ursprungsmärkning och minst två betalsätt. Kundens byte av betalsätt ska synas hos fakturaleverantören, på kundkortet och i API:t.
- Kundmejl går från bolagets verifierade domän. Fullmaktslänken gäller i 7 dagar.
- **Mallar och villkor:** Gridex tillhandahåller standardmallar som fylls med bolagets uppgifter. Bolaget kan byta till egna villkor.
- **Produktion är frivillig.** När bolaget slår på den får det Gridex standardvillkor direkt och kan byta till egna. Gränssnittet ska tydligt visa villkor och avgifter.
- **Bara superadmin får slå på och av produktion för ett bolag** (2026-12-27). Bolagets ägare får göra det längre fram, men inte nu. Bygg behörigheten som en egen rättighet så att den kan ges till ägaren senare.
- **Standard för produktion** (2026-12-27): kvartspris, 0 öre avdrag, 0 kr månadsavgift och aldrig under 0 öre för kunden. Bolaget kan ändra pris och villkor när produktion är på.

**Godkänt av ägaren 2026-12-27 (B4 med ägarens ändring):**
| Nr | Beslut |
|---|---|
| B1 | Start utan begäran om tidig start: sista ångerdagen + 4 dagar för byte, + 1 dag för inflytt |
| B2 | Bytet återtas automatiskt när ångern gäller |
| B3 | Ett avtal får vänta högst 30 dagar på att bolaget godkänns, sedan godkänner kunden igen |
| B4 | Gridex tar fram och superadmin publicerar standardmallar och standardvillkor, även för produktion. De fylls automatiskt med bolagets uppgifter. Bolaget får dem direkt, kan byta till egna villkor och tillbaka. Bolagets ägare publicerar de egna |
| B5 | En ny fullmakt som väntar stoppar inte en äldre som gäller |
| B6 | Kundens intyg om nätavtal räcker, men bytet stoppas om nätägaren säger något annat |
| B7 | Bolag med egna Mina sidor länkar till en öppen ångersida hos Gridex |

---

## 4. Gjort på källgrenen men inte i main

| Område | Färdigt med tester | Förs över i |
|---|---|---|
| Kundmatchning | Webbansökan skapar ett ärende i stället för att skriva över en kund. Sidan "Kontrollera kund" | Paket 1, 5 |
| Ånger | Utan inloggning, i mejl och på Mina sidor. Kvitto, ärende, beslut och ersättning | Paket 1, 3 |
| Fullmakt | Avslutad förblir avslutad, frysta uppgifter, bevis, giltighetstid, uppladdning, flera anläggningar | Paket 1, 11 |
| Signering | Sammanfattning, rätt knapp, låst mall, villkor som PDF, säljkanal | Paket 2 |
| Avtalsmallar | `lib/contract-documents` med sju produkter | Paket 2, 12 |
| Byte | Adressen räcker, val av byte, inflytt eller övertagande, ny kund på tidigare kunds adress, omprövning av stoppade byten | Paket 3, 5 |
| Roller | Smala rättigheter enligt ägarbesluten | Paket 4 |
| Pris | Kampanj, avrundning, tillval och jämförelse. Offert, avtal och faktura ger samma belopp | Paket 8 |
| Förlängning och avtalsbyte | Besked, bolagets prisval, brytavgift, byte under pågående leverans | Paket 8 |
| Faktura | Omfakturering, manuella rader, betalningar, återbetalning, betalsätt, preliminär faktura, kreditnota | Paket 9 |
| Kundmejl | Verifierad domän och påminnelser | Paket 10 |
| API | Förhandsinformation, signeringslänk och partnerns säljkanal | Paket 14 |
| Gränssnitt | Patcharna 01–30, svenska texter, revisionslogg | Respektive paket |

**Senaste körning på källgrenen** (`e6577b4934`, 22–23 december): 54 055 tester gröna och 74 röda. Av de röda ligger 73 i Ediel-testfiler och ett är P2-C nedan. Granskarna hittade inga P0 eller P1 i det granskade, men det gällde den gamla main-versionen. **Allt måste prövas igen mot dagens main.**

**Main har redan löst, bygg inte om:** stopp för fakturaavgift, startavgift på ersättande faktura, referensuppgifter på fakturan (kontrollera att alla lagkrav täcks), spärr och väntan för nya affärer, månadskörning och månadslås, slutfaktura vid kundbyte, arkivbevis, sammanslagning av kunder, omförsök av byten och bekräftelse av lämnad fakturafil.

---

## 5. Arbetspaket i ordning

### Paket 1. Stäng felen i main
Kontrollerade i koden på `917d34dbaf`.
- **1a. Webbansökan kan skriva över en befintlig kund.** `lib/website/customerApplicationOnboarding.ts:216` använder `link_unique` med `update_existing: true`. Rättning: träff på personnummer blir ett ärende, inget skrivs på kunden och inget konto kopplas. Källa: `*830000`, `*833000`.
- **1b. Ånger på Mina sidor stoppar inte bytet.** `lib/customer-legal/portalWithdrawal.ts:42` sparar bara en rad. Rättning: ärende, uppgift till personalen, stopp av bytet och kvitto med tid i mejl. Kund utan bevisad ångerinformation får inte nekas. Flytta över öppna rader.
- **1c. Återkallad fullmakt kan bli giltig igen.** `lib/customer-portal/tenantSync.ts`. Rättning i kod och databas. Källa: `*110000`.
- **1d. "Krediterad" godtas utan full kredit.** `gridex_decide_billing_underlay_correction_v1` kräver bara en referenstext. Källa: `*999998`.
- **1e. Produktionsavtal låser inte prismodellen.** Se paket 13, steg 1.

**Klart när:** varje fel har ett prov som var rött före och grönt efter, och ett annat bolag inte kommer åt något.

### Paket 2. Teckning enligt lagen
1. Förhandsinformation och sammanfattning före knappen, rätt knapptext, samtycke till dynamiskt pris.
2. Avtal, fullständiga villkor och ångerblankett som filer direkt efteråt.
3. Behåll main:s läge "avtalet väntar". Då får ingen bekräftelse, kopia eller ångertid starta. Kryss och val måste sparas i väntan.
4. Telefon- och hemförsäljning kräver kanal, skriftligt ja och uppladdat avtal.
5. Stoppa publicering när bolaget saknar telefon eller andra obligatoriska uppgifter.
6. Uppladdade avtal: main:s arkivbevis och vår kopia till kunden. Ett avtal som väntat får inte falla på dagkontrollen.

### Paket 3. Byte, inflytt och ånger
1. Anmäl direkt. Räkna start enligt B1 i **en** startmotor: main:s plan med våra två tidigaste datum (ångerfrist och annan kunds slut). Samma golv när ett datum räknas om.
2. **Ett register för tidig start:** main:s tabell, vår insamling. Gäller även enskild firma, webb och API.
3. Ånger före anmälan, efter anmälan och efter leveransstart. Återtag enligt B2, ersättning och fakturapåverkan.
4. Ett avtal utan mätpunkt väntar på nätägaren och fortsätter sedan av sig självt. Kontrollera att jobbet väcks i main.
5. Kundens egen uppsägning får aldrig stoppas av spärren för nya affärer.
6. Dödsbo, tvist, skyddad kund och klagomål ska ge ett synligt ärende.
7. Granska uppsägning och utflytt hela vägen. Det är inte gjort.
8. **Till Ediel-sessionen:** vägar som skapas som Z01, kvitto från varje nätägare, det tysta testläget i `compatAdapter.ts` och automatisk Z03C.

### Paket 4. Roller
Inför rättigheterna i avsnitt 3 i databas, sidor och åtgärder. Lägg till ett test som jämför alla roller i appen med databasen. Kundtjänst ska kunna ändra kontaktuppgifter men inte status. Personliga rättigheter ska gälla även på sidorna. Provet P2-C (`platform-admin-assigns-company-owner-sql.test.ts`) uppdateras till main:s feltext.

### Paket 5. Registrera kund
Dagens formulär har omkring 80 fält. Bygg fyra steg:
1. **Kund:** sök först. Välj befintlig eller ny.
2. **Adress och start:** byte, inflytt eller övertagande. Anläggnings-ID är frivilligt.
3. **Avtal och signering.**
4. **Kontroll:** vad som sparas, vad som saknas och vad som händer sedan.

Ta bort "Uppdatera befintlig kund" (tomma fält raderar uppgifter i dag) och "standardval för uppgiftsbegäran". Egna val för enskild firma, dödsbo, företrädare och utländsk kund. Befintlig anläggning ska kunna väljas så att samma bostad inte blir två. Fel visas vid fältet och formuläret töms aldrig. Avtal från kundkortet ska få fakturaadress (stäm av med Ediel-sessionen).

### Paket 6. Importera kunder
Fyra steg: fil, koppla kolumner, rätta rader, importera. Samma regler som paket 5.
- Rätta: tom cell som flyttar värden, Excel-datum, å, ä och ö i äldre filer, okända rubriker som försvinner tyst, "Fast pris" som blir timpris, "Aktiebolag" som blir privatkund och skräprader ur PDF.
- Kräv inte anläggnings-ID.
- Personalen ser vem raden gäller, kan rätta den och välja rätt kund.
- Samma fil igen ger inga dubbletter (main:s lösning).
- Förhandsgranska får inte tappa filen.

### Paket 7. Kundkortet
- En rad per anläggning: läge, vad som saknas och en knapp. I dag blandas anläggningar ihop.
- Visa de låsta priser kunden godkände.
- Visa avtal, fullmakt, bevis, utskick, betalsätt, fakturor, krediter och ärenden utan dubbletter.
- Fel visas i kortet, inte som helsida.

### Paket 8. Pris, förlängning och avtalsbyte
- För över prisrättningarna (AVT-012, 014, 048, 049). Main:s regel `length > 0 ? … : offer` för tillval får inte komma tillbaka.
- Förlängning med besked, nytt pris, skäl och rätt att säga upp. Nytt slutbesked när datumet ändras (AVT-054).
- Årsavgift: pröva om den tas en gång eller varje år. Antal anläggningar ska följa med till fakturan.
- Slå ihop de två filerna `underlayPriceWindows.ts`.

### Paket 9. Faktura och betalning
1. Main:s månadskörning är stommen. Lägg in våra regler en i taget i `underlayEngine.ts`.
2. Omfakturering vid fel pris, avgift eller avtal. Main:s läge `void` räknas inte som en levande faktura.
3. **P2-A:** på en krediterad samlingsfaktura ska övriga anläggningar alltid kunna faktureras. Hoppa över dem som redan är klara.
4. Manuella rader, betalningar, återbetalning, betalsätt och uppskattad faktura.
5. Startavgiften får aldrig försvinna när ett utkast makuleras.
6. Kontrollera alla lagkrav på fakturan från 2027-01-01.
7. Räkneexemplen i `6-faktura-utskick.md` ska vara tester.
8. Capways koder och Nordfins schema väntar på deras svar: `../fragor-leverantorer.md`.

### Paket 10. Kundmejl
Utkorgen i main är ny. Lägg vår regel om verifierad domän på den. Interna larm är inte kundmejl. Studsade viktiga mejl blir en uppgift. Inga dubbla utskick.

### Paket 11. Fullmakter
Standardmall även för webb och partner (AVT-073). Rätt fullmakt per uppdrag, bolag och anläggning. Val av giltighet i alla vägar. Bara fullmaktsdelen skickas till nätägaren, aldrig hela avtalet. Gemensam kontroll före Ediel-meddelanden (AVT-029, 071) lämnas till Ediel-sessionen.

### Paket 12. Standardmallar och villkor (DEL B)
Krav: `../del-b-avtalsmallar.md`. **Avsnitt 5 där är inaktuellt:** spärren för nya affärer finns i main och ska bara kopplas in.
1. Standardmall per avtalstyp och kundtyp, fylld med bolagets uppgifter, priser och datum.
2. **Så väljs villkor:** bolagets publicerade version, annars Gridex standard. Regeln finns i vyn `gridex_tenant_effective_legal_sources_v`; återanvänd den.
3. Bolaget kan byta till egna villkor och tillbaka till standard. Obligatoriska delar enligt lag går inte att ta bort.
4. Ett signerat avtal behåller alltid sin version. En ny standard ändrar varken signerade avtal eller bolagets egna.
5. Visa en förhandsgranskning och skillnaden mot standarden före publicering.
6. Rätta den trasiga länken till juridiken och stoppa publicering av arkiverad text (AVT-050).
7. Den privata regeltexten (NY, PB, PF) får inte läggas i Git. Fråga ägaren vilka av reglerna som ingår.

### Paket 13. Produktion
Produktion är **inget krav**. Kartläggning med rader: `produktion-kartlaggning.md`.

**Steg 1. Rätta priset (tas i paket 1).** Avtalet sparar bara fast ersättning (`lib/pricing/contractPricingVersioning.ts`, blocket `production`). Uträkningen läser `price_model` (`lib/production/compensationMonth.ts:73`), som ingen kod sparar. Avtal med kvartspris, påslag, avdrag eller månadsavgift stoppas därför med `contract_price_unconfirmed`. Lås hela prismodellen vid signering.

**Steg 2. Av och på.**
- **Av (standard för nya bolag):** inga produktionsavtal säljs. Menyn och valet "Produktion" döljs om bolaget saknar produktionskunder, saldo och öppna ärenden. Inget går att fastna på.
- **Mottagning gäller ändå:** får en elkund solceller tar bolaget emot överskottet enligt Gridex standardvillkor. Drift av bolaget får inte stoppas för att egna mottagningsvillkor saknas.
- **På (bara superadmin, prövas även i databasen):** bolaget får direkt standardvillkor, standardpris och standardtext för självfaktura i samma sparning. Har bolaget egna villkor behålls de.
- **Av igen (bara superadmin):** nya avtal stoppas, löpande avtal fortsätter.
- Balansansvarig krävs när en produktionspunkt faktiskt ska tas emot. Ändringen i driftkontrollen görs av Ediel-sessionen.

**Steg 3. Standardmallar för produktion,** privat och företag:
- produktionsavtal
- villkor för mottagning av överskott
- självfaktura, med kundens godkännande i en egen ruta
- sammanfattning
- ångerinformation: ge 14 dagar tills jurist sagt annat

Mallarna fylls automatiskt med bolag, kund, anläggning, prismodell, avgifter, moms, utbetalning och uppsägning. Samma regel som i paket 12 avgör egen version eller standard. **Riktningen avgör mallen före pristypen**, annars får ett produktionsavtal en förbrukningsmall.

**Steg 4. Tydligt gränssnitt.** Samma ruta i bolagets inställningar, erbjudande, signering, kundkort och Mina sidor (siffrorna är exempel):

```
Produktion   [ PÅ sedan 1 februari ]
Så får kunden betalt
  Elpris per kvart (snitt)    60,00 öre/kWh
  Bolagets avdrag             –4,00 öre/kWh
  Kunden får                  56,00 öre/kWh före moms
Avgifter
  Månadsavgift                0 kr
  Moms                        enligt kundens momsstatus
Negativt elpris               kunden får aldrig under 0 öre
Betalas                       avdrag på elfakturan
Villkor: Gridex standard v3   [Visa] [Använd egna villkor]
```

- Bolagets användare ser om produktion är av eller på, men ingen knapp för att ändra det. Texten säger att Gridex slår på den.
- Dela dagens långa sida i flikarna Pris och villkor, Utbetalningar och Rapporter. Säg överst om produktion är av eller på.
- Räkneexempel för en månad: levererad el, ersättning, avgifter, moms och summa.
- Ta bort momssats och avräkningsval ur erbjudandet. Moms styrs av kunden och självfaktura av kundens val.
- "Förbrukning och produktion" sparas i dag som bara förbrukning. Skapa ett avtal per riktning.
- Visa momsrutan på kundkortet bara för produktionskunder. Visa ersättningen på Mina sidor, inte "påslag".
- Skriv inget om skattereduktion för el som levereras efter 2025.

**Steg 5. API:** produktionserbjudande, prismodell, avgifter, villkorsversion, ersättning, saldo och självfaktura, bara när bolaget har produktion.

**Tester:** av stoppar inget annat; mottagning fungerar med av; på ger standard direkt; egen version vinner; ny standard ändrar inget gammalt; kvartspris med avdrag och avgift ger rätt ersättning och faktura; bolagets ägare och bolagsadmin nekas att slå på eller av, superadmin får; bolag A ser aldrig bolag B:s villkor; självfaktura stoppas utan godkännande.

Jurist och redovisningsansvarig godkänner texterna innan de används.

### Paket 14. API, dokumentation och Mina sidor
1. **Kund-API:** ångra, säga upp, återkalla fullmakt, se och byta betalsätt, hämta avtal, villkor, fullmakt och faktura som PDF. Kunden måste vara bevisligen inloggad.
2. **Webb-API:** förhandsinformation, sammanfattning, signeringslänk, tidig start och status "väntar på godkännande" (`waiting_company_approval` betyder inte tecknat).
3. **Partner-API:** `sales_channel` och ett tydligt svar när spärren för nya affärer är på, i stället för fel 500.
4. **Mina sidor:** behåll "Säg upp avtal", visa ånger och betalsätt, lägg till "Mina uppgifter", markera aktiv sida och låt fel läsas upp. `/teckna-avtal` töms inte vid fel.
5. Ny OpenAPI-version. Ändra aldrig en publicerad version. Uppdatera guiden efter färdig kod.
6. Lista ändringar för integratörer: osignerat avtal utan förhandsinformation, nya felkoder, ny betydelse för `remaining_amount`, `sales_channel` och ångerlänk på webbplatsen.
7. **Slutprov:** en testwebbplats klarar hela kundresan med bara dokumentationen.

### Paket 15. Resten av listorna
- AVT-005 (gammalt formulär med förval), AVT-007 (dubbla loggrader), AVT-091 (B6). AVT-101 är inte belagd: Ediel-sessionen.
- AVT-092, 087–090, 099 och 100 har delar i webbens eget repo.
- Interna feltexter (H58), publicering av pris med fyra ögon (H74), smala roller (H72–H76), klagomål på en faktura (H150), "Mina uppgifter" (H151).
- Kunddubbletter: läs alla kunder, inte bara 1 200.
- Mobil, kontrast och tangentbord i webbläsare.
- Signeringsplanens dokument 02–05 är inte lästa.
- Moduler (H80–H86) och H152–H156: fråga ägaren vad som ska byggas.
- Gå igenom PR 1468–1471, 1505, 1513, 1525, 1537 och 1544 mot main. Föreslå vilka som stängs, stäng dem inte själv.
- Full lista: `7-avstamning.md` del A och B, `../h-listan-20261222.md` och `../sparbarhet-20261222.md`.

### Paket 16. Slutkontroll
1. Hela migreringskedjan på en kopia med samma rättigheter som ops-dev.
2. Hela testsviten, typkontroll, bygge och alla kontrollskript.
3. Hela kundresor: webb, telefon, partner och import, från teckning till slutfaktura, med ånger i varje läge.
4. Två bolag samtidigt och varje roll för sig.
5. Schemafil och typer skapas av den som äger dem.
6. Två oberoende granskare på exakt slutversion.

---

## 6. Före drift, hos ägaren
- Låt jurist läsa mallarna.
- Bolagen fyller i telefon, webbplats, fakturauppgifter och minst två betalsätt, och publicerar mallar och erbjudanden igen.
- Verifierade mejldomäner och `SIGNATURE_EVIDENCE_SECRET` (minst 32 tecken).
- Aktörstest, certifikat, balansansvarig och eSett för varje bolag.
- Svar från Capway och Nordfin. Besked till integratörer.

## 7. Så rapporterar du
Efter varje paket, på enkel svenska: vad som är klart, PR-länk, tester med siffror, vad som inte är prövat och vilka beslut som behövs. Skriv aldrig att något är klart om det inte är i main och testat.
