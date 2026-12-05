Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar CONTRL, EDIFACT-kuvert, Flöden och byggregler (T-05, T-07, T-15, T-18, T-26–T-28, T-32, T-34, T-35, TK-01–TK-04, KRAV-74263CA, KRAV-8491D54–KRAV-B5831C1, KRAV-B6C5856, KRAV-29E356A, KRAV-3086540, VW-01–VW-07, FW-01–FW-03, FW-09, GW7-04, GW7-07, RW-08, TD-03, TD-04, RT-09, GT7-06), Meddelanden och undertyper (MSG-T-CONTRL), Versionsval (V09), Kanaler och ECP (T7-EDI-*), EIFS krav per paragraf (EIFS-D-01-04-*).

# 01 CONTRL – syntaxkvittens

Förkortningar för källor som i 00_kuvert_och_transport.md. Kuvertets regler (UNA, UNB, UNZ, MIME, TLS) står där; här beskrivs bara det som är specifikt för CONTRL.

---

## 1. Syfte och roll

| Uppgift | Värde | v52-ID | Källa |
|---|---|---|---|
| Vad | Kvittens på att ett mottaget EDIFACT-utbyte (UNA–UNZ) är syntaktiskt godkänt (positivt) eller avvisat (negativt) på UNSM-nivå. Visar också att kommunikationen fungerat och att meddelandet är "mottagaren tillhanda". | T-26, MSG-T-CONTRL | T §2.1 s. 12 |
| Vad CONTRL **inte** prövar | Ediel-anvisningens krav (R-fält, koder, affärsregler) och identiteter. Det görs bara i APERAK och UTILTS-ERR (Enligt källa (Svk11)). | T-27 | T §2.1.2 s. 12 |
| Vem sänder | Den som utbytet var adresserat till (UNB/S003), från den SMTP-adress originalet sändes till. Gridex sänder i rollen som originalets mottagare: DDQ-bolaget, DGI-bolaget eller ombudet om originalet var adresserat till ombudet. | T-15, WD-03 | T §5.4.4 s. 30 |
| Till vem | Originalets avsändare (UNB/S002), dess registrerade adress för familjen enligt BPI. | T-15 | T §5.5.2 s. 31–32 |
| Roll | DDQ och DGI sänder CONTRL på allt de tar emot och tar emot CONTRL på allt de sänder. | | |
| Application Reference | Originalets UNB/0026 oförändrad, t.ex. `23-DDQ-PRODAT`, `23-DGI-PRODAT`, `23-DDQ-E66-T`, `23-DGI-E66-S`. Utelämnas när originalet saknar 0026 (MSCONS, DELFOR och deras APERAK). | CONTRL-UNB-0026 | T §§4.2.1, 5.2.3 s. 25, 29 |
| UNH-kod | `CONTRL:2:2:UN:EDIEL2` | ENV-UNH-CONTRL, V09 | T §§2.1.1, 2.1.3 s. 12, 15 |
| Giltighet | Svensk basprofil, oförändrad sedan Ediel version 2. Påverkas inte av PRODAT 26.A/27.A eller UTILTS 25-A-5. Ingen versionsövergång 2027. | V09 | T §2.1.1 s. 12 |
| Avvikelser från internationell CONTRL | 0052 = `2` och 0054 = `2` (inte `D`/`3`); 0083 bara `1` eller `4` (inte `7`/`8`). | T-28 | T §2.1.1 s. 12 |

---

## 2. När det sänds

