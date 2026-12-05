Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar EDIFACT-kuvert, CONTRL, Meddelanden och undertyper, Kvittens och fel, APERAK fält, PRODAT 27A APERAK, PRODAT 27A varianter, PRODAT 27A övergång, Tidsserieprodukter, Räkneverkskoder, AI och BI, Certifikat och kryptering, Kanaler och ECP, Versionsval, Flöden och byggregler (T-02, T-04, T-07, T-11, T-28, T-30, T-31, CT-06, RW-02, GW7-05, PV-004–PV-008, FT-16, V48-B10).

# 90 Kodlistor

Alla koder som elhandelsföretag (DDQ) och energitjänsteföretag (DGI) möter i Ediel, med betydelse och var de används. Förkortningar för källor som i 00_kuvert_och_transport.md. Fältnummer = Ediels applikationsfältnummer (PRODAT 2xx/3xx, PRODAT-APERAK Axxx, UTILTS 2xx/5xx, UTILTS-APERAK Axxx).

Läsanvisning: "Sänds" anger om Gridex sänder koden i rollen DDQ eller DGI, "Tas emot" om Gridex måste tolka den.

---

## 1. Kuvert och syntax

| Element | Kod | Betydelse | Används i | Sänds / tas emot | v52-ID | Källa |
|---|---|---|---|---|---|---|
| UNB/S001/0001 | `UNOC` | ISO 8859-1 | Alla Gridex-utbyten | Sänds, tas emot | ENV-UNB-S001-0001 | T §4.2.1 s. 24 |
| | `UNOB` | ISO 646 med svensk representation | CONTRL och äldre MSCONS/DELFOR från motpart | Tas emot | ENV-UNB-S001-0001 | T §6.2 s. 36 |
| UNB/S001/0002 | `3` | Syntaxversion 3 (med UNOC) | Alla | Sänds | ENV-UNB-S001-0002 | T s. 24 |
| | `2` | Syntaxversion 2 (med UNOB) | CONTRL från motpart | Tas emot | | |
| UNB/S002/0007, S003/0007 | `ZZ` | Femsiffrigt Ediel-id | Alla | Sänds | ENV-UNB-S002-0007 | T s. 24 |
| | `14` | GS1 GLN (bilateralt) | – | Tas emot | | |
| | `ZZZ` | EIC (bilateralt) | – | Tas emot | | |
| UNB/0031 | `1` | Begär CONTRL | PRODAT, UTILTS, ERR, APERAK (aldrig CONTRL) | Sänds | ENV-UNB-0031 | T s. 25 |
| UNB/0035 | `1` | Testmeddelande | Test | Sänds i test | ENV-UNB-0035 | T s. 25 |
| UCI/0083 | `1` | Utbytet och alla undernivåer godkända | CONTRL | Sänds, tas emot | CONTRL-UCI-0083 | T §2.1.1 s. 12 |
| | `4` | Utbytet och alla undernivåer avvisade | CONTRL | Sänds, tas emot | | |
| | `7`, `8` | Internationella koder, inte svensk basprofil | – | Tas emot → utredning | VW-02, VW-04 | T §2.1.1 s. 12 |

### 1.1 UNH/S009/0057 (profilkod, fält 312/A312)

Kodens uppbyggnad: position 1–2 `E2` = Ediel version 2, 3–4 `SE` = Sverige, 5–6 = anvisningens version (`6A` = 2026 vår, `6B` = 2016 höst, `7A` = 2027 vår) (P §3.5 s. 99).

| Kod | Meddelande | Gäller | Sänds / tas emot | v52-ID |
|---|---|---|---|---|
| `E2SE6A` | PRODAT D.97A och PRODAT-APERAK D.96A, svensk el 26.A | Sänds t.o.m. 2027-03-31; tas emot t.o.m. 2027-04-14 | båda | V02, PV-001 |
| `E2SE7A` | PRODAT och PRODAT-APERAK, svensk el 27.A | Sänds från 2027-04-01 | båda | V03, PV-001 |
| `E2SE6B` | PRODAT och APERAK naturgas 16.B | Gas – inte Gridex | tas emot som felprofil i el | V06 |
| `E2SE5A` | Äldre PRODAT-elkod; står kvar i P bilaga 4 s. 121 | Ogiltig i dag (utanför övergång) | tas emot → BGM 27, 42/312 (Svk13, härlett) | MC-01, PV-001; Svk13 |
| `E5SE5A` | UTILTS D.02B och UTILTS-APERAK D.04A, 25.A r3/r4/r5 | Från 2025; r5 från 2026-10-01 | båda | V07, V08 |
| `EDIEL2` | CONTRL 2:2; även MSCONS-TIM, DELFOR | Alltid | båda | ENV-UNH-S009-0057 |
| `E2SE5B` | MSCONS-SCH och APERAK på MSCONS | Kvarvarande avtalad trafik | tas emot | T7-EDIFACT-LEGACY-KOD |
| `E2SE3B` | APERAK på DELFOR och övriga | Kvarvarande avtalad trafik | tas emot | T7-EDIFACT-LEGACY-KOD |
| `E2SE8A` | – | **Inte giltig** | – | ENV-UNH-S009-0057 |

Fullständiga S009-kombinationer: se 00_kuvert_och_transport.md avsnitt 11.1.

### 1.2 UNB/0026 Application Reference

| Del | Kod | Betydelse | Källa |
|---|---|---|---|
| Marknad | `23` | El (= MKS/7293) | T §5.2.3 s. 27 |
| | `27` | Gas | |
| Roll | se avsnitt 3 | Underordnad roll (= NAD/3035 fält 509) | |
| Typ | `PRODAT`, `E66`, `E31`, `S02`, `S03`, `S05`, `S07` … | Meddelande/typ (= BGM/1001 fält 202) | |
| Informationstyp | `T` | Timme eller kvart | T s. 28 |
| | `S` | Månad eller år | |
| Processtyp (alternativ till T/S) | `A01` Day ahead, `A05` Metered data aggregation, `A06` Imbalance settlement, `A08` Central reconciliation, `A17` Schedule day, `A40` Intraday, `A47` mFRR, `A51` aFRR, `A52` FCR, `Z05` Bilateral trade | Avräknings- och reservflöden (S01, S05, S08) | T s. 28 |

