Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar Versionsval (V04, V11, V12), Meddelanden och undertyper, Regler för Z13 och Z14, Källbeslut Z13 och Z14, DGI tids- och omprovsregler, Arkiv: DGI 21 dagar i katalogen, Arkiv: DGI svenska tidsbaser, Arkiv: DGI källästa skyddsvillkor, Svensk mätvärdesåtkomst DGI, Svenska avslutsprocesser, Tidsregler PRODAT-avslut, Flöden och byggregler (BD-05, TF-22, TE-04, SF-24, VU-09), Regler för mätdata v49, Arkiv: Lokala DGI förlopp v30, Arkiv: Energidelning januari och april, Källbesked energidelning v48, Regler för energidelning v48, Kontrollfall energidelning v48, Svensk energidelning, Versionsskifte energidelning.

# 24 · Tillståndets livscykel, mätvärden under tillstånd och energidelning 2027

Förkortningar: **P26/P27** = PRODAT 26.A r4 / 27.A r1, **U** = UTILTS 25.A r5, **H** = Elmarknadshandboken 26B, **E** = EIFS 2025:1, **EML** = elmarknadslagen (SFS 2026:1281), **ESF** = elsystemförordningen (SFS 2026:1522), **EU1162** = genomförandeförordning (EU) 2023/1162. Regel-ID i `KOD` är v52:s. Meddelandena beskrivs i fil 20 (Z13), 21 (Z14), 22 (Z15) och 23 (Z18).

## 1. Grundregler för ett tillstånd

| # | Regel | Källa | Regel-ID |
|---|---|---|---|
| G1 | Ett tillstånd gäller en anläggning (F209 + F260), en berättigad part (vårt DGI-id), en nätägare, en elanvändare, en typ (V, VH eller S), en period och ett syfte. Identitet = F325 från Z14 | E 12 kap. 9 § s. 30; P26 §2.2 s. 22–23 | `DGI-Z14-YES`, `V49-PRO-R-GRANT` |
| G2 | Tillståndet är giltigt bara om det godkänts för anläggningen av en elektroniskt identifierad, behörig elanvändare och det finns ett giltigt elnätsavtal för perioden | E 12 kap. 9 § s. 30–31 | `V49-SE-R-AUTHORIZATION`, `DGI-CONSENT` |
| G3 | Nätet kontrollerar tillståndet även vid varje löpande rapportering; rapporteringen kan upphöra utan föregående Z15 | E 12 kap. 9 § s. 30 | `DGI-DELIVERY-SLA` |
| G4 | Leveransrätt (DDQ) och tillstånd (DGI) är skilda rättighetsgrunder, även för samma bolag och samma anläggning. Rollen avgörs per meddelande av Application Reference | T §5.2.3; U §3.6.11 | `V48-UTILTS-R03`, `V48-UTILTS-R13` |
| G5 | Ett tillstånd ändras aldrig. Annan omfattning, upplösning eller fler anläggningar kräver ny Z13 | H §11.3.6 s. 202 | `DGI-NEW-OBJECT`, `V30-TID-KÄLLA-08` |
| G6 | Ett positivt CONTRL eller APERAK ger inget tillstånd. Endast positivt Z14 med `A74` gör det | P26 §3.2 s. 88 | `Z1314-R-PARTIES`, `DGI-PENDING` |

## 2. Livscykel

### 2.1 Tillstånd i Gridex

| Tillstånd | Betydelse |
|---|---|
| `begärd` | Z13 köad eller sänd; CONTRL/APERAK väntas |
| `väntar_på_kund` | Positiv APERAK på Z13; 21-dagarsfristen löper |
| `avvisad` | Negativt CONTRL eller APERAK på Z13 |
| `nekad` | Z14N mottagen (A13 eller A76) |
| `förfallen_bevakning` | 21 dagar från vår sändning utan Z14; manuell granskning |
| `aktiv` | Positivt Z14 mottaget och kvitterat; startdatum kan ligga i framtiden |
| `avslut_begärt` | Vår Z18 positivt kvitterad, Z15 väntas |
| `avslutad` | Z15 mottagen eller F321/F327 passerad |
| `handläggning` | Händelse som inte får ge automatisk effekt (sent godkännande, Z15C utan original, okänd korrelation) |

### 2.2 Övergångar

