# Granskning av egna dokument och byggmatrisen

Det här dokumentet granskar det jag själv skrev under granskningen 2026-12-06/07. Granskningen hade två delar, utförda av två oberoende granskare:
- byggmatris v54, där fynden heter N01–N22 och kommer utöver de kända fynden M1–M11;
- dokumenten i `../jamforelse-main-2137cb87/`, alltså gaprapporten, arkitekturen, åtgärdsplanen, matrisanmärkningarna och övriga, samt planen. Där heter fynden D01–D51.

**Inget har ändrats ännu.** Rättelserna i matrisen görs i en egen omgång, nr 20. Dokumentens fel rättas när rättningsplanen skrivs om tillsammans med ägaren.

## Del 1: Byggmatris v54

# Adversariell granskning av byggmatris v54 (endast läsning)

Granskat: `regelmatris-v54/regler_v54.jsonl.gz` (50 295 rader) med metadata, `LUCKLISTA.md`, `INTYG_v54.md`, `JAMFORELSE_INSTRUKTION.md`, ägarbesluten i `../beslut/` (L1–L5, verksamhetsbeslut, avvikelser_i_svaren, F-016) och `jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md` (M1–M11). Ingen fil i repot har ändrats.

Utdata:
- `fynd.tsv`: 22 nya fynd, N01–N22, med de kolumner uppdraget föreskriver. För stora fynd är ID-listan avkortad till 40 ID.
- `id_listor.tsv`: alla rad-ID per fynd, med flik, Excelrad, säkerhet och sakfrågan om raden redan ingår i M1–M11.

## Metod

1. **Maskinellt.** Raderna lästes med `python3 -I`. ID:n som redan ingår i M1–M11 togs ur jämförelsefilen (kluster och `fp_skal`, 1 375 ID). Därefter kördes riktade sökningar:
   - polaritet: regel och förväntat beteende mot utfallskolumnerna;
   - "Ingen kontroll" mot de ERC som testfallen kräver;
   - texten "grått eller behöver inte kontrolleras" mot förbudsformuleringar, uppdelat per R/O/D;
   - fält som inte används men ändå ger ERC 42;
   - format- och syntaxord (7111, blanksteg, längd, numeriskt) mot APERAK;
   - giltighetsfälten mot flik, ID-prefix (P26/P27), kolumnen Giltighet, datum i texten och lagens ikraftträdande;
   - status R/D/O och ERC för samma variant och fält i olika flikar;
   - ansvarig roll (nätet, eSett, BRP, gas).
2. **Manuellt.** Varje BEKRÄFTAD-fynd är prövat mot originaltexten i scratchpaden:
   - P 26.A r4 och P 27.A r1 (`s2/lay`): Bilaga 4 s. 121, §2.2 s. 23, §2.3 s. 36 med fotnot, versionsrader;
   - T 24.A r7 (`q/T24A7r7.txt`): §2.1.1–2.1.2 s. 12–13, §7.5 s. 37, versionstabellen s. 19;
   - U 25.A-5 Bilaga 1 s. 121;
   - SFS 2026:1281 14 kap. 6 §, SFS 2026:1282 1 § och SFS 2026:1522 13 kap. 7 § med övergångsbestämmelser;
   - EU 2026/855 art. 12 och EIFS 2025:1.

## Sammanfattning

| Feltyp | Nya fynd | Rader (BEKRÄFTAD) | Rader (TROLIG) |
|---|---|---|---|
| 1 Intern motsägelse i en rad | 2 (N01, N21) | 460 | – |
| 2 "Behöver inte kontrolleras" läst som förbud, och omvänt | 4 (N02–N05) | 115 | 14 |
| 3 Syntaxfel som ger APERAK i stället för CONTRL | 1 (N06) | – | 2 |
| 4 Roll: nätets, BRP:s, eSetts eller gasens skyldigheter som Gridex-regler | 4 (N17–N20) | 29 | 103 |
| 5 Dubbla eller motstridiga regler för samma fält och period | 4 (N11–N14) | 35 | 10 638 (systemfel) |
| 6 Giltighetsdatum som inte stämmer med källan | 6 (N07–N10, N15, N16) | 66 | 59 |
| 7 Ägarbeslut | 1 (N22) | 3 | – |
| **Summa** | **22** | | |