Fullständig lista per meddelande och roll: 00_kuvert_och_transport.md avsnitt 5.2.

### 1.3 Testidentiteter

| Id | Betydelse | v52-ID | Källa |
|---|---|---|---|
| `91100` | Edielportalens motpart i aktörstest (AGT); SMTP `91100@ediel.se`; PRODAT-subadress `PRODAT` | CT-06, RW-02 | AT/UT §§2.4–2.7 |
| `91109` | Portalens simulerade balansansvarig i TGT enligt testdata | RW-02, VC-06 | GT §§2.15–2.18 |
| `92xxx` | Systemleverantörens egna test-Ediel-id i systemtest (TGT) | GW7-05, CT-01 | GT §2.15 |

---

## 2. Datum- och tidsformat (DTM/C507/2379)

| Kod | Format / betydelse | Används i (DTM-kvalificerare) | Exempel | Källa |
|---|---|---|---|---|
| `102` | CCYYMMDD | PRODAT `DTM+329` födelsedatum (fält 249) | `DTM+329:19451213:102'` | P §2.6 s. 53 |
| `203` | CCYYMMDDHHmm | PRODAT `DTM+137/92/93/90/91/157/51/693/164`; APERAK `DTM+137/178`; UTILTS `DTM+137/597/368` | `DTM+137:202702150929:203'` | P s. 45–54; U s. 73, 82 |
| `406` | ±HHmm, offset mot UTC | UTILTS `DTM+735` (fält 206) | `DTM+735:?+0100:406'` | U s. 73 |
| `719` | CCYYMMDDHHmmCCYYMMDDHHmm | UTILTS `DTM+324` leveransperiod (fält 245) | `DTM+324:202702010000202703010000:719'` | U s. 82 |
| `801` | Antal år | Upplösning (`DTM+354`); i UTILTS bara efter överenskommelse | `1:801` | U s. 82, bilaga 1 s. 125; P bilaga 4 s. 123 |
| `802` | Antal månader | Upplösning | `1:802` = månad | |
| `804` | Antal dagar | Upplösning | `1:804` = dygn (bara efter överenskommelse i UTILTS) | U bilaga 1 s. 125 |
| `805` | Antal timmar | PRODAT `DTM+ZZZ` tidszon (fält 206) | `DTM+ZZZ:1:805'` | P s. 45 |
| `806` | Antal minuter | Upplösning | `15:806` kvart, `60:806` timme | P bilaga 4; U bilaga 1 |

Datumkvalificerare (2005) i PRODAT: `137` meddelandedatum (205), `ZZZ` offset UTC (206), `51` kumulativ startdag, `90` rapportstart (302), `91` rapportslut (321), `92` avtal start (210), `93` avtal slut (211), `157` giltig från (216), `329` födelsedatum (249), `354` tidslängd (508), `693` tillståndets skapelsetid (326), `164` tjänsten/rapporteringen upphör (327). I PRODAT-APERAK: `137` (A205), `178` faktisk ankomst (A901). I UTILTS: `137` (205), `735` tidszon (206), `324` leveransperiod (245), `354` upplösning (508), `597` registreringstidpunkt (512, 530), `368` senaste uppdatering (532). Källa: P §2.6 s. 45–54, §3.5 s. 101; U §3.9 s. 73, 82.

---

## 3. Roller (NAD/3035)

### 3.1 PRODAT och PRODAT-APERAK

| Kod | Betydelse | Fält | Källa |
|---|---|---|---|
| `FR` | Meddelandets avsändare (juridisk part) | 207 / A207 | P §2.6 s. 47 |
| `DO` | Meddelandets mottagare | 208 / A208 | P s. 48 |
| `UD` | Elanvändare (slutkund) | 227–232, 316 | P s. 81 |
| `IT` | Anläggning (adress) | 233–237 | P s. 83 |
| `IV` | Fakturamottagare | 250–253, 317–318 | P s. 84 |
| `Z02` | Balansansvarig | 262 | P s. 85 |

Ediel-id i NAD: `C082/1131=160`, `3055=SVK`, landkod `SE` i 3207: `NAD+FR+11111:160:SVK+++++++SE'`.

### 3.2 UTILTS och UTILTS-APERAK

| Kod | Betydelse | Fält | Gridex |
|---|---|---|---|
| `MS` | Avsändare (juridisk) | 207 / A207 | båda |
| `MR` | Mottagare (juridisk) | 208 / A208 | båda |
| `DDQ` | Balance supplier – leverantör | 509 underordnad roll; 510 i SG5 | **Gridex elhandelsföretag** |
| `DGI` | Energy Service Company – energitjänsteföretag | 509 | **Gridex energitjänsteföretag** |
| `DDK` | Balansansvarig | 509; 262 i SG5 | motpart |
| `DDX` | Imbalance Settlement Responsible (eSett för SvK) | 509 | motpart |
| `DEA` | Meter Data Aggregator (nätägare, aggregerade värden) | 509 | motpart |
| `MDR` | Metered data responsible (nätägare, enskilda värden) | 509 | motpart |
| `DEC` | Party connected to grid (elanvändare/producent) | 509 | motpart (avvecklas för producentrapportering, se Svk21) |
| `DER` | Market information aggregator (statistik) | 509 | – |
| `DGG` | Balancing Service Provider | 509 | – |
| `EZ` | Systemansvarig | 509; 526 | motpart |
| `PQ` | Utfärdare av elcertifikat | 509 | – |
| `BY`, `SE` | Köpare, säljare (alltid parvis) | 524, 525 | – |

Källa: U §3.9 s. 75, 79; bilaga 1 s. 123. Ediel-id i UTILTS NAD: `C082/1131=SVK`, `3055=260`.

