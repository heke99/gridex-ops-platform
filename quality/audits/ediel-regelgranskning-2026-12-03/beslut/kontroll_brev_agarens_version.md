# Kontroll av ägarens brevversion (2026-12-05)

Granskat: `BREV_agarens_version_2026-12-05.md` med brev till Svenska kraftnät (Svk 1–25 och tre dokumentationsfrågor), till Ei (1–6) och till juristen (1–3), samt det interna källfacit. Vi har jämfört med `BREV_slutliga_fragor.md`, `kontroll_svar_v4_38v2.md` och `kontroll_svar_38.tsv`.

Sidnummer avser tryckt sida:
- I P, P27, T och TGT är tryckt sida samma som PDF-sidan.
- I H är tryckt sida PDF-sidan minus 1.
- I U används sidfoten ”Sida N av 135”.

Förkortningarna följer facit. TGT-Bil PRODAT är TGT PRODAT Bilaga 1, testdata per testkund, el 4-0-5. TGT-Bil UTILTS är TGT UTILTS Bilaga 1 el 3-1-0-v2026.

Hämtat 2026-12-05:
- Ediel kundtjänst på ediel.se/Info/kundtjanst.
- Ei:s startsida.
- ediel.se Portal/Document 3364, 2702 och 3380. Filnamnen motsvarar U 25-A-5, Tidsserieprodukter 2026-09-28 och ETG 2026-10-27.
- Ei:s rapport om nationell praxis (xlsx).
- Energiföretagens besked om 24-timmarsbyte.

## Påståenden