N12 och N13 (5/6) och N14 räknas under typ 5 i tabellen.

### De viktigaste nya fynden

1. **N01, 457 rader i fältkatalogen säger emot sig själva (samma mönster som M3).** Kolumnen "Kontroll vid mottagning" säger "Ingen kontroll, varken om fältet finns eller saknas". Samma rads TF1/TF2 och Felkod kräver däremot ERC 41/42 med A904. Det gäller grå R-, O- och D-fält som 316 (38 rader), 204, 301, 237, 303, 249, 250–253, 317, 318 och 258, och även FK-PF-Z10M-225, som är M3:s motsvarighet i fältkatalogen. Bilaga 4 s. 121 gör kontrollen frivillig. Varje rad måste välja ett utfall.
2. **N05, 75 UTILTS-rader avvisar fält som inte används.** Raderna lyder: "Används inte i S02 … Skickas det ändå prövas … Fel kod ger ERC 42 … negativt APERAK". Det strider mot T §7.5 ("får detta inte resultera i negativt APERAK") och mot matrisens egen instruktion §6.
3. **N02, M2 är ofullständig.** Ytterligare 22 rader för fält 316 (R) säger uttryckligen "Saknat eller felaktigt fält ger ingen negativ APERAK", "kan därmed inte härledas" eller "accepted": Marknadsfält Z03L–Z18V, P26 Z18V, P27 Z15/Z18 och proven V19 och V21. N03 och N04 visar samma förbudstext för grå O- och D-fält, 32 rader. För 249, som är ett datum, strider texten också mot "Samtliga datum bör kontrolleras att de har rätt format".
4. **N12 och N11, 26.A-regler saknar slutdatum.** 10 638 regelrader ur 26.A (P26-*, PF-*) har ingen giltig_till. Efter 2027-04-01 gäller de därför parallellt med 27.A-raderna. Konkret följd i 30 rader för fält 312: E2SE6A krävs med öppet slut, samtidigt som 108 rader kräver E2SE7A från 2027-04-01. Fältkatalogen har däremot rätt slutdatum.
5. **N13, fel kod för energidelning i januari–mars 2027.** PV-004 anger S19 från 2027-01-01. Men 26.A, som gäller till 2027-03-31, har ingen S19 och använder S17 (P 26.A §2.3 s. 36 med fotnot 1). Det motsäger N27-05 och MSG-P-DELNING-26, som i sin tur saknar datum.
6. **N07, N08, N10 och N14, datum som inte går ihop.**
   - 11 rader har ett omöjligt intervall, där från-datumet ligger efter till-datumet (2027-07-01 > 2027-06-30 och 2027-04-01 > 2027-03-31).
   - 38 rader i PRODAT per undertyp (26.A) för fält 312 är daterade från 2027-04-01 men säger "Aktuell svensk elprofil E2SE6A".
   - P27-PF-Z04A-260 och -SVAR låter sistahandsavvisning gälla 2027-04-01–06-30, före lagens 2027-07-01. Det strider mot Z04AZ25-K-F260-A-ROLE ("ingen avvisning till och med 2027-06-30").
7. **N17, nätets skyldigheter som inte är fångade av M8 och M11.** 29 BEKRÄFTAD-rader har subjektet "Nätföretaget ska …", bland annat EIFS 7 kap. 5–12, 11 kap. 1–13 och 12 kap. 6 §, samt VE-04, FE-04, Ei4 och DGI-VH-OVERLAP. De står som KÄLLA-regler för DDQ/DGI. M11 flyttade bara 22 av raderna i EIFS-fliken.

