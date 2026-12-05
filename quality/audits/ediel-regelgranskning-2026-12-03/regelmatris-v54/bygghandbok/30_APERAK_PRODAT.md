Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar APERAK fält, PRODAT 27A APERAK, Bygg varje meddelande, Segmentstruktur, Elementstruktur, Kvittens och fel, EDIFACT-kuvert, Flöden och byggregler (P-30…P-37, SF-01…SF-05, TK-04…TK-06, VP-07, VP-08), Arkiv: Källgranskning v4–v7 (REV4-P-08…REV4-P-10, REV4-P-14, REV6-P-02, REV6-P-05).

# APERAK för PRODAT – applikationskvittens

Gäller alla PRODAT-typer i filerna 11–18. Gridex **sänder** APERAK på varje mottaget PRODAT (Z02, Z04, Z05, Z06, Z10) och **tar emot** APERAK på varje eget PRODAT (Z01, Z03, Z08, Z09). Kuvert, teckenregler och fältnamn: `10_PRODAT_gemensamt.md`.

## 1. Syfte och roll

| Egenskap | Värde | Källa / v52-ID |
|---|---|---|
| Meddelande | APERAK, D.96A | P §3.5 s. 99; ENV-UNH-PRODAT-APERAK |
| UNH/S009 | `APERAK:D:96A:UN:E2SE6A`; från 2027-04-01 `APERAK:D:96A:UN:E2SE7A` | AP-PRODAT-UNH0057, P27-AP-UNH0057 |
| Övergång | 2027-04-01–2027-04-14 tas även APERAK med `E2SE6A` emot; svar på ett mottaget original använder aktuell profil vid sändtid | T §1.4 s. 4; PV-002, PV-012, VD-02 |
| UNB/0026 | Originalets Application Reference (`23-DDQ-PRODAT`). Var 311 fel eller saknades: det värde det borde ha varit, när roll och svarsväg är styrkta | P bilaga 4 s. 122; AP-PRODAT-UNB0026, MC-05 |
| Avsändare → mottagare | Mottagaren av originalet → originalets avsändare | P §3.1 s. 87 |
| Teckenuppsättning | UNOC:3 | P §4.2 s. 110 |
| Syfte | Kvittera att PRODAT tagits emot och förståtts, och godkänna eller avvisa varje anläggning | P §3.1 s. 87 |

Kvittensnivåerna är skilda: CONTRL för syntax (hela utbytet), APERAK för applikationen (per anläggning eller hela meddelandet), affärssvar (Z02, Z04, Z05) för själva ärendet (P §4.1 s. 109; P-30, TK-04).

## 2. Regler (när och hur APERAK sänds)