| Händelse | Startpunkt | Frist | Räknesätt / helg | Om fristen missas | v52-ID | Källa |
|---|---|---|---|---|---|---|
| Mottaget EDIFACT-utbyte av annan typ än CONTRL (även APERAK, UTILTS-ERR, även när UNB/0031 saknas) | Ankomst till Gridex EDI-konverterare | **Normalt 3 minuter** | Löpande minuter, alla dagar, ingen helgflytt | Driftlarm hos Gridex | CONTRL-SÄND-NÄR, CONTRL-SÄND-FRIST, TD-03 | T §2.1 s. 12 |
| Samma | Avsändarens sändning | **Senast 30 minuter** | Löpande minuter | Avsändaren larmar; föreskriftens kvittensfrist bruten | CONTRL-SÄND-FRIST, T-34 | T §2.1 s. 12 |
| Samma (föreskrift) | Meddelandet kom Gridex tillhanda (ankomst till vår postserver, före intern pollning) | **30 minuter** för kvittens | Löpande minuter | Avsändaren ska uppmärksamma oss | EIFS-D-01-04-002, T-34, KRAV-B6C5856, GT7-06 | E 1 kap. 4 § 2 st. s. 2 |
| Mottaget CONTRL | – | Sänd **aldrig** CONTRL på CONTRL, inte heller APERAK | – | – | T-28, T-32 | T §2.1.2 s. 12 |
| Utbytet kan inte identifieras eller saknar säker svarsväg (dekrypteringsfel, okänd mottagare, oläsbart UNB) | – | Inget CONTRL kan byggas | – | Karantän, larm, handläggning. Inga platshållarparter. | TK-01, VW-03 | T §§2.1.3, 5.5 |
| Utbyte där transportavsändare, mottagande teknisk identitet och returväg kan fastställas | Ankomst | Som ovan | | CONTRL sänds; enbart möjlig parsning räcker inte | Beslut 2026-12-05 (D2) | T §2.1 s. 12, §2.1.2 s. 12 |
| Utbyte där avsändare, mottagande identitet eller returväg inte kan fastställas | – | Inget CONTRL | – | Filen isoleras och larm går (D2) | Beslut 2026-12-05 (D2) | T §2.1 s. 12 |
| Subadressfel som gör att originalet inte når någon applikation | Ankomst | Som ovan | | CONTRL avgörs bara av syntaxen; utan fastställbar returväg isoleras filen (D2). Fel mottagare som nått applikationen ger negativt APERAK, aldrig negativt CONTRL (Svk1) | RW-08, TK-05; D2, Svk1 | P §3.2 s. 89–90 |

Ett CONTRL per mottaget utbyte, oavsett antal meddelanden eller transaktioner (T §2.1.2 s. 13). Positivt CONTRL när inga syntaxfel finns, negativt vid minst ett fel.

Gridex ska spara separata tider: ankomst postserver, ankomst EDI-konverterare, CONTRL skapad, CONTRL:s UNB/S004, CONTRL faktiskt sänd (FW-03). En köad eller genererad kvittens räknas som väntande tills den faktiskt sänts (KRAV-B6C5856).

### 2.1 Det Gridex själv bevakar som avsändare

| Händelse | Startpunkt | Frist | Åtgärd | v52-ID | Källa |
|---|---|---|---|---|---|
| Eget utbyte sänt | Vår sändning | 30 min | Utebliven CONTRL är en felsituation: larm, utred transport (DSN), kontakta motparten | CONTRL-LARM, KRAV-29E356A | T §2.1 s. 12; U §4 s. 103 |
| Negativt CONTRL mottaget | Mottagning | Omgående | **Automatiskt larm** för felsökning och åtgärd | CONTRL-LARM, T-34 | T §2.1 s. 12 |
| Kvittens saknas för eget meddelande enligt E 7–11 kap. (elhandelsföretaget) | När kvittensen uteblev: Gridex sändtid + 30 minuter (konservativ startpunkt). Öppen fråga (Ei3, till Ei; lucklistan L-Ei3). | **3 vardagar** | Påtala för mottagaren efter 30 minuter, senast inom tre vardagar; eskalera innan tredje vardagen passerar | EIFS-D-01-04-003, TD-04, RT-09; Ei3 | E 1 kap. 4 § 3 st. s. 2; H §10.1.10 s. 190 |
| Samma för DGI (Z13, Z18) | som ovan | 3 vardagar | Gridex interna bevakning med samma regel (föreskriften avser 7–11 kap.); gemensamt krav-id D14/E39 | Beslut 2026-12-05 (D14, E39) | E 1 kap. 4 § 3 st. |

### 2.2 Efter negativt CONTRL på eget utbyte

| Original | Åtgärd | v52-ID | Källa |
|---|---|---|---|
| PRODAT | Rätta och sänd **hela** meddelandet på nytt med **ny UNB/0020**, unik över tid. Länka försöket till originalet. Källan ställer inget generellt krav på att BGM-id behålls; BGM följer det konkreta flödets profil, och ändras själva transaktionen gäller E10 (Beslut 2026-12-05 (E11)). | T-35, KRAV-3086540; E11 | P §§3.2, 4.1 s. 89–90, 110; T §2.1.1 s. 13, §4.2.1 |
| UTILTS | Ny UNB/BGM/IDE för förnyad rapport; behåll period och uppdateringstid vid oförändrat innehåll. Återanvänt dokument-id (203) från samma avsändare ger 313/42/203, återanvänt 505 ger 313/42/505 (D12) | KRAV-6B3DAB0, BD-06; D12, E11 | U §§3.6.13–3.6.14 s. 41–46 |
| APERAK eller UTILTS-ERR | Bygg om kvittensen och sänd igen med ny UNB/0020; affärsutfallet ändras inte | T-32 | T §2.2 s. 18 |
| Oklart transportutfall eller motstridiga kvittenser | Ingen automatisk ny affärshändelse; utred (SF-04) | T-35, KRAV-E4B9DEC | P §4.1 |

