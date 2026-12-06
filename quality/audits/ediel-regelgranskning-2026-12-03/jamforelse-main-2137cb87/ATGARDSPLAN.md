# Åtgärdsplan: från jämförelsen till ett korrekt Gridex OPS

**Underlag:** `GAPRAPPORT.md` (bekräftade och troliga sakfrågor) och `ARKITEKTUR_CENTRALA_REGLER.md` (central regelkälla).
**Status:** förslag 2026-12-06. Ingen kod är ändrad.

## Gemensamma ramar för varje PR

- **Före arbetet:** ägaren godkänner. Därefter görs en atomisk claim på #766 enligt reservationsprotokollet. En skrivare per fil.
- **Storlek och tester:** små PR:er. Varje PR har tester som anropar koden och är taggade `// masterplan: <ID>` (och `// ediel-rule: <v54-ID>` när registret finns). Två oberoende slutgranskare. Migreringar görs bara framåt. RLS, tenant-isolering och befintliga skydd får inte försvagas.
- **Regelns placering:** varje rättning läggs i den centrala regelkällan när den finns (PR 1 nedan), aldrig som en ny literal i en motor. Rättningar som måste ske före PR 1 får en `TODO(ediel-rule)` och flyttas i nästa steg.
- **Godkända masterplan-regler:** en PR som ändrar beteende i en regel som redan är VERIFIED i `quality/audits/ediel-masterplan-v2/coverage.json` ska lista regelns id. Den kräver en avgränsad överlämning eller claim på #766 för den raden. Test och coverage-raden revideras i samma PR. Det gäller bland annat TR-09 (PR 0.5), ACK-10/P-17 med `ediel-prodat-z04-persisted-ack.test.ts` (PR 1.2) och IMP-04/ENV-03 med `ediel-imp-04-env-03-utilts-envelope.test.ts` (subadress i fas 4).
- **Beslutsnummer:** AP-B1–AP-B6 finns i den här planen, AR-B1–AR-B9 i `ARKITEKTUR_CENTRALA_REGLER.md`.
- **Godkännande:** en rad räknas som godkänd först när testet är grönt på main. Uppdatera då `JAMFORELSE_v54_mot_main.jsonl.gz` (eller en ny jämförelse) och coverage enligt AGENTS.md.

## Fas 0 – före 2026-12-31 (tidskritiskt)

| PR | Innehåll | Sakfrågor | Not |
|---|---|---|---|
| 0.1 | Regelregistrets skelett (`lib/ediel/rules/`, `defineRule`, `getRule`/`param`) och kvittensfristen 30 min, flyttad från 4 ställen till 1 | A-KVITTENSKLOCKOR (delvis) | Arkitektur-PR 1. Beteendet ändras inte. |
| 0.2 | Bevakning av Z04L som datumstyrd regel. Till och med 2026-12-30: 3 kalenderdagar. Från 2026-12-31: 24 h löpande från nätets mottagning av Z03L (beslut F-016, P-04 och P-05). Gäller bara Z03L/LK, inte Z03C. Inline-värdena i `inboundOverdueMonitor.ts:42–43` ersätts. | C1-Z04-BEVAKNING, G-Z04L-24H | Bevakningen är Gridex egen. Att sända inom 24 h är nätets skyldighet. |
| 0.3 | Helgdagskalender (daterad data 2026–2030) och en enda modul för flytt enligt SFS 1930:173. Regeln anger per frist om flytt görs: EIFS-frister flyttas, handbokens frister flyttas inte. | C1-HELGDAG | Arkitektur-PR 4, delvis |
| 0.4 | Energidelning, elleverantörens lagstadgade del från 2027-01-01. Ta emot anmälan, granska den, begära komplettering, registrera och bekräfta (ED-ANM-01–05). Avdrag per kvart = min(andel × inmatning, uttag) med de fyra undantagen i 14 kap. 6 § (ED-ANM-04, ENERGI-DEBIT, V48-SE-R-DEDUCTION). Inget Ediel-meddelande. | V2-ED-DDQ, G-ENERGIDELNING-ANMALAN | Störst risk mot datumet. Delas upp i datamodell och register, beräkning, och koppling till fakturering. Kräver en ny migrering med RLS per bolag. |
| 0.5 | Kvittenser utan S/MIME. Rättas efter ägarens bekräftelse av att källan (T 24.A r7 §3.1 och 38-svar v2, punkt Svk 25) går före beslutet TR-09. | A-SMIME-KVITTENS | Ägarbeslut krävs |
| 0.6 | Automatisk CRL-hämtning från CDP, med den befintliga reservvägen (närmast föregående CRL och larm) kvar | A-CRL-HAMTNING | Hindrar att krypterad PRODAT blockeras |

