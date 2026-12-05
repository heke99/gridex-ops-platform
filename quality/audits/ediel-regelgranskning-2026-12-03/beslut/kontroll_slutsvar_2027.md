# Kontroll av `slutsvar_och_2027_overgangar.md` (2026-12-05)

Ägarens fil har prövats mot källorna, påstående för påstående. Källorna lästes 2026-12-05:

- ediel.se: Portal/Document 3314 (Generella regler 24.A rev 7, 261203), 3338 (PRODAT 26.A rev 4), 3378 (PRODAT 27.A rev 1), 3364 (UTILTS 25-A-5), 3380 (ETG 2026-10-27), 3368 (ETG 2026-04-28), 3270 (CA-byte), 3297 (UTILTS-testdata), 3300 (PRODAT-testdata el 4-0-5), 3302 (TGT 6-0-6) och 3336 (exempelsamling objekt), samt EdielNews 2325
- data.riksdagen.se: SFS 2026:1281, 2026:1282 och 2026:1522
- SFS 2026:1849 (officiell PDF)
- EU 2026/855 (svensk EUT-text via Publikationsbyråns Cellar, samma text som på EUR-Lex)
- TSO-DSO-vägledningen (Final Guidance Document, 2026-07)
- Ei:s föreskriftsregister för el
- energiforetagen.se: "Tekniskt leverantörsbyte på 24 h"
- bilaga B11 och den lokala EIFS 2025:1

Ei:s vägledning 2024 (Handbok – vägledning för tillgängliggörande av mätvärden) gav 404 och kunde inte prövas.

Uppladdningsfilen `Gridex_Ediel_slutsvar_och_2027_overgangar.md` är byte för byte identisk med beslutsfilen. PRODAT-testdatabilagan på ediel.se (3300) är identisk med uppladdad `TGT_PRODAT_Bilaga_1-Testdata_per_testkund_version_el_4-0-5.xlsx`.

## Tabell

