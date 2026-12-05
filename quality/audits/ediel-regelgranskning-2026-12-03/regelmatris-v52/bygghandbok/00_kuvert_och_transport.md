Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar EDIFACT-kuvert, CONTRL, Flöden och byggregler (T-01–T-40, TK-01–TK-09, WD-01–WD-21, VW-01–VW-17, FW-01–FW-10, RW-01–RW-09, GW7-01–GW7-07, KRAV-8491D54–KRAV-B5831C1, CT-01, CT-06, SYS-41, VC-06), Kanaler och ECP, Certifikat och kryptering, Versionsval, Meddelanden och undertyper, PRODAT 27A APERAK, Kvittens och fel.

# 00 Kuvert och transport

Den här filen beskriver allt som ligger runt själva affärsmeddelandet: SMTP, TLS, MIME, S/MIME, certifikat och EDIFACT-kuvertet `UNA … UNZ`. Den gäller alla EDIFACT-meddelanden som Gridex OPS sänder eller tar emot som elhandelsföretag (DDQ) eller energitjänsteföretag (DGI): PRODAT, PRODAT-APERAK, UTILTS, UTILTS-ERR, UTILTS-APERAK och CONTRL. Meddelandefilerna (PRODAT-, UTILTS- och APERAK-filerna) hänvisar hit för kuvertet och beskriver bara det som ligger mellan `UNH` och `UNT`.

Förkortningar för källor: **T** = Ediel-anvisning generella tekniska regler 24.A rev 7 (2026-12-03), **P** = PRODAT/APERAK 26.A rev 4, **P27** = PRODAT/APERAK 27.A rev 1, **U** = UTILTS/APERAK 25.A rev 5, **A** = APERAK 05.B rev 5, **AI** = AI-listan 14.A rev 3, **E** = EIFS 2025:1, **H** = Elmarknadshandboken 26B, **CP** = certifikatpolicy CP-SVK-1 v5, **AT/UT** = aktörstest PRODAT 5.0.2 / UTILTS 5.0.0, **GT** = systemtesthandledning 6.0.6. Sidnummer avser respektive PDF.

---

## 1. Lagren i en överföring

En sändning byggs inifrån och ut, en mottagning packas upp utifrån och in. Varje lager har egna kontroller och egna felutfall; ett fel i ett yttre lager får aldrig bli en affärseffekt (T-26, TK-01).

| Lager | Sändning | Mottagning | Fel ger | v52-ID | Källa |
|---|---|---|---|---|---|
| 1 SMTP-förbindelse | Tvingande TLS 1.2+ mot registrerad mottagaradress | Kräv TLS; registrera SPF-utfall | Ingen sändning (ingen klartextfallback) / transportlarm | T-20, VW-09, VW-10 | T §3.1 s. 20–21, A.2.2 s. 42 |
| 2 E-postmeddelande | Ett utbyte per e-post, ämnesrad = meddelandenamn + mellanslag + UNB | Läs ämnet som spårningshjälp, inte som data | Rättas före sändning; ämnesfel ger ingen avvisning | T-18, FW-01, T7-EDI-SUBJECT | T §3.1 s. 20, A.1.1 s. 40 |
| 3 S/MIME (bara PRODAT) | `application/pkcs7-mime; smime-type=enveloped-data`, 3DES, RSA, till alla giltiga mottagarcertifikat | Dekryptera med någon av egna nycklar | Avkodningsfel → karantän och larm, inget CONTRL | T-21, T-22, WD-08, GW7-06 | T A.3.7 s. 49–51 |
| 4 Inre MIME | `application/EDIFACT`, base64, ingen multipart | Avkoda base64, med eller utan `MIME-Version` | Ingen säker Ediel-destination → karantän | T-19, T7-EDI-MIME | T A.1.1 s. 40 |
| 5 EDIFACT-utbyte | `UNA…UNZ`, ISO 8859-1, inga radbrytningar | Syntaxkontroll (UNSM-nivå) | Negativt CONTRL (`UCI/0083=4`) | T-27, TK-02 | T §2.1.2 s. 12–13 |
| 6 Meddelande `UNH…UNT` | Profil enligt UNH/S009 | Anvisningskontroll i applikationen | Negativ APERAK eller UTILTS-ERR | T-30, T-31 | P §3, U §§4–5 |

Bevara alltid rå mottagen e-post, originalbytes för utbytet och hash i bolags- och miljöbundet arkiv. Gör aldrig UTF-8-omkodning eller trimning av den bevarade filen (T-10, GW7-07).

---

## 2. Teckenregler för hela utbytet

| Regel | Krav | Följd vid brott | v52-ID | Källa |
|---|---|---|---|---|
| Teckenuppsättning | `UNOC:3` = ISO 8859-1 för PRODAT, UTILTS och deras APERAK. CONTRL får vara `UNOB:2` eller `UNOC:3`. Gridex sänder alltid `UNOC:3`. | Fel par → negativt CONTRL | ENV-UNB-S001-0001, T-02 | T §§4.2.1, 6.1 s. 24, 34 |
| Byteföljd | Ingen BOM, inga inledande styrtecken, inga CR/LF mellan segment, ingen Unicode-fil | Styrtecken (även radbrytning) → negativt CONTRL | T-08, T7-EDI-FIL | T §6 s. 34, A.1.1 s. 40 |
| Styrtecken | C0 (0x00–0x1F), DEL (0x7F) och C1 (0x80–0x9F) är förbjudna. 0x80 är styrtecken, inte euro. SP, NBSP (0xA0) och SHY (0xAD) räknas som synliga tecken. | Negativt CONTRL | T-08, FW-08, ENV-LEX-TEXT | T §6 s. 34 |
| Avslutande blanktecken | Inga avslutande blanksteg i dataelement. Behandla avslutande NBSP som blanksteg. | Negativt CONTRL | T-27, VW-06 | T §2.1.1 s. 12, §6 s. 34 |
| Frigöringstecken `?` | `?'`, `?+`, `?:` och `??` är datatecken. `?` räknas inte i längden. | Fel frigöring → syntaxfel | ENV-UNA-4, T-03, VW-07 | T §4.1.1 s. 23 |
| Decimaltecken | Punkt. Siffra på båda sidor: `0.5`, aldrig `.5`, `2.` eller tusentalsavgränsare. Decimaltecken och minus räknas inte i sifferlängden. | Syntaxfel eller anvisningsfel beroende på fälttyp | FW-06, FW-07 | T §4.1 s. 23 |
| Inledande nollor | Behålls i alfanumeriska fält (`0062`, id) och i fasta numeriska bredder (`UNB/S004` `000103:0005`). Förbjudna i variabla numeriska fält: `UNT+003` avvisas. | Negativt CONTRL | ENV-LEX-NUMBER, VW-06 | T §2.1.2 s. 13 |
| Identifierare och koder | Versaler utan blanksteg. Å, Ä, Ö förbjudna i dokument-id, transaktions-id, anläggnings-id, serie-id, bud-id, nätområde, mätarnummer och subadress. | Egen sändning: rätta före sändning. Mottagning: gemener ger ingen avvisning; Å/Ä/Ö i id-fält ger ingen avvisning enbart för detta, handläggning (öppen fråga). | ENV-LEX-ID | T §6 s. 34 |
| Extra information | `X`-, `–`- och ouppfyllda `D`-fält som är giltiga i UNSM får inte ge negativt CONTRL eller negativt APERAK. Segment eller element som saknas i både UN/EDIFACT och Ediels anvisningar avvisas. | Se regeln | ENV-LEX-EXTRA, T-09, VW-08 | T §7.5 s. 37 |
| Tom position | Bevara separatorer fram till sista använda komponent/element; utelämna avslutande separatorer. | Syntaxfel | T-03, VW-07 | T §4.1 s. 23 |

