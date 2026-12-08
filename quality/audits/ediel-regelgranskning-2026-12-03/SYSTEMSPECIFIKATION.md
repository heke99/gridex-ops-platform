# Systemspecifikation: ett system som hanterar Ediel för elhandelsföretag och energitjänsteföretag

Fristående specifikation, skriven ur källorna. Den beskriver hur ett system ska vara byggt och jämför inte med någon befintlig kod. Läget är 2026-12-03.

**Roller som täcks:** elhandelsföretag (rollkod DDQ) och energitjänsteföretag (rollkod DGI) på elmarknaden. Systemet är multi-tenant: flera juridiska bolag, ett bolag kan ha båda rollerna, test och produktion hålls isär.

**Källor och förkortningar**

| Kort | Dokument |
|---|---|
| T | Ediel-anvisning Generella tekniska regler, 24.A rev 6 (2026-02-20) |
| P | Ediel-anvisning PRODAT och APERAK, 26.A/16.B rev 4 (2026-11-04), giltig fr o m 2026-04-01 |
| P27 | Samma, 27.A rev 1, giltig först fr o m 2027-04-01 |
| U | Ediel-anvisning UTILTS & APERAK, 25-A-5 (2026-10-01) |
| UX | UTILTS exempelsamling per objekt, E5SE5A rev 1 (exempel, inte bindande) |
| AI | AI-listan, 14-A-3, giltig fr o m 2025-10-01 |
| H | Svensk Elmarknadshandbok 26B (2026-10-01) |

**Vad som inte är täckt.** Specifikationen bygger på de avsnitt som är lästa. Följande är inte läst och måste kompletteras innan bygget anses fullständigt: UTILTS fälttabeller per meddelandetyp (U §3.7) och segmentbeskrivning (U §3.9) utöver det som framgår av exemplen; U §3.6.13 och §3.6.15; H kap. 4 (leverantörsbytesprocessen i detalj), kap. 6–7 utöver §7.1.10 och kap. 10.1; mätföreskriften i original; testhandledningarna (TGT/AGT). Gasmarknaden, NBS/XML mot eSett, MSCONS, DELFOR och ECP ligger utanför. Där en regel inte är belagd står det "ej belagt".

---

## 1. Grundprinciper

1. **En källa per regel.** Varje regel i systemet pekar på dokument, version och avsnitt. Anvisningarna ändras i april och oktober och revideras däremellan, så källutgåva och giltighetsdatum ska vara data som går att byta utan kodändring i regelmotorn.
2. **Version väljs efter datum, inte efter kod.** UNH-koden (t.ex. `E5SE5A`) är densamma för flera utgåvor. Vilken utgåva som gäller avgörs av mottagnings- respektive sändtidpunkt.
3. **Råfilen sparas först, orörd.** Inget tolkas förrän de mottagna byten är lagrade tillsammans med mottagningstid och transportuppgifter. All senare behandling ska kunna göras om från råfilen.
4. **Tre kontrollnivåer, tre svar.** Syntax → CONTRL. Anvisning → APERAK. Funktion/lagring → UTILTS-ERR (bara UTILTS). En nivå får inte låna kontroller från en annan (T §2.1.2).
5. **Minsta enhet för beslut.** CONTRL gäller hela överföringen. APERAK på PRODAT gäller varje anläggning. APERAK och UTILTS-ERR på UTILTS gäller varje transaktion.
6. **Ett beslut, en gång.** Ett sänt positivt APERAK får inte följas av ett negativt, och tvärtom (T §2.2). Kvittensbeslutet ska därför vara beständigt innan kvittensen sänds, och en ombearbetning ska återge samma kvittens.
7. **Stoppa hellre än gissa.** Kan bolag, roll, miljö eller rätt till anläggningen inte avgöras entydigt hålls ärendet för manuell hantering. Det får inte leda till en negativ kvittens som påstår att avsändaren gjort fel.
8. **30 minuter.** CONTRL normalt inom 3 minuter och senast 30 minuter; APERAK, UTILTS-ERR och PRODAT Z02 inom 30 minuter från att filen var mottagaren tillhanda (T §2, §2.1, §2.2). Allt i mottagningskedjan ska därför vara automatiskt.

---

## 2. Aktörer, identitet och bolagsmodell

### 2.1 Identitet

- Ett företag har **ett** Ediel-id oavsett antal roller och marknader (T §5.1). Femsiffrigt id anges med kvalificerare `ZZ`, GLN med `14`, EIC med `ZZZ` (T §4.2). I PRODAT används femsiffriga id om inget annat avtalats (P §4.4).
- Ett **ombud** kan sköta trafiken. Ombudets id står då i UNB, medan den juridiska parten står i NAD (T §5.2.2). Systemet ska därför alltid hålla isär *teknisk part* (UNB) och *juridisk part* (NAD FR/DO i PRODAT, NAD MS/MR i UTILTS).
- Aktören ska ha EDI-avtal med Svenska kraftnät och vara registrerad på Edielportalen med aktuell SMTP-adress (T §5.2.1, §7.3–7.4).

### 2.2 Roll

Rollen anges i UNB Application Reference (T §5.2.3):

| Flöde | Värde |
|---|---|
| PRODAT som elhandelsföretag | `23-DDQ-PRODAT` |
| PRODAT som energitjänsteföretag | `23-DGI-PRODAT` |
| UTILTS | `23-<roll>-<meddelandetyp>-<T eller S>`, t.ex. `23-DDQ-E66-T`, `23-DGI-E66-T` |

`T` betyder kvarts- eller timvärden, `S` månads- eller årsvärden. I UTILTS ska rolldelen vara samma kod som i `NAD+<roll>` och meddelandetypen samma som i BGM. Kvittenser (CONTRL, APERAK, UTILTS-ERR) återger originalets Application Reference oförändrad.

### 2.3 Bolagsmodell

Varje post i systemet bärs av nyckeln **(bolag, miljö, roll)**. Därav följer:

| Objekt | Nyckel för unikhet |
|---|---|
| Mottagen överföring | bolag, miljö, avsändarens id, UNB-referens |
| Mottaget meddelande | överföring + UNH-referens |
| PRODAT-meddelande | bolag, miljö, avsändare, BGM-id |
| PRODAT-ärende | bolag, miljö, roll, motpart, ärendereferens |
| UTILTS-transaktion | bolag, miljö, avsändare, BGM-id, transaktions-id |
| Mätvärde | bolag, miljö, roll, anläggning, register/produkt, period, revision |
| Tillstånd | bolag, miljö, nätägare, tillståndets id |
| Egen utgående referens | bolag, miljö |

Samma referens, kund-id eller anläggnings-id hos två bolag ska aldrig kunna träffa varandra. Samma anläggning kan dessutom finnas hos ett och samma bolag i två roller (leverans som elhandelsföretag, tillstånd som energitjänsteföretag) och ska då vara två skilda rättighetsgrunder.

### 2.4 Mottagande bolag avgörs så här

1. Miljö: från mottagande adress, och den ska stämma med testflaggan i UNB (se 4.2). Stämmer de inte hålls filen.
2. Juridisk mottagare: NAD DO (PRODAT) eller NAD MR (UTILTS).
3. Teknisk mottagare: UNB. Ska vara bolagets eget id eller dess registrerade ombud.
4. Roll: Application Reference, som ska vara en roll bolaget har i den miljön och som meddelandetypen tillåter.
5. Exakt ett bolag ska uppfylla 1–4. Noll eller flera → håll.

Enligt P §3.2 ska ett PRODAT till fel mottagare besvaras med negativt APERAK (applikationsfel). Det förutsätter att systemet faktiskt är den adresserade parten; en fil som inte kan knytas till något eget bolag hålls.

---

## 3. Transport