| Skede | Från | Händelse | Till | Systemets beslut | Källa | Regel-ID |
|---|---|---|---|---|---|---|
| Begäran | – | Vi sänder Z13 | `begärd` | Spara LI, BGM/1004, UNB/0020 och SMTP-sändtid | H §11.3.1 s. 201 | `V30-TID-SQL-05` |
| Begäran | `begärd` | Negativt CONTRL/APERAK | `avvisad` | Inget tillstånd; rättad begäran = ny Z13 | P26 §3.3 s. 95 | `Z1314-K-NETWORK-AGREEMENT` |
| Begäran | `begärd` | Positiv APERAK (34/100) | `väntar_på_kund` | Begäran inläst; kunden informeras av nätet | H §11.3.1 s. 201 | `DGI-PENDING`, `Z1314-K-ACK-ASK-POS` |
| **Uppstår** | `väntar_på_kund` | Z14V/VH/S med `A74`, godkännande inom fristen | `aktiv` | Ett tillstånd per LIN: F325, F209, F260, period F302–F321 (eller tills vidare), typ, F508, F217, F222, F513, F323, F326 | H §11.3.2–11.3.3 s. 202; E 12 kap. 9 § | `DGI-Z14-YES`, `V49-PRO-R-GRANT` |
| **Uppstår delvis** | `väntar_på_kund` | Z14 med färre anläggningar än kunden har | `aktiv` för listade | Bara listade anläggningar får tillstånd; inget meddelande om övriga; inget antas om dem | H §11.3.4 s. 202 | `Z1314-R-SUBSET`, `Z1314-K-SUBSET` |
| Senare start | `väntar_på_kund` | Z14 F302 senare än Z13 (kundens nätavtal börjar senare) | `aktiv` | Z14:s start gäller | H §11.3.3 s. 202 | `V30-TID-KÄLLA-04` |
| **Nekat aktivt** | `väntar_på_kund` | Z14N `A13` | `nekad` | Ny begäran för samma omfattning först när 21-dagarsperioden från att den ursprungliga Z13 inkom till nätet har löpt ut; ett aktivt nekande avslutar inte perioden i förtid (Beslut 2026-12-05 (Svk18, härlett); H s. 202) | H §11.3.4 s. 202 | `DGI-Z14N-ACTIVE`, `V30-TID-KÄLLA-10`; Svk18 |
| **Nekat passivt** | `väntar_på_kund` | Z14N `A76` | `nekad` | Tillståndet är ogiltigt (inget godkännande inom tre veckor) | E 12 kap. 10 § s. 31; H §11.3.5 s. 202 | `DGI-Z14N-PASSIVE` |
| Nekat, ingen ny anläggning | `väntar_på_kund` (ny Z13) | Z14N `A13` på ny Z13 utan tillkommande anläggning | `nekad` (den nya) | Den äldre begäran påverkas inte | H §11.3.6 s. 202 | `Z1314-K-N-NO-ADDED` |
| Fristen passerad hos oss | `väntar_på_kund` | 21 kalenderdagar från vår SMTP-sändning (uppskattad startpunkt, Svk18) utan Z14 | `förfallen_bevakning` | Ingen automatisk omsändning; avstäm med nätet | Svk18 | `V30-TID-SQL-05`, `V30-TID-SQL-06` |
| **Godkänt för sent** | `väntar_på_kund` eller `förfallen_bevakning` | Positivt Z14 vars F326 (DTM+693) ligger mer än tre veckor efter att Z13 inkom till nätet | `handläggning` | Kvittera meddelandet tekniskt positivt. Tillståndet är ogiltigt enligt EIFS och skapas inte, inte heller efter handläggning; ny begäran krävs. Spara godkännandetid (F326, inte ankomsttiden) och begärans tillhandatid | E 12 kap. 10 § tredje st. | `TE-04`, `TF-22`; Beslut 2026-12-05 (D11, E12) |
| Sent besked efter avgjort ärende | `nekad` | Positivt Z14 efter Z14N | `handläggning` | Avgjort beslut ändras inte automatiskt | — | `V30-DGI-27` |
| **Upphör på egen begäran** | `aktiv` | Vi sänder Z18 (B80) och får positiv APERAK | `avslut_begärt` | Tillståndet är aktivt tills Z15 eller F327 | H §11.4.1 s. 203 | `DGI-END-DGI-AGREEMENT`, `V49-PRO-R-SLUT-PART` |
| | `avslut_begärt` | Z15 med vårt Z18-LI (B80, A75) | `avslutad` | Slut = F327 i Z15 | H §11.4.1 s. 203 | `DGI-END-WIRE-REFS` |
| **Upphör genom kunden** | `aktiv` | Z15 `B79` utan föregående Z18 | `avslutad` | Slut = F327. Ny tillgång kräver ny Z13 och nytt godkännande | H §11.4.2 s. 203; E 12 kap. 10 § | `DGI-END-REVOCATION`, `V49-PRO-R-SLUT-KUND` |
| **Upphör genom utflytt** | `aktiv` | Z15 `E37` (sänds dagen efter utflyttsdatum) | `avslutad` | Slut = F327 (E30, Svk6). Tillståndet flyttas aldrig till nästa kund | H §11.4.3 s. 203; E 12 kap. 10 § 2 st. | `DGI-END-ACTUAL-MOVE-OUT`, `V49-PRO-R-SLUT-NAT` |
| Upphör genom nätets uppsägning | `aktiv` | Z15 `B80` utan vår Z18 | `avslutad` | Slut = F327; gäller de rättigheter som avtalet omfattar | H §11.4.4 s. 203 | `DGI-END-NETWORK-DGI-AGREEMENT` |
| **Upphör av tid** | `aktiv` | F321 i tillståndet passeras (Z15 `B78` kan komma) | `avslutad` | Slut = F321 | P26 §2.6 s. 77 | `Z1518-C-324-12` |
| Historik klar | `aktiv` (VH) | Z15VH `B77`/`B78` | `avslutad` (bara VH) | Ett separat V-tillstånd fortsätter | H §11.5 s. 204 | `DGI-END-HISTORICAL`, `DGI-END-CONTINUING-V` |
| **Återtas** | `avslutad` | Z15C (`Z24`, `A74`) med samma LI och F325 som ett mottaget Z15 | `aktiv` | Avslutet tas bort; ingen ny rätt skapas. Kommer Z15C före originalet hålls det i korrelationskön; saknas originalet när kön löper ut: 42/226 och ingen återaktivering (E9) | H §11.3.9 s. 203; P26 Bil. 5 s. 141 | `DGI-END-CANCEL`, `Z1518-K-F226-ORIGINAL-NOTFOUND`; E9 |
| Inflytt korrigeras bakåt | `aktiv` | Nätet ändrar inflyttsdatum bakåt | `aktiv` | Värden från tidigare godkänt datum; periodgränsen flyttas inte automatiskt | H §11.3.8 s. 203 | `REV5-FLOW-04`, `DGI-END-CHANGED-MOVE` |
| Inflytt korrigeras framåt | – | Nätet ber om ny Z13 | `begärd` (ny) | Ny Z13 med rätt datum | H §11.3.8 s. 203 | `DGI-MOVE` |

Rapportstopp: nätet slutar rapportera vid nästkommande dygnsskifte efter att tillståndet avslutats. Det är en egen tidpunkt, skild från sändningsdag och F327 (E 12 kap. 10 § s. 31; `V31-TID-01`, `V49-PRO-R-STOPP-TID`).

## 3. Beslutstabell: får ett mätvärde tas emot, lagras och visas?