### 2.1 Teckenkonvertering före sändning (UNOC)

Gridex konverterar i textfält (namn, adresser, fritext, ort) **före** serialisering; originalvärdet sparas (T §6.1.1, beslut D8 i OPPNA_FRAGOR).

| Från | Till | Kommentar |
|---|---|---|
| Alla tecken i ISO 8859-1 (é, è, ë, ú, æ, å, ä, ö …) | oförändrade | Tillåtna |
| Ą Ă Ǎ / ą ă ǎ | A / a | |
| Č Ĉ Ć Ċ / č ĉ ć ċ | C / c | |
| Ď Ḑ / ď đ ḑ | D / d | |
| Ę Ě Ė / ę ě ė | E / e | ễ → e eller ê; ế → e, é eller ê |
| Ğ Ĝ Ġ Ģ / ğ ĝ ġ ģ | G / g | |
| Ħ Ĥ / ħ | H / h | |
| İ Ĩ Į Ĭ / ı ĩ į ĭ | I / i | |
| ĵ / ķ | j / k | |
| Ĺ Ł Ļ Ľ / ĺ ł ļ ľ | L / l | |
| Ń Ň Ņ / ń ň ņ | N / n | |
| Ő / ő | Ö / ö | Notera Ö, inte O |
| Ŕ Ř Ŗ / ŕ ř ŗ | R / r | |
| Š Ŝ Ś Ş Ș / š ŝ ś ş ș | S / s | |
| Ť Ţ Ț Ŧ / ť ţ ț ŧ | T / t | |
| Ů Ŭ Ũ Ǔ Ų / ů ŭ ũ ǔ ų | U / u | |
| Ű Ǖ / ű ǖ | Ü / ü | Notera Ü, inte U |
| Ÿ | Y | eller Ý |
| Ž Ż Ź / ž ż ź | Z / z | |
| Ĳ ĳ Œ œ | IJ ij OE oe | Blir två tecken – kontrollera fältets maxlängd efter konvertering |

Folkbokförd person i Sverige: använd folkbokföringens namnform. Källa: T §6.1.1 s. 34–35.

### 2.2 UNOB:2 (äldre, bara vid mottagning)

Gridex sänder aldrig `UNOB:2` men måste kunna läsa det i CONTRL från motparter (T §§4.2.1, 6.2; WD-21, T7-LEGACY-TECKEN). ISO 646-representation: `Å=]`, `å=}`, `Ä=[`, `ä={`, `Ö=\`, `ö=|`, `Ü=^`, `ü=~`, `É=@`, `é=` (grav accent). De fyra sista konverteras bara i kontaktperson, fritext och ort; `@` i e-postadress konverteras aldrig. `_` får förekomma. Källa: T §6.2 s. 36.

---

## 3. UNA – tjänstesträng

Sänd alltid exakt `UNA:+.? '` (nio tecken) som första bytes i filen. Läs tjänstetecknen ur mottagen UNA och respektera dem vid tolkning.

| Pos | Element | Status | Format | Värde | v52-ID |
|---|---|---|---|---|---|
| 1 | Komponentavskiljare | M | an1 | `:` | ENV-UNA-1 |
| 2 | Elementavskiljare | M | an1 | `+` | ENV-UNA-2 |
| 3 | Decimaltecken | M | an1 | `.` | ENV-UNA-3 |
| 4 | Frigöringstecken | M | an1 | `?` | ENV-UNA-4 |
| 5 | Reserverad | M | an1 | blanksteg | ENV-UNA-5 |
| 6 | Segmentavslut | M | an1 | `'` | ENV-UNA-6 |

Källa: T §4.1.1 s. 23. Mottaget utbyte utan UNA eller med andra tjänstetecken: källan anger inte utfallet (öppen fråga oppna2_R2, UNA). Gridex: tolka med standardtecknen om UNA saknas och utfallet blir syntaxkontrollens; avvikande UNA tolkas enligt UNA.

---

## 4. UNB – utbyteshuvud, element för element

Position räknas efter segmentnamnet; 2.3 betyder dataelement 2, komponent 3. Status enligt T: M obligatorisk, R krävs i svensk profil, D villkorad, O valfri, X används inte.

| Pos | Element | St | Format | Värde vid sändning | Mottagarens kontroll | Fel ger | v52-ID | Källa |
|---|---|---|---|---|---|---|---|---|
| 1.1 | S001/0001 Syntax-id | M | a4 | `UNOC` | Par 0001/0002 giltigt och tillåtet för familjen | Negativt CONTRL | ENV-UNB-S001-0001 | T §4.2.1 s. 24 |
| 1.2 | S001/0002 Syntaxversion | M | n1 | `3` | `3` med UNOC, `2` med UNOB | Negativt CONTRL | ENV-UNB-S001-0002 | T s. 24 |
| 2.1 | S002/0004 Avsändar-id | M | an..35 | Eget femsiffrigt Ediel-id, eller ombudets Ediel-id när ombud används (juridiskt ombud anges bara i UNB för PRODAT/UTILTS) | Matcha registrerad avsändarväg och ombud | Ingen säker svarsväg → karantän; i övrigt applikationsfel | ENV-UNB-S002-0004, T-04, T-14 | T §§4.2.1, 5.2.1–5.2.2 s. 24, 26–27 |
| 2.2 | S002/0007 Kvalificerare | R | an..4 | `ZZ` för femsiffrigt Ediel-id (`14` GLN, `ZZZ` EIC bara där tillåtet) | Kvalificeraren stämmer med identifierartypen | Negativt CONTRL vid ogiltig kod | ENV-UNB-S002-0007 | T s. 24 |
| 2.3 | S002/0008 Returadress (subadress) | O | an..14 | PRODAT: egen registrerad subadress, VERSALER utan Å/Ä/Ö, eller utelämna. UTILTS och UTILTS-APERAK: utelämna. | Registrerat adressval | — | ENV-UNB-S002-0008, T-13 | T §5.2.3 s. 27 |
| 3.1 | S003/0010 Mottagar-id | M | an..35 | Mottagarens (eller dess ombuds) Ediel-id enligt Edielportalen | Är mottagaren vi eller ett bolag vi företräder? | Fel mottagare → negativt APERAK (PRODAT) om en applikation kan svara, annars negativt CONTRL | ENV-UNB-S003-0010, TK-05, RW-08 | T §5.2 s. 26; P §3.2 s. 90 |
| 3.2 | S003/0007 Kvalificerare | R | an..4 | `ZZ` | Som 2.2 | Negativt CONTRL | ENV-UNB-S003-0007 | T s. 24–25 |
| 3.3 | S003/0014 Mottagarens subadress | O | an..14 | PRODAT: mottagarens registrerade subadress om sådan finns i Edielportalen. UTILTS och UTILTS-APERAK: utelämna. | Subadress inom registrerad väg | Fel subadress → negativt APERAK om möjligt, annars negativt CONTRL | ENV-UNB-S003-0014, RW-08 | T s. 25; P §3.2 s. 89–90 |
| 4.1 | S004/0017 Datum | M | n6 | `YYMMDD` när kuvertet skapades, **lokal svensk tid inklusive sommartid** | Giltigt datum | Negativt CONTRL | ENV-UNB-S004-0017 | T §§4.2.1, 5.2.5 s. 25, 29 |
| 4.2 | S004/0019 Tid | M | n4 | `HHmm`, alltid fyra siffror (`0905`) | Giltigt klockslag | Negativt CONTRL | ENV-UNB-S004-0019 | T s. 25 |
| 5 | 0020 Kontrollreferens | M | an..14 | Egen unik referens, högst 14 tecken, unik över tid för avsändaren, **ny vid varje nytt utbyte**, även omsändning av rättat meddelande | Lika med UNZ/0020; ingen dubblett från samma avsändare bland aktiva poster i EDI-loggen | Negativt CONTRL | ENV-UNB-0020, T-05, WD-09 | T §§2.1.2, 4.2.1 s. 13, 25 |
| 6.1 | S005/0022 Lösenord | X | an..14 | Utelämna | Giltig extra information godtas (T §7.5) | — | ENV-UNB-S005-0022 | T s. 25 |
| 6.2 | S005/0025 Kvalificerare | X | an2 | Utelämna | — | — | ENV-UNB-S005-0025 | T s. 25 |
| 7 | 0026 Application Reference | D | an..14 | Se avsnitt 5. Krävs för PRODAT, UTILTS, ERR och deras CONTRL/APERAK. | Rätt BPI för profil och roll | PRODAT: negativ APERAK med förväntad BPI i svarets UNB (P bilaga 4 s. 122). UTILTS: negativ APERAK fält 311 (U bilaga 1 s. 121). | ENV-UNB-0026, T-11, T-12 | T §5.2.3 s. 27–29 |
| 8 | 0029 Prioritet | X | a1 | Utelämna (bevara positionen om senare element används) | — | — | ENV-UNB-0029 | T s. 25 |
| 9 | 0031 Begäran om CONTRL | D | n1 | `1` i PRODAT, UTILTS (även ERR) och deras APERAK. Utelämna i CONTRL. | CONTRL sänds **även när 0031 saknas** | — | ENV-UNB-0031, T-07 | T §§2.1, 4.2.1 s. 12, 25 |
| 10 | 0032 Kommunikationsavtal | X | an..35 | Utelämna (bevara position) | — | — | ENV-UNB-0032 | T s. 25 |
| 11 | 0035 Testindikator | D | n1 | `1` endast när utbytet är ett testmeddelande. Utelämna i ordinarie trafik. Se avsnitt 7. | Trafikklass avgörs av verifierad väg, inte av flaggan ensam | — | ENV-UNB-0035, T-07, RW-02 | T §4.2.1 s. 25 |