| # | Påstående | Utfall | Källa | Rättelse |
|---|---|---|---|---|
| 1 | Tidslinjen 5 dec 2026: PRODAT och PRODAT-APERAK `E2SE6A` (26.A rev 4), UTILTS och APERAK `E5SE5A` (25-A-5) | STÄMMER | 3314 §2.2, UNH-tabellen. 3338 framsida "Revision 4". 3364 framsida | – |
| 2 | CONTRL använder `EDIEL2` enligt Generella regler 24.A rev 7 | STÄMMER | 3314 framsida (24.A, rev 7, 2026-12-03). §2.1: `0057 Association assigned code … EDIEL2`, exemplet `UNH+1+CONTRL:2:2:UN:EDIEL2`. UNH-tabellen: "övriga meddelanden EDIEL2" | – |
| 3 | 31 dec 2026: art. 3 i EU 2026/855 börjar tillämpas. Art. 1 anger tekniskt byte inom 24 h vilken arbetsdag som helst | STÄMMER | 2026/855 art. 1.1, 3 och 12 | – |
| 4 | 1 jan 2027: elmarknadslagen och elsystemförordningen träder i kraft (uppsägning, utsedd mottagare, energidelning) | STÄMMER | 2026:1282 1 §. 2026:1522 övergångsbest. p. 1 | Undantag: elmarknadslagen 11 kap. 26–33 §§ och 12 kap. 4–6 §§ samt elsystemförordningen 11 kap. 2 § och 12 kap. 1 § träder i kraft först 2027-07-01 |
| 5 | Elleverantören anmäler egen uppsägning samma dag till den systemansvariga | STÄMMER | Elmarknadslagen 12 kap. 12 § | – |
| 6 | Elsystemförordningen 13 kap. reglerar anmälan till elleverantören, även när mottagning av delad el upphör, samt elleverantörens register | STÄMMER | 2026:1522 13 kap. 1–3, 5–7 och 9 §§ | – |
| 7 | PRODAT-tillståndet används för mätvärdesåtkomst vid energidelning, inledningsvis med `S17` och `E2SE6A` | STÄMMER | 3338 §2.3 s. 36 med fotnot 1 ("kommer då ersätta S17") | – |
| 8 | ETG: en elleverantör som deltar i energidelning behöver ESCO-rollen och test av Z13/Z14/Z15/Z18 från 2027-01-01 | STÄMMER | 3380 §4.1 s. 3: "en elleverantör som avser medverka i energidelning kommer behöva lägga till rollen energitjänsteföretag och testa PRODAT Z13, Z14, Z15 och Z18 för att bli godkänd på Edielportalen, detta gäller från 1 januari 2027" | Precisera "avser medverka" och "för att bli godkänd på Edielportalen" |
| 9 | Elmarknadsutveckling: godkänd `Z03L` följs av `Z04L` inom 24 h från mottagningen, från 2027-01-01 | STÄMMER | Energiföretagen 2026-09-04 | Branschbesked, inte föreskrift. Z03L ska fortsatt lämnas senast 14 dagar före start, och starten sker vid dygnsskifte |
| 10 | 7 jan 2027: nya systemcertifikat för PRODAT-kryptering får två års giltighet, äldre certifikat fem år | STÄMMER | 3314 ändringslogg 24.A.7 och bilaga A ("För certifikat utfärdade innan 2027-01-07 gäller giltighetstiden 5 år") | – |
| 11 | 1 apr 2027: 27.A rev 1 inför `E2SE7A` för PRODAT och APERAK. Energidelning med `Z13S`–`Z18S` och `S19` | STÄMMER | 3378 framsida och §2.3. 3314 UNH-tabellen. EdielNews 2325 | 27.A §2.3: S17 och S18 används inte vid energidelning |
| 12 | Tvåveckorsregeln och regeln om omsändning med sändningstidpunktens version, om inget annat avtalats bilateralt | STÄMMER | 3314 §1.4 | – |
| 13 | Versionsbeskedet: bara aktörer som berörs av energidelning behöver testa | STÄMMER | EdielNews 2325 (2026-10-01) | – |
| 14 | 1 jul 2027: anvisning till kund utan leveransavtal upphör och sistahandsleverantör införs | STÄMMER | 2026:1282 1 § och 21 § ("till och med den 30 juni 2027") | – |
| 15 | Kundens begäran enligt 12 kap. 4–6 §§ ska skiljas från nätets anmälan enligt 11 kap. 26–28 §§ | STÄMMER | Elmarknadslagen 12 kap. 4 § (begäran, under 100 000 kWh), 5 § (offentliggörande), 6 § (fritt val). 11 kap. 26–28 §§ | – |
| 16 | Elmarknadslagen 11 kap. 22–28 §§: frist, återställande och övertagande (frågan Svk 2) | STÄMMER | 11 kap. 22 § (tio vardagar, högst 15 kalenderdagar), 23 § andra st., 24–25 §§, 26 § ("dagen efter fristens utgång"), 27 § ("så snart som möjligt"), 28 § | – |
| 17 | Elmarknadslagen 11 kap. 2 och 4 §§ | STÄMMER (finns inte uttryckligen i filen) | 11 kap. 2 §: leverans endast där balansansvar finns, utom under fristen i 22 §. 4 §: delad el får bara matas in om någon har balansansvar i inmatningspunkten | Saknas i filen. Ska in i v54 (se nedan) |
| 18 | Övergångslagen 25–26 §§: redan anvisade avtal övergår till utbudsvillkor med högst 14 dagars uppsägning och utan pris bestämt för viss tidsperiod. Kunden ska få föreskriven information | STÄMMER | 2026:1282 25 och 26 §§ | 26 § anger tidpunkten "så snart som möjligt efter utgången av juni 2027" och fyra obligatoriska punkter |
| 19 | Elmarknadslagen 10 kap. 4 § och elsystemförordningen 10 kap. 18 §: rapportering till producentens utsedda företag från 2027-01-01 | STÄMMER | 2026:1281 10 kap. 4 § ("på begäran av en elproducent"). 2026:1522 10 kap. 18 § | – |
| 20 | Kartläggningen ska rapporteras senast 2027-07-01. Ei ansvarar enligt elsystemförordningen 10 kap. 40 § (SFS 2026:1849) | STÄMMER | 2026/855 art. 9.4 ("senast den 1 juli 2027"). SFS 2026:1849 10 kap. 40 § p. 2 | Datumet kommer från EU art. 9.4, inte från SFS. Rapporten går till Entso för el och EU DSO-enheten med information till kommissionen. SFS-PDF:en saknar egen ikraftträdandebestämmelse och gäller med förordningen från 2027-01-01 |
| 21 | Elsystemförordningen 12 kap. 24 § p. 1 ger Ei bemyndigande om anmälan enligt 12 kap. 12 § | STÄMMER | 2026:1522 12 kap. 24 § | Rättar `sokning2` Svk 12, som påstod att det saknas bemyndigande |
| 22 | Ei har inte publicerat format eller kanal för samma-dagsanmälan | STÄMMER | Ei:s föreskriftsregister för el: senaste EIFS är 2026:10, utan föreskrift om anmälan. Ingen träff i 3314, 3338, 3378 eller ETG | – |
| 23 | Svk 2: 27.A säger att obefogad `Z04A` bör avvisas. Fält 260 är en egen kontroll | STÄMMER | 3378 §2.1. 3380 s. 3. Bilaga 4 (fält 260) | – |
| 24 | Svk 3: SG14 högst 18 och SG16 högst 10 per SG8 i PRODAT-diagrammet | STÄMMER | 3338 §2.5 s. 40: `SG. 14 D 18`, `SG. 16 D 10` (samma i 27.A) | Gränserna är Ediels profil. CONTRL kontrollerar bara UNSM-gränsen (3314 §2.1.2), så ett överskridande av 18 eller 10 inom UNSM-gränsen avgörs i APERAK. Filen håller isär det, men det bör sägas uttryckligen |
| 25 | Svk 3 och kodlistan: hänvisningen "PRODAT §3.5 s. 93–94" | STÄMMER DELVIS | 3338 innehåll: §3.3 "Uppgifter i APERAK" s. 91–96, §3.5 "Segmentbeskrivning" s. 98 | Kodlistorna A902–A905 finns i **§3.3** (s. 92–95), inte i §3.5. Rätta även källraden under "Bekräftade kvittenskoder" |
| 26 | Svk 4: `DTM+92` och `DTM+93` tillsammans i `Z09D` ger `40/109` | STÄMMER | 3338 ändringslogg och bilaga 4, fält 211 ("avvisas med kod 109 i fält A903") | – |
| 27 | TGT 5.4.1: båda avtalsdatum saknas ger `A902=41`, `A904=210` och/eller `211` | STÄMMER | 3302 s. 73: `ERC…=41`, `4441 = 210` "Och/eller" `211`, `BGM/1225 = 34` | – |
| 28 | Kodlistor PRODAT: `A902` = 40, 41, 42, 100. `A903` = 100, 102–110. Lika i 26.A och 27.A. `BGM/1225` = 34 eller 27 | STÄMMER | 3338 s. 92–95 och 3378 s. 92–95 (diff: bara sidhuvuden). 3338 §3.5 DE 1225 | Se rad 25 om avsnittsnummer |
| 29 | UTILTS-APERAK: `A902` = 41, 42, 100. `A904` i `SG4/FTX+AAO/C107/4441` | STÄMMER | 3364 §5.3 (A902/A904) och ERC-segmentet | – |
| 30 | UTILTS-ERR: `528=41`. `531` = E10, E14, E16, E18, E29, E47, E49, E50, E51, E55, E61, E62, E73, E87, E90, E97, E98 | STÄMMER | 3364 bilaga 1 s. 126 och STS-segmentet ("ska i UTILTS-ERR alltid ha värdet 41") | – |
| 31 | Dubblettkontroller: `UNB/0020` ger CONTRL 4. UTILTS `BGM/1004` ger `42/203`. `IDE+24/7402` ger `42/505` | STÄMMER | 3314 §2.1.2 och §4.2.1. 3364 bilaga 1 s. 122 (203: "Felkod 42 används om dokument id ej är unikt över tid") och s. 123 (505) | – |
| 32 | Svk 6: testdatabilagan återanvänder fält 325 i Z15V i nätprovet 6.2.2 och ESCO-provet 9.1.2 (C563/D563, C99/D99) | STÄMMER | 3300, fliken `Testkund 40 - 65 - nätägare`: C552/D552 "Testfall 6.2.2", C563 `TILLST61`, D563 "Samma som i Z18V". Fliken `Testkund 70 - 76 - ESCO`: C89/D89 "Testfall 9.1.2", C99 "sätts av avsändaren", D99 "Samma som i Z18V" | Tillägg: samma ESCO-prov anger `S17 (Z18V)` och `S17 (Z15V)` (rad 94). Testdatan är alltså S17-baserad och avgör inte övergången till S19 |
| 33 | Q13: `23-DGI-PRODAT` i fält 311 för 4.6.1, 4.7.1, 6.2.1, 6.2.2 och 6.3.1 (D364:F364, C554:E554, C570) | STÄMMER | 3300, nätfliken, raderna 362/364, 552–554 och 568/570 | C364 (4.5.1, Z03L) är `23-DDQ-PRODAT` och ingår inte, vilket är korrekt |
| 34 | TGT U2.2.4/U3.2.2: C513/C543 = 806/15, C534 = 24, C567 = 26, ESCO C114 = 806/15, ESCO C135 = 24 | STÄMMER | 3297: fliken `Testanlägg 1 - 24 - lev och ba` C513, C543, C534 och C567. ESCO-fliken C114 och C135 | – |
| 35 | Svk 11: E66-produkterna U108Q, UT304Q och UT305Q (rader 114, 123–126) | STÄMMER | Tidsserieprodukter_20260928 R114 och R123–R126. 3364 s. 55 (262/510 "-" för E66) och s. 79. 3336 s. 45 exempel 2g (`23-DGI-E66-T`, `NAD+DGI`, `E23`, `15:806`) | – |
| 36 | Svk 18: katalogen anger "> 50 MW" för L654Q | STÄMMER | Tidsserieprodukter R46 "> 50 MW" | – |
| 37 | Svk 17: Generella regler A.3.2.1, föregående CRL med larm | STÄMMER | 3314 bilaga A | – |
| 38 | Ediels dokument 3270 beskriver CA-byte och spärrlistor | STÄMMER | 3270 (2022-06-23): EDIEL CA v3/Expisoft, två utgivare, "två olika spärrlistor" | Dokumentet är från 2022 och avgör inte företrädet mot CP-SVK §4.4.7 c |
| 39 | Svk 15: ETG 28 april §5 innehåller en tidig tolkning som omfattar alla veckodagar | STÄMMER | 3368 §5: "Tolkningen bör vara att det är PRODAT Z04 som ska skickas inom 24 timmar, oavsett dag i veckan och att det inte är APERAK…" | Det är en mötestolkning. Elmarknadsutveckling skulle kontakta Ei |
| 40 | Svk 15: TSO-DSO-vägledningen s. 10–11 beskriver steg 1.13–1.19 som teknisk process, även vid framtidsdaterad start | STÄMMER | Final Guidance Document s. 10–11 | Vägledningen säger "within 24 hours on any working day", vilket inte stämmer med ETG:s "oavsett dag i veckan". Det ska noteras som konflikt |
| 41 | Svk 15: EIFS 11 kap. 6 § (tredje dagen) och 9 § (tre kalenderdagar) | STÄMMER | EIFS 2025:1 11 kap. 6 och 9 §§ | – |
| 42 | Ei 1: Ei:s vägledning bilaga 1 s. 41 och 43 (steg 2.3 och 2.15) | KAN INTE PRÖVAS | ei.se-länken gav 404 | EIFS 12 kap. 8 § (sju syften inklusive "Giltigt tillstånd saknas") och PRODAT fält 323 (B71–B76) stämmer |
| 43 | Ei 5: ingen bevisform framgår av elmarknadslagen 10 kap. 4 § och elsystemförordningen 10 kap. 18 § | STÄMMER | Båda paragraferna i fulltext, utan formkrav | – |
| 44 | Svk 13: Å, Ä och Ö förbjudna i subadress, `UCI/0085` oanvänt, PRODAT s. 90 (APERAK om möjligt, annars CONTRL) | STÄMMER | 3314 §§2.1.3 och 5.2.3. 3338 s. 90 | – |

