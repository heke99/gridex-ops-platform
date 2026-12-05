Källa: beslutstabellen v53 (`../../beslut/BESLUTSTABELL_v53.tsv`, 152 poster efter omgång 7, återgiven i [BESLUT.md](BESLUT.md)), öppna frågor v53 (`../oppna_fragor_v53.csv`, samma 30 frågor som `../../beslut/BREV_slutliga_fragor.md`) och regelmatris v52 (SHA-256 a65892201fd983d3…), flikar Start här, Flikregister, Byggordning, Meddelanden och undertyper, Versionsval, Arkiv: Källregister.

# Bygghandbok Ediel för Gridex OPS – elhandelsföretag (DDQ) och energitjänsteföretag (DGI) – version v53

Handboken är skriven för utvecklingsteamet som bygger Ediel-delen av Gridex OPS. För varje meddelande står när och varför det sänds, hur det byggs tecken för tecken, vad mottagaren kontrollerar och vilket svar varje fel ger. Version **v53** bygger in den slutliga beslutstabellen från 2026-12-05, i omgång 7 kompletterad med det som stängts genom svaren på de 38 frågorna. Normerande är i första hand **beslutstabellen v53** ([BESLUT.md](BESLUT.md)) och, för allt den inte ändrar, **regelmatrisen v52** (`Ediel_regelmatris_Gridex_OPS_v52.xlsx`, SHA-256 `a65892201fd983d3532c9ab99b8056533be6faa0ba6de23a9828665eab5d9b76`). Där ett fel i v52 har hittats följer handboken källdokumentet och felet står i `avvikelser_<bokstav>.tsv` och i en not i berörd fil. Varje regel som bygger på en post i beslutstabellen bär postens ID: **Beslut 2026-12-05 (<ID>)**, **Beslut 2026-12-05 (<ID>, härlett)** (härlett ur källan i omgång 7), **Enligt källa (<ID>)** eller **Öppen fråga (<ID>, till …). Tills vidare: …**. Ingen text "eget beslut" finns kvar utan ID. Från omgång 4 (v54) har varje kvarvarande öppen fråga en post i lucklistan (`../LUCKLISTA.md` och fliken Lucklista), skriven "Öppen fråga (<ID>, till …; lucklistan L-<ID>)". Frågor om 2027 som saknar svar skrivs "Daterad regel med källa (<ID>)" med lucka L27-01–L27-04 och tas inte med nu.

Läge: 2026-12-05 (v53). Gäller PRODAT 26.A rev 4 (`E2SE6A`) och PRODAT 27.A rev 1 (`E2SE7A`, från 2027-04-01), UTILTS 25.A rev 5 (`E5SE5A`), tekniska regler 24.A rev 7, AI-listan 14.A rev 3, EIFS 2025:1.

---

## 1. Innehåll

