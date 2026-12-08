Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar Versionsval (V03, V04, V11–V15, V46-EDIEL, V48-EDIEL), PRODAT 27A varianter, PRODAT 27A övergång (PV-001–PV-012), PRODAT 27A APERAK, PRODAT 27A per undertyp, Arkiv: Leverantörsbyte över årsskiftet, Källbesked för byte v46 (V46-B01–V46-B10), Arkiv: Energidelning januari och april, Källbesked energidelning v48 (V48-B01–V48-B13), Versionsskifte energidelning (V29-ÖVERGÅNG-01–06), Arkiv: Z03L LK profiler 2027 (V23-GUIDE-*), Certifikat och kryptering (CERT-NYUTFÄRDANDE), Flöden och byggregler (BD-01, BD-03, FT-01–FT-17, GT7-01–GT7-11, RT-14, T-39, VT-26), Meddelanden och undertyper (MSG-P-DELNING-26/27).

# 99 Ändringar 2027

Vad som ändras för elhandelsföretag (DDQ) och energitjänsteföretag (DGI) under 2027, i datumordning, och exakt vilka meddelandefält som berörs. Förkortningar för källor som i 00_kuvert_och_transport.md. **L** = elmarknadslagen (SFS 2026:1281), **IL** = lag om införande (SFS 2026:1282), **F** = elsystemförordningen (SFS 2026:1522), **EU** = förordning (EU) 2026/855.

## 1. Tidslinje

| Datum | Ändring | Påverkar meddelanden? | v52-ID |
|---|---|---|---|
| 2026-05-06 | EU 2026/855 träder i kraft | Nej | V46-B03 |
| 2026-07-01 | EDI-avtal 2026 tas i bruk | Nej (avtal) | T-39 |
| **2026-12-31** | EU 2026/855 art. 3 och 12 med bilagan (referensmodell för det tekniska bytet, 24 timmar) tillämpas. Den registreras med eget datum och ändrar inte de svenska fristerna (E23) | Nej (separat referensmodell) | FT-01, GT7-01; E23 |
| **2027-01-01** | Ellagen ersätts av elmarknadslagen; mätförordningen och förordning 2023:242 ersätts av elsystemförordningen; EIFS gäller oförändrade (Ei6); EDI-avtal 2026 gäller alla aktörer; SFS 2026:1849 ger Ei behörighet, föreskriftsrätt och rapporteringsansvar för EU 2026/855; mottagningsplikt enligt L 12 kap. 13 § (1a3); krav på balansansvarig i leveranspunkten och, vid energidelning, i inmatningspunkten (1a4) | Z04L inom 24 h från nätets mottagning (branschbesked, E23/Svk38); uppsägning samma dag (Svk37); inga fält ändras | V11, V46-B01, GT7-02, GT7-04, GT7-05, VT-26, FT-03, FT-04; Ei6, E23, Svk37 |
| **2027-01-01** | Energidelning tillåten enligt lag; elhandelsbolaget tar emot anmälningar, för register och gör avdrag per kvart (ED-ANM-01–04), oberoende av kommersiell start (1a3) | Z13/Z14/Z15/Z18 med `S17` i E2SE6A; anmälan och register har ingen Ediel-transaktion | V11, FT-07, FT-08, MSG-P-DELNING-26; ED-ANM-01–04 |
| 2027-01-01 – 2027-06-30 | Övergångsregler för anvisade elavtal och förlorat balansansvar | Inga nya fält | V13, FT-05 |
| **2027-01-07** | Nya systemcertifikat utfärdas med 2 års giltighet | S/MIME-certifikat | V15, CERT-NYUTFÄRDANDE |
| **2027-04-01** | PRODAT/APERAK 27.A, `E2SE7A`; energidelning med `S19` | UNH/0057, fält 223, 217, 508, 513 | V03, V12, PV-001–PV-012 |
| 2027-04-01 – 2027-04-14 | Mottagning av föregående `E2SE6A` (två veckor) | UNH/0057 vid mottagning | V04, PV-002, FT-09 |
| **2027-07-01** | Sistahandsleverantör ersätter anvisad leverantör på elmarknaden. Z04A används bara när elhandlaren förlorat sitt balansansvar och det inte återställts (Svk5) | Z04A (`Z26`) får ny innebörd; ingen ny UNH-kod | V14, PV-008; Svk5 |
| 2027-07-01 | Svensk mappning av EU 2026/855 rapporteras (senast) | Nej | GT7-04 |
| 2028-01-14 | CA-certifikat V2 upphör | S/MIME-kedja | CERT-CA-GILTIGHET |

UTILTS (`E5SE5A`, 25.A r5) och CONTRL (`EDIEL2`) ändras inte under 2027 (V48-B01, V09).

---

## 2. Lagbytet 2027-01-01

### 2.1 Vad som byts

| Före | Från 2027-01-01 | Följd för Gridex | v52-ID | Källa |
|---|---|---|---|---|
| Ellagen (1997:857) | Elmarknadslagen (2026:1281) | Versionsbind laghänvisningar i regler och kundtexter | V11, VT-26 | IL |
| Mätförordningen (1999:716), förordning (2023:242) | Elsystemförordningen (2026:1522); 10 kap. 9 § behåller tim-/kvartsrätten | Fakturafrister enligt nya 12 kap. 10 § | FT-10, VT-26 | F |
| EIFS 2025:1 m.fl. | Gäller **oförändrade** (Ei:s besked) och uppdateras successivt; versionsstyrs när Ei ändrar dem. Paragrafhänvisningar till ellagen och mätförordningen mappas inte automatiskt till den nya lagen | Alla EIFS-frister i 95 gäller; regelutfallet dagen före och dagen efter 2027-01-01 är oförändrat | GT7-05; Ei6 | Ei föreskriftsregister; SFS 2026:1522 övergångsbestämmelser p. 1–2; SFS 2026:1282 |
| – | EIFS 2026:8 (nätets information till elanvändare) tillämplig | Påverkar inte Ediel | VT-26 | |
| EDI-avtal 2016 | EDI-avtal 2026 gäller alla aktörer | Registrera avtalsversion per bolag | T-39 | Edielportalen |
| Ingen ny Ediel-version vid årsskiftet | PRODAT `E2SE6A` gäller till 2027-03-31 | – | V11, V46-B08 | T §2.2 s. 19 |