---

## 4. PRODAT

### 4.1 Funktioner (BGM/1001, fält 202)

| Kod | Betydelse | Riktning | Gridex |
|---|---|---|---|
| `Z01` | Förfrågan om kundidentitet / nätavtal | DDQ → nät | sänder |
| `Z02` | Svar på Z01 | nät → DDQ | tar emot |
| `Z03` | Anmälan av leverantörsbyte/flytt | DDQ → nät | sänder |
| `Z04` | Bekräftelse till ny/anvisad/mottagningspliktig leverantör | nät → DDQ | tar emot |
| `Z05` | Bekräftelse till gammal leverantör | nät → DDQ | tar emot |
| `Z06` | Uppdatering av grunddata (nät) | nät → DDQ | tar emot |
| `Z08` | Information om avslut av avtal (hävning) | DDQ → nät | sänder |
| `Z09` | Uppdatering av grunddata (leverantör) | DDQ → nät | sänder |
| `Z10` | Uppdatering av grunddata – mätare | nät → DDQ | tar emot |
| `Z13` | Begäran om tillgång till mätvärden | DGI → nät | sänder |
| `Z14` | Tillgång godkänd/nekad | nät → DGI | tar emot |
| `Z15` | Aktivt tillstånd upphör | nät → DGI | tar emot |
| `Z18` | Begäran om avslut av rapportering | DGI → nät | sänder |

Källa: P §2.1 s. 14; MSG-P-*. Z13, Z14, Z15 och Z18 används inte på gasmarknaden (P §2.4.1).

### 4.2 Transaktionstyp / undertyp (SG14 `CCI++Z13` + `CAV`, fält 223)

| Kod | Undertyp | Betydelse | Tillåten i | Från | v52-ID |
|---|---|---|---|---|---|
| `Z22` | L | Leverantörsbyte | Z01–Z05 | | MSG-P-Z01L … |
| `Z23` | LK | Leverantörs- och kundbyte | Z01–Z05; Z08 bara bilateralt | | MSG-P-Z08LK |
| `Z24` | C | Annullering | Z03, Z04, Z05, Z15 (aldrig för att avsluta tillstånd eller för Z13, Z14, Z18; Svk19) | | MSG-P-Z03C, MSG-P-Z15C |
| `Z25` | H | Hävning (Z08H); ospecificerad anledning (Z03/Z04/Z05 bara bilateralt) | Z03, Z04, Z05, Z08 | | MSG-P-Z08H, MSG-P-Z03-Z25 |
| `Z26` | A | Anvisad leverantör; från 2027-07-01 även sistahandsleverantör | Z04 | text ändrad i 27.A | MSG-P-Z04A, PV-008 |
| `Z27` | B | Byte av balansansvarig | Z09 | | MSG-P-Z09B |
| `Z70` | D | Mottagningspliktig leverantör (produktion) | Z04, Z09 | | MSG-P-Z04D, MSG-P-Z09D |
| `Z96` | N | Nekad rapportering | Z14 | | MSG-P-Z14N |
| `E34` | E | Uppdatering av grunddata – kundinformation | Z06, Z09 | P §2.1 trycker `Z34`; §2.6 och bilaga 4 `E34` gäller | MSG-P-Z06E |
| `E32` | G | Uppdatering av grunddata – anläggning, utan avläsning | Z06, Z09 | | MSG-P-Z06G, MSG-P-Z09G |
| `E64` | F | Uppdatering av grunddata – anläggning, med avläsning | Z06, Z09 | | MSG-P-Z06F, MSG-P-Z09F |
| `E58` | M | Uppdatering av grunddata – mätare | Z10 | | MSG-P-Z10M |
| `S17` | V | Start eller slut av mätvärdesrapportering (löpande); 2027-01-01–03-31 även energidelning | Z13, Z14, Z15, Z18 | | MSG-P-Z13V, MSG-P-DELNING-26 |
| `S18` | VH | Historiska mätvärden | Z13, Z14, Z15 | ej vid energidelning | MSG-P-Z13VH |
| `S19` | S | Start eller slut av energidelning | Z13, Z14, Z15, Z18 | **2027-04-01**, bara E2SE7A | MSG-P27-Z13S, PV-004 |

Källa: P bilaga 4 s. 124; P27 §2.1 s. 15, bilaga 4 s. 124.

### 4.3 Kodade fält i PRODAT