| Nr | Regel | Källa | v52-ID |
|---|---|---|---|
| A1 | APERAK sänds alltid. Gridex sänder alltid 313 (`AB`); fältet är R i alla PRODAT utom Z01, där det är O. Saknas begäran avvisas meddelandet inte och APERAK sänds ändå; för Z01 är det beslutat (tabellen i P §2.2 går före Bilaga 4, P s. 16), och för Z02–Z18 är det tillfälligt driftval (Svk4). Ogiltigt värde (annat än AB/NA): Beslut 2026-12-05 (Svk4, stängd i omgång 4; se BESLUT.md)., tills vidare 42/313. | P §3.2 s. 89, bilaga 4 s. 122; T §2.2 s. 18 | VP-07; Svk4 |
| A2 | Frist: 30 minuter från att PRODAT-filen kom mottagarens EDI-system tillhanda (kvitterad med CONTRL). APERAK ska kunna genereras automatiskt. | P §3.2 s. 89; EIFS 1 kap. 4 § | EIFS-D-01-04-002 |
| A3 | Vänteköer används inte: inget "mottaget men ej behandlat"-APERAK. | P §3.1 s. 88 | – |
| A4 | Är en anläggning fel avvisas bara den; övriga korrekta godkänns. Hela meddelandet avvisas inte. | P §3.2 s. 90 | P-31, SF-01 |
| A5 | Flera APERAK får sändas som svar på ett PRODAT (t.ex. ett per anläggning). | P §3.2 s. 90 | P-31, TK-06 |
| A6 | Ett APERAK får aldrig kvittera flera PRODAT. | P §3.2 s. 90 | P-31 |
| A7 | Samma anläggning med samma bytestidpunkt i flera PRODAT: bara den i det första korrekta meddelandet beaktas; senare avvisas som applikationsfel. Rättelser av tidigare felaktiga meddelanden behandlas. | P §3.2 s. 90 | P-33 |
| A8 | Z03C som sänds enligt reglerna innan Z04L/LK gått iväg ska alltid ha positivt APERAK. | P §3.2 s. 90 | C-BEFORE-Z04 |
| A9 | Nätet får inte sända Z04 på en anläggning som avvisats i negativt APERAK på Z03. Z04 som kommer före positivt APERAK på Z03 räknas som kvittens. | P §3.2 s. 90 | SF-03, P-34 |
| A10 | Rättat PRODAT efter negativt APERAK är en ny affärstransaktion med nytt UNB-id och nytt 203 (BGM/1004). RFF+LI följer profilens regel; där profilen inte anger annat får Z03 och Z18 nytt LI. | P §3.2 s. 89–90 | P-33, PV-003; E10 |
| A11 | Rapportera om möjligt alla fel för en anläggning, varje fel i eget ERC och FTX. | P §3.2 s. 90 | REV4-P-09 |
| A12 | PRODAT till fel mottagare (giltigt NAD+DO för annan aktör) ger negativt APERAK som applikationsfel, aldrig negativt CONTRL, när filen nått applikationen. Kvittensen sänds från den SMTP-adress filen kom till, adresseras från den aktör originalet var adresserat till och bara från en identitet Gridex är behörigt att företräda. En fil som inte kan bindas till en sådan returväg isoleras (D1, D2). Felkod: BGM 27 med 42/208, härlett ur P s. 122 och s. 100 (40/107 och 40/110 används inte); Öppen fråga (Svk1, till Svenska kraftnät; lucklistan L-Svk1) gäller bara UTILTS. | P §3.2 s. 90; T §5.4.4 s. 30 | P-35, TK-05; Svk1, D1 |
| A13 | CONTRL sänds även på APERAK. APERAK sänds aldrig på APERAK eller CONTRL. | P §3.2 s. 90; T §2.1 | P-34, TK-04 |
| A14 | Kontrollera helavvisningsgrunder (huvud, 314-sekvens) före objektutfall. | P §3.5 s. 100 | REV4-P-08 |
| A15 | Juridisk svarsavsändare i NAD+FR och verifierad juridisk originalavsändare i NAD+DO. Kan rätt juridisk avsändare inte styrkas sänds inget kundinnehållande negativt APERAK; felet hålls i behörig driftväg. | P §3.5 s. 103–104 | REV4-P-14, AP-PRODAT-A207, AP-PRODAT-A208 |
| A16 | Saknas läsbart 203 i originalet kan A255 inte fyllas; ingen ersättningsreferens (UNB, UNH eller påhittad) får användas. | P §3.3 s. 92 | SF-02, AP-PRODAT-A255 |
| A17 | Extra uppgifter i X-, streck- eller ej uppfyllda D-positioner ska inte ge negativt APERAK. | P bilaga 4 s. 121 | SF-09 |
| A18 | Omsändning av PRODAT får bara ske om meddelandet inte kom fram (fel i överföringen); samma UNB-id återanvänds aldrig för en fil som kan ha kommit fram. Efter negativt CONTRL rättas hela meddelandet och sänds med ny UNB-referens. | P §4.1 s. 110; T §2.1.2 s. 13 | P-33; D12, E11 |

## 3. BGM/1225: 27 eller 34

| Kod | Betydelse | När | Följd | Källa / v52 |
|---|---|---|---|---|
| `34` | Accepted with amendment – PRODAT bearbetat | Alltid när minst en anläggning kan läsas in, även om alla avvisas. Även när ett allvarligt fel avbryter genomgången efter att några anläggningar behandlats; då tas manuell kontakt om de okvitterade. | Utfall per anläggning i SG3 | P §3.5 s. 100; VP-08, TK-06 |
| `27` | Not accepted – hela PRODAT avvisat | Endast när mottagaren inte kan läsa in en enda anläggning: inläsningen avbryts före första LIN (t.ex. fel i huvudet, 207, 208 eller 312 som gör meddelandet obearbetbart), anläggningssekvensen saknas, har lucka, börjar inte på 1 eller är i fel ordning (fält 314), meddelandedubblett (40/103) eller okänd avsändare i NAD+FR (40/110). Kan minst en anläggning läsas in används 34. 27 används bara i undantagsfall. 40/102 bara när huvudet faktiskt inte kan läsas | Minst ett ERC per upptäckt fel; inga anläggningar godkänns | P §3.5 s. 100 och 105, bilaga 4 s. 122; REV4-P-08, TK-05; Enligt källa (Svk2), Beslut 2026-12-05 (E2) |
| annan kod | – | Mottaget APERAK med annan kod än 27/34 | Applikationsavvikelse och kontakt med avsändaren; inget negativt CONTRL | P §3.5 s. 100; TK-05, VP-08 |