### 2.2 Leverantörsbyte (EU 2026/855 och svensk branschväg)

| Regel | Innehåll | Fält/meddelande | v52-ID | Källa |
|---|---|---|---|---|
| EU art. 3, bilaga III.1 | Tekniskt byte steg 1.13–1.19 (begäran, validering, resultat, notifiering, registrering) inom **24 timmar**, varje arbetsdag, från 2026-12-31. Framtidsdaterat 1.19 ingår i 24 timmar från 1.13. Separat referensmodell med eget datum; ändrar inte de svenska fristerna (E23). | Z03L → APERAK → Z04L/Z05L; svensk mappning av alla steg öppen | FT-01, GT7-01, V46-B03, V46-B04 | EU art. 3, 12, bilaga III.1 |
| Svensk branschväg | Från 2027-01-01: APERAK på Z03L inom 30 min; vid godkänd Z03L **Z04L inom 24 timmar** från nätets mottagning (branschbesked, inte föreskrift; H 26B s. 69 anger fortfarande tre dagar) | PRODAT Z04L (`223=Z22`) | GT7-02, V46-B01, BD-03; E23, Svk38 | Energiföretagen 2026-09-04 |
| Framförhållning | Z03L fortsatt senast 14 dagar före önskad start (tidigast 14 månader) | Fält 210 (`DTM+92`) | FT-03, V46-B02 | H §10.2.1 s. 192 |
| L 12 kap. 3 § | Möjlighet till övertagande senast 14 dagar från anmälan (motsvarar ellagen 9 kap. 2 §) | – | GT7-03 | L |
| L 12 kap. 7 § | Byte inom tre veckor från kundens begäran | – | V46-B02 | L |
| L 12 kap. 2 § | Kunden ska ha nätavtal när leveransavtalet ingås; EIFS tillåter bevakad fullständig anmälan i väntan på registrering | Z03LK | V46-B10 | L |
| EU bilaga III.2 | Annullering bara innan ny leverans startat; efter start = nytt ärende | Z03C / Z04C / Z05C | FT-02, RT-14 | EU bilaga III.2 |
| Profil | Den vid sändningen giltiga (`E2SE6A` vid årsskiftet, `E2SE7A` från 2027-04-01) | UNH/0057 | V46-B08 | T §1.4 |