| Krav | Regel | Källa |
|---|---|---|
| Kanal | SMTP. En bilaga per mail; bilagan är exakt en överföring (UNB–UNZ). | T §3.1, Bilaga A.1.1 |
| MIME | `Content-Type: application/EDIFACT`, `Content-Transfer-Encoding: base64`. Multipart är inte tillåtet. | T Bilaga A.1.1 |
| Filinnehåll | Inga inledande styrtecken, inga radbrytningar, inte Unicode. ISO 8859-1. | T Bilaga A.1.1, §6 |
| Ämnesrad | `<meddelandenamn> <UNB-segmentet>`, t.ex. `PRODAT UNB+UNOC:3+…'` | T §3.1 |
| Förbindelse | TLS 1.2 eller senare är obligatoriskt mellan Ediel-servrar. SPF ska styrka avsändardomänen. | T §3.1, Bilaga A.2 |
| Meddelandekryptering | Alla PRODAT krypteras med S/MIME. Kvittenser krypteras inte. Går det tillfälligt inte att kryptera får PRODAT sändas i klartext, med larm. | T §3.1, Bilaga A.3 |
| Certifikat | Hämtas ur X.500-katalogen via LDAP på mottagarens e-postadress och lagras lokalt. Kryptera med **alla** mottagarens giltiga certifikat. Kontrollera spärrlista. Sök inte i katalogen oftare än en gång per timme och identitet. | T Bilaga A.3.2 |
| Egna certifikat | Systemet ska kunna ha flera egna certifikat och flera CA-certifikat samtidigt; pröva nyaste nyckeln först. Livslängd 5 år; rot V2 upphör 2028-01-14. | T Bilaga A.3.2.3, A.3.3 |
| Sänd direkt | Ett meddelande sänds så snart det är färdigt, så att struktur, datum, adresser och certifikat inte hinner ändras. | T §3.1 |
| Adressbyte | Ny SMTP-adress meddelas 14 dagar i förväg; bytet sker en vardag. | T §3.1 |
| Storlek | Rekommenderat högst 10 MB. Avsändarens applikation delar upp, aldrig EDI-skiktet. | T §7.6 |
| Logg | Utväxlingslogg över allt in och ut (tid, parter, UNB-referens, typ, kvittensstatus), sparad minst 30 dagar. | T §7.7 |
| Klocka | Högst ±2 sekunder från atomur. | T §7.8 |

Mottagningstid ("mottagaren tillhanda") är tidpunkten då mailet nådde systemets e-postserver. Alla frister räknas därifrån.

---

## 4. Kuvertet

### 4.1 Uppbyggnad

```
UNA:+.? '
UNB+UNOC:3+<avs>:<kval>+<mott>:<kval>+<YYMMDD>:<HHmm>+<referens>++<Application Reference>++1[++1]'
UNH+<medd.ref>+<typ>:<version>:<release>:UN:<nationell kod>'
  … meddelandets segment …
UNT+<antal segment inkl. UNH och UNT>+<medd.ref>'
UNZ+<antal meddelanden>+<referens>'
```

| Element | Regel | Källa |
|---|---|---|
| UNA | Ska alltid sändas. Vid mottagning gäller de separatorer UNA anger. `?` släpper `' + : ?`; `??` är ett frågetecken. Punkt är decimaltecken. | T §4.1 |
| UNB 0001/0002 | `UNOC:3` för PRODAT, UTILTS och deras APERAK. CONTRL får ha UNOB. | T §4.2, §6.1 |
| UNB parter | Id + kvalificerare; subadress får finnas i PRODAT men inte i UTILTS. | T §4.2, §5.2.3 |
| UNB datum/tid | Lokal tid när överföringen skapades. | T §5.2.5 |
| UNB 0020 | Högst 14 tecken, unik över tid per avsändare. | T §4.2 |
| UNB 0026 | Application Reference, obligatorisk. | T §4.2 |
| UNB 0031 | `1` = begär CONTRL. Sätts alltid, utom i CONTRL. | T §4.2 |
| UNB 0035 | `1` i test, utelämnas i produktion. Inget annat värde. | T §4.2 |
| UNH 0062 | Högst 14 tecken, unik inom överföringen. | T §2.1.3, P §2.6 |
| UNH typ | PRODAT `PRODAT:D:97A:UN:E2SE6A`; dess APERAK `APERAK:D:96A:UN:E2SE6A`; UTILTS `UTILTS:D:02B:UN:E5SE5A`; dess APERAK `APERAK:D:04A:UN:E5SE5A`; CONTRL `CONTRL:2:2:UN:EDIEL2`. | T §2.2, P §2.6, U Bilaga 1, UX |
| Identiteter | Versaler, inga blanktecken, inga å/ä/ö i meddelande-, transaktions-, anläggnings-id, nätområde eller mätarnummer. | T §6 |

### 4.2 Antal meddelanden per överföring

| Familj | Regel | Källa |
|---|---|---|
| UTILTS | Exakt ett meddelande per överföring. En juridisk mottagare per överföring. | U §3.6.19 |
| PRODAT | Flera meddelanden får förekomma, men alla ska ha samma funktion (samma BGM-kod). | P §2.1 |
| Kvittenser | Ett APERAK får inte svara på flera PRODAT. Ett UTILTS-ERR får bara avvisa ett UTILTS-meddelande. | P §3.2, U §3.4 |

Systemet ska dela en mottagen överföring i meddelanden direkt efter syntaxkontrollen och därefter behandla varje meddelande för sig.

### 4.3 Syntaxkontroll (underlag för CONTRL)

Kontrollen görs mot UN/EDIFACT-katalogen för meddelandetypen, inte mot Ediel-anvisningen (T §2.1.2):

1. Tillåtna tecken enligt ISO 8859-1; styrtecken ger fel (T §6).
2. Separatorer enligt UNA.
3. Obligatoriska (M) segment och dataelement finns.
4. Format och längd per dataelement. Avslutande blanktecken i ett dataelement är fel. Inledande nollor godkänns i alfanumeriska fält men är fel i numeriska (T §2.1.1–2.1.2).
5. Antal repetitioner av segment och grupper; inte fler element än tillåtet.
6. UNT-räknare och UNH/UNT-referens; UNZ-räknare och UNB/UNZ-referens.
7. UNB-referensen är inte redan mottagen från samma avsändare (dubblett). Jämförelsen görs mot aktiva tidigare mottagna överföringar.

Kontrollen får **inte** underkänna segment eller element som finns i UN/EDIFACT men inte används i den svenska anvisningen (T §7.5).

---

## 5. Kvittenser

### 5.1 CONTRL

- Sänds på alla mottagna överföringar utom CONTRL — alltså även på APERAK och UTILTS-ERR (T §2.1).
- Ett CONTRL per mottagen överföring; utfallet gäller hela överföringen.

```
UNB+UNOC:3+<vi>:ZZ+<de>:ZZ+<datum>:<tid>+<egen ref>++<originalets Application Reference>'   (0031 utelämnas)
UNH+1+CONTRL:2:2:UN:EDIEL2'
UCI+<originalets UNB-ref, högst 14 tecken>+<originalets avsändare>+<originalets mottagare>+<1|4>'
UNT+3+1'
UNZ+1+<egen ref>'
```

Kod `1` = godkänt, `4` = avvisat. Avsändare och mottagare i UCI återges exakt som i originalets UNB, med kvalificerare och subadress (T §2.1.3–2.1.4).

**Mottaget CONTRL:** matchas mot eget utskick på UCI-referens + parter + bolag + miljö. Negativt CONTRL ska larma. Uteblivet CONTRL efter 30 minuter ska larma (T §2.1, U kap. 4). Efter negativt CONTRL rättas filen och hela meddelandet sänds om (P §4.1).

### 5.2 APERAK på PRODAT

Begärs alltid (`BGM … +AB`), utom i Z01 där det är frivilligt. Sänds även om det inte begärts när det finns fel (T §2.2, P §3.2).

```
UNH+<ref>+APERAK:D:96A:UN:E2SE6A'
BGM+++<34|27>'
DTM+137:<CCYYMMDDHHmm>:203'
[DTM+178:<ankomsttid>:203']
RFF+ACW:<originalets BGM-id>'
NAD+FR+<vi>:160:SVK+++++++SE'
NAD+DO+<de>:160:SVK+++++++SE'
— upprepas per anläggning och fel —
ERC+<100|40|41|42>::260'
FTX+AAO+++OK'                                   vid 100
FTX+AAO++<fältnr eller 100–110>::260+<text>'    vid 40/41/42
RFF+Z07:<anläggnings-id>'
RFF+LI:<ärendereferens>'
UNT…
```