| Fält | Segment | Kod | Betydelse | Meddelanden | Källa |
|---|---|---|---|---|---|
| 204 Funktion | BGM/1225 | `9` | Original | alla | P s. 44 |
| 313 Kvittensbegäran | BGM/4343 | `AB` | APERAK begärs | alla (Z01 frivilligt) | P bilaga 4 s. 122 |
| | | `NA` | APERAK begärs inte (avvisas inte) | | |
| 206 Tidszon | DTM+ZZZ | `1` (`805`) | UTC+1, alltid i Sverige | alla | P bilaga 4 s. 122 |
| 217 Mätmetod | CCI++Z04 / CAV | `Z01` | Profil (månads-/årsmätt) | Z03, Z04, Z06, Z09F/G, Z10, Z13, Z14 | P §2.6 s. 59 |
| | | `Z02` | Timme (utgått i Z09F sedan 26.A.1) | | P §1.7 |
| | | `Z03` | Nätägaren avgör (Defined by Metering point administrator) | | |
| | | `Z04` | 15 minuter (kvartsmätt), endast el | | |
| 306 Installationsstatus | CCI++Z07 | `Z11` / `Z12` | Stängd / Aktiv | Z04, Z06, Z10 | P s. 62 |
| 307 Tariffkod | CCI++Z08 | bilateral | | | P bilaga 4 s. 123 |
| 220 Prioritet | CCI++Z09 | `P` | Prioriterad anläggning | | P s. 64 |
| | | `A` | Avkopplingsbar kategori A | | |
| 222 Rapporteringsfrekvens | CCI++Z12 / `CAV+:::<kod>` | `D` `W` `M` `Q` `Y` | Dygn, vecka, månad, kvartal, år (i Z13 önskad) | Z04, Z06, Z10, Z13, Z14 | P s. 65 |
| 259 Räkneverkskod | CCI++Z16 | se avsnitt 8 | Mätarens tidsintervall | Z04, Z06, Z10 | P bilaga 4 s. 123 |
| 254 Avräkningsmetod | CCI++Z15 | `Z31` | Månadsavräkning (profil) | Z04, Z06, Z10 | P s. 69 |
| | | `Z32` | Dygnsavräkning | | |
| 242 Produktkod | CCI++Z14 | tidsserieprodukt, se avsnitt 7 | Hur punkten aggregeras | Z04, Z06 | P §2.6 s. 70–71 |
| 506 Energiprodukt | CCI++Z14 / `CAV+::::<kod>` | `8716867000030` | Aktiv energi | Z13, Z14 | P bilaga 4 s. 124 |
| 310 Kundstatus | CCI++Z17 | `Z41` | Dödsfall | Z09E, Z06E | P s. 73 |
| 513 Riktning (typ av anläggning) | CCI++Z22 | `E17` | Förbrukning | Z13, Z14 | P s. 74 |
| | | `E18` | Produktion | | |
| | | `E19` | Kombination / ej specificerad | | |
| 322 Tillståndets status | CCI++Z23 | `A74` | Giltigt (i positivt Z14, Z15) | Z14, Z15 | P s. 75 |
| | | `A75` | Ogiltigt eller saknas (Z15) | | |
| | | `A76` | Ej givet inom tidsram (Z14N) | | |
| | | `A13` | Nekat/tillbakadraget (Z14N) | | |
| 323 Tillståndets syfte | CCI++Z24 | `B71` | Samtycke | Z13 (krävs för privatkund), Z14 (samma som Z13) | P s. 76 |
| | | `B72` | Avtal | | |
| | | `B73` | Rättslig förpliktelse | | |
| | | `B74` | Skydd av grundläggande intresse | | |
| | | `B75` | Myndighetsutövning | | |
| | | `B76` | Intresseavvägning | | |
| 324 Orsak till upphörande | CCI++Z25 | `B77` | Syftet uppnått | Z15, Z18 | P s. 77 |
| | | `B78` | Sluttidpunkten nådd | | |
| | | `B79` | Kunden har återkallat | | |
| | | `B80` | Tillståndet uppsagt (ESCO:s avslut; Z18 och svarande Z15) | | Svk6 |
| | | `E37` | Ej giltigt nätavtal: nätföretagets kod i Z15 dagen efter utflytt; tillämpas som upphörande vid F327. Sänds aldrig av Gridex i Z18 | | E30, Svk6 |
| 227 Kund-id, kodlista | NAD+UD C082/1131 | `SE2` | Svenskt personnummer (12 siffror) | | P s. 81 |
| | | `SE1` | Svenskt organisationsnummer (10 siffror) | | |
| | | `1` | Födelsedatum (inte i Z13) | | |
| 227 Kodlisteansvarig | NAD+UD C082/3055 | `260` | ebIX | | |
| | | `89` | Satt av nätägaren | | |
| 209 Anläggnings-id kodlista | LIN C212/3055 | `9` | GS1/GSRN (18 siffror) | | P s. 49 |
| | | `89` | Nätägarens eget id | | |

Referenskvalificerare (RFF/1153) i PRODAT: `XA` avsändarens org.nr (315), `MG` mätarnummer (224), `Z02` gammalt mätarnummer (225), `VC` leverantörens avtalsnummer (308), `Z05` nätområde (260), `Z08` värmevärdesområde (320, gas), `Z06` serie-id (240), `Z07` anläggningsreferens (319), `ANJ` referens till avtal/fullmakt (261), `LI` ärendereferens (226), `Z09` tillståndets id (325). Källa: P §2.6 s. 48, 78–80.

### 4.4 PRODAT-APERAK

| Fält | Segment | Kod | Betydelse | Källa |
|---|---|---|---|---|
| A204 | BGM/1225 | `27` | Hela PRODAT avvisat (huvudfel, bruten F314-sekvens) – undantagsfall | P §3.5 s. 100 |
| | | `34` | Bearbetat, objektutfall per anläggning (minst en anläggning inläst) | |
| | | annat | Kontakta avsändaren; inget negativt CONTRL | TK-05 |
| A255 | RFF+ACW | originalets BGM/1004 (203) | | P s. 102 |
| A209 | RFF+Z07 | originalets 209 (utelämnas i positivt svar på Z13) | | P s. 107 |
| A226 | RFF+LI | originalets 226 | | P s. 107 |
| A902 | ERC/9321 (`3055=260`) | `100` | Anläggningen godkänd | P §3.3 s. 93 |
| | | `40` | Applikationen kan inte bearbeta meddelandet (A903 krävs) | |
| | | `41` | Obligatoriska data saknas (A904 krävs) | |
| | | `42` | Fel innehåll i ett dataelement (A904 krävs) | |

A903 särskild felkod (FTX+AAO C107/4441, `3055=260`) med obligatorisk text i A905 (FTX C108/4440):

| A903 | A905 exakt text | Används när |
|---|---|---|
| `100` | Meddelandetyp/funktion är inte implementerad i applikationen | Funktionen (t.ex. Z03) inte implementerad |
| `102` | Meddelandehuvudet kunde inte läsas | Huvud oläsbart (med BGM 27) |
| `103` | Dubblett av meddelandet | Samma BGM/1004 (203) tidigare mottaget |
| `104` | Liknande meddelande mottaget tidigare | Samma ärendereferens 226 (ärendedubblett) |
| `105` | Anläggningen kan inte identifieras | Anläggning (med nätområde) inte unikt identifierbar |
| `106` | Liknande meddelande mottaget från annan aktör | Aktörsdubblett |
| `107` | Aktören är inte knuten till aktuell anläggning | Avsändare/mottagare känner inte anläggningen |
| `108` | Aktören är redan knuten till aktuell anläggning | Relation finns redan |
| `109` | En period anges där endast en dag/tidpunkt förväntas | T.ex. både 210 och 211 i Z09D |
| `110` | Okänd eller ogiltig avsändare | Avtal saknas, avsändaren inte godkänd |