---

## 3. Kvittensflöde

```
Originalets avsändare                        Mottagare (Gridex eller motpart)
  UNB … 0031=1 ─────────────────────────▶  syntaxkontroll (T §2.1.2)
                                           ├─ fel: CONTRL UCI=4  (inget APERAK, ingen affärseffekt)
  ◀──────────── CONTRL (≤3 min / ≤30 min) ─┘─ ok:  CONTRL UCI=1  → applikation → APERAK/ERR (≤30 min)
  APERAK/ERR ◀─────────────────────────────┘
  CONTRL på APERAK/ERR ─────────────────▶
  (ingen kvittens på CONTRL)
```

* CONTRL kvitterar syntax; APERAK kvitterar applikationsbehandling; affärssvar (Z02, Z04, Z14 …) är egna meddelanden (T-26).
* APERAK och UTILTS-ERR får CONTRL som andra EDIFACT-typer (TK-04).
* Ett terminalt kvittensutfall får aldrig bytas mot sin motsats för samma sak (T-32).
* Mottaget APERAK visar att kommunikationen fungerat, men status för väntad CONTRL blir kvitterad först med faktiskt CONTRL (FW-09).
* Larm: negativt CONTRL; uteblivet CONTRL efter 30 minuter; CONTRL som inte kan korreleras; CONTRL med okänd åtgärdskod (T-34, T-40).

---

## 4. Uppbyggnad

### 4.1 Segmenttabell

| Ordning | Segment | Status (Ediel) | Max | Anm. |
|---|---|---|---|---|
| 0 | UNA | Basprofil | 1 | `UNA:+.? '` |
| 1 | UNB | M | 1 | Svarets kuvert |
| 2 | UNH | M | 1 | |
| 3 | UCI | M | 1 | Originalets utbyte |
| – | SG1 UCM | C | 999999 | **Används inte** i svensk basprofil |
| – | SG2 UCS, UCD | C | 999 / 99 | **Används inte** i svensk basprofil |
| 4 | UNT | M | 1 | `UNT+3+…` |
| 5 | UNZ | M | 1 | `UNZ+1+…` |

Källa: T §2.1.3 s. 15 (diagram, fetstil = används); VW-01. UCM/UCS/UCD och UCI 0085/0013/S011 får bara användas enligt ett uttryckligt bilateralt kompatibilitetsavtal (VW-02).

### 4.2 Element för element