**Summa:** 44 påståenden prövade. 42 STÄMMER (varav 1 som inte står uttryckligen i filen), 1 STÄMMER DELVIS, 0 STÄMMER INTE och 1 KAN INTE PRÖVAS. Vid 9 av raderna med STÄMMER behövs ett förtydligande. Kontrollerna har inte hittat något sakfel i de nya påståendena.

## Frågor som stängs

`sokning2_oppna_fragor.md` har 21 frågor (Svk 1–16 och Ei 1–5). Ägarens fil har 23 punkter (Svk 1–18 och Ei 1–5): den delar upp Svk 3 i två punkter och lägger till 24 h och rättelser som egna punkter. Bedömningen nedan gäller ägarens 23 punkter.

**Helt stängda: ingen.** Filen ger inget nytt slutligt svar om kod eller kanal. Alla punkter som var obekräftade är fortfarande obekräftade enligt källorna.

**Delvis stängda (ett delmoment besvarat):**

- **Svk 14 / Ei 3 (samma-dagsanmälan).** Mottagaren är bekräftad: den systemansvariga, enligt 12 kap. 12 §. Ei har bemyndigande enligt elsystemförordningen 12 kap. 24 § p. 1. Kanal och format är fortfarande öppna. `sokning2` ska rättas på den punkten.
- **Ei 5 (bevisform).** Det är bekräftat att varken lag eller förordning ställer formkrav. Öppet: om Ei avser att föreskriva något.
- **Svk 15 (24 h).** Startpunkten är mottagen Z03L, och kravet gäller från 2027-01-01. Helgfrågan har nu två motstridiga källor: ETG ("oavsett dag i veckan") och TSO-DSO ("on any working day"). Den är fortfarande öppen.
- **Svk 2 (Z04A).** De lagliga utlösarna (11 kap. 26–28 §§) och övergångsreglerna (övergångslagen 15–20 §§ till och med 2027-06-30) är bekräftade. ERC/A904 är fortfarande öppna.