## Fas 1 – januari 2027: rätt kvittens och mottagning (HÖG)

| PR | Innehåll | Sakfrågor |
|---|---|---|
| 1.1 | Val av felkod ur regler: ERC, A903 och A904 bärs av regelutfallet och strängheuristiken tas bort (arkitektur-PR 2). A903 100, 102, 104–108 och 110 införs. Fel mottagare ger 42/208. | E-A903-KODER, E-FEL-MOTTAGARE-208 |
| 1.2 | Saknat fält 313 avvisas inte, i alla PRODAT- och UTILTS-familjer (T §2.2, K-01, R-01). Låsande tester skrivs om. | V2-313, F-313, E-F313-UTELAMNAD |
| 1.3 | Fält som inte används ger aldrig negativ kvittens (T §7.5). Gäller UTILTS och Z15 C829. Värde i oanvänd 1131. | F-OANVANT-X, V2-Z15-C829, C2-X1131 |
| 1.4 | Fel i UTILTS-huvudet ger APERAK i stället för undantag: 202, 311 och 312 ger 41/42. En utgången version ger BGM 27 med 42/312. Felaktiga PRODAT 311/312 ger 42. | F-202, F-311, F-312, V2-311-312, G-UTGANGEN-VERSION |
| 1.5 | Genererade kodlistor från v54 (arkitektur-PR 5a; kräver beslut AP-B5 om exporten på main). Mottagningskontroll per familj: Z04/Z04A/Z04H/Z04D/Z10M, Z06 (rätt A904; 217=Z02 tillåtet), Z02 och Z14V/VH. Dela upp i en PR per familj. | C2-217-254-KOD, V2-KODLISTA-MOTT, V2-Z06-A904, C2-Z02-MOTTAG, V2-Z14-MOTT |
| 1.6 | Rimlighetskontroller vid mottagning: 205 får inte ligga framåt i tiden, 260 ska ha format och vara ett känt område, kund-id 227 och SE1/SE2 kontrolleras, elanvändaren i Z06E kontrolleras | V2-205, E-F205-FRAMTID, V2-260, V2-227, C1-SE2, V2-Z06E-UD |
| 1.7 | Kuvert och CONTRL: dubblett av UNB/0020 ger negativt CONTRL. Testflaggan får inte avgöra korrelationen. UNB-element, inledande nollor och blanktecken/CRLF kontrolleras. | A-UNB-DUBBLETT, A-TESTFLAGGA-KORR, A-UNB-ELEMENT, A-NUM-NOLLOR, A-BLANK-CRLF |
| 1.8 | Processfel: undantag i Z09B-spärren efter sen Z04/Z04D. Spärr mot ny Z13 inom 21 dagar och treveckorsregeln för fält 326. Gridex E73 byggs rätt. AI/BI-huvud godtar avslutande semikolon. | C2-Z09B, V2-Z13-21D, G-Z13-TREVECKOR, F-E73-BYGG, E-AI-HUVUD-SEMIKOLON |
| 1.9 | UTILTS enhetskod ger APERAK 42/264 och inte UTILTS-ERR | F-264 |

## Fas 2 – februari till mars 2027: PRODAT 27.A (ska vara i drift 2027-04-01)