| Fält (v52) | Segment / element | St | Format | Värde | Regel | v52-ID |
|---|---|---|---|---|---|---|
| Tjänstetecken | UNA | – | 9 tecken | `UNA:+.? '` | Alltid | CONTRL-UNA |
| Syntax-id | UNB/S001/0001 | M | a4 | `UNOC` (Gridex) | UNOB tillåtet för CONTRL men används inte av Gridex | CONTRL-UNB-S001-0001 |
| Syntaxversion | UNB/S001/0002 | M | n1 | `3` | `2` endast med UNOB | CONTRL-UNB-S001-0002 |
| Svarets avsändare | UNB/S002/0004 | M | an..35 | Originalets UNB/S003/0010 | Kopiera | CONTRL-UNB-S002-0004 |
| Kvalificerare | UNB/S002/0007 | R | an..4 | Originalets S003/0007 (`ZZ`) | Kopiera | CONTRL-UNB-S002-0007 |
| Svarets returadress | UNB/S002/0008 | O | an..14 | Utelämna, eller egen registrerad subadress (versaler, utan Å/Ä/Ö). Aldrig i CONTRL på UTILTS. | Gridex utelämnar | CONTRL-UNB-S002-0008 |
| Svarets mottagare | UNB/S003/0010 | M | an..35 | Originalets UNB/S002/0004 | Kopiera | CONTRL-UNB-S003-0010 |
| Kvalificerare | UNB/S003/0007 | R | an..4 | Originalets S002/0007 | Kopiera | CONTRL-UNB-S003-0007 |
| Svarets mottagarsubadress | UNB/S003/0014 | O | an..14 | Originalets UNB/S002/0008 när den finns, annars utelämna. Aldrig i CONTRL på UTILTS. | Original från `91100:ZZ:PRODAT` besvaras till `91100:ZZ:PRODAT` | CONTRL-UNB-S003-0014 |
| Datum | UNB/S004/0017 | M | n6 | `YYMMDD`, när CONTRL skapas, svensk lokal tid inkl. sommartid | | CONTRL-UNB-S004-0017 |
| Tid | UNB/S004/0019 | M | n4 | `HHmm`, alltid fyra siffror | | CONTRL-UNB-S004-0019 |
| Svarets kontrollreferens | UNB/0020 | M | an..14 | **Ny egen** referens, unik över tid för den svarande avsändaren. Aldrig originalets 0020. | | CONTRL-UNB-0020 |
| Lösenord | UNB/S005 | X | | utelämna | | CONTRL-UNB-S005-* |
| Application Reference | UNB/0026 | D | an..14 | Originalets 0026 oförändrad; utelämna om originalet saknar 0026 | | CONTRL-UNB-0026 |
| Prioritet | UNB/0029 | X | a1 | utelämna | | CONTRL-UNB-0029 |
| Begäran om CONTRL | UNB/0031 | X | n1 | **utelämna** | CONTRL kvitteras aldrig | CONTRL-UNB-0031 |
| Kommunikationsavtal | UNB/0032 | X | an..35 | utelämna | | CONTRL-UNB-0032 |
| Testindikator | UNB/0035 | D | n1 | Speglar originalets 0035: `1` när originalet har `1`, annars utelämna | Beslut 2026-12-05 (Svk32, stängd i omgång 4; se BESLUT.md). Ersatt driftval: spegla originalet (analogi) | CONTRL-UNB-0035, Svk32 |
| Meddelandereferens | UNH/0062 | M | an..14 | Egen, unik i svarsutbytet (Gridex: `1`) | Samma i UNT | CONTRL-UNH-0062 |
| Meddelandetyp | UNH/S009/0065 | M | an..6 | `CONTRL` | | CONTRL-UNH-S009-0065 |
| Version | UNH/S009/0052 | M | an..3 | `2` | | CONTRL-UNH-S009-0052 |
| Release | UNH/S009/0054 | M | an..3 | `2` | | CONTRL-UNH-S009-0054 |
| Organisation | UNH/S009/0051 | M | an..2 | `UN` | | CONTRL-UNH-S009-0051 |
| Profilkod | UNH/S009/0057 | R | an..6 | `EDIEL2` | | CONTRL-UNH-S009-0057 |
| – | UNH/0068, S010 | X | | utelämna | | CONTRL-UNH-0068, -S010-* |
| Originalets kontrollreferens | UCI/0020 | M | an..14 | Originalets UNB/0020 (avkodat värde). Längre än 14 tecken: de första 14 tecknen av det avkodade värdet, frigör reserverade tecken på nytt. Bevara hela referensen internt. | | CONTRL-UCI-0020, GW7-04, VW-03 |
| Originalets avsändare | UCI/S002/0004 | M | an..35 | Originalets UNB/S002/0004 | Originalets riktning, inte svarets | CONTRL-UCI-S002-0004 |
| Kvalificerare | UCI/S002/0007 | D | an..4 | Originalets S002/0007 när den finns | Lägg aldrig till `ZZ` som inte fanns | CONTRL-UCI-S002-0007, FW-02 |
| Returadress | UCI/S002/0008 | D | an..14 | Originalets S002/0008 när den finns | Bevara tom position före subadress om kvalificerare saknas | CONTRL-UCI-S002-0008, FW-02 |
| Originalets mottagare | UCI/S003/0010 | M | an..35 | Originalets UNB/S003/0010 | | CONTRL-UCI-S003-0010 |
| Kvalificerare | UCI/S003/0007 | D | an..4 | Originalets S003/0007 när den finns | | CONTRL-UCI-S003-0007 |
| Routningsadress | UCI/S003/0014 | D | an..14 | Originalets S003/0014 när den finns | | CONTRL-UCI-S003-0014 |
| Åtgärdskod | UCI/0083 | M | an..3 | `1` = utbytet och alla undernivåer godkända; `4` = utbytet och alla undernivåer avvisade | Andra koder bara efter bilateral överenskommelse | CONTRL-UCI-0083 |
| – | UCI/0085, 0013, S011 | X | | utelämna | | CONTRL-UCI-0085 … |
| Segmentantal | UNT/0074 | M | n..6 | `3` (UNH, UCI, UNT) | Inga inledande nollor | CONTRL-UNT-0074 |
| Meddelandereferens | UNT/0062 | M | an..14 | = UNH/0062 | | CONTRL-UNT-0062 |
| Meddelandeantal | UNZ/0036 | M | n..6 | `1` | | CONTRL-UNZ-0036 |
| Kontrollreferens | UNZ/0020 | M | an..14 | = svarets UNB/0020 | | CONTRL-UNZ-0020 |