## M1–M11 (kända fel, hålls isär från de nya fynden)

| # | Kontroll i denna granskning | Bedömning |
|---|---|---|
| M1 | De 70 raderna är exakt alla kombinationer med `242 produktkod = {felposition_i_7111}` i Z06F/G. De närliggande raderna `217_SAKNAS_I_7111` (115) och `{endast_506_i_p5}` är inte samma fel. Mätmetodkoden har tre tecken och ryms i 7111 (an..3), och andra 7110 är an..35, så APERAK är rätt för dem. | M1 är fullständig. Ingen variant hittades. Den enda tänkbara syntaxvarianten är N06 (avslutande blank, TROLIG). |
| M2 | 22 rader för 316 med samma förbudstext saknas i M2, se N02. Samma förbud gäller grå O- och D-fält, se N03 och N04. | M2 är ofullständig. |
| M3 | Polaritetsskanningen hittade M3 som enda direkta motsägelse mellan regel och kolumn. Kolumnen ERC i samma rad är också "100" och behöver rättas tillsammans med Förväntat källutfall. Fältkatalogens motsvarighet (FK-PF-Z10M-225 och FK-P27-PF-Z10M-225) har samma typ av motsägelse, se N01. | M3 stämmer. Rättelsen bör omfatta kolumnen ERC och N01. |
| M4 | Fliken Allmän APERAK 05B har 123 rader, och alla ingår i M4. | Stämmer. |
| M5 | Ej omprövad i sak. | – |
| M6 | 6 av N05:s 75 rader är E74-rader som ingår i M6, men felet i N05 (avvisning av fält som inte används) är ett annat. | Stämmer. N05 gäller separat. |
| M7 | Ej omprövad i sak. | – |
| M8 och M11 | Flera rader med "Nätföretaget ska …" ingår inte, se N17–N19. Kontroll: de 112 nätägarrader och 27 BRP-rader i Ediel provsteg som inte ingår i M11 är INFO, så de är rätt hanterade. | M8 och M11 är ofullständiga för EIFS-fliken och marknadsflödesflikarna. |
| M9 | Ej omprövad i sak. Två V2-ED-UTANFOR-rader förekommer i N16 (datum). | – |
| M10 | Gäller registret, inte matrisen. | – |

## Ägarbesluten (typ 7): kontrollerat utan avvikelse

- **L1–L5.**
  - De 7 LUCKA-raderna motsvarar exakt de luckor som står kvar (FT-07-LUCKA, V48-SE-R-DELEGATION, Z04A-FUTURE-ACTOR, Z04A-P27-INJECTION, V48-U01, V48-U07-LUCKA och V48-U08).
  - L4a är infört i SF-24-LUCKA, V48-AV-F04-LUCKA och V48-AV-R02, i sak enligt vägledningens steg 7. Datumfälten saknas dock, se N22.
  - L3 är infört som ED-ANM-05 (från 2027-01-01). "Avdrag görs först när anmälan är fullständig" har stöd i SFS 2026:1522 13 kap. 7 §.
  - L4: avdrag som huvudregel (V48-SE-R-DEDUCTION, KÄLLA) stämmer med 14 kap. 6 §. Ingen rad säger att Gridex aldrig gör avdrag.
- **Ägarsvar som avviker från källan.** Källan följs:
  - E53/Svk34: T-21-LUCKA, T-24, WD-07, RW-04 och VW-12-SVAR följer T A.3.2.1 (föregående CRL med larm) och inte ägarens paus.
  - Svk19: Z24 vägras för Z13/Z14/Z18.
  - Ingen rad tillåter att UNB-id återanvänds (D12).
  - Ingen rad avskaffar treveckorsregeln (D11/E12).