| Del | Regel | Källa |
|---|---|---|
| BGM 1225 | `34` = bearbetat (normalfallet, även när anläggningar avvisas). `27` = hela meddelandet avvisas, bara när huvudet inte kan läsas eller sekvensnumren (fält 314) är fel. | P §3.3, Bilaga 4 |
| ERC | `100` godkänd · `41` obligatorisk uppgift saknas · `42` fel innehåll · `40` applikationsfel | P §3.3 |
| FTX vid 41/42 | PRODAT-fältnummer (tre siffror) + texten "<Fältnamn> saknas" resp. "Felaktigt <fältnamn> <värde>". Saknas anläggnings-id eller ärendereferens läggs "kundid=<id>" till. | P §3.3 |
| FTX vid 40 | 100 typen inte implementerad · 102 huvudet oläsligt · 103 meddelandedubblett (samma BGM-id) · 104 ärendedubblett (samma ärendereferens) · 105 anläggningen kan inte identifieras · 106 samma ärende från annan aktör · 107 aktören inte knuten till anläggningen · 108 aktören redan knuten · 109 period där en tidpunkt väntas · 110 okänd eller ogiltig avsändare | P §3.3 |
| Referenser | `RFF+Z07` och `RFF+LI` obligatoriska i positivt svar (anläggnings-id dock inte i svar på Z13); i negativt svar om de fanns i originalet. | P §3.3 |
| Per anläggning | En felaktig anläggning avvisas, övriga godkänns. Alla fel för en anläggning rapporteras, vart och ett i eget ERC+FTX. Flera APERAK på samma PRODAT är tillåtet. | P §3.2 |

**Mottaget APERAK:** matchas på `RFF+ACW` = eget BGM-id inom bolag och miljö, därefter per anläggning på `RFF+LI`/`RFF+Z07`. Negativt APERAK ska alltid tas om hand. Ett rättat PRODAT ska ha **nytt** BGM-id (P §3.2). APERAK besvaras med CONTRL men aldrig med APERAK.

### 5.3 APERAK och UTILTS-ERR på UTILTS

Ordningen är fast (U kap. 4, §5.2):

1. **Huvudet.** Fel i huvudet → ett negativt APERAK för hela meddelandet. Inga fler kontroller.
2. **Anvisningskontroll per transaktion** (U Bilaga 1). Fel → negativt APERAK för transaktionen: kod `41` (obligatoriskt saknas) eller `42` (fel innehåll), med fältnummer i FTX.
3. **Funktionskontroll per transaktion** som klarat steg 2 (U Bilaga 2). Fel → UTILTS-ERR med avvisningsorsak.
4. Övriga transaktioner → positivt APERAK ("OK").

Positiva och negativa transaktioner får aldrig stå i samma APERAK. Rekommendationen är högst tre svar per mottaget UTILTS: ett positivt APERAK, ett negativt APERAK, ett UTILTS-ERR. Varje transaktion ska ha fått ett svar. Positivt APERAK betyder att transaktionen är mottagen **och lagrad** (U §5.2) — lagra först, kvittera sedan.

Positivt APERAK (UX):

```
UNH+1+APERAK:D:04A:UN:E5SE5A'
BGM+312+<eget id>+9'              312 = positivt, 313 = negativt
DTM+137:<tid>:203'
DTM+735:?+0100:406'
DOC+<originalets typ, t.ex. E66>::260+<originalets BGM-id>'
NAD+MS+<vi>:SVK:260'
NAD+MR+<de>:SVK:260'
NAD+<roll, samma som i originalet>'
— per transaktion —
ERC+100::260'
FTX+AAO+++OK'
RFF+DM:<eget id för kvittensraden>'
RFF+ACW:<originalets transaktions-id (IDE)>'
```

I negativt APERAK ersätts raderna med `ERC+41|42::260'` och `FTX+AAO++<fältnr>::260+<text>'`.

UTILTS-ERR (UX): ett UTILTS-meddelande med `BGM+ERR::260+…`, samma MKS och rollkod som originalet, och per avvisad transaktion ett eget `IDE`, originalets `LOC`, period och anledningskod, samt:

```
STS+E01::260+41+<avvisningsorsak>::260'
RFF+TN:<originalets transaktions-id>'
RFF+<originalets typ>:<originalets BGM-id>'
```

UTILTS-ERR begär APERAK, innehåller bara avvisade transaktioner och får inte besvaras med UTILTS-ERR (U §3.4).

Avvisningsorsaker (U Bilaga 2): E10 anläggningen okänd · E49 nätområdet stämmer inte · E29 produkten okänd eller hör inte till anläggningen · E50 ogiltig period · E47 inget pågående leverantörsbyte · E73 fel enhet · E61 mätaren okänd · E62 registret okänt eller fel antal register · E51 fel antal decimaler · E87 antal observationer stämmer inte med period och upplösning · E55/E16/E18 obehörig nätägare/leverantör/balansansvarig · E14 annat (undviks). E97, E98, E90 gäller bara E30 och aggregerade värden.

---

## 6. PRODAT

### 6.1 Typer och riktning

| Typ | Transaktionstyp (fält 223) | Från → till | Roll hos oss |
|---|---|---|---|
| Z01 L / LK | Z22 / Z23 | elhandel → elnät | sänder (elhandel) |
| Z02 L / LK | Z22 / Z23 | elnät → elhandel | tar emot |
| Z03 L / LK / C | Z22 / Z23 / Z24 | elhandel → elnät | sänder |
| Z04 L / LK / C / A / D | Z22 / Z23 / Z24 / Z26 / Z70 | elnät → elhandel | tar emot |
| Z05 L / LK / C | Z22 / Z23 / Z24 | elnät → nuvarande elhandel | tar emot |
| Z06 E / F / G | E34 / E64 / E32 | elnät → elhandel | tar emot |
| Z08 H | Z25 | elhandel → elnät | sänder |
| Z09 B / D / E / F / G | Z27 / Z70 / E34 / E64 / E32 | elhandel → elnät | sänder |
| Z10 M | E58 | elnät → elhandel | tar emot |
| Z13 V / VH | S17 / S18 | energitjänsteföretag → elnät | sänder (ETF) |
| Z14 V / VH / N | S17 / S18 / Z96 | elnät → energitjänsteföretag | tar emot |
| Z15 V / VH / C | S17 / S18 / Z24 | elnät → energitjänsteföretag | tar emot |
| Z18 V | S17 | energitjänsteföretag → elnät | sänder |

Källa: P §2.1, §2.6 (CCI Z13), Bilaga 4 fält 223. Z26 (utom i Z04A enligt handbokens process), E34 i Z06 för annat än dödsfall, Z23 i Z08 och Z25 i Z03–Z05 kräver bilateral överenskommelse.

### 6.2 Meddelandets uppbyggnad

```
UNH
BGM+<Z0x|Z1x>+<meddelande-id, högst 35>+<9|5>+<AB|NA>'
DTM+137:<CCYYMMDDHHmm>:203'                  meddelandedatum, skapat i applikationen
DTM+ZZZ:1:805'                               tidzon, alltid 1
[FTX+AAI+++<fritext>']                       avråds
NAD+FR+<avsändare>:160:SVK+++++++SE'         juridisk avsändare
[RFF+XA:<org.nr>']                           bara Z03, frivilligt
NAD+DO+<mottagare>:160:SVK+++++++SE'         juridisk mottagare
— SG8, en gång per anläggning (och per register i Z04/Z06/Z10), högst 999 —
LIN+<löpnr>++<anläggnings-id>:::<9|89>[+1:<registernr>]'
DTM+…                                        högst 5 per LIN
[FTX+ACB+++<fritext>']
[QTY+31:<årsenergi kWh, heltal>:KWH']
CCI++<kod>' / CAV+…'                         kodade egenskaper, högst 18 par
RFF+<kval>:<värde>'                          referenser, högst 10
NAD+<UD|IT|IV|Z02>…'                         parter, högst 4
UNT
```

**LIN.** Löpnumret börjar på 1 och ökar med 1 per LIN; fel i följden gör att hela meddelandet avvisas (APERAK-funktion 27). Anläggnings-id är högst 25 tecken; `9` = GS1, `89` = nätägarens egen. I Z13 anges inget anläggnings-id (`LIN+1'`). Flera register (bara Z04, Z06, Z10): LIN upprepas med `+1:<n>`, där n börjar om på 1 för varje anläggning (P §2.6, Bilaga 2).