Gäller UTILTS E66 (25.A r5) till oss. Rollen i meddelandet (BPI `23-DDQ-E66-…` eller `23-DGI-E66-…`, underordnad roll i NAD) avgör vilken rätt som prövas. Period = observationens tid. Kontrollen görs per transaktion (`BD-05`: "pröva aktuell rätt per mottagande DGI, punkt, datatyp, ändamål, period och operation före och under rapporteringen"; `V49-PRO-R-TRANSFER`: "provisionera bara godkända punkter och perioder").

| # | Roll | Läge | Ta emot (kvittens) | Lagra | Visa och använda | Härledning |
|---|---|---|---|---|---|---|
| 1 | DGI | Anläggningen och perioden ligger inom ett `aktiv` tillstånd för oss | Positivt APERAK | Ja, märkt med F325 och syfte F323 | Ja, för tillståndets syfte | E 12 kap. 9 §; `BD-05`, `V49-PRO-R-TRANSFER` |
| 2 | DGI | Anläggningen är okänd för oss | UTILTS-ERR `E10` | Nej (bara råfil och diagnos) | Nej | U Bil. 2; `VU-09` |
| 3 | DGI | Anläggningen känd, men inget tillstånd eller perioden före F302 / efter slut | UTILTS-ERR `E50` (tillämpning av E14: E10 när anläggningen är okänd, E50 när den är känd men perioden ligger utanför; källan nämner inte tillstånd). Mottagna E66 i rollen DGI prövas mot tillstånd enligt Z14 | Nej | Nej | U Bil. 2; `VU-09`; E14 |
| 4 | DGI | Historiska värden och ett VH-tillstånd täcker perioden | Positivt APERAK | Ja | Ja | `DGI-Z13VH`, `DGI-Z14-YES` |
| 5 | DGI | Historiska värden men bara V-tillstånd med senare start | UTILTS-ERR `E50` (tolkning) | Nej | Nej | Tillståndets period styr; `DGI-VH-OVERLAP` |
| 6 | DGI | VH och V överlappar | Positivt APERAK för varje period som täcks | Ja, en gång per period | Ja | Historik levereras fram till V:s start; `V30-TID-KÄLLA-03` |
| 7 | DGI | Tillståndet avslutat; värdet gäller tid **inom** tillståndsperioden (sen leverans eller rättelse) | Positivt APERAK | Ja | Åtkomst, ny insamling och användning som förutsätter tillståndet stängs vid upphörandet; radering styrs av tillståndets raderingstidsstämpel när den finns. Öppen fråga (J1, till ägaren; lucklistan L-J1). Tills vidare: bara handläggare har åtkomst och ingen automatisk radering utöver raderingstidsstämpeln (D5, J1) | `V49-PRO-R-SLUT-PART` (GDPR-steg 3.2); D5, J1 |
| 8 | DGI | Tillståndet avslutat; värdet gäller tid **efter** slut | UTILTS-ERR `E50` (tolkning) | Nej | Nej | E 12 kap. 10 §; `V49-PRO-R-STOPP-TID` |
| 9 | DGI | `handläggning` (Z15C som väntar på original, okänd korrelation) | Positivt APERAK om transaktionen i övrigt är korrekt | Ja, spärrad | Nej, tills handläggningen avgjort. Sent godkännande (D11) ger aldrig visning, eftersom tillståndet är ogiltigt | Beslut 2026-12-05 (D11, E9, E13); `TE-04` |
| 10 | DGI | Energidelningstillstånd (S17 jan–mar eller S19) | Som rad 1–8 | Ja, kvartsvärden (`-T`) | Ja, för avdragsberäkning (rad 12) | `V48-UTILTS-R01`, `V48-UTILTS-R08` |
| 11 | DDQ och DGI | Samma bolag och anläggning med båda rollerna | Prövas var för sig | Två skilda serier med egna id | Var för sig, enligt rollens grund | `V48-UTILTS-R03` |
| 12 | DDQ | Avdrag för delad el i egen leverans (från 2027-01-01, även när bolaget saknar egen energidelningstjänst, 1a3) | Förvärvarens uttag kommer som DDQ-E66; inmatningen kommer som DGI-E66 bara om vi har tillstånd för produktionsanläggningen | Ja, råa observationer separat | Avdraget beräknas enligt 5.4 och ED-ANM-04, råvärdena ändras aldrig | ESF 13 kap. 11 §; `SF-24`, `V48-UTILTS-R08`; ED-ANM-04 |

E66 till DGI: `23-DGI-E66-T` (kvart) eller `-S`, F223 `E23`, underordnad roll `DGI`. Kvartsmätt dygnsavräknad anläggning: senast kl 09.00 dagen efter mätdygnet; normalt ett dygn = 96 kvartsvärden per transaktion (`V48-UTILTS-R09`, `V48-UTILTS-R14`). Utlämningen startar inom en kalendervecka från godkännandet eller från senare startdatum; vid byte av avräkningsmetod senast inom 40 kalenderdagar (E 12 kap. 8 § s. 30; `V30-TID-KÄLLA-11/12`).

## 4. 21 dagar – tre veckor från nätföretagets mottagande av Z13