Källa: T §§2.1.3, 4.2.1, 4.3.1 s. 15–17, 24–26.

### 4.3 Teckenregler som särskilt gäller CONTRL

* Svaret byggs i `UNOC:3`. Obligatoriska UCI-värden återges utan translitterering i svarets teckenuppsättning (GW7-07).
* Originalets referens jämförs på **avkodat** värde; i svaret frigörs `'`, `+`, `:` och `?` med `?` på nytt (GW7-04).
* Inga datumformat (203/102/719/805/806) förekommer i CONTRL; enda tidpunkt är UNB/S004 (`n6` + `n4`, lokal tid).

### 4.4 Transport

Eget SMTP-meddelande med CONTRL-utbytet som enda bilaga. Ämnesrad: `CONTRL` + mellanslag + CONTRL-utbytets **egen** UNB. Ingen S/MIME-kryptering, men tvingande TLS. Sänds från den adress originalet kom till (CONTRL-TRANSPORT, T-18, T-19; T §3.1 s. 20, A.1.1 s. 40).

---

## 5. Fälttabell per variant

R = alltid, D = villkor i kolumnen "Villkor", O = valfri, – = används inte. Gridex sänder CONTRL i alla fyra varianterna och tar emot dem på allt eget.

| Fält | På PRODAT | På PRODAT-APERAK | På UTILTS / UTILTS-ERR | På UTILTS-APERAK | Villkor (programmerbart) |
|---|---|---|---|---|---|
| UNB/S002/0004, 0007 | R | R | R | R | kopiera original S003/0010, S003/0007 |
| UNB/S002/0008 | O (Gridex: –) | O (Gridex: –) | – | – | `family in {UTILTS, UTILTS-APERAK}` → aldrig |
| UNB/S003/0010, 0007 | R | R | R | R | kopiera original S002/0004, S002/0007 |
| UNB/S003/0014 | D | D | – | – | `orig.S002.0008 != null && family not UTILTS*` |
| UNB/S004, 0020 | R | R | R | R | egna värden |
| UNB/0026 | D | D | D | D | `orig.0026 != null` → kopiera; annars utelämna |
| UNB/0031 | – | – | – | – | aldrig |
| UNB/0035 | D | D | D | D | `orig.0035 == 1` (Svk32, tillfälligt driftval) |
| UNH | R | R | R | R | `CONTRL:2:2:UN:EDIEL2` |
| UCI/0020 | R | R | R | R | `left(decode(orig.0020), 14)` |
| UCI/S002/0004, S003/0010 | R | R | R | R | kopiera |
| UCI/S002/0007, S003/0007 | D | D | D | D | finns i original |
| UCI/S002/0008 | D | D | – | – | finns i original |
| UCI/S003/0014 | D | D | – | – | finns i original |
| UCI/0083 | R | R | R | R | `syntaxfel_antal == 0 ? 1 : 4` |
| UNT, UNZ | R | R | R | R | `3` respektive `1` |

Positivt och negativt CONTRL har identisk struktur; enda skillnaden är UCI/0083.

---

## 6. Kontroller och svar

### 6.1 Kontroller som ger negativt CONTRL (Gridex som mottagare av originalet)

Utförs mot aktuell UNSM-katalog (PRODAT D.97A, APERAK D.96A/D.04A, UTILTS D.02B). Varje träff ger `UCI/0083=4` för hela utbytet; inget APERAK och ingen affärseffekt för något meddelande i utbytet (TK-02).