**DTM i SG8** — alla i format 203 (CCYYMMDDHHmm) om inget annat anges, alltid i normaltid (UTC+1):

| Kval. | Fält | Betydelse | Används i |
|---|---|---|---|
| 92 | 210 | Avtal, startdatum (leveransstart) | R: Z01, Z03, Z04 · D: Z06, Z10, Z09D |
| 93 | 211 | Avtal, slutdatum | R: Z05, Z08 · D: Z09D (aldrig tillsammans med 92 → fel 109) |
| 157 | 216 | Giltig från | R: Z06, Z10, Z09 utom Z09D |
| 51 | 212 | Första mätaravläsning | O: Z04 |
| 90 | 302 | Rapportstart | R: Z13 · D: Z14 (inte Z14N) · O: Z04 |
| 91 | 321 | Rapportslut | D: Z13, Z14; obligatoriskt och historiskt i Z13VH |
| 354 | 508 | Tidslängd: `15:806`, `60:806`, `1:802`, `1:801` | R: Z04, Z06F, Z10, Z14 (inte N) |
| 693 | 326 | Tillståndets tidsstämpel | D: Z14 (inte N) · O: Z15, Z18 |
| 164 | 327 | Tjänsten/rapporteringen upphör | R: Z15, Z18 |
| 329 | 249 | Födelsedatum, format 102 | O |

Mätarbyte (Z10) anges alltid kl 00:00 aktuell dag (P Bilaga 1).

**CCI/CAV** — `CCI++<kod>'` följt av `CAV`. Kodade värden står i första komponenten (`CAV+Z22'`), fria värden i fjärde (`CAV+:::10'`), energiprodukt i femte (`CAV+::::8716867000030'`):

| CCI | Fält | Värden | Används i |
|---|---|---|---|
| Z13 | 223 Transaktionstyp | se 6.1 | alltid |
| Z04 | 217 Mätmetod | Z01 profil · Z02 tim · Z03 nätägaren avgör · Z04 kvart. I Z03: Z03 eller Z04. | Z02, Z03, Z04, Z06F, Z09F (Z04), Z09G (Z03), Z10, Z13, Z14 |
| Z02 / Z03 | 214 / 215 Konstant / gammal | tal > 0 | Z04, Z06F, Z10 om mätarställningar rapporteras |
| Z05 / Z06 | 218 / 219 Antal siffror / gammal | tal > 0 | som ovan |
| Z07 | 306 Installationsstatus | Z11 stängd · Z12 aktiv | Z04, Z06F, Z06G |
| Z08 | 307 Tariffkod | bilateral | Z04, Z06 |
| Z09 | 220 Prioritet | P · A | Z04, Z06 |
| Z12 | 222 Rapporteringsfrekvens | D · W · M · Q · Y | Z04, Z06, Z10, Z13, Z14 |
| Z14 | 242 Produktkod / 506 Energiprodukt | tidsserieprodukt (L639Q, L917 …) / `8716867000030` | Z04, Z06F/G, Z10 / Z13, Z14 |
| Z15 | 254 Avräkningsmetod | Z31 månad · Z32 dygn | Z04, Z06F, Z06G, ev. Z10 |
| Z16 | 259 Räkneverkskod | Svk:s kodlista | Z04, Z06F, Z10 om mätarställningar rapporteras |
| Z17 | 310 Kundstatus | Z41 dödsfall | Z05LK, Z06E, Z09E |
| Z22 | 513 Typ av anläggning | E17 förbrukning · E18 produktion · E19 kombinerad/ej spec. | Z13, Z14 (inte N) |
| Z23 | 322 Tillståndets status | A74 giltigt · A75 ogiltigt · A76 tiden gick ut · A13 nekat/återtaget | Z14, Z15 |
| Z24 | 323 Tillståndets syfte | B71 samtycke · B72 avtal · B73 rättslig förpliktelse · B74 · B75 · B76 | Z13 (privatkunder), Z14 |
| Z25 | 324 Orsak till upphörande | B77 · B78 · B79 kunden återkallar · B80 uppsagt · E37 inget nätavtal | Z15, Z18 |

**RFF:**

| Kval. | Fält | Betydelse | Används i |
|---|---|---|---|
| LI | 226 | Ärendereferens | alltid |
| Z05 | 260 | Nätområde (tre tecken) | alla utom Z13 och Z14N |
| ANJ | 261 | Referens till avtal/fullmakt med kunden | Z01, Z03, Z13 |
| MG | 224 | Mätarnummer | R: Z04, Z10 |
| Z02 | 225 | Gammalt mätarnummer | Z10 |
| VC | 308 | Leverantörens avtalsnummer | frivilligt |
| Z07 | 319 | Förbrukningsanläggning knuten till produktionsanläggningen | Z04D |
| Z09 | 325 | Tillståndets id | Z14 (inte N), Z15, Z18 |

**NAD:**

| Kval. | Part | Form |
|---|---|---|
| UD | Elanvändare | `NAD+UD+<kund-id>:<SE1|SE2|1>:260++<namn>[:<namn 2>]+<adress>[:<box>:<c/o>]+<ort>++<postnr>+<land>'` |
| IT | Anläggning | `NAD+IT+<anläggnings-id>::<9|89>+++<adress>+<ort>++<postnr>+<land>'` — id alltid samma som i LIN |
| IV | Fakturamottagare | som UD; bara om adressen skiljer sig från elanvändarens |
| Z02 | Balansansvarig | `NAD+Z02+<Ediel-id>:160:SVK'` |

Kund-id i prioritetsordning: personnummer med 12 siffror (`SE2`) eller organisationsnummer med 10 siffror (`SE1`); födelsedatum 8 siffror (`1`); nätägarens kundnummer (agentur `89`, ingen kvalificerare). Personnummer kräver överenskommelse med kunden. Födelsedatum får inte vara kund-id i Z13. UD finns i Z01–Z05, Z06E, Z08, Z09E, Z13, Z14 (inte N), Z15, Z18 — inte i Z06F/G, Z09B/D/F/G, Z10. Adress anges inte i Z13–Z18, men landskod är obligatorisk där. IT är obligatorisk i Z02, Z04, Z05, Z06, Z14 (inte N). Balansansvarig är obligatorisk i Z03–Z06, Z08, Z09, Z10 (P §2.2, §2.6).

Namn och adress (P Bilaga 3): högst två namnfält och tre adressfält om 35 tecken. Privatperson: efternamn i första fältet, förnamn i andra, eller hela namnet i första. Företag: namnet i första fältet, fortsättning i andra. Adress: gata i första, box i andra, c/o i tredje. Första adressfältet får aldrig vara tomt om ett senare är ifyllt (sätt en punkt). Postnummer utan blanksteg. Vid mottagning: fel ordning på för- och efternamn är inget fel; slås två namnfält ihop läggs ett blanktecken emellan när första fältet är 34 tecken. Tecken utanför ISO 8859-1 konverteras före sändning enligt tabellen i T §6.1.1 (ć→c, ł→l, ő→ö, ű→ü osv.).

### 6.3 Obligatoriska, villkorade och frivilliga fält

Den fullständiga matrisen (75 fält × 13 typer) finns i P §2.2 och i Excel-filen "Uppgifter i PRODAT 26-A". Systemet ska bära den som data. Tolkning:

- **R** saknas → negativt APERAK 41 med fältnumret.
- **D** → obligatoriskt bara när noteringens villkor är uppfyllt. Framgår villkoret inte, eller är det inte uppfyllt, behandlas fältet som frivilligt (T §7.5).
- **O** → får saknas.
- **–** eller **X** → om det ändå kommer ska meddelandet accepteras; innehållet får ignoreras och får aldrig leda till negativt APERAK (T §7.5, P Bilaga 4).

Kontroller av innehåll (P Bilaga 4): meddelandedatum inte framåt i tiden; tidzon `1`; avsändaren giltig aktör (annars 40/110); löpnummer i följd; anläggningen känd (annars 40/105 eller 40/107); avtalsstart i Z01/Z03 högst 14 månader fram; kund-id med rätt längd och checksiffra; i svar ska anläggnings-id, nätområde och ärendereferens vara desamma som i det egna originalet; tillståndets id i Z15/Z18 ska vara känt.