## 4. Segmentdiagram och uppbyggnad

```
UNH  M1
BGM  M1                 (BGM+++27 / BGM+++34)
DTM  R2                 (DTM+137 meddelandedatum, DTM+178 ankomstdatum)
SG1  R1  RFF            (RFF+ACW: originalets 203)
SG2  R2  NAD            (NAD+FR, NAD+DO)
SG3  D999 ERC           (ett per anläggning och fel)
 ├ FTX  R1              (FTX+AAO …)
 └ SG4  D2  RFF         (RFF+Z07 anläggning, RFF+LI ärende)
UNT  M1
```

Källa: P §3.4 s. 97; v52 Segmentstruktur P-S-099-05 … P-S-107-31, P-S-097-SG1…SG4; REV7-STR-01 (SG4 ligger under sin SG3).

| Ordning | Grupp | Segment | Status | Max | v52-ID | P s. |
|---|---|---|---|---|---|---|
| 1 | – | UNH | M | 1 | P-S-099-05 | 99 |
| 2 | – | BGM | M | 1 | P-S-100-05 | 100 |
| 3 | – | DTM | R | 2 | P-S-101-05 | 101 |
| 4–5 | SG1 | RFF | R | 1 | P-S-102-05 | 102 |
| 6–7 | SG2 | NAD | R | 2 | P-S-103-05, P-S-104-05 | 103–104 |
| 8–9 | SG3 | ERC | D (minst ett) | 999 | P-S-105-05 | 105 |
| 10 | SG3 | FTX | R | 1 | P-S-106-05 | 106 |
| 11–12 | SG3/SG4 | RFF | D | 2 | P-S-107-05 | 107 |
| 13 | – | UNT | M | 1 | P-S-107-31 | 107 |

### Element för element

| Segment / element | Status | Format | Värde | Fält | v52-ID |
|---|---|---|---|---|---|
| UNH/0062 | M | an..14 | Unik i utbytet | – | ENV-UNH-0062 |
| UNH/S009 | M/R | – | `APERAK:D:96A:UN:E2SE6A` | A312 | AP-PRODAT-UNH0057 |
| BGM/C002, BGM/1004 | X | – | utelämnas: `BGM+++…` | – | AP-PRODAT-A204 |
| BGM/1225 | R | an..3 | `27` eller `34` | A204 | AP-PRODAT-A204 |
| BGM/4343 | X | – | utelämnas | – | P s. 100 |
| DTM+137/2380, 2379 | R | 203 | APERAK:s skapandetid i applikationen, normaltid | A205 | AP-PRODAT-A205 |
| DTM+178/2380, 2379 | O | 203 | När originalet kom mottagaren tillhanda; Gridex sänder alltid | A901 | AP-PRODAT-A901 |
| RFF+ACW/1154 | R | an..35 | Originalets BGM/1004 (fält 203) | A255 | AP-PRODAT-A255 |
| NAD+FR/C082 | R | an..35 | Ediel-id `:160:SVK`, 3207 `SE` | A207 | AP-PRODAT-A207 |
| NAD+DO/C082 | R | an..35 | Ediel-id `:160:SVK`, 3207 `SE` | A208 | AP-PRODAT-A208 |
| ERC/C901/9321 | M | an..3 | `100`, `40`, `41`, `42` | A902 | AP-PRODAT-A902 |
| ERC/C901/1131 | X | – | tom | – | P s. 105 |
| ERC/C901/3055 | R | an..3 | `260` | – | REV4-P-09 |
| FTX/4451 | M | an..3 | `AAO` | – | P s. 106 |
| FTX/C107/4441 | R vid 40/41/42, X vid 100 | an..3 | A903 (vid 40) eller A904 (vid 41/42) | A903/A904 | AP-PRODAT-A903, AP-PRODAT-A904 |
| FTX/C107/3055 | R vid 40/41/42 | an..3 | `260` | – | REV4-P-09 |
| FTX/C108/4440 (första) | M | an..70 | Beskrivning, se §6 | A905 | AP-PRODAT-A905 |
| FTX/C108/4440 (2–5) | X | – | – | – | P s. 106 |
| SG4 RFF+Z07/1154 | D | an..35, högst 25 tecken | Anläggnings-id ur originalets 209 | A209 | AP-PRODAT-A209 |
| SG4 RFF+LI/1154 | D | an..35 | Ärendereferens ur originalets 226 | A226 | AP-PRODAT-A226 |
| UNT/0074, 0062 | M | n..6, an..14 | Segmentantal inkl. UNH och UNT; = UNH/0062 | – | REV7-STR-03 |