| Brev/nr | Påstående | Utfall | Källa | Rättelse |
|---|---|---|---|---|
| Svk inledning | Versionerna P 26.A rev 4, P27 27.A rev 1, U 25-A-5, T 24.A rev 7, H 26B och TGT 6.0.6 | STÄMMER | P och P27, titelsida. U, titelsida (E5SE5A, revision 5, 2026-10-01) och Portal/Document 3364. T, titelsida (rev 7, 2026-12-03). H, titelsida (26B, 2026-10-01). TGT, titelsida (6.0.6, 2026-08-27). | – |
| Svk inledning | Numreringen 1–24 följer den tidigare listan | STÄMMER | `BREV_slutliga_fragor.md` nr 1–24 har samma ämnen i samma ordning. | – |
| Svk adress | ediel@svk.se är adressen till Edielkundtjänsten | STÄMMER | ediel.se/Info/kundtjanst: ”Ediel kundtjänst kontaktas på epost-adressen ediel@svk.se” | – |
| Svk 1 | U §5.2 och Bilaga 1 s. 122 beskriver huvudkontrollen | STÄMMER | U §5.2 s. 106–107: fel i meddelandehuvudet ger negativt APERAK på hela meddelandet. U Bilaga 1 s. 122: NAD/3039, fält 208, kontrolleras bara till formatet. | – |
| Svk 2 | T §2.2 s. 18: utebliven APERAK-begäran är i sig inget fel | STÄMMER | T s. 18: ”En utelämnad begäran om APERAK ska inte behandlas som ett fel.” | – |
| Svk 2 | P och P27 Bilaga 4 s. 122: avvisning förutsätter att 313 saknas eller inte är AB/NA | STÄMMER | P och P27 s. 122: ”Meddelandet får endast avvisas om fältet saknas eller inte är AB eller NA.” | – |
| Svk 3 | P27 §2.1 s. 15: en obefogad Z04A bör avvisas | STÄMMER | P27 s. 15: ”Ett PRODAT Z04A gällande sistahandsleverantör bör avvisas om inte förutsättningarna … är uppfyllda.” | – |
| Svk 3 | Bilaga 4 s. 125: fält 260 kontrolleras mot område och roll | STÄMMER | P27 s. 125, fält 260: ”Z04A – giltigt omr.id där leverantören är anvisad leverantör / sistahandsleverantör.” | – |
| Svk 3 | Elmarknadslagen 11 kap. 22–28 §§ gäller grunden för överföringen | STÄMMER | SFS 2026:1281 11 kap. 22–28 §§. 26–28 §§ träder i kraft 2027-07-01. | – |
| Svk 4 | Fält 223 är `CCI++Z13` och fält 226 är `RFF+LI` | STÄMMER | P §2.6 och Bilaga 5, till exempel s. 140–142. | – |
| Svk 5 | P Bilaga 4 s. 123: A903=109 när både 210 och 211 finns i Z09D | STÄMMER | P s. 123: ”Om både fält 210 och 211 skickas i PRODAT Z09D avvisas med kod 109 i fält A903.” | – |
| Svk 5 | P §3.3 s. 94 kopplar A903 till ERC 40 | STÄMMER | P s. 94: ”Fält A903 måste anges om fält A902 (ERC-felkod) = 40”. §3.3 omfattar s. 91–96. | – |
| Svk 6 | T §2.1.2 skiljer syntaxkontrollen från identitetskontrollen | STÄMMER | T s. 12–13. Listan över CONTRL-kontroller nämner inte partsidentitet. Anvisningskontroller görs ”ENDAST” i APERAK. | – |
| Svk 7 | Svensk el använder `23-DGI-PRODAT`. Gasvärdena är `27-DDQ-PRODAT` och `E2SE6B`. 311 är UNB/0026 och 312 är UNH/0057. | STÄMMER | T s. 28 (aktuella PRODAT-koder). P s. 17 och s. 122. | – |
| Svk 7 | P och P27 Bilaga 4 s. 122: förväntad BPI ska stå i APERAK när 311 är fel | STÄMMER | P och P27 s. 122: ”Om koden är fel eller saknas anges i APERAK-svarets UNB-segment den kod det borde ha varit.” | – |
| Svk 7 | T §5.2.3 föreskriver att originalets BPI speglas | STÄMMER | T s. 29 (§5.2.3): ”I APERAK och CONTRL har Application Reference samma värde som i det mottagna meddelandet.” | – |
| Svk 8 | P och P27 s. 71 samt katalogen anger ”> 50 MW” | STÄMMER | P och P27 s. 71. Tidsserieprodukter, blad Tidsserieprodukter, rad 46 (L654Q). | – |
| Svk 8 | H §7.1.7 s. 146 anger ”minst 50 MW” | STÄMMER | H s. 146: ”industriförbrukning ≥ 50 MW”. | – |
| Svk 9 | P27 §2.3 anger S19 för energidelning från 1 april 2027 | STÄMMER | P27 s. 36: ”Transaktionstyp S19 … används vid energidelning, S17 och S18 används ej”. P27 gäller från 2027-04-01. | – |
| Svk 9 | Tillstånd för energidelning upprättas med S17 januari–mars 2027 | STÄMMER | ETG 2026-10-27 s. 2: energidelningen syns inte i PRODAT förrän 2027-04-01. | – |
| Svk 10, Ei 6 | 9 a § förordning 1999:716 ger producenten rätt att få mätresultatet skickat till ett utsett företag | STÄMMER | SFS 1999:716 9 a §: ”På begäran av en elproducent ska mätresultatet i en inmatningspunkt sändas till det företag som elproducenten har utsett.” Förordningen upphör 2027-01-01. | – |
| Svk 10, Ei 6 | Elsystemförordningen 10 kap. 18 § har samma regel från 1 januari 2027 | STÄMMER | SFS 2026:1522 10 kap. 18 § har samma ordalydelse. Förordningen träder i kraft 2027-01-01, utom 11 kap. 2 § och 12 kap. 1 §. | – |
| Svk 10, Ei 6 | EIFS 7 kap. 12 § anger Ediel för start och avslut | STÄMMER | EIFS 2025:1 7 kap. 12 § fjärde stycket: ”ta emot anmälningar via Ediel-meddelanden från företag som elproducenten utsett för att starta och avsluta rapportering”. | – |
| Svk 11 | U §3.6.19 tillåter bara ett meddelande per kuvert och en NAD+MR | STÄMMER | U s. 48: ”INTE tillåtet att … skicka flera meddelanden (UNH-UNT) … ange flera olika juridiska mottagare (NAD+MR)”. | – |
| Svk 11 | T §§2.1.2–3: syntaxkontrollen omfattar UNZ-räknaren och UCI refererar till originalkuvertet | STÄMMER | T s. 13 (”antal meddelanden i en interchange stämmer med räknare i UNZ”). T s. 16 (UCI). | – |
| Svk 12 | U §5.3: A509 hämtas från originalet | STÄMMER | U s. 109, A509: ”hämtas från mottaget meddelande, om fältet finns med”. | – |
| Svk 13 | U §3.6.18 s. 47: dygnsupplösning ger leveransperioden ett dygn när avräkningsmetoden inte är månad | STÄMMER | U s. 47: ”Om Upplösning är dygn ska leveransperioden vara ett dygn. Flera dygn får inte skickas i samma transaktion.” | – |
| Svk 13 | Bilaga 2 s. 130–131 anger ”minst ett dygn och högst en hel kalendermånad” under fält 245 med felorsak E50 | STÄMMER | U s. 130: leveransperioden (fält 245) ger E50 Invalid period. U s. 131: ”Om Upplösning är dygn ska perioden vara minst ett dygn och högst en hel kalendermånad.” | – |
| Svk 14 | Katalogen anger 262 för U108Q och 262/510 för UT304Q och UT305Q | STÄMMER | Tidsserieprodukter, rad 114 (AA=262) och rad 123–126 (AA=262, AB=510). | – |
| Svk 14 | U §§3.7.2 och 3.9 ger inget tydligt stöd för NAD/PIA i E66 | STÄMMER | U s. 55 och s. 79: ”segmentet används inte i E30, E66, …”. | – |
| Svk 14 | U108Q är aktiv E66-produkt. U108 är historisk timprodukt under S01. | STÄMMER | Tidsserieprodukter, rad 114: J=E66, 15/806, ”ersätter U108”. Blad Borttagna Tidsserieprodukter, rad 531: J=S01, 60/806, ”Utgick hösten 2023”. | – |
| Svk 15 | U §§3.6.18–19 avgränsar paketeringen | STÄMMER | U s. 47–48. | – |
| Svk 15 | För en månads-S02 med `-T` pekar huvudtabellen på fält 311 | STÄMMER | U §3.7.1 s. 50: 311 ”För S02: ska vara 23-DDQ-S02-S”, UNB/0026. | – |
| Svk 16 | H §7.1 s. 134 och 140–141: negativa värden ska inte förekomma, och S02 för dygnsavräknad punkt kräver bilateral överenskommelse | STÄMMER | H s. 134 och s. 141 (bilateral överenskommelse, ”troligen avvisas med negativt APERAK”). H s. 140 (”negativa värden inte ska förekomma”). | – |
| Svk 17 | T §4.2.1 beskriver flaggad testtrafik | STÄMMER | T s. 25, 0035: ”Ange kod 1 … utelämnas annars.” | – |
| Svk 17 | Portalens TGT använder en egen testuppställning utan flagga | STÄMMER | TGT §2.17 s. 21: ”Testsystemet skickar inte testflagga i UNB i TGT”. Särskilda testadresser används. | – |
| Svk 18 | T §4.1.1 kräver UNA. Utan UNA ger Ediels tecken under UNOC:3 syntaxfel och negativt CONTRL. | STÄMMER | T s. 23 (”UNA segmentet ska alltid skickas”). T s. 13 och s. 16. ISO 9735 Amd.1 bilaga D not 1, enligt `kontroll_svar_v4_38v2.md`. | – |
| Svk 19 | T Bilaga A.3.2.1: föregående CRL används med larm | STÄMMER | T s. 44, även A.4.5 s. 53. | – |
| Svk 19 | CP-SVK ver 5 §4.4.7 c: certifikatet godtas inte om spärrkontrollen inte kan genomföras | STÄMMER | CP-SVK v5 s. 18, §4.4.7 c. | – |
| Svk 20 | T §6 förbjuder Å, Ä och Ö i identiteter och subadresser | STÄMMER | T s. 34. Även §5.2.3 s. 27 för subadresser. | – |
| Svk 21 | Elmarknadslagen 12 kap. 12 § gäller från 1 januari 2027 | STÄMMER | SFS 2026:1281 12 kap. 12 §. Lagen träder i kraft 2027-01-01. | – |
| Svk 21 | Handbokens Z08H och Z05L beskriver hävning | STÄMMER | H §1.4.5 s. 45. H s. 69–72. H §10.2.1 s. 193. | – |
| Svk 22 | Branschbeskedet: Z04L inom 24 timmar från mottagen Z03L vid godkänt byte, från 1 januari 2027 | STÄMMER | Energiföretagen 2026-09-04: ”Från och med årsskiftet, 1 januari 2027 …”, ”Z04L ska skickas inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns.” | – |
| Svk 22 | EU 2026/855 art. 1: tekniskt byte inom högst 24 timmar, möjligt varje arbetsdag | STÄMMER | Art. 1.1: ”inte får ta mer än 24 timmar och ska kunna utföras vilken arbetsdag som helst”. | – |
| Svk 22 | Art. 12: art. 3 om referensmodellen tillämpas från 31 december 2026 | STÄMMER | Art. 12: ”Artikel 3 ska tillämpas från och med den 31 december 2026.” Art. 3 avser genomförandet av referensmodellen. | – |
| Svk 22 | 2026-12-31 är en torsdag och 2027-01-08 en fredag | STÄMMER | Kalenderkontroll. 31 december är nyårsafton och ingen vardag enligt EIFS 1 kap. 2 §, så exemplet prövar en relevant gräns. | – |
| Svk 22 | H §4.1.8: Z04L och Z05L sänds samtidigt | STÄMMER | H s. 88: ”Samtidigt som Z04L sänds till det framtida elhandelsföretaget ska Z05L sändas …” | – |
| Svk 23 | EIFS 11 kap. 14–17 §§ står på s. 24–25. Länken går till s. 24. | STÄMMER | EIFS 2025:1 s. 24 (14 §) och s. 25 (15–17 §§). | – |
| Svk 23 | H §§7.2.3–4 beskriver Online Service för struktur och andelstal | STÄMMER | H s. 152. | – |
| Svk 24 | C513, C543 och C114 har 15 minuter med 806. C534, C567 och C135 har 24, 26 och 24. D73 anger ändring från timme till kvart. | STÄMMER | TGT-Bil UTILTS: lev-bladet C513 och C543 (”806 (minuter), anger värdet 15”), C534=24, C567=26. ESCO-bladet C114 och C135=24. Versionshantering C73/D73. | – |
| Svk 24 | TGT s. 96 och 103: ett dygn med 22 timmar, och E87 eller E50 godtas. 22 timmar motsvarar 88 kvartar. | STÄMMER | TGT s. 96 (U2.2.4) och s. 103 (U3.2.2): ”period = ett dygn men endast värden för 22 timmar”, ”E87 … Eller … E50”. 22 × 4 = 88. | – |
| Svk 25 | H §11.4.1 använder B80 för ordinarie avslut från ESCO | STÄMMER | H §11.4.1 s. 203: Z18 bekräftas med ”PRODAT Z15 (Aktivt tillstånd upphör) B80 – Termination”. H §11.4.2 tilldelar B79 till nätets Z15 när kunden kontaktar nätet. | – |
| Svk 25 | TGT 6.0.6 fall 6.2.2 och 9.1.2 använder B80 | STÄMMER DELVIS | TGT s. 75 och 78 hänvisar bara till testkund 61 och 75. B80 står i TGT-Bil PRODAT, blad nätägare C560/D560 (testkund 61) och blad ESCO C96/D96 (testkund 75). TGT-texten innehåller inte B79 eller B80. | ”TGT 6.0.6 fall 6.2.2 och 9.1.2 använder B80” → ”testdata till TGT 6.0.6 fall 6.2.2 och 9.1.2 (TGT PRODAT Bilaga 1 el 4-0-5, testkund 61 och 75) använder B80” |
| Svk 25 | TGT 9.1.1 visar ett Z15 med B79 vid kundåterkallelse | STÄMMER DELVIS | TGT s. 78 hänvisar till testkund 74. B79 (”Tillståndet återkallat”) står i TGT-Bil PRODAT, blad ESCO C81. | ”TGT 9.1.1 visar ett Z15 med B79” → ”testkund 74 i TGT 9.1.1 har ett Z15 med B79” |
| Svk 25 | P26 Bilaga 5 s. 141–142 och P27 s. 142–143: både Z18 och Z15 har B79 i fält 324 | STÄMMER | P s. 141: Z15 med `CAV+B79`. P s. 142: Z18 med `CAV+B79`. P27 s. 142: Z15. P27 s. 143: Z18. Ärendereferens och tillstånds-id är gemensamma. P s. 22: 324 = ”Orsak till tillståndets upphörande”, Z25. | – |
| Svk dok 312 | E2SE5A står kvar i P och P27 Bilaga 4 s. 122. Huvudtabellerna har E2SE6A och E2SE7A. Övergången följer T §1.4. | STÄMMER | P och P27 s. 122. P s. 43 (E2SE6A). P27 s. 42 (E2SE7A). T s. 4 (§1.4, två veckor). | – |
| Svk dok 217 | Z13S i exemplet på P27 s. 139 har Z03. Z14S har Z04. | STÄMMER | P27 s. 139: `CCI++Z04'` `CAV+Z03'` (”nätägaren avgör”). P27 s. 141 (Z14S): `CAV+Z04'`. P27 §2.3 s. 36: ”Enbart … mätmetod 15 minuter förekommer vid energidelning”. | – |
| Ei adress | registrator@ei.se | STÄMMER | ei.se, kontaktuppgifter: ”email”: ”registrator@ei.se”. | – |
| Ei 1 | 12 kap. 8 § har sju syften, däribland ”Giltigt tillstånd saknas”. Fält 323 har B71–B76. | STÄMMER | EIFS 2025:1 12 kap. 8 § (s. 30). P och P27 Bilaga 4 s. 125, fält 323. | – |
| Ei 1 | Rapporten om nationell praxis, Table IV H33/H39, anger det sjunde värdet | STÄMMER | Ei:s Rapportering-av-nationell-praxis.xlsx, blad ”Table IV - info obj exchanged”, H33 och H39: ”…, Balancing of interests, No valid permit.” | – |
| Ei 1 | 9 § kräver giltigt tillstånd. 11 § kräver registrering av mätvärden som lämnats utan giltigt tillstånd. | STÄMMER | EIFS 12 kap. 9 § (”säkerställa att det finns ett giltigt tillstånd innan …”). 11 § andra stycket (”mätvärden som har tillgängliggjorts utan något giltigt tillstånd”). | – |
| Ei 2 | 1 kap. 4 § andra stycket: 30 minuter från tillhanda. Vardag definieras i 1 kap. 2 §. Fredagen 8 januari 2027 används som exempel. | STÄMMER | EIFS 1 kap. 4 § andra och tredje stycket. 1 kap. 2 § tredje strecksatsen. Kalendern: fredag. | – |
| Ei 3 | Elsystemförordningen 12 kap. 24 § första stycket 1 ger bemyndigande för anmälan enligt elmarknadslagen 12 kap. 12 § | STÄMMER | SFS 2026:1522 12 kap. 24 § 1: ”en elleverantör ska göra till den systemansvariga enligt 12 kap. 3 § första stycket och 12 § elmarknadslagen”. | – |
| Ei 4 | 11 kap. 6 § räknar efter mottagandet av en fullständig anmälan | STÄMMER | EIFS 11 kap. 6 §: ”senast tredje dagen efter mottagande av fullständig anmälan”. | – |
| Ei 4 | Tolfte och trettionde dagen i 7 kap. 5 § räknas efter mätdygnet | STÄMMER | EIFS 7 kap. 5 § fjärde stycket: ”senast den tolfte dagen efter mätdygnet”, ”senast den trettionde dagen efter mätdygnet”. | – |
| Ei 4 | 2 § lag 1930:173 kan flytta slutdagen | STÄMMER | SFS 1930:173 2 §: lördag, söndag, annan helgdag, midsommarafton, julafton och nyårsafton flyttar slutdagen till nästa vardag. Gäller frister enligt ”lag eller särskild författning”. | – |
| Ei 5 | 1 kap. 4 § kräver Ediel för underrättelser till Svk eller den Svk utsett | STÄMMER | EIFS 1 kap. 4 § första stycket. 11 kap. 14–17 §§. | – |
| Ei 6 | 12 kap. 9–10 §§ reglerar giltighet och tre veckors godkännandetid | STÄMMER | EIFS 12 kap. 9 § och 10 § tredje stycket (”inom tre veckor”). | – |
| Jurist 1 | 12 kap. 10 §: rapporteringen stoppas vid nästa dygnsskifte. GDPR art. 7.3 och 17. | STÄMMER | EIFS 12 kap. 10 § första stycket. GDPR art. 7.3 och 17. | – |
| Jurist 2 | T §7.7.1 kräver minst 30 dagar. BFL 7 kap. 2 § ger bevarandetiden. 2023:242 14 § och 2026:1522 12 kap. 17 § ger rätt till historik. | STÄMMER | T s. 38. SFS 1999:1078 7 kap. 2 § (”till och med det sjunde året efter utgången av det kalenderår då räkenskapsåret avslutades”). SFS 2023:242 14 § och 2026:1522 12 kap. 17 § har samma lydelse. | – |
| Jurist 3 | P §2.6 s. 82 kräver överenskommelse för personnummer och behandlar samordningsnummer på samma sätt | STÄMMER | P s. 82: ”I nedanstående regler likställs samordningsnummer med personnummer”, ”Personnummer får endast användas efter överenskommelse med elanvändaren”. | – |
| Facit länkar | PRODAT 26.A (3338), PRODAT 27.A (3378), UTILTS (3364), T (3314) och Tidsserieprodukter (2702) | STÄMMER | 3338, 3378 och 3314 har samma storlek som de lokala källfilerna. 3364 och 2702 hämtades: filnamnen är `…UTILTS-APERAK_Anvisning_version_25-A-5.pdf` och `Tidsserieprodukter_20260928.xls`. | – |
| Facit Svk 2 | P §2.2 gör 313 frivilligt i Z01 och obligatoriskt i Z02 | STÄMMER | P s. 17, rad 313: ”O R R R …” (Z01 O, Z02 R). P s. 16: kap. 2.2 gäller före motstridiga villkor i bilaga 4. | – |
| Facit Svk 13 | U §3.9 förutsätter bilateral överenskommelse för `1:804` | STÄMMER INTE | U §3.9 s. 82 listar bara koderna 801, 802, 804 och 806. Kravet står i U Bilaga 1 s. 125, fält 508: ”2379 = 801 och 804 är endast tillåtna efter överenskommelse.” Felet fanns redan i `kontroll_svar_38.tsv` Svk 19.a. | ”U §3.9 förutsätter bilateral överenskommelse för upplösning `1:804`” → ”U Bilaga 1 s. 125, fält 508, tillåter `804` endast efter överenskommelse” |
| Facit Svk 22 | Steg 1.17 avser avisering till berörda efter godkänd validering | STÄMMER DELVIS | EU 2026/855 bilagan, tabell III.1 steg 1.17: ”underrättar alla berörda parter direkt efter att ha validerat begäran”. Ordet ”godkänd” finns inte. | ”efter godkänd validering” → ”direkt efter att begäran validerats” |
| Facit Svk 25 | TGT 6.2.2/9.1.2 har B80 och TGT 9.1.1 har B79 | STÄMMER DELVIS | Samma som Svk 25 ovan. | Hänvisa till TGT PRODAT Bilaga 1 el 4-0-5, testkund 61, 74 och 75. |
| Facit övriga | Svk 1, 3–12, 14–21, 23 och 24, Ei 1–6 samt Jurist 1–3 | STÄMMER | Samma källor som i motsvarande brevrader. T A.2.2.1 s. 42 gäller TLS-certifikatets CRL. H §§1.4.5 och 10.2.1 stämmer. | – |