### 6.4 Ärendereferens och kedjor

Ärendereferensen (`RFF+LI`) binder ihop ett ärende. Systemet skapar den vid Z01, Z03, Z08, Z09, Z13 och Z18 och förväntar sig samma värde i svaret (P Bilaga 4):

| Vårt meddelande | Svar som ska bära samma ärendereferens |
|---|---|
| Z01 | Z02 |
| Z03 L/LK | Z04 L/LK |
| Z03 C | Z04 C (och Z05 C till tidigare leverantör) |
| Z08 H | Z05 L |
| Z13 | Z14 |
| Z18 | Z15 |
| annullering (C) | samma referens som det meddelande som annulleras |

Inkommande utan egen föregångare (Z04A, Z04D, Z05, Z06, Z10, Z15 på nätägarens initiativ) bär nätägarens referens; den sparas och återges i APERAK.

Dubbletter (P §3.3): samma BGM-id från samma avsändare → 40/103. Samma ärende igen (samma typ, anläggning, kund, leverantör, ärendereferens) → 40/104. Kommer samma anläggning med samma bytestidpunkt i flera meddelanden gäller det första korrekta.

### 6.5 Processer för elhandelsföretag

Frister ur H §10.2.1 (s. 192–193) och §4.1.7. Alla datum räknas i svensk tid.

**Leverantörsbyte (L) och flytt (LK)**

```
[Z01 → Z02 inom 30 min]            frivillig kontroll att kunden har nätavtal
Z03  →  CONTRL, APERAK (30 min)  →  Z04 inom 3 dagar
                                     nätägaren sänder Z05L till nuvarande leverantör
```

| Steg | Regel |
|---|---|
| Z03L sänds | tidigast 14 månader före och senast 14 dagar före leveransstart |
| Z03LK sänds | tidigast 14 månader före och senast inflyttsdagen |
| Z03C (annullering) | för Z03L senast 4 dagar före start; för Z03LK senast inflyttsdagen. Sänds den innan Z04 gått ska den alltid få positivt APERAK. |
| Z04 efter avvisning | får inte komma på en anläggning som avvisats i APERAK |
| Z04 före APERAK | ska inte ge fel; Z04 gäller då som kvittens |
| Efter Z04 | mätvärden (UTILTS E66) kommer med referens till ärendet, se 7.6 |

Tillstånd för ärendet: `utkast → sänt → CONTRL ok → APERAK ok → bekräftat (Z04) → aktivt (leveransstart)`, med sidospåren `CONTRL negativt` (rätta, sänd om samma meddelande), `APERAK negativt` (rätta, nytt meddelande-id), `annullerat` (Z03C bekräftat med Z04C) och `kvittens saknas efter 30 min` (larm). Omsändning av samma fil får bara ske om den inte kom fram (P §4.1).

**Inkommande till elhandelsföretaget**

| Meddelande | Innebörd | Åtgärd |
|---|---|---|
| Z04A | anvisad leverans startar | tas emot dag 1–3 efter inflytt; skapa leverans |
| Z04D | mottagningsplikt för produktion träder i kraft | ±3 dagar |
| Z05L | leveransen upphör p.g.a. byte, eller svar på eget Z08H | avsluta leverans på slutdatum |
| Z05LK | leveransen upphör p.g.a. utflytt (ev. med kundstatus dödsfall) | avsluta |
| Z05C | upphörandet återtas, leveransen kvarstår | återställ |
| Z06E | kunduppgifter (dödsfall; annat bara efter överenskommelse) | manuell kontroll rekommenderas |
| Z06F | anläggnings-/mätaruppgift ändrad, med avläsning | uppdatera; UTILTS följer |
| Z06G | samma, utan avläsning | uppdatera |
| Z10M | mätarbyte | uppdatera; två avläsningar följer i UTILTS |

Z06 och Z10 med avtalsstart före leveransstart går även till kommande leverantör; systemet ska kunna ta emot strukturändringar för en leverans som ännu inte börjat.

**Utgående från elhandelsföretaget**

| Meddelande | När | Frist |
|---|---|---|
| Z08H | avtal hävs | senast hävningsdagen |
| Z09B | byte av balansansvarig | senast en månad före |
| Z09D | avtal med producent börjar eller upphör (start **eller** slut, aldrig båda) | senast avtalsdagen |
| Z09E | kunden avliden (kundstatus Z41) | så fort det är känt |
| Z09F | avtal om kvartsvärden (mätmetod Z04) | senast avtalsstart |
| Z09G | avtalet om kvartsvärden upphört (mätmetod Z03) | senast avtalsslut |

Kan ett meddelande inte sändas i tid ska mottagaren kontaktas på annat sätt (H §10.2.1).

### 6.6 Processer för energitjänsteföretag

Källor: H §11.3–11.5, P §2.2, §2.3, Bilaga 4, exempel i Bilaga 5.

**Förutsättningar:** EDI-avtal med Svenska kraftnät, avtal med elanvändaren (referensen sänds i `RFF+ANJ`) och avtal med varje nätägare som ska ta emot Z13. Utan nätägaravtal avvisas Z13 med 40/110.

```
Z13 V|VH  →  CONTRL, APERAK  →  kunden godkänner hos nätägaren (högst 21 dagar)
          →  Z14 V|VH (godkänt, per anläggning)   eller   Z14N (nekat)
…rapportering med UTILTS E66…
Z18  →  Z15 B80        eller nätägaren sänder Z15 själv (B79, E37, B80)
```

| Steg | Regel |
|---|---|
| Z13 innehåll | inget anläggnings-id; kund-id (inte födelsedatum) + namn + land; rapportstart; mätmetod (Z04 = kvart begärs, Z03 = nätägaren avgör); typ av anläggning (normalt E19); energiprodukt; önskad frekvens; syfte för privatkunder; ärendereferens; avtalsreferens |
| Z13V start | senast dagens datum |
| Z13VH | start högst tre år tillbaka och senast gårdagen; slutdatum obligatoriskt och historiskt |
| Z14 V/VH | kommer inom 21 dagar och innehåller **bara de anläggningar kunden godkänt**. Per anläggning: id, nätområde, adress, rapportstart (kan vara senare än begärt), tidslängd, mätmetod, frekvens, status A74, tillståndets tidsstämpel och **tillståndets id** (`RFF+Z09`). |
| Z14N | transaktionstyp Z96, status A13 (aktivt nekat) eller A76 (inget godkännande inom 21 dagar). Inget anläggnings-id; kopplas enbart på ärendereferensen. |
| Ny begäran | en Z13 som inte godkänts får upprepas först efter 21 dagar. Nya anläggningar kräver ny Z13. Vid inflytt tidigast på inflyttsdagen. |
| Z18 | begär avslut när avtalet med kunden upphör; bär tillståndets id, sluttidpunkt och orsak |
| Z15 | tillståndet upphör: B80 (uppsagt, även som svar på Z18), B79 (kunden återkallar), E37 (nätavtalet upphör; sänds dagen efter utflytt). Bär tillståndets id och sluttidpunkt. |
| Z15C | ett felaktigt avslut återtas; tillståndet gäller igen |
| Annullering | Z13 och Z14 kan inte annulleras; undertyp C finns bara för Z15 |

**Tillståndsobjekt** — ett per (bolag, miljö, nätägare, tillståndets id), skapat av Z14:

| Uppgift | Källa |
|---|---|
| tillståndets id | Z14 `RFF+Z09` |
| ärendereferens | Z13/Z14 `RFF+LI` |
| anläggning, nätområde | Z14 LIN, `RFF+Z05` |
| kund | Z13/Z14 NAD+UD |
| giltig från / till | Z14 `DTM+90` / `DTM+91`; Z15 `DTM+164` |
| typ | V (löpande) eller VH (historiskt) |
| upplösning, mätmetod, frekvens, riktning | Z14 DTM 354, CCI Z04, Z12, Z22 |
| syfte | CCI Z24 |
| status | A74 aktivt; avslutat med orsak ur Z15 |