Fysisk form: `ERC+100::260'` `FTX+AAO+++OK'` respektive `ERC+41::260'` `FTX+AAO++210::260+Avtal, startdatum saknas'` (P s. 105–106; REV4-P-09).

**Villkor för SG4-referenserna.**
- A209 (RFF+Z07): obligatorisk i positivt APERAK (utom på Z13); i negativt APERAK när 209 fanns i originalet för objektet. Högst 25 tecken; ett längre inkommande 209 får aldrig avkortas – bevara originalet och utred (P §3.3 s. 92, §3.5 s. 107; REV4-P-10).
- A226 (RFF+LI): alltid i positivt APERAK; i negativt när originalet innehöll 226 för objektet (AP-PRODAT-A226).
- Vid helavvisning (BGM 27) av hela meddelandet utan objekt sänds ingen SG4.
- Ordning: Gridex sänder RFF+Z07 före RFF+LI (segmentbeskrivningens ordning) och tar emot båda ordningarna. P26/P27 trycker LI före Z07 vid ERC 100 och omvänt vid ERC 41 (v52 AP-PRODAT-A209, kolumnen för avvikelse; ordningen ska bindas till exakt profil).

## 5. ERC (A902) och A903

| ERC | Betydelse | FTX/C107/4441 | När |
|---|---|---|---|
| `100` | Anläggningen är godkänd ("The object is approved") | – | Anläggningen godkänd |
| `40` | Applikationen kan inte bearbeta meddelandet | A903 (tabellen nedan) | Applikationsfel |
| `41` | Obligatoriska data saknas ("Required data missing") | A904 = fältnummer | Ett fält som enligt villkoren är obligatoriskt saknas |
| `42` | Fel innehåll i ett dataelement ("Error in content of a data element") | A904 = fältnummer | Fältet har felaktigt innehåll eller ogiltig kod |

Inga andra ERC-koder används i Sverige vid svar på PRODAT (P §3.3 s. 93).

**A903 med fasta A905-texter (ERC 40).** Texten ska vara exakt denna (P §3.3 s. 94–95; REV6-P-05):

| A903 | A905 (exakt text) | Används när | Nivå (BGM) |
|---|---|---|---|
| `100` | Meddelandetyp/funktion är inte implementerad i applikationen | Meddelandetypen (t.ex. Z03) är inte implementerad hos mottagaren | Hela meddelandet (27) |
| `102` | Meddelandehuvudet kunde inte läsas | PRODAT-huvudet kan inte läsas | Hela meddelandet (27) |
| `103` | Dubblett av meddelandet | Samma 203 som ett tidigare mottaget meddelande från samma verifierade avsändare. Samma BGM-id från annan avsändare räcker inte. | Hela meddelandet (27, v52-tolkning) |
| `104` | Liknande meddelande mottaget tidigare | Samma ärende (226) med samma typ, anläggning, elanvändare och leverantör redan mottaget. Samma LI i tillåten respons, uppföljning eller kancellering räcker inte. | Anläggning (34) |
| `105` | Anläggningen kan inte identifieras | Anläggningen kan inte (tillsammans med nätområde) identifieras unikt | Anläggning (34) |
| `106` | Liknande meddelande mottaget från annan aktör | Samma meddelande redan mottaget från annan aktör, när affärsdubbletten kan styrkas | Anläggning (34) |
| `107` | Aktören är inte knuten till aktuell anläggning | Avsändaren eller mottagaren känner inte till anläggningen / har ingen relation | Anläggning (34) |
| `108` | Aktören är redan knuten till aktuell anläggning | Avsändaren eller mottagaren har redan relation till anläggningen | Anläggning (34) |
| `109` | En period anges där endast en dag/tidpunkt förväntas | Både start och slut skickas där bara en tidpunkt får förekomma (Z09D: 210 och 211) | Anläggning (34) |
| `110` | Okänd eller ogiltig avsändare | Avsändaren saknas eller är inte godkänd i Edielportalen, eller avtal saknas | Hela meddelandet (27, v52-tolkning) |