| Fil | Innehåll | Gridex roll |
|---|---|---|
| **Grund** | | |
| [00_kuvert_och_transport.md](00_kuvert_och_transport.md) | SMTP, TLS, SPF, MIME, ämnesrad, S/MIME, certifikat, LDAP, spärrlistor; UNA, UNB, UNH/UNT, UNZ element för element; Application Reference per meddelande och roll; subadress, ombud, kvittensers avsändaradress; testflagga och testmiljöer (91100, 91109, 92xxx); teckenregler och konvertering; utväxlingslogg, klocka, versionsövergång | DDQ, DGI |
| [01_CONTRL.md](01_CONTRL.md) | Syntaxkvittens: när, hur, kontroller, korrelation, exempel | DDQ, DGI |
| **PRODAT – elhandelsföretaget** | | |
| [10_PRODAT_gemensamt.md](10_PRODAT_gemensamt.md) | Gemensamma byggregler, segmentdiagram, element, namn/adress, kund-id, tid, referenser, dubbletter, fältkontroller | DDQ |
| [11_Z01_Z02.md](11_Z01_Z02.md) | Förfrågan om nätavtal och nätets svar | DDQ sänder Z01, tar emot Z02 |
| [12_Z03.md](12_Z03.md) | Anmälan om leveransstart (L, LK) och återtag (C) | DDQ sänder |
| [13_Z04.md](13_Z04.md) | Nätets startbesked (L, LK, C, A, D) | DDQ tar emot |
| [14_Z05.md](14_Z05.md) | Nätets slutbesked till frånträdande (L, LK, C) | DDQ tar emot |
| [15_Z06.md](15_Z06.md) | Ändrade grunddata från nätet (E, F, G) | DDQ tar emot |
| [16_Z08.md](16_Z08.md) | Hävning (H) och bilateralt LK | DDQ sänder |
| [17_Z09.md](17_Z09.md) | Elhandelsföretagets ändringar (B, D, E, F, G) | DDQ sänder |
| [18_Z10.md](18_Z10.md) | Mätarbyte (Z10M) | DDQ tar emot |
| **PRODAT – energitjänsteföretaget** | | |
| [20_Z13.md](20_Z13.md) | Begäran om tillgång till mätvärden (V, VH, S) | DGI sänder |
| [21_Z14.md](21_Z14.md) | Nätets besked om tillgång (V, VH, N, S) | DGI tar emot |
| [22_Z15.md](22_Z15.md) | Tillstånd upphör (V, VH, C, S) | DGI tar emot |
| [23_Z18.md](23_Z18.md) | Begäran om att tillstånd ska upphöra (V, S) | DGI sänder |
| [24_tillstand_och_energidelning.md](24_tillstand_och_energidelning.md) | Tillståndets livscykel, mätvärden under tillstånd, energidelning 2027; elhandelsbolagets anmälningar, register och avdrag per kvart från 2027-01-01 (ED-ANM-01–04, §5.6) | DGI, DDQ |
| **PRODAT-APERAK** | | |
| [30_APERAK_PRODAT.md](30_APERAK_PRODAT.md) | Applikationskvittens på PRODAT: BGM 27/34, ERC 40/41/42/100, A903-koder | DDQ, DGI |
| **UTILTS** | | |
| [40_UTILTS_gemensamt.md](40_UTILTS_gemensamt.md) | Gemensamma regler, BPI, versioner, kuvert, segment och element | DDQ, DGI |
| [41_E66.md](41_E66.md) | Validerade mätvärden per objekt | DDQ, DGI tar emot |
| [42_S02.md](42_S02.md) | Förbrukningsprognos | DDQ tar emot |
| [43_S03.md](43_S03.md) | Preliminära andelstal | DDQ tar emot |
| [44_E31.md](44_E31.md) | Aggregerade mätvärden, slutliga andelstal | DDQ tar emot |
| [45_S05_S07.md](45_S05_S07.md) | Avräkningsvärden från BRP (S05) och bilateral S07 | DDQ |
| [46_E73_E74_begaran.md](46_E73_E74_begaran.md) | Begäran om saknade tidsserier (bilateral) | DDQ, DGI sänder |
| [47_UTILTS_ERR.md](47_UTILTS_ERR.md) | Funktionell avvisning | DDQ, DGI |
| [50_APERAK_UTILTS.md](50_APERAK_UTILTS.md) | APERAK på UTILTS (312/313) | DDQ, DGI |
| **Övrigt** | | |
| [60_AI_BI_lista.md](60_AI_BI_lista.md) | AI- och BI-listan | DDQ |
| [90_kodlistor.md](90_kodlistor.md) | Alla koder DDQ/DGI möter, med betydelse och användning | – |
| [95_frister_och_bevakningar.md](95_frister_och_bevakningar.md) | Alla frister systemet ska hålla eller bevaka, i en tabell | – |
| [96_verifieringsfall.md](96_verifieringsfall.md) | Verifieringsfallen VF-01–VF-14 (VF-12 S03 med fel skede, VF-13 UNA saknas, VF-14 löpnummer 314) och gränsfallen (L654Q vid 50 MW, SG8/SG5-gränser, DTM+164 sommar och vinter, 21-dagarsgränsen, Z04L 24 h m.fl.) med indata, förväntat utfall och källa | – |
| [99_andringar_2027.md](99_andringar_2027.md) | Lagbytet 2027-01-01, EU 2026/855, energidelning, PRODAT 27.A, sistahandsleverantör, certifikat | – |
| `avvikelser_*.tsv` | Fel som hittats i v52, med källa (H1–H5) | – |
| [BESLUT.md](BESLUT.md) | Beslutslogg v53: en rad per post i beslutstabellen (ID, gamla nummer, status, regel, källa, testkrav) och vilka poster som ersätter numren i v52:s egna beslut | – |
| [KONTROLL_HANDBOK.md](KONTROLL_HANDBOK.md) | Vad som ändrats i v53, senaste maskinella exempelkontroll och hur varje kontrollfynd hanterades | – |

---

## 2. Så läses handboken

### 2.1 Byggordning

Följ byggordningen i v54 (flik Byggordning):