Tillstånd för begäran: `utkast → sänd → kvitterad → väntar på kund (21 dagar) → godkänd (helt eller delvis) | nekad A13 | nekad A76`. Tillstånd för tillståndet: `aktivt → avslut begärt (Z18) → avslutat (Z15) → [återaktiverat (Z15C)]`.

**Energidelning** (P §2.3) kan användas från 2027-01-01 med nuvarande typer: bara S17 (inte S18), bara 15 minuter, E18 för anläggningar som delar, E17 för mottagande, E19 för båda. Från 2027-04-01 gäller version 27.A: UNH-kod `E2SE7A` och transaktionstyp `S19` i stället för S17/S18 vid energidelning. Från 2027-07-01 ersätts anvisad leverantör av sistahandsleverantör (Z26 behåller koden men processen ändras; ett Z04A som inte uppfyller förutsättningarna bör avvisas). Systemet ska kunna bära 26.A och 27.A parallellt och välja efter datum.

---

## 7. UTILTS

### 7.1 Vad rollerna tar emot och sänder

| Typ | Innehåll | Från → till | Elhandel | Energitjänst |
|---|---|---|---|---|
| E66 | Validerade mätvärden per anläggning | nätägare → | tar emot | tar emot |
| S02 | Förbrukningsprognos per anläggning | nätägare → ny leverantör | tar emot | – |
| E31 | Aggregerade mätvärden, slutliga andelstal | nätägare → | tar emot (inte dygnsavräkningens kvartsserier sedan 2017) | – |
| S03 | Preliminära andelstal | nätägare → | tar emot | – |
| S05 | Aggregerade avräkningsvärden | balansansvarig → leverantör | tar emot | – |
| S07 | Tidsserier per anläggning | leverantör → | sänder, efter överenskommelse | – |
| E73 / E74 | Begäran om E66/S02 resp. E31/S03 | → nätägare | sänder, efter överenskommelse | E73 efter överenskommelse |
| ERR | Avvisning | åt båda håll | sänder och tar emot | sänder och tar emot |

Källa: U §3.1.1–3.1.3, §3.3. Rapportering till berättigad part sker på samma sätt som till elhandelsföretag och enligt uppgifterna i Z14 (H §11.5).

Rollkod i `NAD+<roll>` och Application Reference: `DDQ` som leverantör, `DGI` som energitjänsteföretag (även som ombud för elanvändare eller producent).

### 7.2 Tre nivåer

1. **Meddelande:** BGM till NAD. Typ, id, datum, tidzon, marknad och skede, avsändare, mottagare, rollkod.
2. **Transaktion:** `IDE` till SG7. En tidsserie: en anläggning (eller en aggregerad serie), en period, en upplösning.
3. **Observation:** `SEQ` till SG12. Ett värde: energimängd eller mätarställning, med eventuell kvalitet.

### 7.3 E66, uppbyggnad

```
UNH+1+UTILTS:D:02B:UN:E5SE5A'
BGM+E66::260+<dokument-id>+9+AB'
DTM+137:<CCYYMMDDHHmm>:203'            meddelandedatum, inte framåt i tiden
DTM+735:?+0100:406'                    tidzon, alltid +0100
MKS+23+E02::260'                       marknad el, skede mätvärdesrapportering
NAD+MS+<nätägare>:SVK:260'             juridisk avsändare
NAD+MR+<vi>:SVK:260'                   juridisk mottagare
NAD+<DDQ|DGI>'                         vår roll
— per transaktion —
IDE+24+<transaktions-id>'
LOC+172+<anläggnings-id>::9'
LOC+239+<nätområde>:SVK:260'
LIN+++8716867000030:::9'               aktiv energi
DTM+324:<start><slut>:719'             leveransperiod
DTM+597:<registreringstidpunkt>:203'
DTM+354:<15:806|60:806|1:802|…>'       upplösning (när energi sänds)
STS+7++<anledning>::260'
MEA+AAZ++KWH'
[RFF+TN:<PRODAT-ärendereferens eller P>']
CCI+++E12::260' / CAV+<E17|E18>::260'  typ av anläggning
— per observation —
SEQ++<n>'
[RFF+AES:<räkneverkskod>']             vid mätarställning
[RFF+MG:<mätarnummer>']                en gång per register
QTY+220:<mätarställning>'   eller   QTY+136:<energi>'
[DTM+597:<tidpunkt>:203']              vid mätarställning
[STS+8…<kvalitetskod>']
[CCI+++E22::260' / CAV+<E27|E28|…>::260']   mätaravläsare, vid mätarställning
UNT
```

Källa: UX exempel 1 och 2a. Den exakta formen för kvalitetssegmentet och alla villkorade fält står i U §3.7.2 och §3.9, som inte är lästa — de måste läggas in innan bygget.

### 7.4 Regler för tid, period och värden

| Regel | Källa |
|---|---|
| All tid är svensk normaltid, UTC+1, året om. Lagra i UTC = angiven tid − 1 h. Ett dygn har alltid 96 kvartar. | U §3.6.1 |
| En period går från och med start till, inte till och med, slut. Start och slut får aldrig vara lika. Midnatt som slut skrivs `0000` nästa dag. | U §3.6.2, T §7.9 |
| Kvart, tim eller dygn: perioden är ett dygn och flera dygn får inte ligga i samma transaktion — om inte avräkningsmetoden är månad och perioden en månad, eller mätarställningar spänner över längre tid. | U §3.6.18 |
| Månadsupplösning: en kalendermånad; kortare bara vid flytt, byte, mätarbyte eller avläsning mitt i månaden. | U §3.6.18 |
| En kvartstransaktion utan mätarställningar har normalt 96 värden; med mätarställningar så många kvartar som ligger mellan dem. | U §3.6.18 |
| Energi och mätarställningar hålls ihop var för sig och står i tidsordning. Samma mätarställning får inte upprepas. | U §3.6.18 |
| Energivärden för enskilda anläggningar är alltid positiva. Aggregerad förbrukning, andelstal och förluster har minustecken; aggregerad produktion inget tecken. | U §3.6.3 |
| Decimaler: kvartsvärden 0–3; månadsavräknade värden hela kWh; mätarställningar för månadsmätta utan decimaler; priser upp till 6; belopp upp till 2; procent 3. | U §3.6.4 |
| Varvar mätarens register påverkas inte energimängden. | U §3.6.7 |
| Saknad mätarställning skrivs `NULL`; energin estimeras och kan då inte stämmas av mot ställningarna. | U §3.6.8 |
| Räkneverkskod 901 anges när kvartsvärden rapporteras tillsammans med mätarställningar; annars utelämnas den. | U §3.6.8, H §7.1.10 |
| Inmatning och uttag har skilda anläggnings-id och rapporteras var för sig. | H §7.1.10 |

### 7.5 Kvalitet

Ingen kod = godkänt värde. Koder för enskilda värden (U §3.6.9):

| Kod | Betydelse | Hantering |
|---|---|---|
| – | Godkänt | fakturerbart |
| 56 | Beräknat (fastställt men inte avläst) | likställs med godkänt; fakturerbart |
| 21 | Temporärt, bara högupplösta värden i dygnsavräkningen | preliminärt; **ska** ersättas inom 12 dagar; ska inte faktureras som slutligt |
| 46 | Saknas (värdet är `NULL`) | inget värde |
| 125 | Manuellt korrigerat | bara i E30 |

För aggregerade värden tillkommer 113 (underliggande värde saknas). Mätarställningar i E66 kvalitetsmärks inte med statuskod utan med mätaravläsare (avläst av nätägaren, beräknad m.m.).

### 7.6 Anledning till transaktionen

Hela meddelandet har en enda anledning (U §3.6.11):

| Meddelande | Kod |
|---|---|
| E66 till elleverantör, producent, elanvändare | `E88` Billing energy |
| E66 till energitjänsteföretag, balansansvarig, systemansvarig | `E23` Periodic meter reading |
| E66 till annan nätägare | `E44` Settlement |
| E31, S01, S05 | `E44` (dygnsavräkning) eller `E43` (slutavräkning) |
| S02, S03, S04 | `Z01` Planning |
| Begäran (E73 m.fl.) | samma kod som väntas i svaret |
| UTILTS-ERR | samma kod som i det avvisade meddelandet |