Kod 101 finns inte. Bilagans exempel skriver "Liknande meddelande mottaget tidigare" för 104 medan förklaringen under §3.3 har en längre engelsk text; A905 ska vara den svenska texten i tabellen (P §3.3 s. 95).

## 6. A904 och A905 vid ERC 41 och 42

- A904 = det tresiffriga PRODAT-fältnumret. Delradsuffix tas bort: 228-1 och 228-2 anges som `228` (P §3.3 s. 95; REV6-P-02).
- Fel i formatkvalificerare eller kodlisteansvarig rapporteras på värdefältets nummer: fel 1131 eller 3055 i NAD+UD ger `227` (P bilaga 4 s. 121; REV6-P-02).
- A905 vid 41: `<Fältnamn> saknas`.
- A905 vid 42: `Felaktigt <fältnamn> <felaktigt värde>`.
- Specialregel: saknas 209 och/eller 226 läggs kundid till: `Anläggnings-id saknas, kundid = <227>` respektive `Ärendereferens saknas, kundid = <227>` (P §3.3 s. 96). Kundid återges bara när rätt svarsmottagare är styrkt (AP-PRODAT-A905).
- Fältnamnet är det svenska namnet i P §2.2 (AP-PRODAT-A905).
- FTX med A905 sänds alltid (fältet är R). A905 är högst 70 tecken (an..70). Om det felaktiga värdet gör texten längre kortar Gridex det citerade värdet så att texten ryms; tecknen `'`, `+`, `:` och `?` i värdet föregås av `?`. Saknas ett säkert representativt citat utelämnas bara själva citatet, och originalet bevaras i skyddat arkiv (Beslut 2026-12-05 (E6)).
- Vid sekvensfel 314: BGM 27 och, enligt Beslut 2026-12-05 (Svk3, härlett), ERC 42, A904 `314`, A905 `Felaktigt Sekvensnummer <värde>` vid lucka, fel ordning eller annat startvärde än 1, eller ERC 41 med A904 `314` och `Sekvensnummer saknas` när värdet saknas, utan A903 (D10; P s. 122, 95–96, 100, 105; VF-14).