**Antal per utfall:** 72 STÄMMER, 4 STÄMMER DELVIS, 1 STÄMMER INTE, 0 KAN INTE PRÖVAS. Raden ”Facit övriga” räknas som en rad.

## Delfrågor som källan redan besvarar

Hela frågor besvaras inte, men fyra delfrågor kan strykas eller kortas:

1. **Svk 2, sista meningen** (ERC 42 och A904=313 vid otillåtet värde). Källorna ger svaret:
   - P Bilaga 4 s. 122 tillåter avvisning när värdet inte är AB/NA.
   - P §3.3 s. 95: ERC 42 betyder ”Fel innehåll i ett dataelement” och kräver A904 med fältnumret.

   Stryk delfrågan. Frågan om saknat 313 finns kvar.
2. **Svk 11, sista meningen** (antal CONTRL i fallet med flera UNH):
   - T §2.1 s. 12 anger ett CONTRL per interchange.
   - T §2.1.2 s. 13: rätt UNZ-räknare ger godkänd syntax.
   - T §2.1.3 s. 16: UCI refererar till originalkuvertet.

   CONTRL-delen var redan stängd i `kontroll_svar_v4_38v2.md`. Stryk den.
3. **Svk 15, ”Bekräfta det isolerade fallet”.** U §3.7.1 s. 50 och Bilaga 1 s. 121 ger fält 311 med ERC 42. U §5.2 s. 107 gör det till ett huvudfel med negativt APERAK på hela meddelandet. Stryk bekräftelsen och fråga bara om de sammansatta fallen.
4. **Ei 4, framflyttningen.** 2 § lag 1930:173 gäller frister enligt ”lag eller särskild författning”, och EIFS 2025:1 är en sådan författning. Delen är stängd med härledning, se `kontroll_svar_38.tsv` Ei 2. Korta frågan som i vår version: vi tillämpar 1930:173 om inte Ei har en annan uppfattning.