Koppling till PRODAT (`RFF+TN`, U §3.6.12): fältet bär ärendereferensen, eller `P` om den inte är känd eller om två ärenden sammanfaller. Det fylls i när periodens start eller slut sammanfaller med avtalsstart, avtalsslut eller giltighetsdatum i ett PRODAT. Mottagaren får **inte** avvisa på fältet, vare sig det saknas eller inte stämmer.

Mätarbyte (U §3.6.10): från lågupplöst mätare kommer föregående ställning, slutställning och volymen däremellan i en transaktion med E88; till lågupplöst mätare kommer startställning, ställning vid nästa månadsskifte och volymen. Högupplösta mätare före och efter bytet får stå i samma transaktion om upplösningen är oförändrad och inga ställningar anges. Byte mellan låg- och högupplöst mätare ger skilda meddelanden.

### 7.7 Rättelser och ordning

| Regel | Källa |
|---|---|
| En rättelse är ett nytt meddelande med de rättade värdena, märkt original (`BGM … +9`). Kod 5 används inte av avsändare men ska kunna tas emot. | U §3.6.14 |
| Vid daglig rapportering sänds hela dygnet om som en egen transaktion. | U §3.6.14 |
| **Senaste registreringstidpunkt gäller.** Mottagaren jämför `DTM+597` (eller senaste uppdateringstidpunkt) med den som redan finns lagrad för samma serie och period. | U §3.6.14 |
| Kommer meddelanden i fel ordning får det senare mottagna men tidigare skapade inte avvisas. Det lagras som historik utan att bli aktuellt värde. | U §5.2 |
| Under dag 1–12 efter mätdygnet ska rättelser alltid tas emot, oavsett om kvaliteten blir bättre eller sämre. Ändring av redan godkända enskilda värden ska aviseras av nätägaren. | U §3.6.6 |
| En aviseringspliktig rättelse med nyare registreringstidpunkt och utan andra fel får positivt APERAK även om aviseringen inte hunnit fram. Mottagaren får vänta med att använda värdena men får då inte sända någon ny kvittens. | U §3.6.6 |
| Dokument-id ska vara unikt över tid; annars APERAK 42. | U Bilaga 1 |

Lagringsmodell som följer av detta: varje (anläggning, register/produkt, period) har en kedja av revisioner. Varje revision bär värde, kvalitet, registreringstidpunkt, mottagningstid och källa (meddelande, transaktion, observation). Exakt en revision är aktuell — den med senast registreringstidpunkt. Samma transaktion mottagen igen (samma dokument-id och transaktions-id) skapar ingen ny revision.

### 7.8 Kontroller i ordning

**Huvud** (U Bilaga 1) — fel ger negativt APERAK för hela meddelandet: Application Reference giltig och förenlig med BGM och rollkod; UNH-version `E5SE5A` (föregående version tillåts under två veckors övergång); meddelandetyp känd; dokument-id finns och är unikt; meddelandefunktion 5 eller 9; kvittensbegäran AB eller NA; meddelandedatum i format 203 och inte framåt i tiden; tidzon `+0100`; marknad och skede giltiga; avsändare och mottagare giltiga id.

**Transaktion, anvisning** (U Bilaga 1) — fel ger negativt APERAK 41/42 för transaktionen: obligatoriska fält för typen; giltiga koder; periodformat 719; leveransperioden inte framtida (E30, E31, E66, S01, S05, S07); registreringstidpunkt inte framtida; upplösning `15` eller `60` med 806, eller `1` med 801/802/804 (`60` för värden efter 2023-11-01 bara efter överenskommelse).

**Transaktion, funktion** (U Bilaga 2) — fel ger UTILTS-ERR:

| Kontroll | Kod |
|---|---|
| Avsändaren är nätägare för anläggningen | E55 |
| Anläggningen är känd för bolaget i rollen | E10 |
| Nätområdet stämmer | E49 |
| Produkten stämmer | E29 |
| Perioden: slut efter start; rätt längd för upplösningen; slut inte senare än registreringstidpunkten; inte framtida; **anläggningen känd men perioden ligger utanför vår rätt** | E50 |
| Leverantörsbyte finns på angivet datum | E47 |
| Enheten stämmer | E73 |
| Mätare och register stämmer med PRODAT-uppgifterna | E61, E62 |
| Decimaler | E51 |
| Antal observationer stämmer med period och upplösning | E87 |

Jämförelse mellan mätarställningar och energi görs inte längre (U §1.8, från 25-A-4).

**Rätt till värdena.** Kontrollen "anläggningen känd men perioden fel" är där rollerna skiljer sig:

- *Elhandelsföretag:* perioden ska ligga inom en leveransperiod för anläggningen (från Z04, till Z05).
- *Energitjänsteföretag:* perioden ska ligga inom ett aktivt tillstånd för anläggningen (rapportstart i Z14 till slut i Z14 eller Z15), och upplösningen ska vara den som Z14 anger.

Samma anläggning kan vara giltig i den ena rollen och ogiltig i den andra; rollkoden i meddelandet avgör vilken rätt som prövas.

### 7.9 Tider för mätvärden

Belagt: rättelser inom 12 dagar efter mätdygnet (U §3.6.6, §3.6.9); månadsvärden senast den femte vardagen eller den tionde i månaden (U §3.6.14); inmatningspunkter senast kl 09.00 dagen efter (H §7.1.10). Tidsplanen för kvartsvärden i uttagspunkter till elhandelsföretag (H §7.3.3) är **ej belagd** här och ska läggas in.

Systemet ska bevaka per anläggning och roll att väntade värden kommer, att temporära värden (21) ersätts inom 12 dagar, och kunna begära saknade värden (E73, där det är överenskommet).

---

## 8. AI-listan

Avstämning av grunduppgifter mellan elnätsföretag och elhandelsföretag (AI 14-A-3). Inte EDIFACT; sänds som fil över krypterad förbindelse.

- Semikolonseparerad textfil, filtyp `.csv`. Version `Ver20140401`. Avslutande semikolon på varje detaljrad.
- Filnamn: `AI_<avs>_<mott>_<från>_<till>_<skapad>.csv`; BI-lista `BI_<avs>_<mott>_<giltig>_<skapad>.csv`.
- **Huvud:** `AI`; nätföretagets Ediel-id och namn; elhandelsföretagets Ediel-id och namn; SkapatDatum (CCYYMMDDHHmm); tomt; FrånDatum; TillDatum (till men inte med); version.
- **Detaljrad:** nätavräkningsområde; anläggnings-id; kodlista (9/89); fyra tomma; adress; postnr; ort; balansansvarigs id; mätarnummer; avräkningsmetod (Z31/Z32); årsförbrukning; rapporteringsfrekvens; mätmetod (Z01/Z02/Z04); produktkod; kundens id; kundens namn; FrånDatum; TillDatum.
- Elhandelsföretaget lämnar mätarnummer, avräkningsmetod, årsförbrukning, frekvens, mätmetod och produktkod tomma.
- Ändras en uppgift under perioden får anläggningen flera rader i datumordning; från/till på raden fylls bara i när datumet ligger inom huvudets period.
- En fil behöver inte omfatta mer än en månad.
- BI-listan (byte av anläggnings-id eller nätområde) sänds bara av elnätsföretag och har en rad per anläggning.

Systemet ska kunna skapa en AI-lista ur sina leveranser för en period, läsa nätägarens lista och redovisa skillnader per anläggning och fält, samt ta emot en BI-lista och byta identitet på giltighetsdatum utan att bryta historiken.

---

## 9. Systemets delar