| A904 | A905 vid 41 | A905 vid 42 |
|---|---|---|
| 311 | Application Reference saknas | Felaktigt Application Reference <värde> |
| 312 | Version saknas | Felaktigt Version <värde> |
| 202 | Meddelandenamn saknas | Felaktigt Meddelandenamn <värde> |
| 203 | Meddelandeidentifikation saknas | Felaktigt Meddelandeidentifikation <värde> |
| 313 | Kvittensbegäran saknas (sänds inte, se A1) | Felaktigt Kvittensbegäran <värde> |
| 205 | Meddelandedatum saknas | Felaktigt Meddelandedatum <värde> |
| 206 | Tidszon saknas | Felaktigt Tidszon <värde> |
| 207 | Avsändare (Ediel-ID) saknas | Felaktigt Avsändare (Ediel-ID) <värde> |
| 208 | Mottagare (Ediel-ID) saknas | Felaktigt Mottagare (Ediel-ID) <värde> |
| 314 | Sekvensnummer saknas | Felaktigt Sekvensnummer <värde> |
| 209 | Anläggnings-id saknas, kundid = <227> | Felaktigt Anläggnings-id <värde> |
| 210 | Avtal, startdatum saknas | Felaktigt Avtal, startdatum <värde> |
| 211 | Avtal, slutdatum saknas | Felaktigt Avtal, slutdatum <värde> |
| 216 | Giltighetsdatum – giltig fr o m saknas | Felaktigt Giltighetsdatum – giltig fr o m <värde> |
| 508 | Tidslängd (tidsperiod) saknas | Felaktigt Tidslängd (tidsperiod) <värde> |
| 213 | Uppskattad årsenergi saknas | Felaktigt Uppskattad årsenergi <värde> |
| 214 | Konstant för mätare saknas | Felaktigt Konstant för mätare <värde> |
| 217 | Mätmetod saknas | Felaktigt Mätmetod <värde> |
| 218 | Antal siffror, mätare saknas | Felaktigt Antal siffror, mätare <värde> |
| 306 | Installationsstatus saknas | Felaktigt Installationsstatus <värde> |
| 307 | – | Felaktigt Tariffkod <värde> |
| 220 | – | Felaktigt Prioritet <värde> |
| 222 | Rapporteringsfrekvens saknas | Felaktigt Rapporteringsfrekvens <värde> |
| 223 | Transaktionstyp (undertyp) saknas | Felaktigt Transaktionstyp (undertyp) <värde> |
| 259 | Mätare, tidsintervall (räkneverkskod) saknas | Felaktigt Mätare, tidsintervall (räkneverkskod) <värde> |
| 254 | Avräkningsmetod saknas | Felaktigt Avräkningsmetod <värde> |
| 242 | Produktkod saknas | Felaktigt Produktkod <värde> |
| 310 | Kundstatus saknas | Felaktigt Kundstatus <värde> |
| 224 | Mätarnummer saknas | Felaktigt Mätarnummer <värde> |
| 225 | Gammalt mätarnummer saknas | Felaktigt Gammalt mätarnummer <värde> |
| 260 | Nätområdesid saknas | Felaktigt Nätområdesid <värde> |
| 319 | Referens till anläggning saknas | Felaktigt Referens till anläggning <värde> |
| 261 | Referens till avtal/fullmakt saknas | Felaktigt Referens till avtal/fullmakt <värde> |
| 226 | Ärendereferens saknas, kundid = <227> | Felaktigt Ärendereferens <värde> |
| 227 | Kund-id saknas | Felaktigt Kund-id <värde> (fältnamnet enligt P §3.3); Gridex sänder `Felaktigt kund-id <värde>` som TGT 4.3.5 s. 63 och godtar båda formerna vid mottagning (Svk7) |
| 228 | Namn-elanvändare saknas | Felaktigt Namn-elanvändare <värde> |
| 231 | Postnr-elanvändare saknas | Felaktigt Postnr-elanvändare <värde> |
| 232 | Postort-elanvändare saknas | Felaktigt Postort-elanvändare <värde> |
| 233 | Anläggnings-id saknas (anläggningsgruppen saknas) | Felaktigt Anläggnings-id <värde> |
| 234 | Adress-anläggning saknas | Felaktigt Adress-anläggning <värde> |
| 262 | Balansansvarig saknas | Felaktigt Balansansvarig <värde> |

Fältnamnen är P §2.2 s. 17–24. 233 och 209 har samma svenska namn i P §2.2; A904 skiljer dem. Grå fält i bilaga 4 kontrolleras inte och har därför ingen rad (gemensamt §15).

## 7. Matchning när Gridex tar emot APERAK

| Steg | Kontroll | Utfall | v52-ID |
|---|---|---|---|
| 1 | Syntax och kuvert | CONTRL (positivt eller negativt) inom 30 min; inget APERAK på APERAK | TK-04 |
| 2 | A207 = den part Gridex sände till, A208 = Gridex juridiska id | Avvikelse: ingen affärseffekt, larm | REV4-P-14 |
| 3 | A255 (RFF+ACW) = 203 i ett eget PRODAT till just den parten | Ingen träff: larm och utredning, ingen effekt | AP-PRODAT-A255, SF-05 |
| 4 | BGM/1225 | 27 på meddelande och 34 på objekt; både 27 och 34 godtas vid huvudfel. 27: alla objekt i originalet avvisade. 34: utfall per SG3. En negativ kvittens ger aldrig godkänd affärseffekt. Motsäger kod, referens och omfattning varandra registreras konflikt och bara berörda objekt utreds. Annan kod: avvikelse och kontakt | VP-08, TK-05; E3 |
| 5 | Varje SG3: matcha RFF+Z07 och RFF+LI mot originalets objekt (209 och 226) | ERC 100: objektet godkänt. 40/41/42: objektet avvisat med orsak; flera SG3 för samma objekt samlas | P-31, REV4-P-09 |
| 6 | Objekt i originalet utan utfall | Vänta på ytterligare APERAK (A5) till 30-minutersgränsen; därefter larm och kontakt | P §3.2 s. 89–90; TK-06 |
| 7 | Dubbel kvittens för samma objekt | Det först **sända** korrekta APERAK för ett original och objekt gäller; avgör på sändordning, inte ankomstordning. Ett senare APERAK med motsatt utfall ändrar inte utfallet utan markeras som avvikelse och löses manuellt eller genom kancellering eller rättelse där en sådan process finns. Upprepade identiska APERAK är dubbletter. Svar för skilda objekt i samma original behandlas var för sig | T §2.2 s. 18; P §3.2 s. 89; Beslut 2026-12-05 (E24) |
| 8 | 40/103 på ett omsänt meddelande | Spara som dubblettdiagnos; avvakta ursprungsutfallet | SF-05 |
| 9 | Affärssvar (Z02/Z04/Z05) före positivt APERAK | Affärssvaret räknas som kvittens; sena APERAK ger inget fel | SF-03, P-34 |