Svk 7 kan kortas. Vid fel i 311 är BPI i APERAK redan styrkt av P och P27 Bilaga 4 s. 122. Där finns ingen konflikt eftersom PRODAT-regeln är särskild. Frågan om ERC och A904 för respektive mutation och om UNH-version finns kvar.

## Frågor i vår version som saknas hos ägaren

Ingen fråga saknas i sak. Alla 24 Svk-frågor, de tre dokumentationspunkterna, Ei 1–3, meningen om lag 1930:173 (nu Ei 4) och Jurist 1–3 finns med. Tre formuleringar har fallit bort:

- **Svk 1:** att U Bilaga 1 s. 122 bara kontrollerar formatet på fält 208. Uppgiften gör frågan tydligare och kan läggas till.
- **Svk 24:** alternativet ”eller avser provet timupplösning?”. Det täcks delvis av den nya frågan om exakt antal observationer.
- **Svk 22:** frågan om Z03L som mottagits före 2027-01-01. Den täcks av exemplet torsdag 31 december 2026.

## Bedömning

Bara Svk 25 i Svk-brevet behöver rättas, eftersom B79 och B80 står i testdatabilagan och inte i TGT-texten. Facit är internt och har två rättelser (Svk 13 och Svk 22) som inte påverkar breven. E-postadresserna stämmer. Breven kan skickas efter rättelsen av Svk 25. Strykningarna ovan är frivilliga.