| Fråga | Svar | Källa | Regel-ID |
|---|---|---|---|
| Vad säger reglerna | E: tillståndet är ogiltigt om kunden inte godkänt "inom tre veckor från det att berättigade parter meddelat nätföretaget". H: Z14 "inom 21 dagar" | E 12 kap. 10 § s. 31; H §10.2.1 s. 194, §11.3.2 s. 202 | `V30-TID-KÄLLA-05`, `V30-TID-KAT-01–03` |
| Omfattning | Treveckorsregeln gäller alla Z13 (Beslut 2026-12-05 (D11, E12)) | E 12 kap. 10 § tredje st. | D11, E12 |
| Startpunkt | När Z13 inkom till nätföretaget (EDI-ankomst). Inte positiv APERAK, inte kundens inloggning | E 12 kap. 10 § | `V30-TID-KÄLLA-05`, `TE-04`; Svk18 |
| Räknesätt | Tre veckor (21 kalenderdagar). Beslut 2026-12-05 (Svk18, härlett): dag 0 = dagen då Z13 inkom, slutdag samma veckodag tre veckor senare (lag 1930:173 1 §) | Svk18 | `V30-TID-KAL-05–07` |
| Helgflytt | Beslut 2026-12-05 (Ei2, härlett): lag 1930:173 2 § gäller; sista dag på lördag, söndag eller helgdag flyttas till nästa vardag | Ei2 | `V30-TID-KÄLLA-05` |
| Exempel (rena datumtillägg) | 2026-03-14 + 21 = 2026-04-04; 2026-10-12 + 21 = 2026-11-02; 2024-02-28 + 21 = 2024-03-20 | — | `V30-TID-KAL-05`, `-06`, `-07` |
| Tidszon | Svensk kalenderdag (Europe/Stockholm). PRODAT-tider på tråden är normaltid UTC+01 och måste räknas om | P26 §2.6 s. 45 | `V30-TID-KAL-01–04`, `V30-TID-KÄLLA-13` |
| Vår bevakning (DGI) | Vi känner inte nätets ankomsttid. Ankare = Gridex egen sändtid (accepterad SMTP-observation) som tidigaste kända tidpunkt, märkt som uppskattad. Förfallodag = ankare + 21 kalenderdagar. Ingen automatisk omsändning. Förfallen → manuell granskning | Svk18 (beslutat, härlett) | `V30-TID-SQL-05`, `V30-TID-SQL-06`, `V30-TID-BEV-01/03` |
| Vad nätet gör vid utgången | Inget godkänt: Z14N `A76`. Minst ett aktivt nej och resten obesvarat: Z14N `A13`. Minst en godkänd: positivt Z14 för de godkända | H §§11.3.4–11.3.5 s. 202 | `TF-22`, `V48-PRO-URVAL-OCH-NEJ` |
| Prövning av sent godkännande | Jämför Z14:s F326 (godkännandetid) med Z13:s ankomst + 21 dagar. F326 efter perioden: inget giltigt tillstånd; F326 inom perioden ger tillstånd även om Z14 kommer senare | E 12 kap. 10 § tredje st.; H §11.3.5 s. 202 | `TE-04`; Beslut 2026-12-05 (D11, E12) |
| Spärr för ny Z13 | En Z13 som inte godkänts, aktivt eller passivt, får begäras på nytt först när perioden löpt ut. Ny Z13 inom perioden avvisas inte med negativt APERAK; nätet svarar med Z14N A13. Tillkommande anläggning: ny Z13 får sändas direkt | H §11.3.2, §11.3.6 s. 202 | `V30-TID-KÄLLA-08`, `V30-TID-KÄLLA-10`; Svk18 |
| Skilj från andra frister | En kalendervecka för utlämning (E 12:8), 40 kalenderdagar vid byte av avräkningsmetod, nästa dygnsskifte vid avslut, tre veckor för uppgifter vid byte av energidelningsarrangemang (EML 14 kap. 23 §) | E 12 kap. 8, 10 §§; EML 14 kap. 23 § | `V30-TID-KÄLLA-11/12`, `V48-SE-R-ARRANGEMENT-SWITCH` |

## 5. Energidelning 2027

### 5.1 Tidslinje och profilval