Ett negativt APERAK eller negativt CONTRL larmas automatiskt hos avsändaren (T §2.1 s. 12; EIFS-D-01-04-001). Saknas kvittens efter 30 minuter ska mottagaren uppmärksammas, senast inom tre vardagar räknat från att kvittensen uteblev (EIFS 1 kap. 4 § 3 st.; D14). Startpunkten: Öppen fråga (Ei3, till Ei; lucklistan L-Ei3). Tills vidare: Gridex sändtid + 30 minuter.

## 8. Kompletta exempel

Parter: Gridex 11111, nät 22222. Exemplen 8.1–8.4 är APERAK som Gridex sänder; 8.5 är ett APERAK som Gridex tar emot.

### 8.1 Positivt APERAK (Gridex → nät) på Z04L i fil 13 (7.1), en anläggning med två register

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261208:0907+G0000001301++23-DDQ-PRODAT++1'
UNH+1+APERAK:D:96A:UN:E2SE6A'
BGM+++34'
DTM+137:202612080907:203'
DTM+178:202612080901:203'
RFF+ACW:NAT20261208000701'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
ERC+100::260'
FTX+AAO+++OK'
RFF+Z07:735999000000000013'
RFF+LI:GXZ03-0000201'
UNT+12+1'
UNZ+1+G0000001301'
```

### 8.2 Blandat utfall (Gridex → nät) på ett Z04L med tre anläggningar

Anläggning 1 godkänd; anläggning 2 saknar konstant och har ogiltigt startdatum (två fel, två SG3); anläggning 3 godkänd.

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261209:1015+G0000001302++23-DDQ-PRODAT++1'
UNH+1+APERAK:D:96A:UN:E2SE6A'
BGM+++34'
DTM+137:202612091015:203'
DTM+178:202612091002:203'
RFF+ACW:NAT20261209000710'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
ERC+100::260'
FTX+AAO+++OK'
RFF+Z07:735999000000000013'
RFF+LI:GXZ03-0000301'
ERC+41::260'
FTX+AAO++214::260+Konstant för mätare saknas'
RFF+Z07:735999000000000020'
RFF+LI:GXZ03-0000302'
ERC+42::260'
FTX+AAO++210::260+Felaktigt Avtal, startdatum 202702300000'
RFF+Z07:735999000000000020'
RFF+LI:GXZ03-0000302'
ERC+100::260'
FTX+AAO+++OK'
RFF+Z07:735999000000000037'
RFF+LI:GXZ03-0000303'
UNT+24+1'
UNZ+1+G0000001302'
```