1. **Välj profil** – marknad, ärende, avsändar- och mottagarroll, datum → meddelande, undertyp och utgåva (99, Versionsval i 10 och 40).
2. **Kuvert** – 00 (gäller alla EDIFACT-meddelanden).
3. **Segment i ordning** – avsnitt 4 i meddelandefilen.
4. **Fält per undertyp** – avsnitt 5.
5. **Kvittens och fel** – 01 (CONTRL), 30 (PRODAT-APERAK), 50 och 47 (UTILTS).
6. **Frister och bevakning** – avsnitt 2 i meddelandefilen och 95.
7. **Koder** – 90.

### 2.2 Avsnitt i meddelandefilerna

Typfilerna 20–23, 41–44, 46, 47 och 60 har de åtta avsnitten nedan. Filerna 11–18 har dessutom avsnitt 8 "Ärendets tillstånd och ändringsregler", så att "Öppna frågor och beslut" blir avsnitt 9. 30 och 50 har nio avsnitt med egna rubriker för APERAK (bl.a. BGM, ERC och matchning) men samma ordning: syfte, regler, uppbyggnad, exempel, öppna frågor. 45 är uppdelad i Del A (S05) och Del B (S07), med avsnitten A1–A8 och B1–B8. De gemensamma filerna 00, 01, 10, 24, 40, 90, 95 och 99 har egen indelning (se innehållsförteckningen i respektive fil).

1. **Syfte och roll** – vem sänder till vem, i vilken roll, Application Reference, UNH-kod, giltighet.
2. **När det sänds** – utlösande händelse, frist, startpunkt, räknesätt, helg, följd av missad frist; källa och v52-ID per rad.
3. **Kvittensflöde** – CONTRL, APERAK/UTILTS-ERR, affärssvar, larm.
4. **Uppbyggnad** – segmenttabell UNA…UNZ och element för element.
5. **Fälttabell per undertyp** – R/D/O/– per undertyp; villkoren skrivna så att de kan programmeras.
6. **Mottagarens kontroller och svar** – kontroll, felkod och exakt text, nivå.
7. **Kompletta syntetiska exempel** – hela filen; ett negativt exempel för vanligaste felet.
8. **Öppna frågor och beslut** – med ID ur [BESLUT.md](BESLUT.md).

### 2.3 Statusbeteckningar

| Beteckning | Betydelse |
|---|---|
| `M` | Obligatoriskt enligt EDIFACT-standarden (UNSM) |
| `R` | Obligatoriskt enligt den svenska anvisningen för undertypen |
| `D` | Villkorat; villkoret står i tabellen. Om villkoret saknas eller inte är uppfyllt behandlas fältet som `O` (T §7.5). |
| `D→R` | Tryckt `D` i anvisningens tabell (P §2.2) för huvudtypen, men villkoret är alltid uppfyllt i den här undertypen (t.ex. positivt Z14, eller en historikperiod som alltid har ett slut). Sänds alltid; saknat fält ger ERC 41 som för `R`. Motsvarar "R · Obligatoriskt" med tryckt status D i v52 PRODAT per undertyp och "D→R" i v52 Fält för Z13 och Z14. |
| `O` | Valfritt |
| `X` eller `–` | Används inte; sänds inte. Mottaget sådant element med giltig UNSM-syntax ger varken negativt CONTRL eller negativ APERAK. |
| `R*` / `D*` | (generisk APERAK) obligatorisk förekomst / tillämplig förekomst kontrolleras |

### 2.4 Hänvisningar

* **v52-ID** (t.ex. `ENV-UNB-0020`, `T-27`, `EIFS-D-01-04-002`, `PV-004`) är radens ID i regelmatrisen. Sök på det i matrisens flik Fältuppslag eller i den flik som anges överst i varje fil. Exporterade flikar har Excel-radnummer.
* **Källhänvisningar** anges som dokument, paragraf och PDF-sida.