A905 vid 41: `<<Fältnamn>> saknas` (om 209 eller 226 saknas: lägg till `, kundid = <227>`). Vid 42: `Felaktigt <<fältnamn>> <värde>`. Vid 100: `OK`. A904 = PRODAT-fältnummer, tre första siffrorna. Källa: P §3.3 s. 93–96; P27-AP-A902–A905; T-30.

---

## 5. UTILTS

### 5.1 Meddelandetyper (BGM/C002/1001, fält 202)

| Kod | Betydelse | Gridex |
|---|---|---|
| `E30` | Insamlade mätdata per objekt (bilateral) | – |
| `E31` | Aggregerade mätdata, slutliga andelstal | DDQ tar emot |
| `E66` | Validerade mätdata per objekt | DDQ och DGI tar emot |
| `E72` | Förfrågan saknade insamlade mätdata (E30) | – |
| `E73` | Förfrågan saknade validerade mätdata (E66 eller S02) | DDQ/DGI sänder, bilateralt |
| `E74` | Förfrågan saknade aggregerade tidsserier (E31, S03) | DDQ sänder, bilateralt |
| `S01` | Aggregerade avräkningsvärden | (BRP) |
| `S02` | Förbrukningsprognos per objekt | DDQ tar emot |
| `S03` | Preliminära andelstal (aggregerade planvärden) | DDQ tar emot |
| `S04` | Aggregerade planvärden | (BRP) |
| `S05` | Aggregerade avräkningsvärden från BRP | DDQ tar emot |
| `S06` | Förfrågan saknade aggregerade avräkningsvärden | Ej i bruk |
| `S07` | Tidsserier per objekt (bilateral) | DDQ sänder/tar emot, bilateralt |
| `ERR` | Negativt UTILTS (funktionsfel) | båda |

`BGM/C002/1131=SVK` för S01–S07, `3055=260`. Källa: U §3.9 s. 72; MSG-U-*.

### 5.2 Kodade fält i UTILTS

| Fält | Segment | Kod | Betydelse | Källa |
|---|---|---|---|---|
| 204 Funktion | BGM/1225 | `9` | Original (sänds alltid) | U s. 72 |
| | | `5` | Ersättning (tas emot, sänds inte) | |
| 313 Kvittensbegäran | BGM/4343 | `AB` / `NA` | APERAK begärs / begärs inte | |
| 206 Tidszon | DTM+735 | `+0100` (`406`) | Sverige | U bilaga 1 s. 121 |
| 501 Marknad | MKS/7293 | `23` / `27` | El / gas | U s. 74 |
| 502 Skede | MKS/C332/3496 | `E02` | Mätvärdesskede (Meter reading phase) | U s. 74 |
| | | `E03` | Avräkningsskede (Settlement phase) | |
| | | `E04` | Planeringsskede (Planning phase) | |
| 505 Transaktion | IDE/7495 | `24` | Transaktionsnr | U bilaga 1 s. 123 |
| 209/533/260 | LOC/3227 | `172` anläggning, `175` reglerobjekt, `239` nätområde, `232` källa, `233` sänka | | U s. 78 |
| | LOC C517/3055 | `9` GSRN, `89` nätägarens id, `260` (nätområde) | | |
| 506 Produkt id | LIN C212/7140 (`3055=9`) | `8716867000016` aktiv effekt, `…023` reaktiv effekt, `…030` aktiv energi, `…047` reaktiv energi, `…054` anslutningskapacitet, `…061` anslutningsanvändning, `…078` transportkapacitet, `…085` transportanvändning, `…139` reaktiv kapacitiv, `…146` reaktiv induktiv, `5410000100016` naturgas, `7331507000013` tid, `7331507000020` belopp, `7331507000051` frekvens, `7331507000105` värmevärde | | U bilaga 1 s. 124; U s. 80 |
| 511a–e Tidsserieprodukt | PIA+1 / 7143 | `PC`, `PT`, `OT`, `LOD`, `BAP` | Produktens fem delar (characteristic, type, identity type, level of details, …) | U s. 80–81 |
| 245 Leveransperiod | DTM+324 | `719` | | |
| 508 Upplösning | DTM+354 | `15:806` kvart; `60:806` timme (värden efter 2023-11-01 bara efter överenskommelse); `1:802` månad; `1:801` år och `1:804` dygn bara efter överenskommelse | | U s. 82, bilaga 1 s. 125 |
| 223 Anledning | STS+7 C556/9013 | `E23` Periodic Meter Reading (E66 till DGI; S07) | | U §3.6.11 s. 40–41, s. 83 |
| | | `E88` Billing Energy (E66 till leverantör) | | |
| | | `E03` Change of Balance Supplier | | |
| | | `E43` Reconciliation (slutavräkning, andelstal) | | |
| | | `E44` Settlement (dygnsavräkning) | | |
| | | `E67` Placement of meter | | |
| | | `Z01` Planning (S02, S03, S04; `1131=SVK`) | | |
| | | `E20`, `E24`, `E25`, `E64`, `E77` – bara i E30 | | |
| 528 Svarskod | STS+E01 C555/4405 | `41` | Rejected (alltid i ERR) | U s. 83 |
| 531 Avvisningsorsak | STS+E01 C556/9013 | se 5.4 | | |
| 264 Enhet | MEA+AAZ C174/6411 | `KWH` kWh, `MWH`, `GWH`, `KWT` kW, `MAW` MW, `KVR` kvar, `KVA`, `K3` kVArh, `3B` MJ, `E08` MW/Hz, `MQH` m³/h, `MTQ` m³, `E46` kWh/m³, `D90` m³ normal, `P1` procent, `HTZ` Hz | | U bilaga 1 s. 126 |
| 507a/254/513 | CCI C240/7037 | `E02` avräkningsmetod, `E12` typ av anläggning, `Z01` antal mätpunkter | | U s. 88 |
| 254 Avräkningsmetod | CAV/7111 | `E01` månadsavräkning (profiled), `E02` dygnsavräkning | | U s. 89 |
| 513 Typ av anläggning | CAV/7111 | `E17` förbrukning, `E18` produktion, `E19` kombination (överenskommelse), `E20` utbyte/gränspunkt | | U s. 89 |
| 224 Mätarnummer | RFF/1153 | `MG` mätarnummer (ej GS1), `SE` mätarnummer GS1 | | U s. 91 |
| 527 RegisterId | RFF/1153 | `AES` | räkneverkskod, se avsnitt 8 | |
| 515–521 Kvantitet | QTY C186/6063 | `135` planerad, `136` uppnådd, `220` mätarställning, `42` maxeffekt, `194` mottaget och accepterat, `195` mottaget ej accepterat | Värde numeriskt eller `NULL` | U s. 95 |
| 520 Kvantitetskvalitet | STS+8 C555/4405 | `21` temporärt (osäkert, ersätts), `46` saknat värde, `56` beräknat, `113` saknat underliggande värde (aggregat), `125` manuellt korrigerat (bara E30) | | U s. 38, bilaga 1 s. 128 |
| 259 Tidsintervall | CCI+E07 / CAV+E12 | | | U bilaga 1 s. 128 |
| 309 Mätaravläsare | CCI+E22 / CAV | `E26` avläst av elanvändaren/producenten, `E27` avläst av nätägaren, `E28` beräknat av nätägaren | | U s. 99 |
| 503/504/529 | SG6 RFF | `E30`…`S07` som 1153 = originalets typ, `TN` originalets transaktionsnr | i ERR | U bilaga 1 s. 126 |
| 226 PRODAT-ärendereferens | SG6 RFF | `TN` (ingen avvisning om fel) | | |