Tomma positioner: `UNB+UNOC:3+11111:ZZ+22222:ZZ+270215:0930+GX0000000001++23-DDQ-PRODAT++1'` – två `+` före 0026 (tom 6), två `+` före 0031 (tom 8). När 0035 används: `…++23-DDQ-PRODAT++1++1'` (tom 10 mellan 0031 och 0035).

---

## 5. Application Reference (UNB/0026) för varje meddelande och roll

### 5.1 Uppbyggnad

* **PRODAT** – tre delar med bindestreck: marknad (`23` el, `27` gas) – underordnad roll (`DDQ` el-/gasleverantör, `DGI` energitjänsteföretag) – `PRODAT`. Giltiga värden: `23-DDQ-PRODAT`, `23-DGI-PRODAT`, `27-DDQ-PRODAT` (gas). T §5.2.3 s. 28; P bilaga 4 s. 122 (fält 311).
* **UTILTS** – fyra delar: marknad (samma som MKS/7293, fält 501) – underordnad roll (samma kod som NAD/3035, fält 509) – meddelandetyp (samma som BGM/1001, fält 202) – informationstyp `T` (timme/kvart) eller `S` (månad/år), alternativt processtyp (`A05`, `A06`, `A08`, `A17`, `A40`, `A47`, `A51`, `A52`, `Z05`). T §5.2.3 s. 27–28.
* **UTILTS Request** (E72, E73, E74, S06): BPI avser den **begärda** typen och den underordnade roll som ska stå i det begärda meddelandet. Samma BPI används i svaret och i alla kvittenser (CONTRL, APERAK, UTILTS-ERR). T §5.2.4 s. 29; T-12.
* **CONTRL och APERAK** återger originalets 0026 oförändrat. Undantag: negativ PRODAT-APERAK på original med fel eller saknat fält 311 bär det värde originalet **borde ha haft**, när roll, mottagare och svarsväg är styrkta (T-11, P27-AP-UNB0026, P bilaga 4 s. 122).
* **UTILTS-ERR** bär originalets BPI; rollen i BPI är då rollen hos ERR-avsändarens motpart (T §5.5.3 punkt 4a s. 33).
* Rollvärdet byts inte när nätföretaget svarar (T-11).
* Application Reference finns inte i Edielportalen; avsändaren skapar den (T s. 28).

### 5.2 Värden som DDQ och DGI möter

| Meddelande | Gridex roll | Riktning | UNB/0026 | Villkor | v52-ID | Källa |
|---|---|---|---|---|---|---|
| PRODAT Z01–Z10 (alla L/LK/C/A/B/D/E/F/G/M/H) | DDQ | DDQ ↔ nät | `23-DDQ-PRODAT` | Alltid i svensk el, även i 27.A | T-11, MSG-P-* | T s. 28; P bilaga 4 s. 122 |
| PRODAT Z13, Z14, Z15, Z18 (V, VH, N, C; S från 2027-04-01) | DGI | DGI ↔ nät | `23-DGI-PRODAT` | Även när elleverantör agerar energitjänsteföretag vid energidelning | ES-32, MSG-P27-Z13S | T s. 28; P27 bilaga 5 s. 139 |
| PRODAT-APERAK, CONTRL på PRODAT | som original | | samma som original | | T-11 | T s. 29 |
| UTILTS E66 kvart/timme till leverantör | DDQ | nät (MDR) → DDQ | `23-DDQ-E66-T` | | MSG-U-E66 | U §3.7.2 s. 53 |
| UTILTS E66 månad/år till leverantör | DDQ | nät → DDQ | `23-DDQ-E66-S` | | MSG-U-E66 | U s. 53 |
| UTILTS E66 till energitjänsteföretag | DGI | nät → DGI | `23-DGI-E66-T` / `23-DGI-E66-S` | Giltigt tillstånd (Z14) | MSG-U-E66, ES-33 | U §3.1.1 s. 16, s. 53 |
| UTILTS S02 förbrukningsprognos | DDQ | nät → DDQ | `23-DDQ-S02-S` | | MSG-U-S02 | U s. 50 (fält 311) |
| UTILTS S03 preliminära andelstal | DDQ | nät (DEA) → DDQ | `23-DDQ-S03-S` | | MSG-U-S03 | U s. 50 |
| UTILTS E31 aggregerat/slutliga andelstal | DDQ | nät (DEA) → DDQ | `23-DDQ-E31-S` eller `23-DDQ-E31-T` | Följ produkt och avräkningsgren | MSG-U-E31 | U s. 53 |
| UTILTS S05 avräkningsinformation | DDQ | BRP (DDK) → DDQ | `23-DDQ-S05-S` eller `23-DDQ-S05-<processtyp>` | | MSG-U-S05 | U s. 53 |
| UTILTS S07 tidsserie per objekt | DDQ | DDQ → motpart | `23-DDQ-S07-S` / `-T` | Bara efter bilateral överenskommelse | MSG-U-S07 | U s. 53 |
| UTILTS E73 begäran om E66 | DDQ eller DGI | DDQ/DGI → nät | BPI för **begärd** E66, t.ex. `23-DDQ-E66-T` | Bara efter bilateral överenskommelse | MSG-U-E73, T-12 | T §5.2.4 s. 29 |
| UTILTS E73 begäran om S02 | DDQ | DDQ → nät | `23-DDQ-S02-S` | Bilateral | MSG-U-E73 | T §5.2.4; U §3.3 |
| UTILTS-ERR | som original | mottagare → originalets avsändare | originalets BPI | | MSG-U-ERR | T s. 33 |
| UTILTS-APERAK, CONTRL på UTILTS | som original | | samma som original | | T-12 | T s. 29 |
| MSCONS, DELFOR och deras generiska APERAK | – | – | utelämnas | Bara kvarvarande avtalad trafik | ENV-UNB-0026 | T s. 25 |