| Kontroll | Exempel på fel | v52-ID | Källa |
|---|---|---|---|
| Alla M-segment och M-element finns | UNH saknar S009/0057 i UNSM-mening, BGM saknas | T-27 | T §2.1.2 s. 13 |
| Elementformat stämmer | `UNB/S004/0019=930` | T-27 | T s. 13 |
| Repetitioner av segment och grupper inom UNSM-max | För många förekomster enligt UNSM PRODAT D.97A. En upprepning som UNSM tillåter men Ediel-anvisningen inte tillåter (t.ex. dubblerad CCI++Z13 eller RFF+LI, DTM i SG8 över 5) prövas i APERAK, inte här (Svk9, E25) | T-27; Svk9 | T s. 12–13 |
| Inte fler element/komponenter än tillåtet | Sex komponenter i S009 | T-27 | T s. 13 |
| UNT/0074 = antal segment UNH–UNT | `UNT+17` när det är 18 | ENV-UNT-0074 | T s. 13 |
| UNZ/0036 = antal meddelanden | `UNZ+2` med ett UNH | ENV-UNZ-0036 | T s. 13 |
| Separatorer enligt UNA | Annat elementtecken utan UNA. UNOC:3 utan UNA men med Ediels tryckbara tecken ger negativt CONTRL med 0083=4 (beslutat: ISO 9735 Amd.1 bilaga D not 1; T §2.1.2; VF-13). Öppen fråga (Svk33, till Svenska kraftnät; lucklistan L-Svk33) för UNA med avvikande men läsbara tecken och för saknad UNA med syntaxversionens standardavgränsare. Tills vidare: tecknen läses enligt UNA respektive standarden; negativt CONTRL bara när en syntaxregel träffar och giltig returväg finns (E43) | T-27; Svk33, E43 | T §2.1.2 s. 13, §4.1.1 s. 23 |
| UNB/0020 = UNZ/0020 | Olika | ENV-UNZ-0020 | T s. 13 |
| UNH/0062 = UNT/0062 | Olika | ENV-UNT-0062 | T s. 13 |
| UNB/0020 unikt från avsändaren (teknisk dubblettkontroll i minst 30 dagar, E47) | Samma utbyte sänt två gånger | T-05, WD-09, RU-01; E47, D12 | T s. 13 |
| Inledande nollor i variabelt numeriskt fält | `UNT+018` | ENV-LEX-NUMBER | T s. 13 |
| Avslutande blanksteg (även NBSP) | `NAD+UD+…+Anna ` | T-27, VW-06 | T §§2.1.1, 6 s. 12, 34 |
| Styrtecken (C0, DEL, C1, även CR/LF) i avkodad nyttolast | radbrytning mellan segment | T-08 | T §6 s. 34 |
| Teckenuppsättning/syntaxversion ogiltig | `UNOC:2` | ENV-UNB-S001-* | T §4.2.1 s. 24 |
| Segment/element som saknas i både UN/EDIFACT och Ediels anvisningar | Okänt segment `XYZ` | ENV-LEX-EXTRA | T §7.5 s. 37 |

**Ger inte** negativt CONTRL (T §7.5; T-09, VW-08): saknat Ediel-R-fält, fel kod, `X`-märkt eller ouppfyllt `D`-element som är giltigt i UNSM, UNH/0068 eller S010, saknad UNB/0031, felaktig ämnesrad, gemener i id-fält. Dessa hanteras i APERAK eller inte alls.

En placering som bryter UNSM-strukturen (obligatoriska segment, repetitioner, grupper) ger negativt CONTRL. Är filen syntaktiskt giltig men saknar ett fält som Ediel-anvisningen kräver i gruppen ges negativt APERAK med ERC 41, A904 = fältnumret och A905 `<Fältnamn> saknas`. Om ett visst segmentexempel bryter UNSM avgörs av UNSM-diagrammet för PRODAT D.97A (Enligt källa (Svk11); T §2.1.2 s. 12–13).

När subadress eller mottagare är fel: CONTRL avgörs bara av syntaxen och kontrollerar inte identiteter. Kan avsändare, mottagande teknisk identitet och returväg fastställas sänds CONTRL enligt syntaxutfallet; fel mottagare som nått applikationen ger negativt APERAK (Svk1). Kan de inte fastställas isoleras filen och larm går, utan CONTRL (D2, Svk14). Har positivt CONTRL redan sänts gäller det; problemet hanteras med APERAK eller manuellt (RW-08).

### 6.2 Gridex som mottagare av CONTRL (VW-04, KRAV-74263CA)