### 5.3 UTILTS-APERAK

| Fält | Segment | Kod | Betydelse | Källa |
|---|---|---|---|---|
| A202 | BGM/C002/1001 | `312` | Positiv APERAK (Acknowledgement message) | U §5.3 s. 108, §5.5 |
| | | `313` | Negativ APERAK | |
| A204 | BGM/1225 | `9` | Original | MSG-U-APERAK |
| – | BGM/4343 | utelämnas | Ingen kvittens på APERAK | |
| A503 | DOC C002/1001 | originalets typ (`E66`, `ERR`, `E72`–`E74`, `S06` …) | Skiljer svar på ERR och Request | T §5.5.3 s. 33 |
| A504 | DOC C503/1004 | originalets dokument-id | | |
| A902 | ERC/9321 (`3055=260`) | `100` | Transaktionen godkänd | U s. 117 |
| | | `41` | Obligatoriska data saknas | |
| | | `42` | Fel innehåll i ett dataelement | |
| A904 | FTX+AAO C107/4441 (`3055=260`) | UTILTS-fältnummer, eller segment/dataelement (max 17 tecken) | | U bilaga 1 s. 121 |
| A905 | FTX+AAO C108/4440 | `OK` (100), `MANDATORY FIELD MISSING` (41), `INCORRECT DATA <värde>` (42) | Exakt text | U s. 118 |
| A906 | RFF+DM | eget APERAK-transaktionsnr | | |
| A505 | RFF+ACW | originalets transaktionsnr (IDE/7402); utelämnas vid huvudfel | | |

### 5.4 UTILTS-ERR avvisningsorsaker (fält 531, STS+E01)

| Kod | Betydelse | Kontroll |
|---|---|---|
| `E10` | Metering point not identifiable | Anläggning (209) eller reglerobjekt (533) okänt/ogiltigt för nätområdet |
| `E14` | Other reason | Annat funktionellt fel vid inläggning; undviks, och används aldrig för inkommande E73/E74 (E36) |
| `E16` | Unauthorised balance supplier | Avsändaren (leverantör) inte behörig, t.ex. i Request |
| `E18` | Unauthorised balance responsible party | Felaktig eller obehörig BRP enligt avsändarkontrollen; avsaknad av avtal ensam räcker inte (E15) |
| `E29` | Product code unknown or not related to metering point | Produkt id (506) / tidsserieprodukt (511) mot masterdata |
| `E47` | No ongoing switch for metering point | Inget leverantörsbyte på angivet datum |
| `E49` | Metering grid area not identifiable | Nätområde (260) mot masterdata |
| `E50` | Invalid period | Period negativ, fel längd, fel för produkten, sent |
| `E51` | Invalid number of decimals | Decimalregler för kvantitet |
| `E55` | Unauthorised metered data responsible | Fel nätägare som avsändare |
| `E61` | Meter not identifiable | Mätarnummer (224) |
| `E62` | Register not identifiable | RegisterId (527) |
| `E73` | Incorrect measure unit | Enhet (264) |
| `E87` | Number of observations does not fit observation period/resolution | Antal värden |
| `E90` | Measurement beyond plausible limits | Rimlighet |
| `E97` | Measurement should not be zero | Noll där noll inte får förekomma |
| `E98` | Measurement has a wrong sign | Tecken (E30 och aggregat) |

Källa: U bilaga 2 s. 129–133; U-K-130-1-04 … U-K-133-1-04 (fliken Kvittens och fel).

---

## 6. CONTRL, APERAK-generisk och kvittenskvalificerare