`27-DDQ-PRODAT` (gas) och `25-DQI-PRODAT` används inte i Gridex svenska elflöden; mottaget PRODAT med sådan BPI i ett elärende är profilfel (oppna2_R2 gas, PROFIL-25-DQI-prov).

---

## 6. Subadress, adressering och ombud

### 6.1 Subadress

* Får användas för PRODAT (och för MSCONS, DELFOR, QUOTES och deras APERAK), aldrig för UTILTS och UTILTS-APERAK (T-13; T §5.2.3 s. 27).
* VERSALER, inga Å/Ä/Ö (T §§5.2.3, 6 s. 27, 34).
* Används bara om den är registrerad i Edielportalen för mottagaren respektive för oss själva.
* I CONTRL kopieras originalets avsändarsubadress (S002/0008) till svarets mottagarsubadress (S003/0014) och båda subadresserna till UCI (se 01_CONTRL.md).

### 6.2 SMTP-adress

* Varje aktör har **en** SMTP-adress för all PRODAT (alla Z-koder) och **en** för all UTILTS (alla typer, kvart och månad, enskilda och aggregerade). PRODAT och UTILTS får ha olika adresser; el och gas får ha olika adresser. Olika adresser per roll är inte tillåtna (T §5.4.1 s. 29–30; T-13, GW7-01).
* UNB-uppgifterna ska räcka för att hitta mottagarens SMTP-adress (T §5.4 s. 29).
* Rekommenderad form `<ediel-id>@<företag>.<se/com>` (T A.1.4 s. 41).
* Gridex beslut tills Q29 är besvarad: en SMTP-adress och ett certifikat per bolag och miljö (CERT-PER-BOLAG).

### 6.3 Ombud och transportör

* **Juridiskt ombud** (eget Ediel-id, EDI-avtal, godkänt av Svenska kraftnät) anges för PRODAT och UTILTS **bara i UNB** (0004/0010); den juridiska affärsparten står i `NAD` (PRODAT `NAD+FR/DO`, UTILTS `NAD+MS/MR`) (T §5.2.2 s. 27; T-14).
* För UTILTS har aktören högst ett externt ombud, gemensamt för all UTILTS (T-14, GW7-01).
* En leverantör som bara sköter SMTP är **transportör**, anges inte i meddelandet och ger ingen behörighet (T-14).
* Interna ombud (gamla Ediel-brevlådor) får inte användas för PRODAT eller UTILTS (T §5.2.1 s. 26).
* Registrerad SMTP-adress, certifikat eller transportör ger ingen ombudsbehörighet (REV4-FLOW-04 i T-14).
* Ett inkommande utbyte binds till exakt ett bolag, en miljö och en rollgrupp via registrerad väg, UNB-parter, BPI, NAD och giltig ombudsrelation. Tvetydighet → ingen affärseffekt, handläggning (T-16, GW7-02).

### 6.4 Var kvittenser sänds ifrån

* CONTRL, APERAK och UTILTS-ERR sänds **från den SMTP-adress originalet sändes till** och **från den aktör originalet adresserades till** (T §5.4.4 s. 30; T-15, WD-03).
* Svarets mottagaradress hittas med originalets avsändare (Ediel-id + ev. subadress) och BPI: PRODAT-svar till avsändarens PRODAT-adress, UTILTS-svar till dess UTILTS-adress (T §5.5.2 s. 32, tabellen).
* APERAK **med** BPI är svar på PRODAT eller UTILTS; APERAK **utan** BPI är svar på MSCONS eller DELFOR (T §5.5.2 s. 32).
* Vid adressbyte behåller ett original som togs emot på gamla adressen den adressen som sändarkälla för sina kvittenser (RW-03).
* Mottagningsordning för routing: 1a mottagare i UNB, 1b `NAD+MR` (UTILTS) om vi är ombud, 2 BPI, 3 UNH-typ, 4a BGM `ERR` i UTILTS, 4c roll DDQ/DGI i PRODAT-BPI, 5 DOC i UTILTS-APERAK (`ERR`, `E72–E74`, `S06`) (T §5.5.3 s. 32–33).

---

## 7. Testflagga och testmiljöer

| Miljö | Identitet och adress | UNB/0035 | Effekter | v52-ID | Källa |
|---|---|---|---|---|---|
| Lokala syntetiska prov | Påhittade id (11111, 22222 …), isolerad miljö | `1` | Inga marknadseffekter | T-39, RC-03 | design |
| TGT – systemtest (Edielportalen) | Systemleverantörens test-Ediel-id i serien **92xxx** (sök hos Svenska kraftnät före systemtest), testadresser. Portalen kan agera simulerad BRP med **91109** enligt testdata. | Portalen sänder ingen testflagga och kontrollerar den inte. Gridex sätter `1` om provbeskrivningen tillåter. | Separat provkontext | GW7-05, CT-01, RW-02, VC-06 | GT §§2.15–2.18 s. 20–21 |
| TGT med gemensam adress | Aktör som samtidigt är systemleverantör får använda samma yttre adress för test och produktion, om trafiken kan hållas isär | – | Styrkt åtskillnad krävs | GW7-05, T-39 | GT §2.18 |
| AGT – aktörstest | Bolagets **riktiga Ediel-id och produktionsadress**, motpart **91100**, SMTP `91100@ediel.se`, PRODAT-subadress `PRODAT`, ingen subadress för UTILTS | Portalens filer saknar flaggan; aktörens egen flagga spelar ingen roll | Isolera certifieringens data och effekter, trots produktionsmiljö | CT-06, SYS-41, RW-02 | AT/UT §§2.3–2.11 s. 6–9 |
| AGT PRODAT kryptering | Krypterad nyttolast normalt; kan ställas om till okrypterad vid hänglåset | – | TLS gäller ändå | RW-01 | AT §2.9 s. 8; GT §2.21 s. 22 |
| Bilateralt test | Enligt överenskommelse | Avtalad | Avtalad | RW-02 | T §4.2.1 s. 25 |
| Ordinarie trafik | Produktion | Utelämna | Full | ENV-UNB-0035 | T s. 25 |

Regler:

* Trafikklass (test/produktion) bestäms av **verifierad väg, aktiv provkörning och motpart**, aldrig av flaggan ensam. Konflikt mellan flagga och väg → driftstatus utan affärseffekt och utan omdirigering (RW-02).
* Provkvitton ska redovisa faktiskt flaggvärde, även när det saknas (RW-02).
* AGT-godkännande ska finnas inom **90 dagar** efter Edielportalens publicering av aktören eller rollen (REV4-FLOW-02 i T-39).
* NBS-TGT: slutgodkännandetest avslutas inom 24 timmar (VC-06).
* Öppen fråga: ska CONTRL på ett testmeddelande med `0035=1` ärva flaggan? Källan säger inget (CONTRL-UNB-0035, oppna_C). Gridex: sätt `0035=1` i CONTRL på ett utbyte som togs emot på verifierad testväg; i AGT utelämna.
* Test i produktion (beslut D6): systemtest med 92xxx, aktörstest med bolagets id mot 91100 på produktionsadressen. Byggaren kan i testmiljö sända avsiktligt felaktiga meddelanden; funktionen ska vara omöjlig i produktion (TEST-48 i OPPNA_FRAGOR F).

---

## 8. MIME och ämnesrad

### 8.1 Ämnesrad (Subject)

`<meddelandenamn><mellanslag><hela UNB-segmentet ur bifogad fil, inklusive avslutande apostrof>`

* Meddelandenamn = UNH/S009/0065 (`PRODAT`, `UTILTS`, `APERAK`, `CONTRL`).
* I en kvittens är det **svarets** UNB, inte originalets (T-18, FW-01).
* Bygg ämnet ur den slutligt serialiserade filen. Mottagaren använder ämnet för spårning; avvikelse mellan ämne och bilaga är transportdiagnos, inget avvisningsskäl (T7-EDI-SUBJECT).
* Källexempel: `PRODAT UNB+UNOC:3+11111:ZZ:PRODAT+22222:ZZ+111028:1601+2G5F++23-DDQ-PRODAT++1'` (T §3.1 s. 20).

### 8.2 MIME för EDIFACT

Oskyddat meddelande (CONTRL, APERAK, UTILTS):

```
MIME-Version: 1.0
Content-Type: application/EDIFACT
Content-Transfer-Encoding: base64
Content-Disposition: attachment; filename=CONTRL_GX0000000101.edi
```

* Endast `application/EDIFACT` och `base64`. Ingen `multipart` för affärsnyttolasten. Semikolon efter `application/EDIFACT` bara om en parameter följer (T A.1.1 s. 40; T-19).
* Exakt **ett** utbyte (en UNB–UNZ) som enda bilaga per e-post (T §3.1 s. 20).
* Filnamn frivilligt; om det anges bara US-ASCII `a–z A–Z - _ .` (punkt inte först), inga blanksteg, gärna unikt. v52 tillåter även siffror (eget beslut, T7-XML-FILNAMN).
* Mottagaren ska kunna avkoda både med och utan `MIME-Version` i den inre entiteten (T A.1.1 not 3).
* Base64-radbrytningar hör till transportkodningen, inte till EDIFACT (T-08).
* Sänd färdigt meddelande skyndsamt – annars kan struktur, fält 205, aktörer, adresser eller certifikat ha ändrats (T §3.1 s. 20).

### 8.3 MIME för S/MIME (PRODAT)

Inre entitet (krypteras, **utan** `MIME-Version`):

```
Content-Type: application/EDIFACT
Content-Transfer-Encoding: base64
Content-Disposition: attachment; filename=PRODAT_GX0000000001.edi
```

Yttre entitet (sänds):

```
MIME-Version: 1.0
Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name=smime.p7m
Content-Transfer-Encoding: base64
Content-Disposition: attachment; filename=smime.p7m
```

Källa: T A.3.7 s. 49–51; CERT-MIME-OUTER, CERT-MIME-INNER.

### 8.4 Transportrapport (DSN)

`multipart/report; report-type=delivery-status` tas emot och visas för drift. Läs per mottagare `Final-Recipient`, `Action`, `Status` och `Original-Envelope-Id`. `delayed` = fördröjning, `failed` = misslyckad leverans till den mottagaren. DSN uppdaterar aldrig syntax- eller affärsstatus; bara CONTRL och APERAK gör det (T A.4.10 s. 55–56; WD-04, RW-09).

---

## 9. TLS, SPF och storlek

| Krav | Regel | v52-ID | Källa |
|---|---|---|---|
| TLS | Tvingande TLS mellan alla SMTP-servrar i kedjan för automatiska Edielmeddelanden mellan svenska aktörer och mot eSett (sedan 2018-04-01). TLS 1.2 eller senare, om inte annat avtalats bilateralt. SSL 2.0 och 3.0 förbjudna. STARTTLS rekommenderas. Ingen klartextfallback. | T-20, VW-10, T7-SMTP-TLS-OMFÅNG | T §3.1 s. 20–21, A.2.2 s. 42 |
| TLS-certifikat | Giltigt, ospärrat certifikat från betrodd CA på e-postservern | VW-10 | T A.2.2.1 s. 42 |
| TLS mot utlandet | Rekommendation (Nordpool m.fl.) | T7-SMTP-TLS-OMFÅNG | T §3.1 s. 20 |
| AI-listor och annan e-post | TLS om möjligt (stark rekommendation) | T7-SMTP-TLS-OMFÅNG | T §3.1 s. 21, A.1 s. 39 |
| SPF | Krävs från 2024-10-01. Registrera SPF-utfall för MAIL FROM/HELO. SPF styrker domänen, inte Ediel-behörighet. | VW-09, T7-SMTP-SPF | T §3.1 s. 21 |
| Storlek | Rekommenderad max 10 MB per meddelande. Större efter bilateral överenskommelse. Delning görs i **avsändarens applikation** före meddelandebygge, aldrig i EDI-konverteraren. Ett för stort meddelande som inte kan behandlas avvisas om möjligt med negativ APERAK; ett som kan behandlas avvisas inte. | T-38, WD-05 | T §7.6 s. 37–38 |

---

## 10. S/MIME, certifikat, LDAP och spärrlistor

### 10.1 Vad som krypteras

* **Alla PRODAT** krypteras med S/MIME. Tillhörande kvittenser (APERAK, CONTRL) krypteras inte. Andra meddelanden (t.ex. UTILTS) bara efter bilateral överenskommelse. TLS gäller alltid (T §3.1 s. 20–21; T-21, T7-EDI-SMIME).
* Undantag: PRODAT får sändas okrypterat vid tillfälligt fel, t.ex. systemfel, alltid över TLS (T §3.1 s. 20). Har inget certifikat kunnat erhållas för mottagaren **skall** meddelandet enligt T A.3.2.1 s. 44 sändas i klartext och administratören larmas.
  *Not:* v52 T-21 och RW-04 väljer att hålla inne meddelandet och låta behörig operatör besluta. Det är strängare än T A.3.2.1. Handboken följer källan: sänd i klartext över tvingande TLS och larma; en bolagsinställning kan kräva operatörsbekräftelse före klartext (avvikelse H1-02).

### 10.2 Kryptering vid sändning (T A.3.2.1 s. 43–44, A.3.7 s. 49–51)