### 8.3 Helavvisning BGM 27 (Gridex → nät): LIN-sekvensen 1, 3

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261210:0830+G0000001303++23-DDQ-PRODAT++1'
UNH+1+APERAK:D:96A:UN:E2SE6A'
BGM+++27'
DTM+137:202612100830:203'
DTM+178:202612100822:203'
RFF+ACW:NAT20261210000720'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
ERC+42::260'
FTX+AAO++314::260+Felaktigt Sekvensnummer 3'
UNT+10+1'
UNZ+1+G0000001303'
```

### 8.4 Helavvisning BGM 27 (Gridex → nät): meddelandedubblett

```edifact
UNA:+.? '
UNB+UNOC:3+11111:ZZ+22222:ZZ+261210:0845+G0000001304++23-DDQ-PRODAT++1'
UNH+1+APERAK:D:96A:UN:E2SE6A'
BGM+++27'
DTM+137:202612100845:203'
DTM+178:202612100840:203'
RFF+ACW:NAT20261208000701'
NAD+FR+11111:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
ERC+40::260'
FTX+AAO++103::260+Dubblett av meddelandet'
UNT+10+1'
UNZ+1+G0000001304'
```

### 8.5 Negativt APERAK (nät → Gridex): anläggnings-id saknas i Gridex Z03L

Anläggnings-id saknades, så ingen RFF+Z07 sänds; kundid återges i texten.

```edifact
UNA:+.? '
UNB+UNOC:3+22222:ZZ+11111:ZZ+261211:1110+N0000001305++23-DDQ-PRODAT++1'
UNH+1+APERAK:D:96A:UN:E2SE6A'
BGM+++34'
DTM+137:202612111110:203'
DTM+178:202612111101:203'
RFF+ACW:GX20261211000205'
NAD+FR+22222:160:SVK+++++++SE'
NAD+DO+11111:160:SVK+++++++SE'
ERC+41::260'
FTX+AAO++209::260+Anläggnings-id saknas, kundid = 191212121212'
RFF+LI:GXZ03-0000205'
UNT+11+1'
UNZ+1+N0000001305'
```

Antal exempel: 5 (positivt, blandat, två helavvisningar, negativt mottaget). Fler negativa exempel finns i filerna 11–18.

## 9. Öppna frågor och beslut

Status följer [BESLUT.md](BESLUT.md).

| Fråga | Regel / tills vidare | ID |
|---|---|---|
| Felkod vid sekvensfel 314 | Beslut 2026-12-05 (Svk3, härlett): BGM 27, ERC 42/314 `Felaktigt Sekvensnummer <värde>` eller 41/314 `Sekvensnummer saknas`, utan A903 | Svk3, D10 |
| BGM 27 eller 34 vid fel i 207, 208, 312 | Enligt källa (Svk2), Beslut 2026-12-05 (E2): 27 bara när ingen anläggning kan läsas in, annars 34 | Svk2, E2 |
| BGM vid 40/103 och 40/110 | 27 (hela meddelandet obearbetbart); vid mottagning godtas 27 och 34 (E3) | Svk14, E3 |
| Fel mottagare trots rätt NAD+DO | PRODAT härlett: BGM 27, ERC 42/208 från adresserad identitet. Öppen fråga (Svk1, till Svenska kraftnät; lucklistan L-Svk1) gäller bara UTILTS; oklar bindning till handläggningskö | Svk1, D1 |
| Ordning RFF+Z07 / RFF+LI | Sänd Z07 före LI; ta emot båda; prova mot exakt profil (27.A) | AP-PRODAT-A209 (avvikelsekolumn) |
| A209 längre än 25 tecken i originalet | Ingen avkortning; utred | REV4-P-10 |
| A905 längre än 70 tecken | Beslut 2026-12-05 (E6): korta det citerade värdet; FTX sänds alltid | E6 |
| DTM+178 i PRODAT-APERAK | Beslut 2026-12-05 (E4): frivilligt (A901 O); Gridex sänder det alltid när faktisk registrerad ankomsttid finns | E4 |
| Tidsbas för DTM+137/178 under sommartid i bilagans exempel | Gridex skriver normaltid enligt §2.6 | GT7-07 |
| Ett ERC per anläggning när anläggningen har flera register (flera LIN) | Beslut 2026-12-05 (E5): en SG3 per anläggning (209 och 226); alla fel för anläggningen rapporteras om möjligt med ett ERC per fel och sparas även internt | E5 |
| Två APERAK med motsatt utfall för samma objekt | Beslut 2026-12-05 (E24): det först sända korrekta gäller | E24 |
| Dubblerat fält som UNSM tillåter | Öppen fråga (Svk9, till Svenska kraftnät; lucklistan L-Svk9). Tills vidare: ERC 42 med A904 för fältet | Svk9, E25 |
| Version utanför fönstret (fält 312) | Beslut 2026-12-05 (Svk13, härlett): BGM 27, ERC 42/312; `E2SE6A` godtas 2027-04-01–2027-04-14 | Svk13 |
| Z13–Z18 med gasprofil | Beslut 2026-12-05 (Svk15, stängd i omgång 4; se BESLUT.md). Ersatt driftval: BGM 27, ERC 40/A903 100 | Svk15 |