| # | Del | Ansvar |
|---|---|---|
| 1 | **Transport in** | Hämta mail, kontrollera TLS och avsändardomän, dekryptera S/MIME med rätt nyckel, lagra råbyten och mottagningstid. En bilaga = en överföring; fler bilagor behandlas var för sig. |
| 2 | **Råarkiv** | Oföränderlig lagring av varje mottagen och sänd fil, med hash. Källa för all ombearbetning och för utväxlingsloggen. |
| 3 | **Kuvertläsare** | UNA, tokenisering med släpptecken, UNB/UNZ, uppdelning i meddelanden. |
| 4 | **Syntaxkontroll** | Punkt 4.3. Ger CONTRL-beslut. |
| 5 | **Bolagsupplösning** | Punkt 2.4. Ger (bolag, miljö, roll) eller håller. |
| 6 | **Regelkatalog** | Per familj och utgåva: fältmatris R/D/O/X med villkor, kodlistor, tillåtna typer per roll, frister, feltexter. Väljs efter datum. Källhänvisning per regel. |
| 7 | **Anvisningskontroll** | PRODAT per anläggning (P Bilaga 4); UTILTS huvud och transaktion (U Bilaga 1). |
| 8 | **Funktionskontroll** | Mot egna register: anläggning, leverans, tillstånd, ärende, mätare, register, produkt, period (U Bilaga 2; P §3.3 för 40-koderna). |
| 9 | **Kvittensmotor** | Bygger CONTRL, APERAK, UTILTS-ERR. Lagrar beslutet före sändning. Idempotent. Bevakar 30 minuter. |
| 10 | **Kvittensmottagare** | Matchar inkommande kvittenser mot egna utskick inom bolag och miljö; larmar vid negativ eller utebliven. |
| 11 | **Ärendemotor** | Tillståndsmaskiner för leverantörsbyte, flytt, annullering, hävning, masterdata, tillståndsbegäran och avslut. Frister i svensk tid. |
| 12 | **Register** | Anläggningar, kunder, leveranser (elhandel), tillstånd (energitjänst), mätare och register, balansansvar, motparter med Ediel-id, adresser och certifikat. |
| 13 | **Mätvärdeslager** | Revisionskedjor enligt 7.7, med kvalitet och källa. Ett aktuellt värde per period. |
| 14 | **Meddelandebyggare** | Bygger PRODAT och UTILTS ur ärenden; samma regelkatalog som kontrollen. Konverterar tecken, delar namn och adresser, skapar unika referenser. |
| 15 | **Utkorg och transport ut** | Kö per bolag och miljö, kryptering, sändning, omförsök utan dubbelsändning. Spärr så att produktion bara sänds för bolag som aktiverats. |
| 16 | **Avstämning** | AI-/BI-listor; bevakning av uteblivna mätvärden och temporära värden. |
| 17 | **Larm och manuell hantering** | Hållna filer, negativa och uteblivna kvittenser, frister som närmar sig, certifikat som går ut. |

### 9.1 Mottagningsflöde

```
mail → [1] lagra råfil → [3] kuvert → [4] syntax ──fel──► CONTRL 4, slut
                                         │ok
                                         ▼
                                   CONTRL 1  (inom 3 min)
                                         ▼
                      [5] bolag/miljö/roll ──oklart──► håll, larm (ingen negativ kvittens)
                                         ▼
                    dela i meddelanden; är det en kvittens? ──ja──► [10]
                                         ▼ nej
             [7] anvisningskontroll → [8] funktionskontroll → lagra effekt
                                         ▼
                [9] APERAK / UTILTS-ERR per anläggning eller transaktion (inom 30 min)
                                         ▼
                            [11] ärendemotor, [13] mätvärden
```

Dubblett av UNB-referens → negativt CONTRL. Dubblett av PRODAT-meddelande → APERAK 40/103. Samma UTILTS-transaktion igen → ingen ny effekt. Ombearbetning av en redan behandlad råfil ger samma kvittens och ingen ny effekt.

### 9.2 Sändflöde

```
affärsbeslut → [11] ärende → behörighet (bolag, roll, anläggning, frist) → [14] bygg
   → kontroll med samma regler som vid mottagning → [15] kö → kryptera → sänd
   → vänta CONTRL (30 min) → vänta APERAK (30 min) → vänta affärssvar (frist per typ)
```

Före bygge kontrolleras: bolaget har rollen i miljön; motparten är giltig aktör med adress och certifikat; anläggning och kund hör till bolaget; fristen för typen är inte passerad; för Z13 finns nätägaravtal och kundavtal; för Z18 finns ett aktivt tillstånd med känt id.

### 9.3 Tidsbevakning

| Bevakning | Frist | Källa |
|---|---|---|
| Sänt CONTRL | 3 min normalt, 30 min senast | T §2.1 |
| Sänt APERAK / UTILTS-ERR | 30 min | T §2.2, U kap. 4 |
| Mottaget CONTRL på eget utskick | 30 min | T §2.1 |
| Mottaget APERAK på eget utskick | 30 min | T §2.2 |
| Z02 efter Z01 | 30 min | H §10.2.1 |
| Z04 efter Z03 | 3 dagar | H §10.2.1 |
| Z05 efter Z08H | 3 dagar | H §10.2.1 |
| Z14 efter Z13 | 21 dagar | H §10.2.1, §11.3 |
| Sändfönster Z03L | 14 månader till 14 dagar före start | H §10.2.1 |
| Sändfönster Z03LK | 14 månader före till inflyttsdagen | H §10.2.1 |
| Z03C | 4 dagar före start (L) / inflyttsdagen (LK) | H §4.1.7 |
| Z09B | 1 månad före | H §10.2.1 |
| Ny Z13 efter utebliven godkännande | tidigast efter 21 dagar | H §11.3.6 |
| Temporära mätvärden ersatta | 12 dagar | U §3.6.9 |
| Utväxlingslogg | minst 30 dagar | T §7.7 |
| Certifikat, egna och motparters | före utgång; rot V2 till 2028-01-14 | T Bilaga A.3.3 |

Dagar räknas i svensk tid. Om "dagar" i handbokens tabell avser kalenderdagar eller vardagar framgår bara för Z10 (vardagar) och Z06F vid mätmetodbyte (kalenderdagar); för övriga är det ej belagt och ska klarläggas.

---

## 10. Test och produktion

- Miljön är en del av nyckeln för varje post (2.3). Ingen fråga, kö eller matchning får gå över miljögränsen.
- Utgående: UNB 0035 = `1` i test, utelämnat i produktion. En kvittens ärver originalets testflagga.
- Inkommande: testflaggan ska stämma med miljön för den mottagande adressen; annars hålls filen.
- Produktionssändning kräver uttrycklig aktivering per bolag och roll, efter godkända tester på Edielportalen (H §0, T §7.4).
- Testdata och produktionsdata delar aldrig register, referensserier eller mätvärdeslager.

---

## 11. Versionsväxlingar

| Datum | Ändring | Krav på systemet |
|---|---|---|
| 2026-04-01 | PRODAT 26.A, `E2SE6A` | gällande |
| 2026-10-01 | UTILTS 25-A-5 (kod oförändrad `E5SE5A`); handbok 26B | gällande; föregående UTILTS-utgåva tilläts två veckor |
| 2026-11-04 | PRODAT 26.A revision 4 | gällande; revisioner kan komma när som helst |
| 2027-01-01 | Energidelning får användas med S17 | energitjänsteföretag: kvart, E17/E18 |
| 2027-04-01 | PRODAT 27.A, `E2SE7A`, S19 | två utgåvor parallellt, val efter datum |
| 2027-07-01 | Sistahandsleverantör ersätter anvisad leverantör (el) | ny process för Z04A |

Regelkatalogen ska därför kunna hålla flera utgåvor samtidigt, var och en med giltighetsperiod, och varje behandlat meddelande ska spara vilken utgåva det prövades mot.

---

## 12. Kvar att belägga innan bygget är komplett

1. UTILTS fälttabeller per typ (U §3.7) och segmentbeskrivning (U §3.9): exakta R/D/O/X per fält för E66, S02, E31, S03, S05, E73, ERR, och formen för kvalitetssegmentet.
2. U §3.6.13 (UTILTS efter Z06F, frånkoppling och tillkoppling) och §3.6.15 (interpolering vid leverantörsbyte).
3. H kap. 4 (processerna för leverantörsbyte, anvisning, mottagningsplikt, strukturdata) och kap. 6–7 (insamling, tidsplaner för rapportering till elhandelsföretag).
4. H §10.1 (kommunikationsregler, fel i kommunikationen, tidskrav).
5. Mätföreskriften (EIFS) i original, och EIFS 2026:8 som handboken förbereder för.
6. Tidsserieproduktlistan och räkneverkskoderna som data i regelkatalogen.
7. Testkraven i TGT- och AGT-handledningarna, som avgör vad som måste klaras före produktion.
8. Om "dagar" i fristerna är kalenderdagar eller vardagar där handboken inte säger det.