1. Har vi inget giltigt certifikat för mottagaren lokalt: sök i katalogen.
2. Verifiera certifikatets signatur, kedja, `notBefore/notAfter`, `keyUsage=keyEncipherment` och att e-postadressen (subjectAltName / katalogens `mail`) är mottagarens registrerade SMTP-adress.
3. Kontrollera spärr mot aktuell CRL för certifikatet och kedjan (V2- och V3-listorna).
4. MIME-paketera, kryptera med CMS EnvelopedData: innehållskryptering `des-ede3-cbc` OID `1.2.840.113549.3.7`, IV 8 oktetter; nyckeltransport `rsaEncryption` OID `1.2.840.113549.1.1.1`. Lägg en mottagarpost (`KeyTransRecipientInfo`, utfärdare + serienummer) för **varje** giltigt, ospärrat mottagarcertifikat.
5. Sänd över TLS.

EnvelopedData är ingen avsändarsignatur; avsändaren styrks separat (T-22, FW-05).

### 10.3 Dekryptering vid mottagning (T A.3.2.3 s. 45)

* Systemet ska hålla flera egna certifikat och flera CA-certifikat samtidigt.
* Pröva först nyckeln till det nyaste egna certifikatet, därefter äldre.
* Eget dekrypteringscertifikat behöver inte CRL-kontrolleras.
* Ingen användbar egen nyckel → avkodningsfel, karantän, larm; inget CONTRL kan byggas (WD-08, TK-01).

### 10.4 Katalog (LDAP)

* X.500-katalog, LDAPv2, publik, ingen autentisering: `sodir01.expisoft.se`, TCP/389.
* Sök på attributet `mail`; hämta `userCertificate`. Exempel: `ldap://sodir01.expisoft.se:389/c=se?userCertificate?sub?mail=test@test.se`.
* Objektklass `securedEdielProcess` (subklass till `applicationProcess`): `commonName` och `mail` obligatoriska, `userCertificate` 0..n. Hierarki `c=se` / `o=<aktörens namn>` / `ou` (valfri) / `cn=<process>`.
* Katalogen kan innehålla spärrade och utgångna certifikat – verifiera varje kandidat.
Källa: T A.3.3 s. 46–47; CERT-DIR-*.

Sökregler (T A.3.2.1–A.3.2.2 s. 44–45; T-23, VW-11):

| Läge | Sök i katalogen? |
|---|---|
| Inget giltigt certifikat lokalt | Ja, högst en gång per timme per mottagare |
| Alla giltiga certifikat inom marginaltiden (2 veckor) | Ja, högst en gång per timme |
| Minst ett giltigt certifikat utanför marginaltiden | Nej |
| Ett lokalt certifikat spärrat i giltig CRL | Ja (egen sökutlösare) |

### 10.5 Spärrlistor (CRL)

* CDP V2: `ldap://sodir01.expisoft.se:389/cn=EDIEL CA v2,o=Steria AB,c=SE?certificateRevocationList;binary?`
* CDP V3: `ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?`
* Kontrollera mot **alla** aktuella CRL:er (en per CA-certifikat).
* Generering: periodicitet 1 timme, marginaltid 23 timmar, giltighet 24 timmar (A.3.5). Publicering 1 gång per dygn (A.3.4). Processöversikt: 1 dygn, marginal 3 minuter (A.4.8). Styr på den signerade listans `thisUpdate/nextUpdate`, inte på dessa siffror (CERT-CRL-PUBLICERING).
* Hämta ny CRL när giltig saknas; valfritt inom marginaltiden; inte annars (A.3.2.2).
* Forcerad CRL kan publiceras mellan ordinarie körningar; en tidigare hämtad lista kan vara giltig men sakna den nya spärren (A.3.6; RW-07).
* **Kan ny CRL inte hämtas:** använd närmast föregående CRL även om den gått ut, och larma administratören (T A.3.2.1 s. 44). Detta är v52:s beslut (T-24, CERT-CRL-FEL, Q26) och avviker från CP §4.4.7 c.
  *Not:* v52 WD-07, VW-12 och RW-04 säger i stället att automatisk sändning ska blockeras när aktuell spärrkontroll saknas. Det motsäger T-24 i samma matris. Handboken följer källan och T-24 (avvikelse H1-01). Ett certifikat som **är spärrat** i en giltig lista används aldrig.

### 10.6 Livslängd och förnyelse

| Objekt | Giltighet | Marginal | Källa |
|---|---|---|---|
| Systemcertifikat utfärdat **före 2027-01-07** | 5 år (behåller sin signerade giltighet) | 2 veckor | T A.3.3 s. 45 not 4, A.4.8 s. 54 not 6 |
| Systemcertifikat utfärdat **från 2027-01-07** | **2 år** | 2 veckor | T A.3.3 s. 45–46; V15, CERT-NYUTFÄRDANDE |
| CA-certifikat | 11 år (A.3.3) / 10 år (A.4.8, CP §6.3.3) – styr på signerad `notAfter` | 3 månader | CERT-CA-GILTIGHET |
| CA V2 | upphör 2028-01-14 | – | T A.3.3 s. 45 |
| CA V3 | finns sedan hösten 2022 | – | T A.3.3 s. 45 |
| CRL | 1 dygn | 3 minuter (A.4.8) / 23 h (A.3.5) | CERT-CRL-PUBLICERING |

Regler (T-25, CERT-VID-FÖRNYELSE, CERT-NY-ADRESS, CERT-OVERLAP):

* Beställ nytt systemcertifikat **minst två veckor** innan det gamla går ut, via CA-tjänstens webbformulär; installera snarast.
* Certifikatet levereras som PKCS#12-fil skyddad av PIN; PIN levereras separat. Innehavarens privata nyckel arkiveras inte.
* Certifikatet är knutet till SMTP-adressen; ny adress för krypterad trafik kräver nytt certifikat för den adressen.
* Under överlapp krypterar avsändaren till båda; mottagaren dekrypterar med båda tills det äldre gått ut.
* Spärra snarast vid röjd eller misstänkt röjd nyckel, felaktiga uppgifter eller upphörd verksamhet (CP §4.4).
* Räkna aldrig ned ett äldre certifikats giltighet till två år lokalt.
* Den som använder kryptering ska ha en registrerad certifikatansvarig i Edielportalen (T §7.4 s. 37).

Certifikatprofil (funktionscertifikat, T A.3.4 s. 47–48): Version 2 (X.509 v3); Signature sha-1WithRSA (V2) / sha-256WithRSA (V3); Subject `c`, `o`, `ou` (om finns), `cn`; RSA 2048 bitar (V3-rot 4096); `keyUsage` kritisk = keyEncipherment, digitalSignature; `subjectAltName` = RFC 822-adress; `cRLDistributionPoints` = LDAP-URL. Kritiskt tillägg som inte kan avkodas → certifikatet underkänns.

---

## 11. UNH, UNT och UNZ (kuvertets andra delar)

### 11.1 UNH/S009 – profil per meddelande

| Meddelande | 0065 | 0052 | 0054 | 0051 | 0057 | Gäller | v52-ID |
|---|---|---|---|---|---|---|---|
| PRODAT el 26.A | PRODAT | D | 97A | UN | E2SE6A | 2026-04-01 – 2027-03-31 (+ mottagning t.o.m. 2027-04-14) | ENV-UNH-PRODAT, V02 |
| PRODAT el 27.A | PRODAT | D | 97A | UN | E2SE7A | Utgående från 2027-04-01 | V03, PV-001 |
| PRODAT-APERAK 26.A | APERAK | D | 96A | UN | E2SE6A | som ovan | ENV-UNH-PRODAT-APERAK |
| PRODAT-APERAK 27.A | APERAK | D | 96A | UN | E2SE7A | från 2027-04-01 | P27-AP-UNH0057 |
| PRODAT gas | PRODAT/APERAK | D | 97A/96A | UN | E2SE6B | gas – används inte av Gridex el | V06 |
| UTILTS (inkl. Request och ERR) | UTILTS | D | 02B | UN | E5SE5A | 25.A r5 från 2026-10-01 | ENV-UNH-UTILTS, V07 |
| UTILTS-APERAK | APERAK | D | 04A | UN | E5SE5A | 25.A r5 | ENV-UNH-UTILTS-APERAK |
| CONTRL | CONTRL | 2 | 2 | UN | EDIEL2 | alltid | ENV-UNH-CONTRL |