## Nya regler till v54

Alla regler är verifierade mot källorna ovan. Kontrollera mot `BESLUTSTABELL_v53.tsv` innan de förs in, så att inget ID dubbleras.

**Från 2026-12-31 / 2027-01-01**

1. EU 2026/855 art. 3 gäller elföretag från 2026-12-31. Bytesflödet ska kunna mappas mot steg 1.13–1.19.
2. Z04L inom 24 h från mottagen Z03L. Bevaka frist och larm per ärende. Källan är ett branschbesked. Z03L ska fortfarande lämnas senast 14 dagar före start, med start vid dygnsskifte.
3. Elleverantörens egen uppsägning anmäls samma dag till den systemansvariga (12 kap. 12 §). Kanalen saknas. Kräv en manuell rutin med kvitto och tidsstämpel tills Ei eller Ediel beslutar.
4. Energidelning kräver ESCO-roll och godkänt test av Z13, Z14, Z15 och Z18 på Edielportalen. Spärra energidelningsflöden utan godkännande (ETG 2026-10-27).
5. Mellan 2027-01-01 och 2027-03-31 bär PRODAT ingen energidelningskod (`S17`, `E2SE6A`). Systemet måste själv märka energidelningsärenden, med bara kvart (15 min) och anläggningstyp produktion, förbrukning eller "Ej spec.".
6. Elsystemförordningen 13 kap.: ta emot elanvändarens anmälan om start, upphörande och överlåtelse (1–3 §§). Kontrollera obligatoriskt innehåll (5–6 §§), begär komplettering (7 §) och för register över inmatnings- och uttagspunkter (9 §). Avdraget görs kvart för kvart (11 §).
7. Elmarknadslagen 11 kap. 4 §: delad el får bara matas in om balansansvar finns i inmatningspunkten. Validera detta före energidelningsavdrag.
8. Elmarknadslagen 11 kap. 2 §: leverans bara i leveranspunkt med balansansvar, utom under fristen i 22 §.
9. Producentens utsedda företag: byt lagstöd från 9 a § förordning 1999:716 till elmarknadslagen 10 kap. 4 § och elsystemförordningen 10 kap. 18 §. Inget formkrav.
10. PRODAT-krypteringscertifikat utfärdade från 2027-01-07 gäller i 2 år och äldre i 5 år. Validera per certifikat, inklusive spärrstatus.