| Datum | Rättsläge | PRODAT-profil | F223 vid energidelning | UTILTS | Regel-ID |
|---|---|---|---|---|---|
| t.o.m. 2026-12-31 | Ingen energidelning enligt EML | E2SE6A | – | E5SE5A, 25.A r5 | `V29-ÖVERGÅNG-01` |
| 2027-01-01–2027-03-31 | EML 14 kap. och ESF 13 kap. gäller | E2SE6A (26.A r4) | `S17` i Z13V/Z14V/Z15V/Z18V. `S18` får inte användas. Meddelandet bär ingen energidelningskod; systemet måste själv märka ärendet | Oförändrad | `V11`, `MSG-P-DELNING-26`, `V48-PRO-JAN`, `V48-B07`, `V29-ÖVERGÅNG-02/03` |
| 2027-04-01– | Oförändrat | E2SE7A (27.A r1) för all utgående PRODAT | `S19` i Z13S/Z14S/Z15S/Z18S. `S17`/`S18` används inte vid energidelning men finns kvar för ordinarie V/VH. Nekande är Z14N/`Z96`, återtag Z15C/`Z24` | Ingen ny version | `V12`, `MSG-P-DELNING-27`, `V48-PRO-APR`, `V48-UTILTS-R06` |
| 2027-04-01–04-14 | — | Mottagning av föregående profil E2SE6A godtas (två veckor) | — | — | `V04`, `V48-PRO-OVERGANG`, `V29-ÖVERGÅNG-04/05` |
| från 2027-04-15 | — | Endast E2SE7A | — | — | `V29-ÖVERGÅNG-06` |
| Äldre S17-tillstånd efter 2027-04-01 | — | Daterad regel med källa (Svk19, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-03 (`../LUCKLISTA.md`) och tas inte med nu. Tillfälligt val: S19 gäller utan undantag; nytt avslut sänds som Z18S/`S19`, E2SE7A och samma F325; S17 bevaras på gamla original; E2SE6A med S17 tas emot under två veckor. Z24 används bara för att annullera Z15, aldrig för att avsluta tillstånd | — | — | `BD-05`, `ENERGI-OLD-PERMISSION`; Svk19, Q16 |

Gemensamma krav vid energidelning (P26 §2.3 s. 36; P27 §2.3 s. 36): endast tidslängd 15 minuter (`DTM+354:15:806`) och mätmetod kvart (`Z04`). Gridex sänder `Z04` i Z13S och förväntar `Z04` och tidslängd 15 i Z14S; Beslut 2026-12-05 (Svk20, härlett): Z03 i Z13S avvisas inte av nätet (modell s. 33, §2.2 s. 20, Bilaga 5 s. 139–141), men Gridex tar aldrig emot Z13 och sänder alltid `Z04`, medan positivt Z14S ska ha `Z04` och `DTM+354:15:806`; ett mottaget Z14S med `Z03` avvisas inte men ger ingen tillståndseffekt förrän det handlagts; riktning F513 `E18` för anläggning vars energi delas, `E17` för anläggning som tar emot (vid behov), `E19` när samma kund har båda typerna hos nätet; F222 `D` (`V48-PRO-F222-KVART`, `ENERGI-QUARTER`, `ENERGI-DIRECTION`).

### 5.2 Roller

| Aktör | Vad den gör | Ediel | Regel-ID |
|---|---|---|---|
| Överlåtare | Elanvändare med produktions- eller lagringsanläggning som delar förnybar el. Energidelning får inte vara huvudsaklig verksamhet | Anmäler till sin elleverantör (ESF 13 kap. 3 och 6 §§); godkänner datatillgång på nätets Mina sidor | `V48-SE-R-MAIN-ACTIVITY`, `V48-SE-R-NOTIFY-TRANSFEROR`, `V48-B06` |
| Förvärvare (mottagare) | Elanvändare som tar emot delad el i en uttagspunkt med leveransavtal; samma elområde | Anmäler till sin eller sina elleverantörer (ESF 13 kap. 1, 5 §§), även upphörande (13 kap. 2 §) | `V48-SE-R-AREA`, `V48-SE-R-SUPPLY-AGREEMENT`, `V48-SE-R-NOTIFY-RECEIVER`, `V48-SE-R-NOTIFY-STOP` |
| Förvärvarens elleverantör (DDQ) | Tar emot anmälan, för register, gör avdrag kvart för kvart vid debitering. Behöver produktionsvärden: måste ha rollen energitjänsteföretag och provat Z13/Z14/Z15/Z18 | Z13 (V/S) som DGI; Z09F för kvartsmätning; Z09D för produktionsavtal som ska bestå | `V48-SE-R-DEDUCTION`, `V48-PROV-R01`, `V48-PRO-DATA-START`, `V48-AV-R05`, `V48-AV-R06` |
| Energitjänsteföretag (DGI) | Begär och tar emot mätvärden under tillstånd | Z13/Z14/Z15/Z18, E66 med `E23` | `ENERGI-DGI` |
| Organisatör | Utsedd av deltagarna för anmälan, avtal, fakturering m.m. Deltagare och den som äger/förvaltar > 6 MW räknas inte som organisatör | Fullmakt för anmälan prövas separat från rätt att ta emot mätvärden | `V48-SE-R-ORGANIZER`, `V48-PRO-ORGANISATOR`, `V48-AV-R07` |
| Nätföretag | Mäter, rapporterar till behöriga mottagare, ändrar avräkningsmetod vid behov | Z14/Z15, E66 | `V48-SE-R-MEASUREMENT-LEGAL` |
| Balansansvarig i inmatningspunkten | Någon ska ha åtagit sig balansansvaret där (EML 11 kap. 4 §); annars får delad el inte matas in och avdragsskyldigheten bortfaller. Gridex kräver en giltig balansansvarig per punkt och period och larmar annars (1a4) | – | `V48-SE-R-INJECTION-BRP`, `V48-AV-R09`; 1a4 |

### 5.3 Register hos elleverantören

| Krav | Innehåll | Källa | Regel-ID |
|---|---|---|---|
| Föra register | Uppdaterad information från anmälningarna om inmatnings- och uttagspunkter för delad el. Samma arrangemang kan finnas i flera leverantörers register. Ingen central Ediel-registertransaktion | ESF 13 kap. 9–10 §§; EML 14 kap. 8 § | `V48-SE-R-REGISTER` |
| Anmälningens innehåll | Mottagaranmälan: elområde, uppgift om överlåtarens huvudsakliga verksamhet, balansansvarig i inmatningspunkten, och när endera parten är juridisk person: anställda, omsättning och balansomslutning | ESF 13 kap. 5 § | `V48-SE-R-NOTIFY-RECEIVER`, `V48-B04` |
| Hushållsfallet | Anmälan även till den leverantör som har avtal med någon i mottagarens hushåll för anläggningen | ESF 13 kap. 1 § 2 st., 6 § | `V48-SE-R-NOTIFY-HOUSEHOLD` |
| Komplettering | Leverantören får begära komplettering om anmälan inte räcker för avdrag; under tiden bedöms avdragsundantaget | ESF 13 kap. 7–8 §§; EML 14 kap. 6 § 2 st. | `V48-SE-R-SUPPLEMENT` |
| Ingen Ediel-kvittens | Lagen ger ingen frist i dagar, ingen kvittenskod och ingen Ediel-form för anmälan, upphörande eller register | ESF 13 kap. 2, 4, 8, 10 §§ | `V48-SE-R-NOTIFY-STOP`, `V48-SE-R-DELEGATION` |
| Registerpost i Gridex | Arrangemang-id, överlåtare, förvärvare, inmatningspunkt (GSRN), uttagspunkt (GSRN), elområde, andel, giltig från/till, anmälningsdatum, BRP i inmatningspunkten, koppling till DGI-tillstånd F325 för produktionsvärdena, källanmälan. Hålls per ansvarigt juridiskt elhandelsbolag (Beslut 2026-12-05 (ED-ANM-03), se 5.6) | ESF 13 kap. 9 § | `ENERGI-LEGAL-PURPOSE`; ED-ANM-03 |

### 5.4 Avdrag kvart för kvart

Regel (Beslut 2026-12-05 (ED-ANM-04); andel per kvart: ESF 13 kap. 11 §; taket och att överskott inte regleras mot förvärvaren: Energiföretagens ”Energidelning – vägledning” 2026-09-21 s. 5–6, härlett med stöd i EML 14 kap. 6 § (”totala uppmätta förbrukning”); Ei får föreskriva beräkningsmetoden, ESF 13 kap. 12 §; `V48-SE-R-QUARTER`, `V48-AV-R01`, `SF-24`):

```
för varje kvart k i faktureringsperioden:
    tilldelning(k) = uppmätt_inmatning(k) × andel
    avdrag(k)      = min(tilldelning(k), uppmätt_uttag(k))        # taket: vägledningen s. 5–6 (härlett), ED-ANM-04
    ej_tillgodo(k) = tilldelning(k) − avdrag(k)                   # ger inget avdrag i annan kvart
    efter_avdrag(k)= uppmätt_uttag(k) − avdrag(k)
avdrag_period = Σ avdrag(k)
```

- Inmatning och uttag ska avse **samma faktiska kvart** (samma tidsintervall, inte samma klocketikett) (`V48-K11`, `V48-K14`, `V48-K15`).
- Råa observationer bevaras oförändrade; avdraget gäller elhandelns debitering, inte energiskatt eller nätavgift; balansansvaret i uttagspunkten ändras inte (`SF-24`, `V48-AV-R08`, `V48-AV-R10`).
- Saknas nödvändiga mätuppgifter gäller ingen avdragsskyldighet; skilj "saknas" från verifierad nolla (EML 14 kap. 6 § 2 st. 3; `V48-AV-R13`).
- Övriga undantag: delningen strider mot 14 kap. 1–3 §§, anmälan brister, inget balansåtagande i inmatningspunkten (EML 14 kap. 6 §; `V48-SE-R-DEDUCTION`).
- Överskott: den del av tilldelningen som överstiger uttaget ger inget avdrag och förs **inte** till en annan kvart; värden från olika kvartar blandas aldrig (ED-ANM-04).
- Avrundning, omfördelning mellan förvärvare och kompensation mellan aktörer saknar publicerad metod (`V48-AV-R12`, `V48-SE-R-DELEGATION`). Ersättning till överlåtaren för överskott är frivillig och ges bara enligt avtal (V48-AV-R02; vägledningen steg 7).

Kontrollfall (kWh per kvart; `Kontrollfall energidelning v48`):

| Fall | Inmatning | Andel | Uttag | Tillgodoräknat | Efter avdrag | Ej tillgodoräknat |
|---|---|---|---|---|---|---|
| `V48-K01` | 8 | 100 % | 11 | 8 | 3 | 0 |
| `V48-K03` | 8 | 100 % | 3 | 3 | 0 | 5 |
| `V48-K04` | 10 | 40 % | 9 | 4 | 5 | 0 |
| `V48-K06` | 10 | 40 % | 3 | 3 | 0 | 1 |
| `V48-K07` | 5 | 50 % | 0 | 0 | 0 | 2,5 |
| `V48-K08` | 0 | 75 % | 2 | 0 | 2 | 0 |
| `V48-K10` | 0,3 | 50 % | 0,1 | 0,1 | 0 | 0,05 |
| `V48-K11` | 10 i en kvart | 100 % | 10 i en annan kvart | 0 | 10 | 10 |
| `V48-K12` / `V48-K13` | 12 | 25 % / 75 % | 2 / 10 | 2 / 9 | 0 / 1 | 1 / 0 |
| ED-ANM-04 a | 8 | 25 % | 10 | 2 | 8 | 0 |
| ED-ANM-04 b | 8 | 25 % | 1 | 1 | 0 | 1 (förs inte till nästa kvart) |

Provfall i `SF-24`: 1,60 kWh uppmätt uttag och 0,20 kWh verifierad delad el ger 1,40 kWh elhandelsunderlag; observationen 1,60 kWh bevaras.

### 5.5 Mätvärdesflöde vid energidelning

| Steg | Meddelande | Kommentar | Regel-ID |
|---|---|---|---|
| 1 | Förvärvarens elleverantör behöver kvart i uttagspunkten | Z09F till nätet om punkten inte redan kvartsmäts | `V48-AV-R06` |
| 2 | Elleverantören saknar produktionsvärden (vägledningens scenario 3, 4, 6) | Z13 i rollen DGI (jan–mar Z13V/S17, från april Z13S/S19) med F513 `E18`; överlåtaren godkänner på Mina sidor | `V48-PRO-DATA-START`, `V48-B06` |
| 3 | Nätet bekräftar | Z14V/S17 eller Z14S/S19 med `Z04` och `15:806` | `ENERGI-Z14S` |
| 4 | Mätvärden | E66 `23-DGI-E66-T`, `E23`, roll DGI för inmatningen; ordinarie `23-DDQ-E66-T`, `E88` för uttaget | `V48-UTILTS-R03`, `V48-UTILTS-R13` |
| 5 | Avdrag | Kvart för kvart enligt 5.4 | `V48-AV-R01` |
| 6 | Upphörande | Z18 (V/S) när mottagandet upphört; nätet svarar Z15 | `V48-PRO-Z18-Z15` |
| Mottagningsplikt | Undantag när elanvändaren matar in el för att själv förbruka den inom energidelning, och för el som någon annan avtalat att ta emot (från 2027-01-01) | EML 12 kap. 13 § andra st.; `V48-SE-R-RETURNS`; 1a3 |

### 5.6 Elhandelsbolagets skyldigheter från 2027-01-01: anmälan, register och avdrag (ED-ANM-01–04)

Skyldigheterna gäller från 2027-01-01 för varje elhandelsbolag, oberoende av om bolaget själv erbjuder energidelning som organisatör eller tjänsteleverantör. Kommersiell start är inte beslutad (Öppen fråga till ägaren: datum och roll, 1a3), men avdrag enligt ED-ANM-04 görs även när bolaget saknar egen energidelningstjänst (Beslut 2026-12-05 (1a3); EML 14 kap. 6 § med lagens fyra undantag; SFS 2026:1282 1 §). Ingen Ediel-transaktion, frist eller kvittenskod finns för anmälan eller register.

| ID | Status | Regel | Källa | Testkrav |
|---|---|---|---|---|
| ED-ANM-01 | Beslut 2026-12-05 | **Kundanmälan och upphörande.** Elhandelsbolaget tar emot (a) kundens anmälan om att kunden tar emot delad el (till kundens elleverantör eller elleverantörer), (b) i hushållsfallet anmälan till den elleverantör som har avtal med någon i kundens hushåll när den delande produktions- eller lagringsanläggningen ligger på den fastigheten, (c) överlåtarens anmälan till sin eller sina elleverantörer och (d) kundens anmälan när mottagandet upphör. Anmälan kan göras av deltagaren själv eller av en organisatör av energidelning som deltagarna utsett (EML 14 kap. 9 § första st. 1); organisatören ska ha icke-diskriminerande och transparenta villkor (14 kap. 10 §) och räknas inte som organisatör om den själv deltar i samma delning. Varje anmälan registreras med typ, avsedd elleverantör, kundens roll, eventuell organisatör och berörda punkter, per ansvarigt juridiskt elhandelsbolag. | ESF 13 kap. 1–3 §§; EML 14 kap. 6 och 9–10 §§ | Anmälan som mottagare, i hushållsfallet, som överlåtare och om upphörande registreras var för sig och i rätt bolag; en anmälan till ett bolag syns aldrig i ett annat; en anmälan via organisatör registreras med organisatören. |
| ED-ANM-02 | Beslut 2026-12-05 | **Innehåll och komplettering.** Mottagarens anmälan valideras mot innehållskraven i ESF 13 kap. 5 §: elområdet där produktions- eller energilagringsanläggningen som den delade elen matas in från finns och elområdet där uttagsanläggningen finns (första st. 1 a–b); om överlåtaren har energidelning som huvudsaklig kommersiell eller yrkesmässig verksamhet; balansansvarig part i inmatningspunkten; när någon part är juridisk person antal anställda, omsättning och balansomslutning per år, lämnat på heder och samvete. Uppgifterna prövas mot villkoren i EML: elen ska komma från förnybara energikällor, även via energilager anslutet till produktionsanläggningen (1 kap. 3 §); delningen får bara ske inom samma elområde (14 kap. 3 §); överlåtaren får inte ha energidelning som huvudsaklig kommersiell eller yrkesmässig verksamhet (14 kap. 1 §); en elanvändare med fler än 250 anställda och omsättning över 50 miljoner euro eller balansomslutning över 43 miljoner euro får inte delta om anläggningarna sammanlagt överstiger 6 MW (14 kap. 2 §); delad el tas bara ut i en uttagspunkt med elleveransavtal (14 kap. 4 §). Bryter delningen mot 14 kap. 1–3 §§ registreras anmälan. Elhandlaren behöver inte göra avdrag (elmarknadslagen 14 kap. 6 §). Gridex driftval: inget avdrag, handläggning (Beslut 2026-12-05 (ED-ANM-02)). Överlåtarens anmälan och hushållsfallet anger att anläggningen används för energidelning och att inmatad el är delad. När en ofullständig anmälan inte kan ligga till grund för avdrag begärs komplettering. Ei:s bemyndiganden i 13 kap. 4, 8 och 10 §§ bevakas. | ESF 13 kap. 4–8 och 10 §§; EML 1 kap. 3 §, 14 kap. 1–4 och 6 §§ | Anmälan utan balansansvarig i inmatningspunkten, eller utan uppgifter om juridisk person när sådan finns, ger begäran om komplettering; komplett anmälan godtas; anläggningar i olika elområden eller en elanvändare över storleksgränsen ger inget avdrag och går till handläggning (Gridex driftval; avdrag behöver inte göras enligt 14 kap. 6 §). |
| ED-ANM-03 | Beslut 2026-12-05 | **Register.** Elhandelsbolaget håller ett aktuellt register över inkomna anmälningar och berörda inmatnings- och uttagspunkter. Varje registerpost är kopplad till källanmälan, har giltighet och hålls separat per elhandelsbolag. Samma arrangemang kan finnas i flera leverantörers register. | ESF 13 kap. 9 § | Registret visar gällande poster per bolag och datum; anmält upphörande avslutar posten utan att historiken raderas. |
| ED-ANM-04 | Beslut 2026-12-05 | **Avdrag per kvart.** tilldelning = uppmätt inmatning i kvarten × kundens andel (ESF 13 kap. 11 §); andelen bestäms i parternas avtal och registreras hos elleverantören, och lagen kräver inte att den är fast; avdrag = min(tilldelning, uppmätt uttag i samma kvart), härlett ur Energiföretagens vägledning s. 5–6; den del av tilldelningen som överstiger uttaget ger inget avdrag och regleras inte mot förvärvaren; kvar att fakturera = uttag − avdrag. Avdraget behöver inte göras om (1) delningen strider mot EML 14 kap. 1–3 §§ (huvudsaklig verksamhet, storföretag över 6 MW, olika elområden), (2) anmälan saknas, (3) mätuppgifterna saknas eller (4) ingen har balansansvar för inmatningspunkten (14 kap. 6 § andra st.). Ei får föreskriva beräkningsmetoden (ESF 13 kap. 12 §). | ESF 13 kap. 11–12 §§ (andel); Energiföretagens vägledning 2026-09-21 s. 5–6 (taket, härlett); EML 14 kap. 6 § | Se räkneexemplet nedan och 96 (GF-09). |

**Räkneexempel (ED-ANM-04), en kvart:**

| Fall | Uttag | Inmatning | Andel | Tilldelning | Avdrag = min(tilldelning, uttag) | Kvar att fakturera | Överskott (förs inte vidare) |
|---|---|---|---|---|---|---|---|
| a | 10 kWh | 8 kWh | 25 % | 8 × 0,25 = 2 kWh | min(2, 10) = 2 kWh | 10 − 2 = 8 kWh | 0 kWh |
| b | 1 kWh | 8 kWh | 25 % | 2 kWh | min(2, 1) = 1 kWh | 1 − 1 = 0 kWh | 1 kWh, ger inget avdrag i nästa kvart |

Värden från olika kvartar blandas aldrig: inmatning i kvart k och uttag i kvart k+1 ger inget avdrag (jämför `V48-K11`).

## 6. Elproducentens utsedda företag (öppen fråga Svk21)

| Uppgift | Vad som är styrkt | Källa | Regel-ID |
|---|---|---|---|
| Rättsgrund | På elproducentens begäran ska nätföretaget rapportera mätresultat enligt 10 kap. 1 § till ett företag som producenten utsett. Gäller från 2027-01-01; 2026 års rättsgrund hålls separat | EML 10 kap. 1, 3–4 §§; lag 2026:1282 1 § | `REV4-FLOW-08` (rad `MSG-U-E66`), `V48-SE-R-MEASUREMENT-LEGAL` |
| Ediel | Nätet ska rapportera producentens mätvärden via Ediel till det utsedda företaget och ta emot företagets anmälningar via Ediel om start och avslut av rapporteringen | E 7 kap. 12 § 3–4 st. s. 15 | – |
| Vad som ska registreras | Producenten, utsedd juridisk mottagare, den dokumenterade begäran och aktuellt mätomfång | — | `REV4-FLOW-08` |
| Vad som inte får antas | Att det utsedda företaget är elhandlaren, ett transportombud eller innehavare av ett DGI-tillstånd enligt E 12 kap. Inget godkännande på Mina sidor och ingen treveckorsfrist anges | — | `REV4-FLOW-08` |
| Roll | Rapportering till det utsedda företaget sker till rollen energitjänsteföretag (DGI) | H 26B §7 s. 141 | Svk21 |
| Öppet | Öppen fråga (Svk21, till Svenska kraftnät; lucklistan L-Svk21): görs anmälan enligt E 7 kap. 12 § med Z13/Z18, och gäller då kundens godkännande och 21-dagarsfristen | — | Svk21, Q20 |
| Hantering tills svar finns | Tillfälligt driftval (tolkning, ej uttrycklig): start begärs med PRODAT Z13 (normalt riktning `E19`, kunden väljer anläggningar) och avslut med Z18 som för övriga berättigade parter, men elanvändarens godkännande och 21-dagarsfristen ärvs inte automatiskt från 12 kap. Flödet byggs och testas i testprofil men aktiveras inte skarpt förrän processen är bekräftad. Mottagna E66 i rollen DGI prövas mot tillstånd enligt Z14 (rad 3 i beslutstabellen ger E50) | P26 §2.6 SG14/CAV s. 74 | `REV4-FLOW-08`; Svk21 |

## 7. Öppna frågor och beslut

Status följer [BESLUT.md](BESLUT.md).

| # | Fråga | Regel / tills vidare | ID |
|---|---|---|---|
| 1 | Räknesätt och helgflytt för 21 dagar, en kalendervecka och tre veckor | Beslut 2026-12-05 (Ei2, härlett): kalenderdagar; veckofrist slutar samma veckodag (1 §); sista dag på lördag, söndag eller helgdag flyttas till nästa vardag (2 §) | Ei2 |
| 2 | Startpunkt för 21 dagar och spärren vid upprepad Z13 | Beslut 2026-12-05 (D11, E12): från att Z13 inkom till nätet. Beslut 2026-12-05 (Svk18, härlett): dag 0 = mottagningsdagen, och ny Z13 först när fristen gått ut, även efter aktivt Z14N A13; Gridex sändtid som uppskattad startpunkt när nätets mottagningstid saknas | D11, E12, Svk18 |
| 3 | Z14 med godkännande efter tre veckor | Beslut 2026-12-05 (D11, E12): inget giltigt tillstånd, handläggning, ny begäran | D11, E12 |
| 4 | E50 för värden utanför tillstånd | Tillämpning av E14 (E10 okänd anläggning, E50 känd anläggning utanför perioden) | E14 |
| 5 | Hur länge värden får användas efter upphört tillstånd | Öppen fråga (J1, till ägaren; lucklistan L-J1). Tills vidare: åtkomst stängs vid upphörande; bara handläggare; ingen automatisk radering utöver raderingstidsstämpeln | J1, J2, D5 |
| 6 | Avslut av S17-skapat energidelningstillstånd efter 2027-04-01 | Daterad regel med källa (Svk19, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-03 (`../LUCKLISTA.md`) och tas inte med nu. Tillfälligt val: Z18S/S19 med samma F325; Z24 aldrig för avslut | Svk19, Q16 |
| 7 | Mätmetod vid energidelning (Z03 i exemplet i P27 Bilaga 5) | Beslut 2026-12-05 (Svk20, härlett): Gridex sänder `Z04`; Z03 i Z13S avvisas inte av nätet (Gridex tar aldrig emot Z13); positivt Z14S kräver `Z04` och 15:806, och Z14S med `Z03` ger ingen tillståndseffekt förrän handlagts | Svk20 |
| 8 | Överskott, avrundning och kompensation vid energidelning | Beslut 2026-12-05 (ED-ANM-04): överskott ger inget avdrag och regleras inte mot förvärvaren (Energiföretagens vägledning s. 5–6, härlett). Avrundning och kompensation: inget automatiskt avdrag utöver regeln i 5.4 | ED-ANM-04 |
| 9 | Elproducentens utsedda företag | Öppen fråga (Svk21, till Svenska kraftnät; lucklistan L-Svk21). Tills vidare: Z13/Z18 byggs och testas, aktiveras inte skarpt | Svk21, Q20 |
| 10 | Kommersiell start av energidelning (organisatör eller tjänsteleverantör) | Öppen fråga till ägaren (1a3). Skyldigheterna i 5.6 gäller ändå från 2027-01-01 | 1a3, ED-ANM-01–04 |