| PR | Innehåll | Sakfrågor |
|---|---|---|
| 2.1 | BPI och versionstoken flyttas till registret, och literalvakten införs med spärrhake (arkitektur-PR 3) | 27A-GLOBAL (förutsättning) |
| 2.2 | Guideperioder för 26.A r4 (till 2027-03-31) och 27.A r1 (från 2027-04-01), med tvåveckorsövergång för inkommande | 27A-GLOBAL, G-26A-REVISION |
| 2.3 | Fältdata för 27.A genereras från v54 (cirka 13 000 rader med giltighet från 2027-04-01) och kopplas in per familj | 27A-GLOBAL |
| 2.4 | APERAK och CONTRL för 27.A. Tidsresetester för datumen 2027-03-31, 04-01, 04-14 och 04-15. | 27A-GLOBAL |
| 2.5 | S19 och Z13S–Z18S, bakom spärren för energidelning. Spärren lyfts bara efter ett kommersiellt beslut. | G-S19-ENERGIDELNING-PRODAT, V2-ED-DGI |
| 2.6 | Provkörning med Ediel-testsystemet innan 27.A tas i drift, om Svenska kraftnät erbjuder det. Testregistrets facit rättas. | G-PROVREGISTER |

## Fas 3 – före 2027-07-01

| PR | Innehåll | Sakfrågor |
|---|---|---|
| 3.1 | Sistahandsleverantör: Z04A/Z26 med kontroll av fält 260 (42/260) och roller från 2027-07-01. Luckan L5 (offentliggörande) står kvar. | G-SISTAHAND, C2-SISTAHAND |

## Fas 4 – löpande (MEDEL och LÅG)

**UTILTS**
- UTILTS-ERR: orsakerna E29, E16, E18, E47 och E55 införs. E87 skrivs inte om. Beslutad ordning E7 och en 531 per transaktion.
- Mottagen UTILTS-ERR kontrolleras.
- Produktkoder och kombinationer: 506, 511 och produktkatalogen.
- 223, 254, 513, 502 och 509.
- SG5 ≤ 999 ger en diagnos.
- E87 och S02 över tolv månader.
- Villkorade D-fält, inklusive 530a.

**APERAK och kuvert**
- Normaltid i DTM+137.
- DOC+…:SVK bara för S01–S07.
- Text för A905.
- SG4 i dubblettsvaret.
- 1131=SVK.
- Avsändaradress per mottagen adress.
- Subadress i UTILTS.
- Kontroll av CONTRL-profilen.

**Bevakning och processer**
- Intern bevakning: E18, E40, E45, E46, påtal inom tre vardagar och mätning av kvittenstider.
- Sändfrister som spärr för Z08H, Z09D och Z09F/G.
- Z10M: kl 00:00 och 224 ≠ 225.
- Z18 utan E37.
- L654Q med startdatum.
- Produktkod med gemener.
- Kodlistor vid sändning.
- Korrelation med eget original (226, 325, 223).
- Blandade PRODAT-funktioner i samma överföring.

**Städning**
- TGT-testdata tas bort ur `ack.ts`.
- Död kod tas bort: `utiltsErrorReason.ts`, UCI 7, reservvägen med `'40'`.
- `CURRENT_UTILTS_GUIDE` uppdateras.
- Parallella fältmatriser slås ihop (arkitektur-PR 5 och 6).
- Certifikat: policy-OID och nyckellängd kontrolleras, och reservmatchningen görs på utfärdare och serienummer.
- MIME-filnamn utan siffror (E48).
- E31-T avvisas (E16).
- Ogiltig 509 kopieras inte till svaret (E38).

## Beslut som ägaren behöver fatta före respektive fas

| # | Fråga | Behövs till |
|---|---|---|
| AP-B1 | Godkänner du arkitekturen (en regel per fil, register, matrisen som enda källa, CI-vakter) och ordningen ovan? | Fas 0 |
| AP-B2 | Kvittenser utan S/MIME enligt T 24.A r7 §3.1 och 38-svar v2 punkt Svk 25, i stället för TR-09 (2026-10-04)? Enligt din stående regel gäller källan. Bekräfta. | PR 0.5 |
| AP-B3 | Är 24 h för Z14 i `inboundOverdueMonitor.ts` en avsiktlig larmtröskel (blir då en GRIDEX-regel) eller ett fel mot 21 dagar? | PR 0.2 |
| AP-B4 | Energidelning som DGI (S17 jan–mar och S19 från april): ska den kommersiella starten beslutas? Fram till dess förblir den spärrad. | PR 2.5 |
| AP-B5 | Ska v54-exporten checkas in på main (cirka 11 MB gz) som låst källa för generatorn? | Arkitektur-PR 0 och PR 1.5 |
| AP-B6 | E74 och S07 (bilaterala) förblir manuell hantering? | Fas 4 |