| Förkortning | Dokument |
|---|---|
| T | Ediel-anvisning generella tekniska regler 24.A rev 7 (2026-12-03) |
| P / P26 | PRODAT och APERAK 26.A rev 4 (2026-11-04) |
| P27 | PRODAT och APERAK 27.A rev 1, giltig från 2027-04-01 |
| U | UTILTS och APERAK 25.A rev 5 (2026-10-01) |
| A | APERAK 05.B rev 5 (fristående) |
| AI | AI-listan 14.A rev 3 (från 2025-10-01) |
| E | EIFS 2025:1 |
| H | Svensk Elmarknadshandbok 26B |
| CP / CPS | Certifikatpolicy CP-SVK-1 v5 / CPS v5 |
| AT / UT / GT | Aktörstest PRODAT 5.0.2 / UTILTS 5.0.0 / systemtesthandledning 6.0.6 |
| L / IL / F | Elmarknadslagen 2026:1281 / införandelag 2026:1282 / elsystemförordningen 2026:1522 |
| EU | Förordning (EU) 2026/855 om leverantörsbyte; (EU) 2023/1162 om mätdata |
| 1a1–1a6, ED-ANM-01–04, D1–D15, E1–E54, Svk1–Svk40, Ei1–Ei6, J1–J3, VF-01–VF-14 | Poster i beslutstabellen v53, se [BESLUT.md](BESLUT.md); öppna frågor i `../oppna_fragor_v53.csv` |
| GF-01–GF-15 | Gränsfall i [96_verifieringsfall.md](96_verifieringsfall.md) |
| Q1–Q30, U1–U6, Q-D-01–05 | Äldre nummer (`../../OPPNA_FRAGOR.md`); kolumnen Gamla nummer i BESLUT.md anger vilken post som ersätter dem |
| oppna_A … oppna2_R3 | Öppna frågor i `regelmatris-v52/oppna_fragor_v52.csv` |

### 2.5 Exempel

* Alla exempel är syntetiska och använder samma identiteter i alla filer (PRODAT, UTILTS, CONTRL, APERAK, AI/BI):

  | Ediel-id | Roll i exemplen | Var |
  |---|---|---|
  | `11111` | Gridex-bolaget som elhandelsföretag (DDQ) | 00, 01, 10–18, 30, 40–47, 50, 60, 90 |
  | `33333` | Gridex-bolaget som energitjänsteföretag (DGI, ESCO) | 00, 01, 20–23, 41, 46, 99 |
  | `22222` | Nätföretaget (nätägare, MDR, DEA) | alla filer med exempel utom 45 |
  | `44444` | Balansansvarig (BRP, DDK, NAD+Z02 i PRODAT, NAD+DDK i UTILTS) | 00, 10, 12–18, 43–46, 60 |
  | `55555` | Annan aktör: ny balansansvarig (17 Z09B) eller annat elhandelsföretag (43 negativt exempel) | 17, 43 |

  Exemplen kontrolleras maskinellt mot tabellen (`KONTROLL_HANDBOK.md`). GSRN: `735999000000000013`, `…0020`, `…0037`, `…0044` (giltiga kontrollsiffror). Org.nr `5560000001`.
* Segmenten står på egen rad för läsbarhet; i filen följer de direkt efter varandra utan radbrytning.
* UNT och UNZ är räknade och kontrollerade; avsiktligt felaktiga exempel är märkta.
* Tider: UNB-tid är svensk lokal tid (sommartid när den gäller); PRODAT-DTM är normaltid UTC+01; UTILTS-DTM har offset `+0100`.

### 2.6 Grundprinciper

* Skilj **transport**, **syntax** (CONTRL), **anvisning** (APERAK), **funktion** (UTILTS-ERR) och **affärsbeslut** (Z02, Z04, Z14 …). Ett fel i ett lager ger aldrig affärseffekt.
* **Sänd enligt den strängaste läsningen, ta emot enligt den mest tillåtande** (OPPNA_FRAGOR H).
* Ett inkommande utbyte binds till exakt ett bolag, en miljö och en roll innan det får effekt.
* Bevara rå mottagen fil, byte för byte, och alla tidpunkter (ankomst, behandling, svar) separat.

---

## 3. Ordlista