| Kod | Betydelse | Används i | Källa |
|---|---|---|---|
| `ACW` | Referens till tidigare meddelande | PRODAT-APERAK RFF (A255), UTILTS-APERAK RFF (A505), generisk APERAK | P s. 102; U s. 118 |
| `DM` | Dokumentnummer (eget APERAK-transaktionsnr) | UTILTS-APERAK | U s. 118 |
| `AAO` | Error description | FTX i APERAK | P s. 106; U s. 118 |
| `260` | ebIX som kodlisteansvarig | ERC, FTX, STS, CCI m.fl. | |
| `SVK`/`160` | Svenska kraftnäts lista / Party identification | NAD i PRODAT (`160:SVK`), UTILTS (`SVK:260`) | |
| Generisk APERAK (A 05.B): BGM/1225 `29` godkänd, `27` avvisad, `34` delvis | MSCONS/DELFOR | Inte Gridex DDQ/DGI-flöden | WD-12–WD-14 |
| ERC `50`/`51`/`52`, FTX `400`/`401`/`450`/`550`, ERC `999` | Period, sen, för tidig, övrigt | Generisk APERAK | WD-16 |

---

## 7. Tidsserieprodukter (fält 242 i PRODAT, 511 i UTILTS)

Produkter som Gridex möter i rollerna DDQ och DGI (urval ur v52 Tidsserieprodukter; full lista i fliken).

| Kod | Beskrivning | Meddelande, upplösning | Anledning (223) | Skede | Användning |
|---|---|---|---|---|---|
| `L639Q` | Uppmätt förbrukning per NA, BR och SU, 15 min | E31 15:806 | E44 | E02 | Anges i PRODAT 242 för dygnsavräknad förbrukning |
| `L633Q` | Uppmätt ospecificerad produktion, 15 min | E31 | E44 | E02 | PRODAT 242 (produktion) |
| `L634Q` / `L635Q` / `L636Q` / `L637Q` / `L638Q` | Vatten-, vind-, kärn-, övrig värme-, gasturbin/dieselproduktion, 15 min | E31 | E44 | E02 | PRODAT 242 |
| `L640Q` | Avkopplingsbar last, 15 min | E31 | E44 | E02 | PRODAT 242 |
| `L641Q` / `L642Q` | Sol- / vågkraftproduktion | E31 | E44 | E02 | PRODAT 242 |
| `L651Q` | Havsbaserad vindkraft (från 2025-06-01) | E31 | E44 | E02 | PRODAT 242 |
| `L652Q` / `L653Q` | Energilager produktion / förbrukning (från 2025-06-01) | E31 | E44 | E02 | PRODAT 242 |
| `L654Q` | Uppmätt industriförbrukning > 50 MW (från 2026-10-01) | E31 | E44 | E02 | PRODAT 242; exakt 50,000 MW = öppen fråga Svk16 (konfigurationsgranskning) |
| `L915` / `L916` | Preliminära andelstal per BR, SU och NA / förluster | S03 1:802 | Z01 | E04 | Till DDQ |
| `L917` / `L918` | Slutliga andelstal per BR, SU och NA / förluster | E31 1:802 | E43 | E02 | Till DDQ |
| `L920Q` | Schablonleverans förluster per SU och NA | E31 15:806 | E44 | E03 | |
| `M904Q` | Förbrukningsprofil per kvart, rapportering | E31 15:806 | E44 | E02 | |
| `M346Q` | Förbrukningsprofil per kvart, återrapportering (även i S05) | S01/S05 | E44 | E03 | |
| `U1009Q` / `U1010Q` | Mätvärden per produktions- / förbrukningsanläggning och NA, 15 min | E66 15:806 | E23 | E02 | Reglerobjekt (LOC+175, fält 533) |
| `UT304Q` / `UT305Q` | Uppmätt inmatning / utmatning per mätpunkt och NA, 15 min | E66 15:806 | E88 | E02 | Mätpunkt |
| `UT307Q` / `UT308Q` | Inmatning / utmatning per mätpunkt, kontrollmätare | E66 | E88 | E02 | |
| `V1009Q` / `V1010Q` | Effektreserv per produktions- / förbrukningsanläggning | E66 | E23 | E02 | |

Källa: Tidsserieprodukter (TS-R033–TS-R134); P §2.6 s. 70–71. Produktkoder som upphört (t.ex. L639 utan Q) tas emot bara för historiska perioder.

---

## 8. Räkneverkskoder (PRODAT fält 259, UTILTS fält 527)

Svenska kraftnäts kodlista; nya koder via struktur@svk.se. I schablonberäkningen gäller normaltid året om; sommartid registreras med samma kod som normaltid. Fiktivt räkneverk (t.ex. för bevattningstariff) rapporteras alltid = 0.

| Kod | Betydelse | Kod | Betydelse |
|---|---|---|---|
| 101 | Ett räkneverk | 501 / 502 / 503 | Vinter höglast / vinter låglast övr tid / sommar |
| 201, 203, 205, 207, 209, 211, 213, 215 | Höglast | 601 / 602 / 603 / 604 | Vinter höglast / vinter låglast / vår-höst / sommar |
| 202, 204, 206, 208, 210, 212, 214, 216 | Låglast övrig tid | 605–608 | som 601–604 |
| 221, 223, 225, 227, 231, 241, 251, 253 | Höglast | 611–614 | som 601–604 |
| 222, 224, 226, 228, 232, 242, 252, 254 | Låglast övrig tid | 621 / 622 / 623 / 624 | Vinter höglast / vinter låglast / sommar höglast / sommar låglast |
| 261 / 262 | Total förbrukning / varav vinter höglast | 625–628 | som 621–624 |
| 271, 273, 281, 293, 301, 321, 351, 371, 401, 411, 421, 431, 441 | Höglast | 631 / 632 / 633 / 634 | se not |
| 272, 274, 282, 294, 302, 322, 352, 372, 422, 432, 442 | Låglast övrig tid | 701–706, 711–716 | Vinter höglast, vinter låglast, vår/höst höglast, vår/höst låglast, sommar höglast, sommar låglast |
| 402, 412 | Fiktivt räkneverk | 800, 810, 813, 820, 890 | Total förbrukning |
| 801 / 802 | HL / LL (andelstal) | 811, 814 / 812, 815 | Höglast / låglast övr tid |
| 821 / 822 / 823 | Vinter höglast / vinter låglast / sommar | 891 | varav förbrukning > effektgräns |
| 901 | Timmätt (kvartsmätt) förbrukning | | |