| Kontroll | Utfall vid fel | v52-ID |
|---|---|---|
| UNH/S009 = `CONTRL:2:2:UN:EDIEL2` | Okänd profil → utredning; inget svar | VW-04, VW-05 |
| Svarskuvertet: UNB/S002 = vårt originals S003, UNB/S003 = vårt originals S002 (med subadress) | Avvikande väg → utredning | KRAV-74263CA |
| UCI/0020 + S002 + S003 matchar ett eget sänt utbyte (originalets riktning) inom verifierat bolag, miljö, roll och motpart | Ingen träff → okorrelerad kvittens, utredning. Två kandidater (trunkerad referens) → båda öppna. | VW-04, GW7-04 |
| UNB/0026 = originalets BPI | Avvikelse loggas; korrelera ändå på UCI | KRAV-74263CA |
| UCI/0083 | `1` → syntax godkänd; `4` → syntax avvisad + larm; annat värde → utredning | VW-04, CONTRL-UCI-0083 |
| Motstridande senare CONTRL för samma original | Första utfallet bevaras; utredning (SF-04) | T-35 |

Gridex sänder **ingen** EDIFACT-kvittens på ett mottaget CONTRL, inte ens när CONTRL:et självt är felaktigt (T-28, VW-04). Det finns ingen felkod för CONTRL; utfallen ovan är interna statusar och larm.

### 6.3 Nivå

CONTRL gäller alltid **hela utbytet** (UCI-nivå). Det finns ingen anläggnings- eller transaktionsnivå i svensk basprofil (VW-01).

---

## 7. Kompletta syntetiska exempel

Id: 11111 = Gridex DDQ-bolag, 33333 = Gridex DGI-bolag, 22222 = nätföretag. Segment på egen rad här; i filen utan radbrytningar.

### C1 – Gridex (DDQ) sänder positivt CONTRL på mottagen Z04L, nätet använder returadress

Mottaget originalkuvert: `UNB+UNOC:3+22222:ZZ:PRODAT+11111:ZZ+270216:0805+NAT00000802++23-DDQ-PRODAT++1'`

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ:PRODAT+270216:0806+GXC00000000101++23-DDQ-PRODAT'
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+NAT00000802+22222:ZZ:PRODAT+11111:ZZ+1'
UNT+3+1'
UNZ+1+GXC00000000101'
```

Ämnesrad: `CONTRL UNB+UNOC:3+11111:ZZ+22222:ZZ:PRODAT+270216:0806+GXC00000000101++23-DDQ-PRODAT'`

### C2 – Gridex (DGI) sänder positivt CONTRL på mottagen UTILTS E66 (ingen subadress)

Mottaget: `UNB+UNOC:3+22222:ZZ+33333:ZZ+270216:0912+NAU0000004711++23-DGI-E66-T++1'`

```edifact
UNA:+.? '
UNB+UNOC:3+33333:ZZ+22222:ZZ+270216:0913+GXC00000000102++23-DGI-E66-T'
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+NAU0000004711+22222:ZZ+33333:ZZ+1'
UNT+3+1'
UNZ+1+GXC00000000102'
```

### C3 – Gridex (DDQ) sänder negativt CONTRL (felaktig segmenträknare)

Mottaget utbyte: exempel K5 i 00_kuvert_och_transport.md (`UNT+013`), kuvert `UNB+UNOC:3+22222:ZZ+11111:ZZ+270215:1102+NAT00000771++23-DDQ-PRODAT++1'`.

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+270215:1103+GXC00000000103++23-DDQ-PRODAT'
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+NAT00000771+22222:ZZ+11111:ZZ+4'
UNT+3+1'
UNZ+1+GXC00000000103'
```

Gridex skapar inget APERAK och ingen affärseffekt för Z04. Nätföretaget ska larmas automatiskt, rätta och sända om med ny UNB/0020.

### C4 – Gridex (DDQ) sänder positivt CONTRL på mottagen PRODAT-APERAK

Mottaget: `UNB+UNOC:3+22222:ZZ+11111:ZZ+270215:0940+NAP0000099++23-DDQ-PRODAT++1'`

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+270215:0941+GXC00000000104++23-DDQ-PRODAT'
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+NAP0000099+22222:ZZ+11111:ZZ+1'
UNT+3+1'
UNZ+1+GXC00000000104'
```

### C5 – Gridex tar emot CONTRL på egen Z03L (exempel K1 i 00)

```edifact
UNA:+.? '
UNB+UNOC:3+22222:ZZ+11111:ZZ+270215:0931+N0000123456++23-DDQ-PRODAT'
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+GX0000000001+11111:ZZ+22222:ZZ+1'
UNT+3+1'
UNZ+1+N0000123456'
```

Korrelation: UCI/0020 `GX0000000001` + `11111:ZZ` + `22222:ZZ` + BPI `23-DDQ-PRODAT` → eget utbyte K1. Status: syntax godkänd. Gridex sänder inget svar.

### C6 – reserverat tecken i originalets referens

Mottaget original med UNB/0020 skrivet `NAT?+00007` (avkodat `NAT+00007`, 9 tecken):

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+270215:1205+GXC00000000106++23-DDQ-PRODAT'
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+NAT?+00007+22222:ZZ+11111:ZZ+1'
UNT+3+1'
UNZ+1+GXC00000000106'
```