Gridex-ändring (E23): från 2027-01-01 räknas 24 timmar för Z04L från att nätet tog emot Z03L vid godkänt byte. Gridex bevakar från egen sändtid för Z03L, märkt som uppskattad, i löpande timmar utan helgflytt och aldrig från APERAK. Kom Z03L till nätet senast 2026-12-31 gäller tre dagar från mottagen Z03L/LK (H 26B s. 69). Vid osäkerhet om vilken frist som gäller larmar Gridex vid den tidigaste av de två. Daterad regel med källa (Svk38, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-02 (`../LUCKLISTA.md`) och tas inte med nu.: påverkar helger 24-timmarsfristen, gäller tre dagar eller 24 timmar för Z03L mottagen före 2027-01-01, och gäller 24 timmar även Z05L. Larm vid passerad frist, kontakta nätet. Samma regel i 12, 13 och 95. Prov: Z03L sänd 2026-12-31 23:30 och 2027-01-01 00:10, 24 timmar över helg och över övergång till sommar- och vintertid (se 96, GF-05).

### 2.3 Uppsägning samma dag (L 12 kap. 12 §)

Från 2027-01-01 ska en elleverantör som säger upp ett leveransavtal samma dag anmäla uppsägningen till systemansvarig. Inget Ediel-meddelande är definierat; Z08H (hävning) kan inte ensam mappa plikten (FT-04). Daterad regel med källa (Svk37, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-01 (`../LUCKLISTA.md`) och tas inte med nu. Tillfälligt val: systemet registrerar uppsägningsdag, mottagarbindning, svarslogg och bevakning till slutet av samma civila dag men sänder inget nytt meddelande förrän kanal, typ och fält är publicerade eller skriftligt bekräftade. Uppsägningen prövas först mot L 12 kap. 25 § (obesvarat klagomål eller utomrättslig tvist om grunden, med lagens undantag), och leveransplikten enligt 12 kap. 10 § fortsätter tills en upphörandegrund inträder. Prov: uppsägning 2026-12-31 och 2027-01-01.

### 2.4 Balansansvar och anvisade avtal (2027-01-01 – 2027-06-30)

* Förlorat balansansvar kan återställas inom **10 vardagar, högst 15 kalenderdagar** från dagen efter att elhandlaren tog/kunde ta del av första underrättelsen (L 11 kap. 21–22 §§). Nytt balansansvar gäller från dagen efter att systemansvarig tog emot meddelandet. Uteblir återställande gäller införandelagens tillfälliga anvisning (FT-05). Ediel: Z09B (`223=Z27`) enligt process; inga nya fält.
* Anvisade elavtal under övergången följer IL 21–24 §§ (V13). Spara anvisningsdag, kundinformation, villkor och startdag. Z04A är ordinarie anvisningsrutin till och med 2027-06-30 (Svk5).
* Från 2027-01-01 krävs att någon har åtagit sig balansansvaret i leveranspunkten (L 11 kap. 2 §, med undantaget i 22 § första stycket) och, vid energidelning, i anläggningens inmatningspunkt (4 §). Gridex modellerar en konfigurerad extern balansansvarig per bolag, roll, nätområde och giltighetsperiod, kräver en giltig balansansvarig per punkt och period och larmar annars (Beslut 2026-12-05 (1a4)).

---

## 3. Energidelning

### 3.1 Rättslig grund (från 2027-01-01)

* Energidelning av förnybar el inom samma elområde; deltagarvillkor, leveransavtal vid uttag och balansansvar vid inmatning prövas (L 14 kap.; V48-B02).
* Elleverantör som behöver mätvärden för energidelning ska ha **rollen energitjänsteföretag** och använder Z13, Z14, Z15 och Z18 (P27 §2.3 s. 36).
* Elleverantören tar emot anmälningar (mottagare, hushållsfallet, överlåtare, upphörande), för register över dem och gör **avdrag kvart för kvart** i debiteringen: avdrag = min(inmatning × andel, uttag i samma kvart), där andelen avtalas och taket kommer från Energiföretagens vägledning 2026-09-21 s. 5–6 (härlett); överskott regleras inte mot förvärvaren (F 13 kap. 11 §; L 14 kap. 6 §; V48-B04, V48-B11, GT7-09; Beslut 2026-12-05 (ED-ANM-01–04), se 24 §5.6). Skyldigheten gäller oberoende av om bolaget själv erbjuder energidelning (1a3).
* Mottagningsplikten för produktion (L 12 kap. 13 §) gäller från 2027-01-01, med undantag för egen förbrukning inom energidelning och el som någon annan avtalat att ta emot (1a3).
* Särskilda regler för organisatör med faktureringsuppdrag (L 14 kap. 11–23 §§; GT7-10, V48-B05).
* 6 MW-gränsen och "stor elanvändare" (V48-B03).

### 3.2 Ediel januari–mars 2027 (`E2SE6A`, 26.A)

| Fält | Värde vid energidelning | v52-ID | Källa |
|---|---|---|---|
| UNH/0057 (312) | `E2SE6A` | MSG-P-DELNING-26 | P §2.6 s. 43 |
| UNB/0026 (311) | `23-DGI-PRODAT` | ES-32 | T §5.2.3 s. 28 |
| 223 Transaktionstyp | `S17` (`S18` används inte vid energidelning) | V48-B07, FT-08 | P §2.3 s. 36 not 1 |
| 508 Tidslängd / 217 Mätmetod | 15 minuter / kvart | FT-08 | P §2.3 |
| Z14N | `Z96`; Z15C `Z24` | MSG-P-DELNING-26 | |
| UTILTS E66 till DGI | `23-DGI-E66-T`, fält 223 = `E23` | V48-B10 | U §3.6.11 s. 40–41 |

Energidelningen syns inte i koden; den identifieras genom behörigt affärsunderlag (V48-B07).

### 3.3 Ediel från 2027-04-01 (`E2SE7A`, 27.A) – fält för fält

Nya varianter: Z13S, Z14S, Z15S, Z18S (`S19`). Ordinarie mätvärdesåtkomst behåller Z13V/VH (`S17`/`S18`) (MSG-P-DELNING-27, PV-004).

| Fält | Segment | Z13S (DGI → nät) | Z14S (nät → DGI) | Z15S (nät → DGI) | Z18S (DGI → nät) | Ändring mot 26.A | v52-ID |
|---|---|---|---|---|---|---|---|
| 312 Version | UNH/S009/0057 | `E2SE7A` | `E2SE7A` | `E2SE7A` | `E2SE7A` | Ny kod | PV-001 |
| 311 BPI | UNB/0026 | `23-DGI-PRODAT` | samma | samma | samma | Oförändrad | MSG-P27-* |
| 202 Funktion | BGM/1001 | `Z13` | `Z14` | `Z15` | `Z18` | – | |
| 223 Transaktionstyp | CCI++Z13 / CAV | `S19` | `S19` | `S19` | `S19` | **Ny kod S19**; S17/S18 används inte vid energidelning | PV-004 |
| 217 Mätmetod | CCI++Z04 / CAV | R. **Gridex sänder `Z04`** (P27 §2.3: bara mätmetod 15 minuter vid energidelning) | R: `Z04` väntas. Mottaget Z14S med `Z03`: ingen avvisning, ingen tillståndseffekt förrän handlagt (Svk20) | – | – | `Z03` i Z13S är tillåten (Svk20: modellen s. 33, §2.2 s. 20, Bilaga 5 s. 139–141); kravet i §2.3 gäller utfallet i positivt Z14S (`Z04` och 15:806) | PV-005, FT-16, V12; Svk20 |
| 508 Tidslängd | DTM+354 | utelämnas | R: `DTM+354:15:806` | – | – | Bara 15 minuter | PV-005 |
| 222 Rapporteringsfrekvens | CCI++Z12 / `CAV+:::D` | R (önskad) | R | – | – | Oförändrad | PV-005 |
| 513 Riktning | CCI++Z22 / CAV | `E18` delande produktion; `E17` mottagande förbrukning (vid behov); `E19` kombination/ej spec. (t.ex. delar med sig själv) | bekräftat objekts riktning | – | – | Förtydligat i 27.A.1 | PV-006 |
| 506 Energiprodukt | CCI++Z14 / `CAV+::::8716867000030` | R | R | – | – | – | |
| 322 Status | CCI++Z23 | – | `A74` | enligt Z15 | – | – | PV-007 |
| 323 Syfte | CCI++Z24 | R (B71–B76) | samma som Z13 | – | – | – | |
| 324 Orsak | CCI++Z25 | – | – | R (`B77`–`B80`, `E37` vid utflytt) | R (`B77`–`B80`; `B80` vid DGI:s uppsägning; aldrig `E37`) | – | E30, Svk6 |
| 302 Rapportstart | DTM+90 | R | R | – | – | – | |
| 326 Tillståndets tidsstämpel | DTM+693 | – | R | enligt Z15 | – | – | |
| 327 Upphör | DTM+164 | – | – | R | R | – | PV-011 |
| 226 Ärendereferens | RFF+LI | eget LI | Z13:s LI | Z18S:s LI när Z15S svarar på Z18S | eget LI | – | MSG-P27-Z15S |
| 325 Tillståndets id | RFF+Z09 | – | R | R (känt) | R (känt) | Avslut av S17-tillstånd skapat före 2027-04-01: Z18S med `S19`, E2SE7A och känt 325 (Svk19, öppen) | PV-011; Svk19 |
| 209 Anläggnings-id | LIN | utelämnas | R per objekt | R | R | – | |
| Z14N | `CAV+Z96`, `A76`/`A13` | | nekad delning | | | Oförändrad | PV-007 |
| Z15C | `CAV+Z24` | | | annullering | | Oförändrad | PV-007 |

Källa: P27 §§2.1–2.3 s. 14–15, 36, modeller s. 33–36, §2.6 s. 65–67, 74, bilaga 4 s. 124, bilaga 5 s. 139–143.

### 3.4 PRODAT-APERAK 27.A

Oförändrade fält (A204, A205, A901, A255, A207–A209, A226, A902–A905); ny profilkod `APERAK:D:96A:UN:E2SE7A`. Svar på ett original över gränsen: Z14 i E2SE7A godtas som svar på ett verifierat öppet Z13 i E2SE6A (Beslut 2026-12-05 (E21)). Positiv APERAK på Z13S har ingen A209 (P27-AP-*, PV-012).

### 3.5 Exempel – Z13S från Gridex (DGI) efter 2027-04-01

```edifact
UNA:+.? '
UNB+UNOC:3+33333:ZZ+22222:ZZ+270615:1000+GX0000002701++23-DGI-PRODAT++1'
UNH+1+PRODAT:D:97A:UN:E2SE7A'
BGM+Z13+GXZ13S20270615001+9+AB'
DTM+137:202706150859:203'
DTM+ZZZ:1:805'
NAD+FR+33333:160:SVK+++++++SE'
NAD+DO+22222:160:SVK+++++++SE'
LIN+1'
DTM+90:202707010000:203'
CCI++Z04'
CAV+Z04'
CCI++Z12'
CAV+:::D'
CCI++Z13'
CAV+S19'
CCI++Z14'
CAV+::::8716867000030'
CCI++Z22'
CAV+E18'
CCI++Z24'
CAV+B72'
RFF+ANJ:DELNING-AVT-1'
RFF+LI:GXLS20270615001'
NAD+UD+5560000001:SE1:260++Exempelbolaget AB+++++SE'
UNT+24+1'
UNZ+1+GX0000002701'
```

UNB-tiden 10.00 är lokal sommartid; `DTM+137` 08.59 är normaltid (UTC+01).

### 3.6 Exempel – Z14S till Gridex (DGI)

```edifact
UNA:+.? '
UNB+UNOC:3+22222:ZZ+33333:ZZ+270615:1803+N2706150042++23-DGI-PRODAT++1'
UNH+4+PRODAT:D:97A:UN:E2SE7A'
BGM+Z14+NZ1420270615042+9+AB'
DTM+137:202706151702:203'
DTM+ZZZ:1:805'
NAD+FR+22222:160:SVK+++++++SE'
NAD+DO+33333:160:SVK+++++++SE'
LIN+1++735999000000000037:::9'
DTM+90:202707010000:203'
DTM+354:15:806'
DTM+693:202706151700:203'
CCI++Z04'
CAV+Z04'
CCI++Z12'
CAV+:::D'
CCI++Z13'
CAV+S19'
CCI++Z14'
CAV+::::8716867000030'
CCI++Z22'
CAV+E18'
CCI++Z23'
CAV+A74'
CCI++Z24'
CAV+B72'
RFF+Z05:TES'
RFF+LI:GXLS20270615001'
RFF+Z09:TILL0001'
NAD+UD+5560000001:SE1:260++Exempelbolaget AB+++++SE'
NAD+IT+735999000000000037::9+++Solvägen 3+Exempelstad++11144+SE'
UNT+30+4'
UNZ+1+N2706150042'
```

Gridex kontrollerar: `S19` med `E2SE7A`, `Z04` och `15:806`, LI = egen Z13S, tillstånds-id `TILL0001` sparas, riktning `E18` för produktionsanläggningen.

### 3.7 Negativt exempel – S19 före 2027-04-01

Gridex får aldrig sända `S19` i `E2SE6A` (PV-004). Ett nätföretag som tar emot en sådan Z13 svarar med objektfel på fält 223:

```edifact
UNA:+.? '
UNB+UNOC:3+22222:ZZ+33333:ZZ+270320:1005+NAPS19001++23-DGI-PRODAT++1'
UNH+1+APERAK:D:96A:UN:E2SE6A'
BGM+++34'
DTM+137:202703201004:203'
RFF+ACW:GXZ13S20270320001'
NAD+FR+22222:160:SVK+++++++SE'
NAD+DO+33333:160:SVK+++++++SE'
ERC+42::260'
FTX+AAO++223::260+Felaktigt Transaktionstyp (undertyp) S19'
RFF+LI:GXLS20270320001'
UNT+10+1'
UNZ+1+NAPS19001'
```

Gridex: tillstånd skapas inte; larm; rätta till `S17` (januari–mars) eller vänta till 2027-04-01 och sänd ny Z13S med nytt BGM-id.

---

## 4. PRODAT 27.A från 2027-04-01 (alla varianter)

| Fält / ändring | 26.A r4 | 27.A r1 | Gridex-åtgärd | v52-ID | Källa |
|---|---|---|---|---|---|
| 312 / UNH/0057 PRODAT | `E2SE6A` | `E2SE7A` | Sänd `E2SE7A` från 2027-04-01 00:00 (sändtid); ta emot `E2SE6A` t.o.m. 2027-04-14; från 2027-04-15 ger `E2SE6A` BGM 27 och 42/312 (Beslut 2026-12-05 (Svk13, härlett)) | PV-001, PV-002, V23-GUIDE-11; D9, Svk13 | P27 s. 42; T §1.4 s. 4 |
| A312 / APERAK UNH/0057 | `E2SE6A` | `E2SE7A` | Svar på mottaget original: använd den då aktuella profilen; korrelation över gränsen enligt E21 (aktörer, miljö, LI, punkt och period) | P27-AP-UNH0057; E21 | P27 s. 99 |
| Omsändning | – | Sändtidens version | Bevara originalets profil; ny 203 efter negativ APERAK (E10) | PV-003; D9 | T §1.4 |
| 223 | – | `S19` (Z13/Z14/Z15/Z18) | se 3.3 | PV-004 | P27 bilaga 4 s. 124 |
| 223 `Z26` text | Anvisad leverantör | Anvisad leverantör / sistahandsleverantör | se 5 | PV-008 | P27 s. 15 |
| 513 | E17/E18/E19 | Samma koder; förtydligat vid energidelning | se 3.3 | PV-006 | P27 §2.3 |
| Z06E efter Z09E | – | Text förtydligad; Z05LK kan komma som separat information vid utflytt | Ingen fältändring | PV-009 | P27 bilaga 1 |
| 228/251 långa namn | – | Rekommendation: sammanfoga två 3036-komponenter med blanksteg vid 34 tecken i första | Visningsregel, ingen valideringsregel | PV-010 | P27 bilaga 3 s. 119 |
| Övriga fält och APERAK-koder | – | Oförändrade | – | PV-012 | P27 §§3.1–3.5 |
| Gas (`E2SE6B`) | – | Oförändrad | – | V06 | |

Byggkrav: kodvalet för `E2SE7A` ska finnas före 2027-04-01, så att mottagning och utgående sändning från och med 2027-04-01 använder `E2SE7A` och inte `E2SE6A` (V23-GUIDE-05, -07). Gridex kodläge står i Arkiv: Gridex nuläge och är ingen byggregel.

Prov: dag före (2027-03-31), dag 1 (2027-04-01), dag 14 (2027-04-14), dag 15 (2027-04-15) för både sändning och mottagning (V04, V23-GUIDE-*, V29-ÖVERGÅNG-*). S19-specifika prov i Edielportalen hör till apriländringen för deltagande aktörer (V48-B13).

---

## 5. Sistahandsleverantör från 2027-07-01

| Regel | Innehåll | Fält/meddelande | v52-ID | Källa |
|---|---|---|---|---|
| Begrepp | "Anvisad leverantör" ersätts av "sistahandsleverantör" på elmarknaden; kvar på gasmarknaden | 223 `Z26` (Z04A) | V14, PV-008 | P27 §1.7 s. 8, §2.1 s. 15 |
| Rutiner | Rutinerna för sistahandsleverantör skiljer sig helt från anvisad leverantör (se Handboken, väntas 2027-04-01) | – | V14 | P27 §2.1 s. 15 |
| Mottagning av Z04A | "Ett PRODAT Z04A gällande sistahandsleverantör bör avvisas om inte förutsättningarna att ta emot PRODAT Z04A är uppfyllda." Från 2027-07-01 används Z04A bara när elhandlaren förlorat sitt balansansvar och det inte återställts (L 11 kap. 22–28 §§; konkurs ensam utlöser inte). Ingen felkod anges: Daterad regel med källa (Svk5, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-04 (`../LUCKLISTA.md`) och tas inte med nu. Tillfälligt val: kan Gridex konstatera att förutsättningarna saknas sänds negativt APERAK 42/223 (härledd), annars handläggning. Till och med 2027-06-30 tas Z04A alltid emot | Z04A, fält 223 och 260 (`giltigt omr.id där leverantören är anvisad leverantör / sistahandsleverantör`) | PV-008; Svk5 | P27 §2.1 s. 15, bilaga 4 s. 125 |
| Övertagande vid bristande balansansvar | Efter systemansvarigs anmälan; sistahandsleverantören tar över leveransen (L 11 kap. 26–28 §§); 100 000 kWh påverkar kundens fria avtalsval | Z04A | V14, FT-06 | L 11 kap. 26–33 §§ |
| Leverans på elanvändarens begäran | Område och förväntad årsförbrukning under 100 000 kWh | – | V14 | L 12 kap. 4–6 §§ |
| Anvisat avtal 2027-06-30 | Från 2027-07-01 byts villkoren hos befintlig elhandlare till erbjudande i marknadsfört utbud; pris per kWh inte bundet; uppsägningstid högst 14 dagar; information snarast efter juni (IL 25–26 §§). Samma elhandlare – inget leverantörsbyte i Ediel. | Inget meddelande | FT-06, V14 | IL 25–26 §§ |
| Ediel-version | **Ingen ny UNH-kod i juli** | – | V14 | P27 §1.7 |

---

## 6. Certifikat från 2027-01-07

| Fält/objekt | Före | Efter | Gridex-åtgärd | v52-ID | Källa |
|---|---|---|---|---|---|
| Systemcertifikat (S/MIME, PRODAT) `validity` | 5 år | **2 år** för certifikat utfärdade från 2027-01-07 | Förnyelse vartannat år; beställ minst 2 veckor före `notAfter`; äldre certifikat behåller 5 år | V15, CERT-NYUTFÄRDANDE, T-25 | T A.3.3 s. 45–46 not 4–5, A.4.8 s. 54 not 6 |
| Omfattning | Ändringsloggen §1.6 nämner bara PRODAT-krypteringscertifikat | Löptexten gäller alla EDI-systemcertifikat – löptexten följs | – | CERT-NYUTFÄRDANDE | T §1.6 s. 6 |
| CA V2 | – | Upphör 2028-01-14; V3 (sha-256, 4096 bit) finns sedan 2022 | Installera V3-rot och dess CRL (CDP V3) | VW-14, CERT-CA-GILTIGHET | T A.3.3–A.3.4 s. 45–47 |
| Mottagning | – | Hantera två egna certifikat under överlapp | Dekryptera med nyaste först | CERT-OVERLAP | T A.3.2.3 s. 45 |

Ingen ändring i MIME, CMS-algoritmer (3DES/RSA) eller LDAP-katalog.

---

## 7. Öppna frågor och beslut inför 2027

Status följer [BESLUT.md](BESLUT.md). Datumgränserna testas enligt [96_verifieringsfall.md](96_verifieringsfall.md).

| # | Fråga | Regel / tills vidare | ID |
|---|---|---|---|
| 1 | Meddelande för uppsägning samma dag (L 12 kap. 12 §) | Daterad regel med källa (Svk37, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-01 (`../LUCKLISTA.md`) och tas inte med nu. Tillfälligt val: registrera dag, mottagarbindning, svarslogg och bevakning; inget meddelande | Svk37, Ei5 |
| 2 | Förutsättningar och felkod för att avvisa Z04A för sistahandsleverantör | Daterad regel med källa (Svk5, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-04 (`../LUCKLISTA.md`) och tas inte med nu. Tillfälligt val: till och med 2027-06-30 tas Z04A alltid emot; från 2027-07-01 kontrolleras fält 260 (giltigt nätområde där mottagaren är sistahandsleverantör, P27 Bilaga 4 s. 125), och 42/223 sänds när förutsättningarna uppenbart saknas, annars handläggning | Svk5 |
| 3 | Avslut av energidelningstillstånd skapat med `S17` före 2027-04-01 | Daterad regel med källa (Svk19, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-03 (`../LUCKLISTA.md`) och tas inte med nu. Tillfälligt val: S19 utan undantag; eget Z18 från 2027-04-01 är Z18S med `S19` och känt 325; Z24 aldrig för avslut | Svk19, Q16 |
| 4 | Begäran och svar på var sin sida av 2027-04-01 | Beslut 2026-12-05 (E21): svar i då aktuell profil; korrelation på aktörer, miljö, LI, punkt och period | E21 |
| 5 | Z04L 24 timmar: helger, ärenden över årsskiftet och Z05L | Daterad regel med källa (Svk38, se BESLUT.md); det som källan inte anger för 2027 står i lucklistan L27-02 (`../LUCKLISTA.md`) och tas inte med nu. Tillfälligt val: E23 (se 2.2) | E23, Svk38 |
| 6 | `Z03` eller `Z04` i fält 217 vid energidelning | Beslut 2026-12-05 (Svk20, härlett): Gridex sänder `Z04`; Z03 i Z13S avvisas inte av nätet (Gridex tar aldrig emot Z13); positivt Z14S kräver `Z04` och 15:806, och Z14S med `Z03` ger ingen tillståndseffekt förrän handlagt | Svk20 |
| 7 | Avrundning och rättelse av energidelningsavdrag | Beslut 2026-12-05 (ED-ANM-04) för taket och överskottet; avrundning dokumenteras per kund | ED-ANM-04, V48-B11 |
| 8 | Kommersiell start av energidelning | Öppen fråga till ägaren (1a3). Skyldigheterna enligt ED-ANM-01–04 gäller ändå från 2027-01-01 | 1a3 |
| 9 | EIFS efter lagbytet | Enligt källa (Ei6): gäller oförändrad; versionsstyrs | Ei6 |
| 10 | Certifikat från 2027-01-07 | Nya systemcertifikat har 2 års giltighet (T §1.6, Bilaga A.3.3 s. 45, A.4.8 s. 54) och förnyas vartannat år; ett certifikat räcker för ombudsadressen (Beslut 2026-12-05 (Svk35, härlett)) | Svk35 |

## Omgång 4 (v54): regler för 2027 med källstöd och luckor

Frågor om 2027 som saknar svar i källan tas inte med nu. Den daterade regeln med källa gäller; det som saknas står i `../LUCKLISTA.md` (L27-01–L27-04).

| ID | Gäller från | Regel | Källa |
|---|---|---|---|
| N27-01 | 2026-12-31 | EU 2026/855 art. 3 gäller elföretag från 2026-12-31. Bytesflödet ska kunna mappas mot referensmodellens steg 1.13–1.19 (TSO-DSO-vägledningen 2026-07 s. 10–11). Mappningen av steg 1.17 och helgberäkningen kan ändras efter Ei:s rapport senast 2027-07-01 (se N27-17 och lucklistan L27-02). | EU 2026/855 art. 1.1, 3 och 12; TSO-DSO Final Guidance Document 2026-07 s. 10–11 |
| Svk38 | 2027-01-01 | Från 2027-01-01 ska Z04L sändas inom 24 timmar från mottagen Z03L om bytet godkänns (Energiföretagen/Elmarknadsutveckling "Tekniskt leverantörsbyte på 24 h" 2026-09-04, branschbesked; ETG 2026, ediel.se Portal/Document/3376 och 3377). Exempel ur källan: Z03L mottagen tisdag kl. 09.00 ger Z04L senast onsdag kl. 09.00. Z03L lämnas fortfarande senast 14 dagar före start, och starten sker vid dygnsskifte. EU 2026/855 art. 3 tillämpas från 2026-12-31 och anger tekniskt byte inom 24 timmar (art. 1). Kom Z03L till nätet senast 2026-12-31 gäller tre dagar enligt H 26B s. 69. Gridex bevakar i löpande timmar från egen sändtid för Z03L, märkt som uppskattad, och aldrig från APERAK. Helg, årsskifte och hur Z05L mappas mot steg 1.17 anges inte entydigt i källan; ETG 2026-04-28 §5 ("oavsett dag i veckan") och TSO-DSO-vägledningen 2026-07 s. 10–11 ("on any working day") säger olika (lucklistan L27-02). | Elmarknadsutveckling 'Tekniskt leverantörsbyte på 24 h' 2026-09-04 (energiforetagen.se, hämtad 2026-12-05); Svensk Elmarknadshandbok 26B (2026-10-01) §4.1 s. 69 — Citat: Det innebär att Z04L ska skickas inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns; EU 2026/855 art. 3 (tillämpas från 2026-12-31); ETG 2026-04-28 (ediel.se Portal/Document/3368) §5; TSO-DSO Final Guidance Document 2026-07 s. 10–11 |
| Svk37 | 2027-01-01 | Från 2027-01-01 ska en elleverantör som säger upp ett avtal om leverans av el i en uttagspunkt samma dag anmäla uppsägningen till den systemansvariga (elmarknadslagen 12 kap. 12 §). Ei har bemyndigande att meddela föreskrifter om anmälan (elsystemförordningen 12 kap. 24 § p. 1) men har inte publicerat kanal eller format. Systemet registrerar uppsägningsdag, mottagare och bevakning till slutet av samma dag och kräver en manuell rutin med kvitto och tidsstämpel; inget Ediel-meddelande sänds automatiskt. Uppsägningen prövas först mot 12 kap. 25 §, och leveransplikten enligt 12 kap. 10 § fortsätter tills en upphörandegrund inträder. Kanal och format står i lucklistan (L27-01). | SFS 2026:1281 12 kap. 12 §; SFS 2026:1282 1 §; SFS 2026:1281 12 kap. 10 och 25 §§; SFS 2026:1522 12 kap. 24 § p. 1; Ei:s föreskriftsregister för el (senaste EIFS 2026:10, hämtat 2026-12-05) |
| N27-04 | 2027-01-01 | En elleverantör som avser medverka i energidelning behöver rollen energitjänsteföretag och godkänt test av PRODAT Z13, Z14, Z15 och Z18 för att bli godkänd på Edielportalen, från 2027-01-01. Energidelningsflöden spärras för ett bolag utan godkännande. | ETG 2026-10-27 (ediel.se Portal/Document/3380) §4.1 s. 3 |
| N27-05 | 2027-01-01 | Mellan 2027-01-01 och 2027-03-31 bär PRODAT ingen egen energidelningskod: tillståndet används med S17 och E2SE6A (P 26.A r4 §2.3 s. 36 med fotnot 1). Systemet märker själv energidelningsärenden, med bara kvart (15 min) och anläggningstyp produktion, förbrukning eller "Ej spec.". | P 26.A r4 §2.3 s. 36 och fotnot 1; ETG 2026-10-27 s. 3 |
| N27-07 | 2027-01-01 | Delad el får bara matas in om någon har balansansvar i inmatningspunkten (elmarknadslagen 11 kap. 4 §). Detta valideras före energidelningsavdrag. | SFS 2026:1281 11 kap. 4 § |
| N27-08 | 2027-01-01 | Från 2027-01-01 får el bara levereras i en leveranspunkt där det finns balansansvar, utom under fristen i 11 kap. 22 § (elmarknadslagen 11 kap. 2 §). | SFS 2026:1281 11 kap. 2 och 22 §§ |
| Svk21 | 2027-01-01 | Rapportering till ett företag som elproducenten utsett sker till rollen energitjänsteföretag (DGI); tillfälligt driftval (tolkning, ej uttrycklig): start begärs med PRODAT Z13 (normalt riktning E19, kunden väljer anläggningar) och avslut med Z18 som för övriga berättigade parter, men elanvändarens godkännande och 21-dagarsfristen ärvs inte automatiskt från 12 kap.; flödet byggs och testas men aktiveras inte skarpt förrän processen är bekräftad, och mottagna E66 i rollen DGI prövas mot tillstånd enligt Z14. Lagstöd från 2027-01-01: elmarknadslagen (SFS 2026:1281) 10 kap. 4 § och elsystemförordningen (SFS 2026:1522) 10 kap. 18 § (ersätter förordning 1999:716 9 a §). Varken lag eller förordning ställer formkrav på producentens utnämning. | Svensk Elmarknadshandbok 26B (2026-10-01) §7 s. 141; PRODAT/APERAK 26.A rev 4 §2.6 SG14/CAV s. 74; EIFS 2025:1 7 kap. 12 § — Citat: Rapportering sker i så fall till elanvändaren, elproducenten och/eller de energitjänsteföretag som elanvändaren eller elproducenten utsett. / I PRODAT Z13 används, förutom vid energidelning, normalt ”ej specificerat”, kod E19; SFS 2026:1281 10 kap. 4 §; SFS 2026:1522 10 kap. 18 § |
| EIFS26-8-05 | 2027-01-01 | Från 2027-01-01 ska nätföretaget visa mätvärden för elanvändaren i två år, i aktuell tid och med val av aggregering (EIFS 2026:8 5 kap. 1–2 §§). Kravet riktar sig till nätföretaget; Gridex i rollerna DDQ och DGI ställer inga motsvarande krav i Ediel-flödet. v54 hade bara 4 kap. 4 §. | EIFS 2026:8 5 kap. 1–2 §§ (gäller från 2027-01-01) |
| N27-11 | 2027-04-01 | Från 2027-04-01 sänds PRODAT och PRODAT-APERAK med UNH-version E2SE7A (P 27.A r1). E2SE6A tas emot till och med 2027-04-14 (tvåveckorsregeln). Vid omsändning används den version som gäller när meddelandet skickas, om inget annat avtalats bilateralt (T 24.A r7 §1.4 s. 4; se D9). | P 27.A r1 framsida och §2.3; T 24.A r7 §1.4 s. 4 och UNH-tabellen §2.2; EdielNews 2325 |
| Svk19 | 2027-04-01 | Från 2027-04-01 använder energidelningsmeddelandena Z13S, Z14S, Z15S och Z18S transaktionstyp S19 och profilen E2SE7A, och S17 och S18 används inte vid energidelning (P 27.A r1 §2.3 s. 36; ETG 2026-10-27 s. 3). Under två veckor från att en ny anvisning börjar gälla hanteras även den närmast föregående, och vid omsändning gäller den version som gäller när meddelandet skickas (T 24.A r7 §1.4 s. 4). Z24 används bara för att annullera Z15. Hur påbörjade S17-ärenden och redan skickade Z18V ska hanteras efter övergången anges inte i källan (lucklistan L27-03). | PRODAT/APERAK 27.A rev 1 (2026-11-04, gäller fr.o.m. 2027-04-01) §2.3 s. 36, ändringslogg 27.A.0 s. 8, Bilaga 4 s. 124; PRODAT/APERAK 26.A rev 4 (2026-11-04) §2.3 s. 36 och not 1; Generella tekniska regler 24.A rev 7 (2026-12-03) §1.4 s. 4 — Citat: Transaktionstyp S19 (start eller slut av energidelning) används vid energidelning, S17 och S18 används ej (P27 s. 36) |
| Q16 | 2027-04-01 | Från 2027-04-01 hör ordinarie E2SE7A med S19 till Z18S och Z15S vid energidelning. Fält 325 ska avse det befintliga tillståndet. Z15 återger 226 från Z18 när den besvarar denna. Z24 används inte för att avsluta tillstånd (P 27.A r1 §2.3 s. 36, Bilaga 4 s. 124). Hur påbörjade S17-ärenden ska hanteras efter övergången står inte i källan; det står i lucklistan (L27-03) och tas inte med nu. | P 27.A rev 1 §2.3 s. 36, Bilaga 4 s. 124; P 26.A rev 4 §2.3 s. 36 |
| Svk5 | 2027-07-01 | Till och med 2027-06-30 är Z04A från nätföretaget vid anvisning en ordinarie rutin som sänds senast tre dagar efter att leveransen påbörjats och som alltid tas emot (H 26B §4.1.2 s. 74; SFS 2026:1282 1 § och 21 §). Från 2027-07-01 används Z04A bara i undantagsfall, när elhandlaren har förlorat sitt balansansvar och det inte har återställts (elmarknadslagen 11 kap. 22–28 §§; konkurs hindrar återställning enligt 23 § men är inte ensam utlösare), och en Z04A för sistahandsleverantör bör avvisas om förutsättningarna inte är uppfyllda (P 27.A r1 §2.1 s. 15; ETG 2026-10-27, ediel.se Portal/Document/3380 s. 3). Från 2027-07-01 kontrolleras fält 260: områdes-id ska vara ett giltigt nätområde där mottagaren är sistahandsleverantör, och fel ger ERC 42 med A904 260 (P 27.A r1 Bilaga 4 s. 125). Felkod och styrkande när den materiella grunden saknas anges inte i källan (lucklistan L27-04). | Svensk Elmarknadshandbok 26B (2026-10-01; senaste utgåvan enligt elmarknadshandboken.se, hämtad 2026-12-05) §4.1.2 s. 74 och §4.1 s. 69–72 (hävning); PRODAT/APERAK 26.A rev 4 (2026-11-04) §2.6 s. 67 (DE 7111); PRODAT/APERAK 27.A rev 1 (2026-11-04, gäller fr.o.m. 2027-04-01) §2.1 s. 15, Bilaga 4 s. 125 (fält 260 i Z04A) och ändringslogg 27.A.0 s. 8; Elmarknadsutveckling/Energiföretagen ”Anvisningsleverantör och anvisning (Z04A) avskaffas” 2026-09-04, hämtad 2026-12-05; SFS 2026:1282 1 § — Citat: Enligt mätföreskriften ska elnätsföretaget anmäla till det anvisade elhandelsföretaget … senast tre dagar efter att leveransen påbörjats … Det görs genom att elnätsföretaget skickar en Z04A (H s. 74); SFS 2026:1281 11 kap. 22–28 §§; SFS 2026:1282 15–26 §§ |
| N27-14 | 2027-07-01 | Anvisade avtal som finns kvar vid utgången av juni 2027 får villkor ur utbudet, högst 14 dagars uppsägningstid och inget pris bestämt för en viss tidsperiod (lag 2026:1282 25 §). | SFS 2026:1282 25 § |
| N27-15 | 2027-07-01 | Kunden informeras så snart som möjligt efter utgången av juni 2027 i fyra punkter: avvecklingen, de nya villkoren, utbudet med priser och var oberoende jämförelse finns (lag 2026:1282 26 §). | SFS 2026:1282 26 § |
| N27-16 | 2027-07-01 | Om Gridex blir leveransskyldig sistahandsleverantör från 2027-07-01 gäller elmarknadslagen 11 kap. 29–31 §§ (information, högst 14 dagars uppsägning, inget tidsbestämt pris) och 12 kap. 4 och 6 §§ (leverans på begäran under 100 000 kWh och fritt val ur utbudet). | SFS 2026:1281 11 kap. 29–31 §§, 12 kap. 4 och 6 §§ |
| N27-17 | 2027-07-01 | Ingen systemkrav: Ei rapporterar nationell praxis senast 2027-07-01 (EU 2026/855 art. 9.4; elsystemförordningen 10 kap. 40 § enligt SFS 2026:1849). Mappningen av steg 1.17 och helgberäkningen kan ändras därefter. | EU 2026/855 art. 9.4; SFS 2026:1849 10 kap. 40 § p. 2 |

| Lucka | Gäller | Vad som saknas | Tillfälligt val |
|---|---|---|---|
| L27-01 | Svk37, Ei5 | Kanal, meddelande och format för elleverantörens anmälan samma dag till den systemansvariga (elmarknadslagen 12 kap. 12 §). Ei har bemyndigande (elsystemförordningen 12 kap. 24 § p. 1) men ingen föreskrift är publicerad. | Uppsägningsdag, mottagare och bevakning registreras; manuell rutin med kvitto och tidsstämpel; inget Ediel-meddelande sänds automatiskt. |
| L27-02 | Svk38, E23 | Hur 24-timmarsfristen tillämpas vid helg och över årsskiftet, och hur Z05L mappas mot steg 1.17. ETG 2026-04-28 §5 ("oavsett dag i veckan") och TSO-DSO-vägledningen s. 10–11 ("on any working day") säger olika. | Löpande 24 timmar utan helgflytt från 2027-01-01, räknat från egen sändtid för Z03L (märkt som uppskattad); tre dagar för Z03L som kom till nätet senast 2026-12-31; larm vid den tidigaste fristen. |
| L27-03 | Svk19, Q16 | Hur påbörjade S17-ärenden och redan skickade Z18V ska hanteras när Z15 eller avslut kommer efter övergången till S19 och E2SE7A. Testdatan (TGT PRODAT el 4-0-5, ESCO-provet 9.1.2) är S17-baserad och avgör inte frågan. | Z18S med S19, E2SE7A och samma tillstånds-id i 325; E2SE6A med S17 tas emot under två veckor (till och med 2027-04-14); påbörjade S17-ärenden hanteras manuellt. |
| L27-04 | Svk5 | Vilken ERC och vilket A903/A904 som gäller när förutsättningarna för sistahandsleverantör saknas, och hur mottagaren styrker felet. P 27.A §2.1 säger bara "bör avvisas". | Fält 260 kontrolleras (ERC 42, A904 260, källstöd i P 27.A Bilaga 4 s. 125). När förutsättningarna uppenbart saknas: ERC 42 med A904 223 (härlett, inte uttryckligt); annars handläggning. |