| Term | Betydelse |
|---|---|
| **AGT** | Aktörstest i Edielportalen: aktörens produktionsväg mot testmotparten 91100. |
| **AI-lista / BI-lista** | Semikolonavgränsad fil för strukturavstämning (AI) respektive byte av anläggnings-id, nätområde eller nätföretag (BI). |
| **Anläggnings-id** | Uttags- eller inmatningspunktens id; GSRN (18 siffror, kodlista 9) eller nätets eget (89). PRODAT fält 209, UTILTS fält 209. |
| **Anvisningskontroll** | Mottagarens kontroll mot Ediels anvisning (R-fält, koder, format); fel ger negativ APERAK. |
| **APERAK** | Applikationskvittens. PRODAT-APERAK (D.96A) och UTILTS-APERAK (D.04A). |
| **Application Reference (BPI)** | UNB/0026; marknad-roll-meddelande(-typ); styr intern routing och kvittensadress. |
| **Balansansvarig (BRP, DDK)** | Aktör med balansansvar; PRODAT fält 262. |
| **Berättigad part** | Part med kundens tillstånd att få mätvärden (EU 2023/1162); i Ediel energitjänsteföretag (DGI). |
| **CA, CRL, CDP** | Certifikatutfärdare; spärrlista; plats där spärrlistan hämtas. |
| **CONTRL** | Syntaxkvittens på ett utbyte; positiv (UCI 1) eller negativ (UCI 4). |
| **DDQ** | Underordnad roll "Balance supplier" – elhandelsföretag/leverantör. |
| **DGI** | Underordnad roll "Energy Service Company" – energitjänsteföretag (ESCO). |
| **DSN** | Delivery Status Notification, SMTP-transportrapport. |
| **Dygnsavräkning / månadsavräkning** | Avräkningsmetod: PRODAT `Z32`/`Z31`, UTILTS `E02`/`E01`. |
| **EDI-konverterare** | Den del som tolkar EDIFACT och skapar CONTRL. |
| **Ediel-id** | Femsiffrigt aktörs-id i Edielregistret (`ZZ` i UNB, `160:SVK` i PRODAT-NAD, `SVK:260` i UTILTS-NAD). |
| **Edielportalen** | www.ediel.se: aktörsregister, adresser, subadresser, kontaktpersoner, testsystem. |
| **Energidelning** | Delning av förnybar el mellan anläggningar i samma elområde (från 2027-01-01); i PRODAT `S17` (jan–mar 2027) och `S19` (från 2027-04-01). |
| **eSett** | Nordisk balansavräkning (DDX); utbyte via NBS XML. |
| **Fält** | Ediels applikationsfältnummer (PRODAT 2xx/3xx, UTILTS 2xx/5xx, APERAK Axxx). |
| **Funktionskontroll** | Mottagarens kontroll av UTILTS mot masterdata efter anvisningskontrollen; fel ger UTILTS-ERR. |
| **GSRN** | Global Service Relation Number, 18-siffrigt GS1-id för anläggning. |
| **Kvittensfrist** | 30 minuter från att meddelandet kom mottagaren tillhanda (E 1 kap. 4 §). |
| **LI / ärendereferens** | PRODAT fält 226 (`RFF+LI`); binder fråga och svar i ett ärende. |
| **MDR / DEA** | Nätföretaget som ansvarig för enskilda respektive aggregerade mätvärden. |
| **Mätdygn** | Dygn i fast normaltid UTC+01. |
| **NAD+FR / DO** | PRODAT:s juridiska avsändare / mottagare (fält 207/208). UTILTS motsvarande `MS`/`MR`. |
| **Ombud** | Juridiskt ombud med eget Ediel-id och EDI-avtal; anges bara i UNB för PRODAT/UTILTS. |
| **Profilkod** | UNH/S009/0057, t.ex. `E2SE6A`, `E2SE7A`, `E5SE5A`, `EDIEL2`. |
| **Request** | UTILTS E72, E73, E74 (S06 ej i bruk): begäran om saknade tidsserier, bilateralt. |
| **S/MIME** | Kryptering av PRODAT-nyttolasten (CMS EnvelopedData, 3DES, RSA). |
| **Sistahandsleverantör** | Ersätter anvisad leverantör på elmarknaden från 2027-07-01; PRODAT Z04A (`Z26`). |
| **SMTP-adress** | Registrerad e-postadress; en för all PRODAT och en för all UTILTS per aktör och marknad. Ett ombud får använda en registrerad adress för all trafik (T Bilaga A.1.4; 1a2). |
| **Subadress** | UNB S002/0008 eller S003/0014; bara för PRODAT (inte UTILTS); versaler utan Å/Ä/Ö. |
| **TGT** | Systemtest i Edielportalen med systemleverantörens test-id 92xxx. |
| **Tidsserieprodukt** | Kod för hur en serie aggregeras/rapporteras, t.ex. `L639Q`, `UT305Q`; PRODAT fält 242, UTILTS fält 511. |
| **Tillhandatid** | När meddelandet kom fram till mottagarens transportsystem (postserver). |
| **Tillstånd** | Kundens godkännande för en berättigad part (Z13–Z18), med tillstånds-id (fält 325). |
| **Undertyp** | PRODAT-variant via fält 223 (t.ex. Z03**L** = `Z22`, Z13**V** = `S17`). |
| **Utbyte (interchange)** | En UNB–UNZ; exakt ett per e-post. |
| **Utväxlingslogg** | Logg över alla överföringar; sparas minst 30 dagar. |
| **Vardag** | Ej lördag, söndag, helgdag, midsommar-, jul- eller nyårsafton. |
| **UNSM** | FN:s standardmeddelande (UN/EDIFACT-katalogen, t.ex. D.97A). |