- **F-016 och F-018 (24 timmar).** EU 2026/855 art. 3 gäller från 2026-12-31, vilket stämmer med raderna som har giltig_till 2026-12-30 för tredagarsfristen. Det svenska beskedet gäller från 2027-01-01. De berörda raderna ingår i M8.

## Kontroller utan fynd

- Polaritet: positivt eller negativt utfall i regeltexten mot utfallskolumnerna. Endast M3 hittades.
- ERC 41 mot 42 för samma variant, fält och villkor i olika flikar. Inga verkliga konflikter, bara fel i regexen.
- UNSM-format i M1:s mönster (7111, an..3) för 217, 7110/p5 och CAV med flera värden. APERAK är rätt för dem eftersom värdet ryms i UNSM-formatet.
- Datumformat för grå datumfält i fältkatalogen. Undantaget om datumformat ("bör formatet ändå kontrolleras") finns, utom i Marknadsfält 249 (N03).

## Begränsningar

- Granskningen är maskinell med riktad manuell prövning, inte en läsning av alla 50 295 rader.
- Fynd som är TROLIG behöver kontrolleras rad för rad, särskilt N12 (där en del 26.A-regler är oförändrade i 27.A), N16 och N18.
- Excelfilen har inte jämförts cell för cell med JSONL-filen. Fynden gäller JSONL, som är jämförelsens huvudfil.
- Gas och eSett genomsöktes bara efter ansvarig roll och nyckelord.


## Del 2: Mina dokument

# Granskning av jämförelsedokumenten (main 2137cb87) och planen

**Datum:** 2026-12-07
**Granskade filer:** `GAPRAPPORT.md`, `ARKITEKTUR_CENTRALA_REGLER.md`, `ATGARDSPLAN.md`, `MATRIS_ANMARKNINGAR.md`, `FALSKA_POSITIVA.md`, `EJ_PROVAT.md`, `FRAGOR_INFOR_RATTNING.md`, `README.md` och planen `kolla-igenom-alla-filer-glistening-neumann.md`.
**Underlag:**
- Koden på `origin/main` f7d0e58 i en worktree (WT).
- Matrisen v54 (`regler_v54.jsonl.gz`, `JAMFORELSE_INSTRUKTION.md`).
- `JAMFORELSE_v54_mot_main.jsonl.gz` och `KLUSTER.tsv`.
- Källtexterna i `q/` (T 24.A r7, P 27.A) och `sfs/` (SFS 2026:1281, SFS 2026:1522).
- Ägarbesluten 2026-12-06/07.

**Läge:** skrivskyddat. Ingen fil i repot är ändrad. Allt jag skrev ligger i `gr2/dok/`.