Not: v52 (REG17-01-110 – REG17-01-115) återger koderna 632 och 633 på två rader vardera med olika benämning (632 vinter låglast / vår-höst höglast; 633 vår-höst låglast / sommar höglast). Gridex tolkar 631–634 enligt Svenska kraftnäts aktuella lista på Edielportalen och spärrar egen sändning av 632/633 tills listan har kontrollerats. Källa: Räkneverkskoder REG17-01-025 – REG17-01-143.

---

## 9. AI- och BI-listan

| Fält | Kod | Betydelse |
|---|---|---|
| H01 | `AI` / `BI` | Strukturavstämning / byte av identitet |
| H10 | `Ver20140401` | Filformatets version |
| D03, D06 | `9` / `89` | GS1/GSRN / nätföretagets id |
| D13 | `Z31` / `Z32` | Månadsavräknas / dygnsavräknas |
| D15 | `D` `W` `M` `Q` `Y` | Dygn, vecka, månad, kvartal, år |
| D16 | `Z01` / `Z02` / `Z04` | Profil / timme / 15 minuter (Z04 bara när H08 ≥ 2023-11-01) |
| D17 | tidsserieprodukt | Som PRODAT 242 |

Källa: AI §3 s. 8–10; se 60_AI_BI_lista.md.

---

## 10. Transport, MIME och kryptografi

| Område | Kod / värde | Betydelse | Källa |
|---|---|---|---|
| MIME | `application/EDIFACT` | EDIFACT-entitet | T A.1.1 s. 40 |
| | `application/pkcs7-mime; smime-type=enveloped-data` | S/MIME-krypterat | T A.3.7 s. 51 |
| | `application/xml; charset="utf-8"` | XML-profil (eSett m.fl.) | T A.1.2 s. 40 |
| | `multipart/report; report-type=delivery-status` | DSN | T A.4.10 s. 55 |
| | `base64` | Enda tillåtna Content-Transfer-Encoding | T A.1.1 |
| CMS | `1.2.840.113549.3.7` | des-ede3-cbc (innehållskryptering), IV 8 oktetter | T A.3.7 s. 50 |
| | `1.2.840.113549.1.1.1` | rsaEncryption (nyckeltransport) | |
| Certifikat | keyUsage `keyEncipherment`, `digitalSignature` | Funktionscertifikat (kritiskt) | T A.3.4 s. 48 |
| | `keyCertSign`, `cRLSign`, `basicConstraints cA=TRUE` | CA-certifikat | |
| | `1.2.752.54.9.2.16.1` | Certifikatpolicy CP-SVK-1 | CERT-CP-OID |
| LDAP | `mail`, `userCertificate`, `securedEdielProcess`, `applicationProcess` | Katalogattribut och objektklasser | T A.3.3 s. 46–47 |
| TLS | TLS 1.2 eller senare; SSL 2.0/3.0 förbjudna | | T A.2.2 s. 42 |

---

## 11. Öppna frågor och beslut om koder

Status följer [BESLUT.md](BESLUT.md).

| # | Fråga | Regel / tills vidare | ID |
|---|---|---|---|
| 1 | `E2SE5A` i P bilaga 4 | Ogiltig (Bilaga 4 är inte underhållen); Gridex kontrollerar E2SE6A (och E2SE7A från 2027-04-01). Felkoden: Beslut 2026-12-05 (Svk13, härlett): BGM 27, 42/312. Svenska kraftnät ombeds rätta Bilaga 4 (inte blockerande) | Svk13 |
| 2 | `Z03` eller `Z04` i fält 217 vid energidelning | Beslut 2026-12-05 (Svk20, härlett): Gridex sänder `Z04`; Z03 i Z13S avvisas inte av nätet (Gridex tar aldrig emot Z13); positivt Z14S kräver `Z04` och 15:806, och Z14S med `Z03` ger ingen tillståndseffekt förrän handlagt | Svk20 |
| 3 | `E37` i Z18 och Z15 | Beslut 2026-12-05 (E30): Gridex sänder aldrig E37 i Z18 (B77–B80); E37 i Z15 tillämpas som upphörande vid utflytt; mottagen Z18 hanteras som fel mottagare | E30, Svk6 |
| 4 | Syftet "Giltigt tillstånd saknas" (EIFS 12 kap. 8 §) saknar kod | Öppen fråga (Ei1, till Ei; lucklistan L-Ei1). Tills vidare: bara `B71`–`B76`; avsaknaden hanteras internt | Ei1, Q14 |
| 5 | Fältnummer `264` eller `264a` i UTILTS-APERAK | Enligt källa (Svk23): sänd `264`, ta emot båda | Svk23 |
| 6 | `S17` eller `S19` vid avslut av energidelning skapad före 2027-04-01 | Daterad regel med källa (Svk19, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-03 (`../LUCKLISTA.md`) och tas inte med nu. Tillfälligt val: ta emot båda i Z15 (S17 i E2SE6A under två veckor); eget Z18 sänt från 2027-04-01 är Z18S med `S19` och samma F325 | Svk19, Q16 |
| 7 | Räkneverkskod 632/633 dubbelt i v52 | Kontrollera mot SvK:s lista | avsnitt 8 |
| 8 | L654Q vid exakt 50 MW | Beslut 2026-12-05 (Svk16, stängd i omgång 4; se BESLUT.md). Ersatt driftval: exakt 50,000 MW klassificeras inte automatiskt utan läggs i konfigurationsgranskning; testas under, på och över (se 96, GF-01) | Svk16 |
| 9 | 262/510 för U108Q, UT304Q och UT305Q | Beslut 2026-12-05 (E51): skapas aldrig av Gridex; mottagning valideras mot produktlistan. Öppen fråga (Svk27, till Svenska kraftnät; lucklistan L-Svk27) | E51, Svk27 |