`E2SE8A` är inte giltig. `UNH/0068` och `S010` (0070, 0073) utelämnas vid svensk sändning; mottagna sådana element med giltig UNSM-syntax ger inget negativt CONTRL (ENV-UNH-0068, REV6-ENV-02). Källa: T §2.2 s. 19, P s. 43 och 99, U s. 71 och 112.

### 11.2 UNH/0062, UNT och UNZ

| Element | St | Format | Regel | Fel ger | v52-ID |
|---|---|---|---|---|---|
| UNH/0062 Meddelandereferens | M | an..14 | Unik inom utbytet; får återanvändas i annat utbyte. Inledande nollor bevaras. | Syntaxfel | ENV-UNH-0062 |
| UNT/0074 Segmentantal | M | n..6 | Antal segment från och med UNH till och med UNT. Inga inledande nollor. | Negativt CONTRL | ENV-UNT-0074 |
| UNT/0062 | M | an..14 | Lika med UNH/0062 | Negativt CONTRL | ENV-UNT-0062 |
| UNZ/0036 Meddelandeantal | M | n..6 | Antal UNH–UNT i utbytet | Negativt CONTRL | ENV-UNZ-0036 |
| UNZ/0020 | M | an..14 | Lika med UNB/0020 | Negativt CONTRL | ENV-UNZ-0020 |

Paketering:

* **UTILTS**: exakt ett UNH–UNT och en juridisk mottagare (`NAD+MR`) per UNB–UNZ (U §3.6.19 s. 48; TK-03). Mottaget utbyte med flera meddelanden eller flera `NAD+MR`: öppen fråga Q3 – tills vidare positivt CONTRL om syntaxen är riktig, ingen affärsbehandling, larm.
* **PRODAT**: olika funktioner (`BGM/1001`) får aldrig blandas i samma utbyte (P §2.1 s. 15; TK-03). Gridex sänder ett PRODAT-meddelande per utbyte.
* Ett syntaktiskt korrekt meddelande i ett utbyte som får negativt CONTRL får ingen affärseffekt (UCI 4 avvisar alla undernivåer) (TK-02).

---

## 12. Utväxlingslogg, klocka och versionsövergång

### 12.1 Utväxlingslogg (T §7.7 s. 38; T-37, FW-10, WD-09)

Logga per överföring: sänt/mottaget, tidpunkt, från/till (Ediel-id, ombud, SMTP-adress), interchange-id (UNB/0020), meddelandetyp, kvittensstatus (CONTRL, APERAK, ERR) och det interna system meddelandet gick till/från. Logga konvertering så att hela förloppet kan återskapas. **Spara minst 30 dagar** (får ligga på separat minne). Andra bevarandekrav (bokföring, EIFS 1 kap. 3 §, Q8) är egna regler. Dubblettkontrollen av UNB/0020 görs mot aktiva poster i loggen; hur länge dubbletter känns igen är eget designbeslut.

Gridex ska dessutom spara separata tider (FW-03, GT7-06): ankomst till postserver (tillhandatid), ankomst till EDI-konverteraren, applikationens skapandetid för svaret, svarets UNB/S004 och faktisk sändning.

### 12.2 Klocka (T §7.8 s. 38; T §5.2.5 s. 29; FT-14)

* Alla datorer som hanterar Edielmeddelanden synkroniseras mot atomur och avviker högst **±2 sekunder**. Larma vid större avvikelse (T-37, T-40).
* Tre klockor i samma utbyte: `UNB/S004` i avsändarens **lokala tid inkl. sommartid**; PRODAT `DTM+137` och affärsdatum i **normaltid UTC+01 året runt** (`DTM+ZZZ:1:805`); UTILTS med angiven offset `DTM+735:?+0100:406`. Kvittensfristen räknas från styrkt tillhandatid, aldrig från avsändarens DTM.
* Under hösttimmen som upprepas kan två utbyten få samma UNB-klockslag; korrelera på referens och faktisk ankomst.
* Midnatt som start eller enskild tidpunkt är `0000`; som slut `0000` i alla profiler utom EDIEL2 där `2400` är tillåtet (T §7.9 s. 38; T-06).

### 12.3 Versionsövergång (T §1.4 s. 4; V04, V05, PV-001–PV-003, FT-09)

* Sänd alltid med den utgåva som gäller vid **sändtidpunkten**. Omsändning av tidigare meddelande använder också sändtidens version, om inte bilateralt avtal säger annat.
* Ta i **två veckor** från ikraftträdandet även emot närmast föregående giltiga utgåva. PRODAT 2027: `E2SE6A` tas emot 2027-04-01 – 2027-04-14 (kalenderdagar), utgående är `E2SE7A` från 2027-04-01. Prova 31 mars, 1 april, 14 april och 15 april.
* UTILTS: `E5SE5A` används i r3, r4 och r5; välj utgåva efter giltighetsdatum. r5 gäller ny sändning från 2026-10-01; r3 togs emot t.o.m. 2026-10-14 (V08).
* Bevara originalets profil och valideringsresultat när en ny överföring kräver ny profil.
* Planerad systemändring som påverkar EDI-utbytet anmäls via Svenska kraftnäts informationstjänst minst två veckor före ändringen; ny formatversion kräver separat godkännande inom två veckor från införandet (REV4-FLOW-03 i T-01).
* Ny version av Gridex Ediel-del kräver nytt systemtest och nya aktörstester (OPPNA_FRAGOR F0).

### 12.4 Edielportalen och adressbyte

* Varje aktör har minst en inloggning, minst en synlig kontaktperson (namn eller funktion, telefon, e-post), en mottagare av "Nyhetsbrev för tekniska ändringar" och – vid kryptering – en certifikatansvarig (T §7.4 s. 37; WD-02).
* Byte av SMTP-adress: anmäl **minst 14 dagar** i förväg; bytet sker på en **vardag**; ta emot på både gammal och ny adress under den vardagen. Svenska kraftnät kontrollerar inte den nya adressen (T §3.1 s. 21; T-17, RW-03).
* EDI-avtal: EDI 2026 tas i bruk 2026-07-01 och gäller alla aktörer från 2027-01-01 (REV4-FLOW-01 i T-39).

---

## 13. Kompletta exempel

Exemplen är syntetiska. Ediel-id: 11111 = Gridex-bolag som elhandelsföretag (DDQ), 33333 = Gridex-bolag som energitjänsteföretag (DGI), 22222 = nätföretag, 44444 = balansansvarig. Varje segment står på egen rad här; i filen följer segmenten direkt på varandra utan radbrytning.

### Exempel K1 – PRODAT Z03L från DDQ (26.A, utan subadress)

E-post:

```
From: 11111@elhandel.example
To: 22222@nat.example
Subject: PRODAT UNB+UNOC:3+11111:ZZ+22222:ZZ+270215:0930+GX0000000001++23-DDQ-PRODAT++1'
MIME-Version: 1.0
Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name=smime.p7m
Content-Transfer-Encoding: base64
Content-Disposition: attachment; filename=smime.p7m
```

Utbyte efter dekryptering och base64-avkodning:

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+270215:0930+GX0000000001++23-DDQ-PRODAT++1'
UNH+1+PRODAT:D:97A:UN:E2SE6A'
BGM+Z03+GXP20270215001+9+AB'
DTM+137:202702150929:203'
DTM+ZZZ:1:805'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
LIN+1++735999000000000013:::9'
DTM+92:202703150000:203'
CCI++Z13'
CAV+Z22'
CCI++Z04'
CAV+Z03'
RFF+LI:GXL20270215001'
RFF+Z05:TES'
RFF+ANJ:AVT1001'
NAD+UD+5560000001:SE1:260++Exempelbolaget AB+Exempelgatan 1+Exempelstad++11122+SE'
NAD+Z02+44444:160:SVK'
UNT+18+1'
UNZ+1+GX0000000001'
```

Kontroller: 18 segment UNH–UNT, ett meddelande, `UNZ/0020 = UNB/0020`. `DTM+137` är normaltid (09.29 UTC+01), UNB-tiden lokal (09.30). Leveransstart 2027-03-15 ligger minst 14 dagar fram.

### Exempel K2 – samma utbyte med subadresser

Om både vi och nätet har registrerade PRODAT-subadresser (här `PRODAT` respektive `SCH`):

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ:PRODAT+22222:ZZ:SCH+270215:0930+GX0000000002++23-DDQ-PRODAT++1'
UNH+1+PRODAT:D:97A:UN:E2SE6A'
BGM+Z03+GXP20270215002+9+AB'
DTM+137:202702150929:203'
DTM+ZZZ:1:805'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
LIN+1++735999000000000020:::9'
DTM+92:202703150000:203'
CCI++Z13'
CAV+Z22'
CCI++Z04'
CAV+Z03'
RFF+LI:GXL20270215002'
RFF+Z05:TES'
RFF+ANJ:AVT1002'
NAD+UD+5560000001:SE1:260++Exempelbolaget AB+Exempelgatan 1+Exempelstad++11122+SE'
NAD+Z02+44444:160:SVK'
UNT+18+1'
UNZ+1+GX0000000002'
```

### Exempel K3 – PRODAT Z13V från DGI (26.A)

```edifact
UNA:+.? '
UNB+UNOC:3+33333:ZZ+22222:ZZ+270215:1015+GX0000000003++23-DGI-PRODAT++1'
UNH+7+PRODAT:D:97A:UN:E2SE6A'
BGM+Z13+GXZ1320270215001+9+AB'
DTM+137:202702151014:203'
DTM+ZZZ:1:805'
NAD+FR+33333:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
LIN+1'
DTM+90:202702160000:203'
CCI++Z04'
CAV+Z03'
CCI++Z22'
CAV+E19'
CCI++Z14'
CAV+::::8716867000030'
CCI++Z12'
CAV+:::D'
CCI++Z13'
CAV+S17'
CCI++Z24'
CAV+B72'
RFF+LI:GXL20270215003'
RFF+ANJ:ESCO-AVT-7'
NAD+UD+5560000001:SE1:260++Exempelbolaget AB+++++SE'
UNT+24+7'
UNZ+1+GX0000000003'
```

### Exempel K4 – frigöringstecken i kuvert och data

Ett UTILTS-huvud med offset `+0100` måste frigöras: `DTM+735:?+0100:406'`. En referens med reserverat tecken, avkodat värde `A+B'1`, skrivs `A?+B?'1` och har längden 5. Ett frigjort `?` i fritext: `Vad gäller??` avkodas till `Vad gäller?`.

### Exempel K5 – negativt utfall i kuvertet

Ett mottaget utbyte där räknaren är utfylld med nollor:

```edifact
UNA:+.? '
UNB+UNOC:3+22222:ZZ+11111:ZZ+270215:1102+NAT00000771++23-DDQ-PRODAT++1'
UNH+1+PRODAT:D:97A:UN:E2SE6A'
BGM+Z04+NAT2702150771+9+AB'
DTM+137:202702151101:203'
DTM+ZZZ:1:805'
NAD+FR+22222:160:SVK+++++++SE'
NAD+DO+11111:160:SVK+++++++SE'
LIN+1++735999000000000013:::9'
DTM+92:202703150000:203'
CCI++Z13'
CAV+Z22'
RFF+LI:GXL20270215001'
NAD+UD+5560000001:SE1:260++Exempelbolaget AB+Exempelgatan 1+Exempelstad++11122+SE'
UNT+013+1'
UNZ+1+NAT00000771'
```

`UNT+013` har otillåtna inledande nollor i ett variabelt numeriskt fält (ENV-LEX-NUMBER, VW-06); rätt värde är `13`. Gridex svarar med negativt CONTRL `UCI+NAT00000771+22222:ZZ+11111:ZZ+4'` (se 01_CONTRL.md exempel C3) och behandlar inte Z04. Affärsinnehållet i exemplet är avkortat; syntaxfelet stoppar behandlingen före anvisningskontrollen.

---

## 14. Öppna frågor och egna beslut

| # | Fråga | Tills vidare | Hänvisning |
|---|---|---|---|
| 1 | Utfall när UNA saknas eller har andra tjänstetecken | Tolka med standardtecken / enligt UNA; utfall enligt syntaxkontrollen | oppna2_R2 (UNA) |
| 2 | UNB-avsändare och -mottagare ombytta men NAD rätt | Ingen CONTRL-kontroll av mottagar-id i källan; hanteras som routingfel | oppna2_R2 (UNB 0004/0010), TK-05 |
| 3 | Inkommande UTILTS-kuvert med flera meddelanden eller flera `NAD+MR` | Positivt CONTRL, ingen affärsbehandling, larm | Q3 |
| 4 | CONTRL-svar på testmeddelande med `0035=1` | Ärv flaggan på verifierad testväg; utelämna i AGT | oppna_C, CONTRL-UNB-0035 |
| 5 | Id-fält med Å/Ä/Ö mottaget | Ingen avvisning, handläggning | oppna_A, ENV-LEX-ID |
| 6 | Spärrkontroll omöjlig (ny CRL kan inte hämtas) | Föregående CRL + larm (T), inte CP | Q26, avvikelse H1-01 |
| 7 | Certifikat och adress per bolag eller per plattform | En adress och ett certifikat per bolag och miljö | Q29, CERT-PER-BOLAG |
| 8 | Inget mottagarcertifikat | Klartext över TLS + larm (T A.3.2.1); bolagsinställning för operatörsgrind | avvikelse H1-02 |
| 9 | Filnamn med siffror | Tillåts (eget beslut) | T7-XML-FILNAMN |
| 10 | Samma UNB/0020 vid omsändning efter oklart transportutfall | v52: ett utbyte som kommer fram en andra gång med samma UNB/0020 får negativt CONTRL utan ny affärseffekt (BD-06, RU-01). Gridex sänder samma fil med samma referens bara när det är styrkt att första försöket inte kom fram (beslut D12); efter negativt CONTRL eller vid rättat innehåll alltid ny referens (KRAV-3086540). | BD-06, RU-01, KRAV-3086540, D12 |