Alla fynd, med bevis och föreslagen rättelse, finns i `fynd.tsv`. Där finns 51 fynd: 10 HÖG, 18 MEDEL och 23 LÅG. Fyndnumren nedan (#) avser den filen.

## 1. Slutsats

Siffrorna och kodställena i dokumenten håller i stort sett. Planeringen och arkitekturen har däremot allvarliga brister:

1. **27.A hinner inte bli klar till 2027-04-01 med den här planen.**
   - Fältdata för 27.A förutsätter att fältmatriserna byts mot genererade data. Planen lägger det bytet i fas 4 (#1).
   - Native SQL med hårdkodat `E2SE6A` saknas helt i planen. Det gäller minst tio aktiva DB-funktioner och 29 migreringar (#2).
   - Planen vill granska om allt innan någon rättning börjar, och det finns ingen buffert eller reservplan (#3).
2. **Arkitekturen uppfyller inte tre av ägarens krav:**
   - reglerna saknar metadata: namn, beskrivning, gör, kategori och steg (#7);
   - bilaterala överenskommelser per bolag går inte att uttrycka (#8);
   - CI kontrollerar inte reglerna mot facit (#9).

   Designen inför också tillfälliga dubbelvägar utan slutdatum (#10) och skulle generera dubbletter mellan 26.A och 27.A (#11).
3. **Ägarbesluten 2026-12-06/07 är inte införda:**
   - PR 0.4 bygger energidelningen i stället för den beslutade manuella rutinen (#4);
   - S/MIME-rättningen missar två av tre blockeringssteg (#5) och har fel omfattning (#6);
   - Z14 och DGI har fel villkor (#20, #32);
   - mandatet och självmergen saknas (#30);
   - sju frågor står kvar som öppna (#31).
4. **Saker som saknas helt:**
   - dataskydd för energidelningsregistret (#33);
   - utrullning, återställning och övervakning för ändringar som ger fler negativa kvittenser (#34);
   - vilken version kvittensen ska ha under övergången 04-01 till 04-14 (#35);
   - säkerhetskrav för CRL-hämtningen (#37).

## 2. Kontrollerat och korrekt

Följande stämmer mot data och kod:

| Påstående | Kontroll |
|---|---|
| 41 634 poster, en per ID | jsonl: 41 634 poster med unika ID |
| Utfall per område (GAP §2), alla celler och summor | Omräknat ur jsonl; varje cell stämmer |
| EJ PRÖVAD per område och säkerhetsnivå (EJ_PROVAT-tabellen) | Omräknat; summan 5 111 stämmer |
| 115 sakfrågor fördelade på 80/17/17/1, och HÖG/MEDEL/LÅG 26/57/14 | KLUSTER.tsv har 117 rader, eftersom 27A-GLOBAL finns en gång per verifierare. Tabellerna i GAP har 26, 57 och 14 rader. |
| Matrisen har 50 295 rader, 13 385 med `giltig_fran` 2027-04-01, och 2 833 av 6 633 Felkod följer mönstret | Omräknat ur `regler_v54.jsonl.gz` |
| Exporten är cirka 11 MB och finns inte på main | 10 997 353 byte; ingen fil med `regler_v54` i `git ls-tree f7d0e58` |
| `E2SE6A` finns i 29 filer under lib/ediel (59 träffar) och `E2SE7A` finns inte alls | git grep |
| `23-DDQ-PRODAT` finns i 36 filer och 20 migreringar; `E5SE5A` har 76 träffar i 27 filer | git grep |
| Kvittensfristen 30 min | specRegistry:49, acknowledgementEngine:30, fileEngine:614, inboundOverdueMonitor:41, sex migreringar |
| Inline 24 h för Z04 och Z14 | inboundOverdueMonitor:42–43; katalogen deadlinePolicy:101 (3 d) och :140–142 (21 d) |
| Strängheuristiken | decisionEngine:212 och prodatAperak:14 |
| Antal | validator.ts har 52 importer, rules.json har 121 regler och fristkatalogen har 32 poster med utgåva '26A' |
| guideRegistry | :15 (energidelning `held`), :128–155 (26-A, effectiveTo null) och :303 (+13 dagar) |
| Filbudget | 1 800 rader, JSON undantagen |
| Literalvakten | Finns och passerar. Den körs via `__tests__/ediel-normative-authority-boundary.test.ts`. |
| S/MIME-kvittens | T 24.A r7 §3.1, citatet stämmer (q/T24A7r7.txt rad 1013–1016). Kodställena index.part-1:590–602 och part-2:473–491/516–519 stämmer. Migreringen 20261006205324 innehåller TR-09 2026-10-04. |
| Fält 313 avvisas (V2-313) | Testet `ediel-prodat-z04-persisted-ack.test.ts` visar `FTX+AAO++313` och BGM 27. 47 av 47 tester är gröna när de körs med vitest i WT. |
| Lagcitaten | SFS 2026:1281 14 kap. 6 § (avdrag och fyra undantag), SFS 2026:1522 13 kap. 1 och 9 §; båda träder i kraft 2027-01-01 |
| Planens "87 commits" | Stämmer, men ingen av dem ändrar `lib/ediel` eller `lib/inbound-mail`. Alla fil:rad i dokumenten gäller därför även på f7d0e58 (#50). |

Jag stickprovade ett 30-tal kodställen i HÖG-tabellen och i arkitekturen, till exempel prodat26AFieldMatrix:44/53/68/77, prodatProductScope:55–61/104–108, fieldMatrixProjection:48–58/163, utiltsApplicationReference:150–159, inboundProcessing:534–542, versionSelector:45/61, buildProdat:194, ack.ts:876/926, prodatZ14Policy:15–19, aperakEngine:306–309, dedupe:90–100, utiltsRulebook:291 och createAckTimers:24–39. Alla stämde. Det enda felaktiga kodstället var G-E7 (#39).

## 3. HÖG

| # | Dokument | Kort |
|---|---|---|
| 1 | ATGARDSPLAN | 27.A-fältdata (2.3) kräver att laddarna byts (arkitektur-PR 5b och följande), men det bytet ligger i fas 4 |
| 2 | GAP, ATGARDSPLAN, ARKITEKTUR | Native SQL med E2SE6A (minst 10 funktioner, 29 migreringar) saknas i 27.A-arbetet |
| 3 | Planen, ATGARDSPLAN | Granskning före all rättning krockar med datumen 12-31, 01-01 och 04-01; ingen buffert eller reservplan |
| 4 | ATGARDSPLAN | PR 0.4 strider mot beslutet om manuell energidelning från 01-01 och avdrag i januari |
| 5 | GAP, ATGARDSPLAN | S/MIME-rättningen missar `sendContextConsistency.ts:247–252` och DB-funktionen `stage_v1`, och kravet på TLS saknas |
| 7 | ARKITEKTUR | `RuleDef` saknar namn, beskrivning, gör, kategori och steg |
| 8 | ARKITEKTUR | Inga bilaterala överenskommelser per bolag; registret är oberoende av tenant |
| 9 | ARKITEKTUR | Ingen självkontroll mot facit i CI; PROV tas bort och `testfall` är fri text |
| 23 | ARKITEKTUR, ATGARDSPLAN, FRAGOR | Generatorn skulle bygga in matrisfelen M1–M3 och UTANFÖR-rader; omgång 20 måste vara klar före PR 1.5 |
| 33 | ATGARDSPLAN, GAP | Dataskydd saknas för energidelningsregistret och den manuella rutinen |

## 4. Beroenden och ordning

- **Fas 0 är beroende av sådant som kommer senare:**
  - 0.2 (bevakningen av Z04L med 3 dagar fram till 12-30) behöver helgflytt enligt SFS 1930:173, som byggs först i 0.3 (#18). En Z03L som tas emot 12-28 till 12-30 får sin tredje dag på nyårsafton, nyårsdagen eller en lördag, vilket flyttas till 2027-01-04.
  - 1.5 behöver den låsta exporten (arkitektur-PR 0), som inte ligger i någon fas (#22).
  - 1.4 behöver versionsfönstren från 2.1 (#25).
  - Literalvaktens spärrhake kommer först i 2.1, fast reglerna ska gälla från 0.1 (#26).
- **27.A före 2027-04-01:** inte troligt med planen som den ser ut (#1–#3).
  - PR 5 ligger i fas 4.
  - SQL saknas.
  - Fas 2 har två månader, och sex PR:er med två granskare var.
  - Planen granskar om allt först.
  - Kvittensversionen under övergången är inte definierad (#35).
  - Reservplan saknas (#34).

  Förslag:
  - starta 27.A i januari;
  - flytta PR 5 till fas 1–2;
  - lägg till en PR för SQL i fas 2;
  - om DGI står still tills rollen är verifierad, prioritera DGI-posterna i fas 1 (V2-Z13-21D, G-Z13-TREVECKOR) efter 27.A (#21, #32).

## 5. Arkitekturens genomförbarhet

- **Cirkulära importer.** Beroenderegeln ("rules/ importerar inget från lib/ediel") fungerar för data. Den går inte ihop med handskriven process- och tillståndslogik, som behöver DB och parsers. Låt motorerna ge `evaluate` ett färdigt faktaobjekt och lägg en importvakt i CI (#14).
- **Laddaren.** TS-transpile-laddaren läser inte JSON: exports blir `{}` utan fel, vilket jag provade i WT. Den kastar också vid externa importer. Genererad JSON blir alltså tyst tom i skript (#13).
- **Filbudgeten på 1 800 rader.**
  - Barrelfilen `index.ts` når taket vid cirka 900 regler.
  - `utiltsEngine.part-1.ts` har 1 657 rader.
  - `lib/billing/underlayEngine.ts` har 1 781 rader, och dit går troligen avdraget för energidelning.
  - Budgeten gäller också `.tsx`, `.mjs` och `.cjs`.

  (#29)
- **Native SQL.**
  - SQL-funktionerna är SECURITY DEFINER och filtrerar på `company_id`. Att generera eller skriva om dem rör tenant-logik, vilket motsäger "Ingen PR ändrar tenant-logik".
  - Den nya schemafunktionen behöver grants och `search_path`.
  - Kravet på en migrering vid varje hashändring ger onödiga migreringar (#28).
- **Literalvakten.** Mönstren är för breda; till exempel fångar `\d+*60*1000` vanliga timeouter. Vakten skannar inte `supabase/`, så SQL-kontrollen är ny kod och ingen utbyggnad (#48).
- **Typer och ID.**
  - `id: string` gör att `RuleId` blir `string` (#15).
  - `befintligt_id` är inte unikt (695 värden, 2 136 rader) och är fri text för 1 606 R-rader (#12).
  - Filnamnsregeln motsäger `Z14-frister.ts` (#16).
  - LUCKA-raderna tappas i generatorn (#24).
  - Exemplet för Z04L saknar helgflytt och hänvisar till F-018 i stället för F-016 (#17).

## 6. Ägarens krav

| Krav | Uppfyllt? | Fynd |
|---|---|---|
| En central regelkälla | Delvis. Registret och fasaden blir två ingångar, kalendern finns i både kod och DB, och process-logiken ligger utanför registret. | #10, #14 |
| Regler med metadata (namn, beskrivning, gör, kategori, steg) | Nej | #7 |
| Självkontroll mot facit i CI | Nej. Bara diff av generatorn och en spärrhake för tester. | #9 |
| Inga dubbletter och ingen extra kod | Nej. Tillfälliga dubbelvägar utan slutdatum, dubbletter 26.A/27.A, fem ID-scheman kvar och dubblerad S/MIME-policy. | #10, #11, #5 |
| Bilaterala överenskommelser per bolag | Nej | #8, #6 |
| Ägarbesluten 2026-12-06/07 | Inte införda | #4, #5, #6, #20, #21, #22, #30, #31, #32 |

## 7. Saknas helt i dokumenten

- **Dataskydd för energidelning (#33):** rättslig grund, gallring via `lib/gdpr`, revisionslogg, roller och var den manuella rutinen lagrar data.
- **Drift (#34):** utrullning, återställning och övervakning. Det behövs en flagga per bolag och rutt, mätning av andelen negativa kvittenser, en period med bara logg, information till motparter och en reservplan för 27.A.
- **Tenant och ombud (#8, #28):** registret saknar bolag och motpart, och skyddet för tenant-logiken i SQL är inte beskrivet.
- **CRL-hämtningen (#37):** säkerhetskrav saknas, till exempel tillåtna värdar och skydd mot SSRF.
- **Kvittensversionen under övergången 2027-04-01 till 04-14 (#35).**
- **Ny ägarfråga om UTILTS och UTILTS-APERAK/ERR med S/MIME (#6).** Beslutet gäller bara PRODAT-kvittenser, men migreringen tvingar S/MIME för alla familjer.

## 8. Förslag till rättelseordning för dokumenten

1. För in ägarbesluten:
   - stäng AP-B2–B6, AR-B1–B3 och FRAGOR 2–9 och 11;
   - skriv om PR 0.4 till manuell rutin och avdrag i januari;
   - rätta PR 0.5 med tre steg, TLS och endast PRODAT;
   - låt Z14 stå kvar som en GRIDEX-påminnelse;
   - ändra villkoret för DGI till verifierad roll;
   - skriv in mandatet och självmergen.

   (#4–#6, #20–#22, #30–#32)
2. Komplettera arkitekturen:
   - metadatafält i reglerna;
   - en bilateral överlagring per bolag med RLS;
   - ett CI-steg för facit;
   - slutdatum för de tillfälliga dubbelvägarna;
   - ett ID-schema för R-rader;
   - JSON som `.ts` eller en rättad laddare;
   - `evaluate` som en ren funktion.

   (#7–#15)
3. Ordna om åtgärdsplanen:
   - lägg till PR 0.0 för exporten;
   - låt 0.3 komma före 0.2;
   - gör omgång 20 till ett krav före 1.5;
   - flytta PR 5 och SQL-arbetet för 27.A till januari–februari;
   - lägg till en reservplan och drift för 27.A.

   (#1–#3, #18, #22–#24, #34)
4. Rätta planen:
   - definiera tidsrutor och kör rättningarna i fas 0 parallellt med granskningen;
   - använd rätt siffror för EJ PRÖVAD;
   - granska alla dokument och ägarkraven.

   (#3, #38, #50, #51)
5. Rätta mindre fel: #15, #16, #19, #25–#27, #29, #36–#49.

## 9. Ej prövat

- **Matrisrader:** jag har inte prövat om rader i matrisen eller hela sakfrågor. Undantag är G-Z13-TREVECKOR och G-E7, som jag kontrollerade mot ägarbeslut och import, och de tre stickprov på verdikt som framgår ovan.
- **Avdragsformeln:** formeln `min(andel × inmatning, uttag)` i PR 0.4 och undantagen i förordningen 13 kap. är inte prövade i sak.
- **Testsviten:** påståendet om "drygt 6 000 tester i 240 filer" är inte omkört. Jag körde bara 2 testfiler (47 av 47 gröna).
- **Prod-DB:** produktionsdatabasen (kalendertabellen) är inte kontrollerad, och inga MCP-anrop gjordes.
- **Handboken:** jag har inte jämfört fristerna i Elmarknadshandboken 26B med kodens 26A (#43).

## 10. Körda kommandon (urval)

- `git rev-list --count 2137cb87..f7d0e58` och `git diff --name-only 2137cb87 f7d0e58` gav 87 commits och inga ändringar i Ediel-koden.
- Antalen kommer från `git grep -l/-o` för E2SE6A, E2SE7A, 23-DDQ-PRODAT, E5SE5A och interval '30 minutes', från `grep E2SE6A supabase/schema.sql` och från `wc -l` på berörda filer.
- Omräkningen av jsonl och KLUSTER gjordes med Python: utfall per område, EJ PRÖVAD per nivå, kluster och motivering.
- Matrisen kontrollerades på giltig_fran, mönstret i Felkod, unika befintligt_id och testfall.
- Laddaren provades med `node -e` och `ts.transpileModule` på JSON. Resultatet blev `exports {}`.
- `node scripts/ediel-normative-authority-guard.cjs` passerade.
- `npx vitest run __tests__/ediel-prodat-z04-persisted-ack.test.ts __tests__/ediel-normative-authority-boundary.test.ts` gav 47 gröna tester.
- Källtexterna grep:ades: `q/T24A7r7.txt` (§3.1 och tvåveckorsregeln), `sfs/sfs-2026-1281.txt` (14 kap. 6 §) och `sfs/sfs-2026-1522.txt` (13 kap. 1 och 9 §).