**Från 2027-04-01**

11. UNH-version `E2SE7A` för PRODAT och PRODAT-APERAK. Ta emot `E2SE6A` till och med 2027-04-14. Vid omsändning används sändningstidens version, om inget annat avtalats bilateralt.
12. Energidelning: `Z13S`, `Z14S`, `Z15S` och `Z18S` med `S19`. `S17` och `S18` är förbjudna vid energidelning. Bara 15 min. Övergången för påbörjade S17-ärenden är OBEKRÄFTAD och kräver manuell hantering.

**Från 2027-07-01**

13. Ingen ny anvisning av elleverantör. Inkommande `Z04A` avvisas om förutsättningarna enligt 11 kap. 26–28 §§ saknas. Koden är obekräftad.
14. Övergångslagen 25 §: anvisade avtal som finns kvar vid utgången av juni 2027 får villkor ur utbudet, högst 14 dagars uppsägning och inget pris bestämt för en viss tidsperiod.
15. Övergångslagen 26 §: kunden informeras så snart som möjligt efter utgången av juni 2027 i fyra punkter: avvecklingen, de nya villkoren, utbudet med priser och var oberoende jämförelse finns.
16. Om Gridex blir leveransskyldig sistahandsleverantör: 11 kap. 29–31 §§ (information, högst 14 dagars uppsägning, inget tidsbestämt pris) och 12 kap. 4 och 6 §§ (leverans på begäran under 100 000 kWh och fritt val ur utbudet).
17. Övervakning utan systemkrav: Ei rapporterar nationell praxis senast 2027-07-01 (2026/855 art. 9.4 och elsystemförordningen 10 kap. 40 §). Mappningen av steg 1.17 och helgberäkningen kan ändras därefter.