### C7 – original med för lång referens (avvisas, UCI trunkeras)

Mottaget original med UNB/0020 `NATLANGREF000001` (16 tecken, bryter an..14):

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+270215:1210+GXC00000000107++23-DDQ-PRODAT'
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+NATLANGREF0000+22222:ZZ+11111:ZZ+4'
UNT+3+1'
UNZ+1+GXC00000000107'
```

UCI bär de första 14 tecknen; hela referensen sparas internt (GW7-04).

### C8 – negativt mottagningsfall: CONTRL med internationell kod

Gridex tar emot `UCI+GX0000000001+11111:ZZ+22222:ZZ+7'`. Koden 7 finns inte i svensk basprofil. Gridex sätter status "okänd syntaxkvittens", larmar och utreder med motparten. Inget svar sänds (VW-04).

---

## 8. Öppna frågor och beslut

Status följer [BESLUT.md](BESLUT.md).

| # | Fråga | Regel / tills vidare | ID |
|---|---|---|---|
| 1 | Ska CONTRL på testmeddelande (`0035=1`) bära flaggan? | Beslut 2026-12-05 (Svk32, stängd i omgång 4; se BESLUT.md). Ersatt driftval: CONTRL speglar originalets 0035; portalens AGT-filer saknar flagga | Svk32 |
| 2 | Startpunkt för avsändarens tre vardagar vid saknad kvittens | Öppen fråga (Ei3, till Ei; lucklistan L-Ei3). Tills vidare: från att kvittensen uteblev, Gridex sändtid + 30 minuter; gäller även egna Z13/Z18 som intern bevakning | Ei3, D14, E39 |
| 3 | CONTRL vid obunden överföring | Beslut 2026-12-05 (D2): CONTRL sänds på alla Ediel-meddelanden utom CONTRL, men bara när transportavsändare, mottagande teknisk identitet och returväg kan fastställas; annars isolering och larm | D2 |
| 4 | Inkommande UTILTS-kuvert med flera meddelanden eller olika `NAD+MR` | CONTRL: 0083=1 när UNZ-räknaren stämmer och 0083=4 när den inte stämmer (beslutat, T §2.1.2 s. 13). Öppen fråga (Svk22, till Svenska kraftnät: applikationsutfallet; lucklistan L-Svk22). Tills vidare: ingen import, larm och handläggning; ett ERR refererar högst ett original (U §3.4 s. 29) | Svk22 |
| 5 | Svarets egen subadress (UNB/S002/0008) | Utelämnas av Gridex | CONTRL-UNB-S002-0008 |
| 6 | Hur länge dubbletter av UNB/0020 känns igen | Beslut 2026-12-05 (E47): minst 30 dagar; affärsdeduplicering separat | E47 |
| 7 | BGM-id vid omsändning efter negativt CONTRL | Beslut 2026-12-05 (E11): ny UNB-referens; BGM följer flödets profil (inget generellt krav på samma BGM-id) | E11, D12 |
| 8 | Segment i fel grupp | Enligt källa (Svk11): brott mot UNSM ger negativt CONTRL; saknat anvisningsfält ger APERAK ERC 41 | Svk11 |
| 9 | UNA saknas eller avviker | Saknad UNA med Ediels tecken: 0083=4 (beslutat). Öppen fråga (Svk33, till Svenska kraftnät; lucklistan L-Svk33) för avvikande men läsbar UNA och för saknad UNA med standardavgränsare. Tills vidare: se §6.1 | Svk33, E43 |
