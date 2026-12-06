# Gaprapport: Gridex OPS main jämfört med byggmatris v54

**Jämfört:** `origin/main` commit `2137cb87` (2026-12-06), mot byggmatris v54 omgång 19b (`../regelmatris-v54/regler_v54.jsonl.gz`).
**Avgränsning:** Gridex som elhandelsföretag (DDQ) och energitjänsteföretag (DGI) med Ediel-id 21660, och som Ediel-ombud.
**Läge:** granskningen är skrivskyddad. Ingen kod har ändrats och inget har sänts till marknaden. Inga verkliga kunduppgifter användes, och inga MCP-anrop gjordes.

## 1. Sammanfattning

- **Omfattning.** 41 634 regelrader i matrisen prövades mot koden. Raderna har nivån KÄLLA, HÄRLEDD, BESLUT, GRIDEX eller LUCKA, eller är kopplade PROV. INFO-rader och okopplade prov ingår inte. Varje rad har exakt ett utfall i `JAMFORELSE_v54_mot_main.jsonl.gz`.
- **Det som finns stämmer i grunden.** 18 363 rader är OK. Fältstatus (R/D/O/–), väg och format för PRODAT 26.A och UTILTS 25-A-5 stämmer med koden. Utgående Z08, Z09, Z13 och Z18 byggs enligt matrisen. Tvåveckorsövergången för UTILTS fungerar. De 7 luckorna följer sina tillfälliga val.
- **Den största bristen gäller 2027-04-01.** PRODAT 27.A och versionen E2SE7A saknas helt. 12 988 rader faller på detta. Efter 2027-04-01 skulle Gridex fortfarande sända E2SE6A. Mottagna E2SE7A-meddelanden skulle stoppas utan kvittens, vilket gör att 30-minutersfristen missas.
- **Det som är bekräftat fel i dag gäller mest mottagning och kvittens:**
  - Kodlistor kontrolleras inte i mottagna Z02, Z04, Z06, Z10, Z14 och UTILTS. Det gäller fälten 217, 220, 222, 242, 254, 259, 506 och 513. Felaktiga meddelanden får därför positiv APERAK.
  - Ett fält som inte används ger negativ APERAK i UTILTS. Det strider mot T 24.A r7 §7.5.
  - Saknat fält 313 avvisas, fast det enligt T §2.2 inte är fel (K-01, R-01).
  - Fel i UTILTS-huvudet (fälten 202, 311, 312) kastar ett undantag i stället för att ge APERAK.
  - De flesta A903-koderna genereras aldrig.
  - Dubblett av UNB/0020 ger inte negativt CONTRL.
- **Saknas med lagdatum 2027-01-01.** Elhandlarens lagstadgade del av energidelningen saknas: anmälan, register och avdrag per kvart (elmarknadslagen 14 kap.).
- **Arkitektur.** Samma regelvärden står på många ställen. Exempel: 30-minutersfristen på 4 ställen och i SQL, `E2SE6A` på över 40 ställen, och kodlistor inbyggda i enskilda policyer. Det är grundorsaken till många fel ovan. Förslaget finns i `ARKITEKTUR_CENTRALA_REGLER.md`.

**Sakfrågor efter felkontroll och slutgranskning:** 115 sakfrågor, prövade av tre oberoende verifierare. En sakfråga lades till vid slutgranskningen.

| Verdikt | Antal |
|---|---|
| Bekräftade | 80 |
| Troliga | 17 |
| Falskt positiva | 17 |
| Matrisfråga | 1 |

Av de bekräftade och troliga har 26 allvarlighet HÖG, 57 MEDEL och 14 LÅG. Ingen fick KRITISK efter prövning. 27.A blir kritisk om den inte är byggd till 2027-04-01.

## 2. Utfall per område

Utfallen nedan gäller efter felkontrollen.

LUCKA betyder att raden är en av de 7 öppna luckorna och att koden följer luckans tillfälliga val. UTANFÖR-ANM betyder att raden ligger utanför Gridex roll och bör flyttas till arkivet i matrisen, se `MATRIS_ANMARKNINGAR.md`. Två exempel är allmän APERAK för DELFOR/MSCONS och nätets egna sändkrav.

EJ PRÖVAD betyder att raden inte kunde knytas till ett entydigt kodställe, eller att granskaren inte hann pröva den. Sådana rader räknas aldrig som OK, se `EJ_PROVAT.md`.

| Område | OK | FEL | FEL MOT BESLUT | AVVIKELSE MOT GRIDEX-KRAV | SAKNAS I KODEN | LUCKA | EJ PRÖVAD | UTANFÖR-ANM | Summa |
|---|---|---|---|---|---|---|---|---|---|
| A Kuvert, syntax, CONTRL, transport, certifikat | 305 | 42 | 0 | 4 | 11 | 0 | 40 | 0 | 402 |
| B1 PRODAT-fältkatalogen | 2 735 | 188 | 0 | 0 | 3 234 | 0 | 3 | 0 | 6 160 |
| B2 PRODAT per undertyp och struktur | 3 422 | 111 | 0 | 0 | 99 | 0 | 621 | 0 | 4 253 |
| C1 Byte, flytt, avbrott (Z01–Z05) | 2 473 | 4 | 7 | 3 | 2 299 | 0 | 1 750 | 30 | 6 566 |
| C2 Z06–Z10, Z04A/D, BRP-byte, hävning | 4 150 | 836 | 0 | 2 | 2 270 | 0 | 970 | 8 | 8 236 |
| D DGI: tillstånd Z13–Z18, energidelning, ombud | 2 318 | 78 | 0 | 0 | 3 247 | 0 | 62 | 45 | 5 750 |
| E APERAK för PRODAT | 697 | 24 | 1 | 0 | 40 | 0 | 244 | 148 | 1 154 |
| F UTILTS och UTILTS-ERR | 2 101 | 841 | 0 | 0 | 901 | 0 | 1 174 | 269 | 5 286 |
| G Version 2026/2027, beslut, luckor | 162 | 13 | 4 | 2 | 3 215 | 7 | 247 | 177 | 3 827 |
| **Totalt** | 18 363 | 2 137 | 12 | 11 | 15 316 | 7 | 5 111 | 677 | 41 634 |

## 3. Tidskritiskt (räknat från 2026-12-06)

| Datum | Vad | Sakfråga | Allvarlighet |
|---|---|---|---|
| 2026-12-31 / 2027-01-01 | Gridex bevakning av Z04L efter sänd Z03L ska räknas som 24 h från nätets mottagning (beslut F-016). I dag räknas 24 h inline från mottagen APERAK, för alla Z03, utan datumstyrning. Katalogen säger 3 dagar. Att sända inom 24 h är nätets skyldighet. | C1-Z04-BEVAKNING, G-Z04L-24H | MEDEL (FEL MOT BESLUT) |
| 2027-01-01 | Energidelning, elleverantörens lagstadgade del: ta emot anmälan, föra register och göra avdrag per kvart (elmarknadslagen 14 kap. 6 §, elsystemförordningen 13 kap.). Detta saknas helt. | V2-ED-DDQ, G-ENERGIDELNING-ANMALAN | HÖG |
| 2027-01-01 till 03-31 | Energidelning som DGI med S17 i E2SE6A (Z13, Z14, Z15, Z18). Spärrat medvetet tills en kommersiell start är beslutad. | V2-ED-DGI | MEDEL (beslut krävs) |
| 2027-04-01 | PRODAT/APERAK 27.A med E2SE7A, tvåveckorsövergång, S19 och Z13S–Z18S. Detta saknas helt. | 27A-GLOBAL, G-S19-ENERGIDELNING-PRODAT | HÖG (kritisk efter datumet) |
| 2027-07-01 | Sistahandsleverantör: Z04A/Z26, kontroll av fält 260 med 42/260 och nya roller. Detta saknas. | G-SISTAHAND, C2-SISTAHAND | MEDEL |

## 4. Fel mot ägarbeslut

| Beslut | Rader | Avvikelse |
|---|---|---|
| F-016 (Z04L 24 h) | 7 | Bevakningen räknar inte 24 h löpande från nätets mottagning av Z03L, se ovan |
| D9 (versionsstyrning) | 1 | PRODAT- och APERAK-profilen är hårdkodad till E2SE6A och har ingen övergång (27A-GLOBAL) |
| E7 (ordning för UTILTS-ERR) | 1 | Kontrollerna följer inte den beslutade ordningen E55 … E14, och flera 531-koder kan förekomma per transaktion |
| E16 | 1 | 23-DDQ-E31-T godtas som giltig BPI. Beslutet säger avvisning med 42/311. |
| E38 | 1 | En ogiltig underordnad roll (509) kopieras in i svaret |
| E48 | 1 | Egna MIME-filnamn innehåller siffror |

**Observera: ett ägarbeslut i main strider mot källan.** I produktion tvingas kvittenser (CONTRL, APERAK, UTILTS-ERR) till S/MIME, enligt beslutet TR-09 från 2026-10-04 i en migrering. T 24.A r7 §3.1 ("Däremot inte tillhörande kvittenser") och ägarens 38-svar v2, punkt Svk 25 (`../beslut/kontroll_svar_v4_38v2.md`, STÄMMER), säger att kvittenser inte krypteras. Utan certifikat för motparten stoppas därför kvittensen. Enligt ägarens stående regel gäller källan. Sakfrågan A-SMIME-KVITTENS är satt till HÖG, men ägaren bör bekräfta före rättning.

## 5. Bekräftade och troliga fel per allvarlighet

**Hur allvarlighet har satts:**
- **HÖG:** Gridex avvisar giltiga data, kvitterar inte alls, kan inte sända eller skickar fel felkod. HÖG gäller också lagkrav med datum inom fyra månader, och felaktiga data som lagras som bytesdata (Z04).
- **MEDEL:** Gridex godtar felaktiga data, alltså positiv APERAK där negativ krävs, eller internbevakningen brister.
- **LÅG:** text, kosmetik eller död kod.

**Kolumnen Rader** anger antalet matrisrader med utfallet FEL, FEL MOT BESLUT, AVVIKELSE MOT GRIDEX-KRAV eller SAKNAS I KODEN. Alla id per sakfråga finns i `JAMFORELSE_v54_mot_main.jsonl.gz` (fältet `kluster`). Fullständiga bevis och motiveringar finns i `KLUSTER.tsv`.

### 5.1 HÖG (26 sakfrågor)

| Kluster | Rader | Verdikt | Sakfråga | Kodställe | Källa |
|---|---:|---|---|---|---|
| 27A-GLOBAL | 12988 | BEKRÄFTAD | PRODAT/APERAK 27.A (E2SE7A från 2027-04-01) saknas helt: ingen 27-A-guide, 26-A utan slutdatum, inget tvåveckorsfönster, E2SE6A hårdkodad | lib/ediel/rulebook/guideRegistry.ts:128-155; lib/ediel/rulebook/versionSelector.ts:45,61; lib/ediel/prodat/buildProdat.ts:194; lib/ediel/ack.ts:876,926; lib/ed… | P 27.A r1 s. 8: ”Anvisningen tas i bruk 2027-04-01 för elbranschen. Då anges ny version i UNH-segmentet (E2SE7A)”; s. 99 0057 E2SE7A (elmarknaden); T 24.A r7 §… |
| C2-217-254-KOD | 529 | BEKRÄFTAD | Fält 217/254 saknar kodlista och produktkontrollen gäller bara Z06: Z04/Z04A/Z04H/Z04D/Z10M godtar ogiltig 217/242/254; i Z06 läggs felet alltid på 242 | lib/ediel/prodat/prodat26AFieldMatrix.ts:68,77 (inga allowedValues); lib/ediel/rulebook/prodatProductScope.ts:57-58,79 | P 26.A r4 Bilaga 4 s. 123–124: 217 "Giltiga koder: Z01, Z02, Z03, Z04"; 254 "Giltiga koder: Z31, Z32"; 242 "Giltiga koder se tabell" |
| V2-Z06-A904 | 261 | BEKRÄFTAD | Ogiltig 217/254 i Z06 avvisas med 42 men A904=242 | lib/ediel/rulebook/prodatProductScope.ts:59-60 | P 26.A r4 Bilaga 4 s.121: fel returneras för det fält som kvalificeraren/kodlistan hör till; s.123-124 (217, 254) |
| F-OANVANT-X | 123 | BEKRÄFTAD | Fält som inte används i typen (X/–) ger negativ APERAK 42 när det skickas med | lib/ediel/utilts/fieldMatrixProjection.ts:52-58 (forbiddenTransactionReaders), 140-141,163 (X + förekomst = forbidden) | T 24.A r7 §7.5 s. 37: meddelanden "skall accepteras som har med extra information" i element som är "används ej (X eller -)" och det "får inte resultera i nega… |
| F-311 | 75 | BEKRÄFTAD | Saknad eller otillåten BPI (311) kastar undantag; ingen APERAK 41/42/311 | lib/ediel/rulebook/utiltsApplicationReference.ts:152-159; lib/ediel/flows/inboundProcessing.ts:536-541 (bara PRODAT fångas) | U 25.A-5 Bilaga 1 s. 121: UNB/0026 fält 311 "Giltiga koder för Application Reference"; saknat R ger 41, fel kod ger 42 |
| V2-ED-DDQ | 68 | BEKRÄFTAD | Energidelning, lagstadgad elleverantörsdel: anmälan, register och avdrag för delad el per kvart från 2027-01-01 | git grep energidelning/energy_sharing i lib, app, supabase/migrations: bara lib/ediel/core/futureCapabilityPolicy.ts, runtimeDecision.ts, canonicalEdielFacade.… | elmarknadslagen (2026:1281) 14 kap. 6 § och förordningen 13 kap. (V48-SE-R-DEDUCTION, -QUARTER, -REGISTER, -NOTIFY-*); verksamhetsbeslut 2026-12-05: avdraget (… |
| V2-313 | 47 | BEKRÄFTAD | Saknad kvittensbegäran 313 i mottagen PRODAT Z02–Z18 ger 41/313 och avvisar meddelandet | lib/ediel/prodat/prodat26AFieldMatrix.ts:44; lib/ediel/prodat/prodatHeaderDateRejection.ts:35; __tests__/ediel-prodat-z04-persisted-ack.test.ts:600-627 | T 24.A r7 §2.2 s.18 "En utelämnad begäran om APERAK ska inte behandlas som ett fel"; K-01/F-055 (T går före Bilaga 4 s.122) |
| F-202 | 39 | BEKRÄFTAD | Okänd dokumentkod (202) kastar utilts_profile_not_found i stället för 42/202 | lib/ediel/rulebook/utiltsRulebook.ts:291; lib/ediel/utilts/headerGuide.ts:116-142 | U 25.A-5 Bilaga 1 s. 121: BGM/1001 fält 202 med giltiga typkoder; fel kod ger 42 |
| C2-Z02-MOTTAG | 34 | BEKRÄFTAD | Mottagen 217=Z02 i Z06 avvisas med 42/242 | lib/ediel/rulebook/prodatProductScope.ts:57 | P 26.A r4 Bilaga 4 s. 123: 217 "Giltiga koder: Z01, Z02, Z03, Z04"; §1.7 s. 10 (16.B.4): "Kombinationen tidsserieprodukten L917 och mätmetod tim (Z02) ska inte… |
| F-312 | 30 | BEKRÄFTAD | Otillåten version (312) kastar ediel_guide_resolution_missing utom för S02; den äldre kontrollen anger A904 201 | lib/ediel/utiltsEngine.ts:1096-1100; lib/ediel/utiltsEngine.part-1.ts:1076-1085 | U 25.A-5 Bilaga 1 s. 121: UNH/S009/0057 fält 312 "E5SE5A ... Aktuell samt föregående version" |
| F-313 | 30 | BEKRÄFTAD | Saknad BGM/4343 (313) ger negativ APERAK 41/313 | lib/ediel/utilts/headerGuide.ts:168-179; lib/ediel/rulebook/fieldMatrix.ts:323 | T 24.A r7 §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel."; matrisens tillämpning R-01/K-01; U-F-raderna: "Om begäran saknas ska mo… |
| F-264 | 23 | BEKRÄFTAD | Ogiltig enhetskod ger UTILTS-ERR E73 i stället för APERAK 42/264 | lib/ediel/utilts/quantityUnitScope.ts:81; lib/ediel/utilts/profiles.ts:168 | U 25.A-5 Bilaga 1 s. 122: 264 "KWH, KVR, KVA, KWT, MAW, 3B, GWH, K3, MWH, E08, MQH, MTQ, E46, D90, P1, HTZ" (APERAK 42); Bilaga 2 s. 131: E73 gäller "enhet stä… |
| E-A903-KODER | 20 | BEKRÄFTAD | A903 100, 102, 104–108 och 110 genereras inte i huvudvägen (bara 109, plus 103 i dubblettflödet) | lib/ediel/prodat/prodatFieldDiagnostic.ts:24,120; lib/ediel/prodat/prodatDiagnosticProjection.ts:30-35; lib/ediel/prodat/prodatAperakText.ts:37-48 | P 26.A r4 s. 95: 100 Meddelandetyp/funktion är inte implementerad …, 102 Meddelandehuvudet kunde inte läsas, 104 … 110; P 27.A r1 s. 108 exempel ERC+40 / 105 f… |
| F-E73-BYGG | 17 | BEKRÄFTAD | Gridex E73 (begäran) byggs med fel 223 (E73), hårdkodat 502=E02, saknad 509/513 och extra RFF+TN/DTM+597 | lib/ediel/utilts.ts:448-455,473-476,497-499 | U 25.A-5 §3.3.1 och §3.7: "Koderna i E73 (begäran om E66) ska vara samma som den förväntade koden i svaret"; "E73: Koden Z01 om UTILTS-S02 begärs" |
| A-UNB-DUBBLETT | 8 | BEKRÄFTAD | Återanvänt UNB/0020 ger inte negativt CONTRL; PRODAT får APERAK 40/103, övriga familjer hålls utan kvittens | lib/ediel/core/dedupe.ts:90-100; lib/ediel/orchestrator/autoAckOrchestrator.ts:36-52; lib/ediel/inbound/duplicateResponses.ts:58-70 | T 24.A r7 s. 24 UNB/0020: ”Om det inte är unikt ska mottagaren automatiskt avvisa det senaste (s k dubblettkontroll) med negativt CONTRL”; s. 13 dubblettkontro… |
| G-ENERGIDELNING-ANMALAN | 7 | BEKRÄFTAD | Mottagning, register och avdrag för anmälningar om energidelning från 2027-01-01 saknas | lib/ediel/core/futureCapabilityPolicy.ts:16-21 | SFS 2026:1522 13 kap. 1 §: ”En elanvändare som tar emot delad el ska anmäla det till sin eller sina elleverantörer”; 9 §: ”En elleverantör ska föra register öv… |
| C2-Z09B | 6 | BEKRÄFTAD | SQL-spärren för en månads varsel håller Z09B utan undantag för sen Z04/Z04D och tillkommande punkter | supabase/migrations/20260930200545_ediel_brp_change_source_origination.sql:226-228 (notice default true, ingen anropare sätter false; omslag 20260930211156:10,… | Elmarknadshandboken 26B s. 100–101: "ska en Z09B skickas snarast efter mottagandet av Z04 men med samma startdatum"; "efter mottagen Z04 (L/LK/A/D), skicka Z09… |
| A-TESTFLAGGA-KORR | 4 | BEKRÄFTAD | Testflaggan 0035 används som miljöbevis: portalens CONTRL utan flagga korreleras inte i testmiljön | lib/ediel/core/edifactEnvelopeCodec.ts:250,270; lib/ediel/ack/sourceCorrelation.ts:46-52; lib/inbound-mail/edielInboundProcessor.ts:331 | AGT PRODAT 5.0.2 s. 7: ”Inga testflaggor används i testfilerna från Edielportalen … Däremot spelar det ingen roll om aktören själv använder testflagga”; TGT 6.… |
| E-F313-UTELAMNAD | 4 | BEKRÄFTAD | Utelämnad kvittensbegäran (313) avvisar hela PRODAT med 41/313 | lib/ediel/prodat/prodatHeaderDateRejection.ts:31-36; lib/ediel/prodat/prodatAckMessageFunction.ts | T 24.A r7 §2.2 s. 18: ”En utelämnad begäran om APERAK ska inte behandlas som ett fel.” Källkonflikt med P Bilaga 4 s. 122, avgjord genom beslut Svk4/K-01 (BESL… |
| E-AI-HUVUD-SEMIKOLON | 4 | BEKRÄFTAD | AI-/BI-lista med avslutande semikolon i huvudposten avvisas (ai_list_header_invalid) | lib/ediel/aiListFormat.ts:26-31 | AI-listan 14-A-3 s. 8 (s2/lay 70d0f133 rad 309-310): ”Det är tillåtet att fylla ut med avslutande semikolon i huvudposten”; källans egna exempel rad 481, 488 o… |
| V2-Z13-21D | 4 | BEKRÄFTAD | Ingen spärr mot ny Z13 inom 21 dagar efter ej godkänd begäran | supabase/migrations/20260930184042_ediel_service_administration_commands_v1.sql:338-348; supabase/migrations/20261001020640_ediel_service_permission_manual_sou… | Elmarknadshandboken 26B s.203 (TE-09): "PRODAT Z13 som tidigare inte godkänts av elanvändaren kan först efter tidsfristen på 21 dagar begäras på nytt av berätt… |
| G-Z13-TREVECKOR | 3 | BEKRÄFTAD | Treveckorsregeln för Z13-tillstånd (fält 326 mot Z13:s tillhandatid) kontrolleras inte | lib/ediel/prodat/parser.ts:175; lib/ediel/rulebook/deadlinePolicy.ts:140-142 | EIFS 2025:1 12 kap. 10 §: ”Om en elanvändare inte godkänt något tillstånd … inom tre veckor … ska tillståndet betraktas som ogiltigt”; beslut D11 och E12. |
| A-CRL-HAMTNING | 2 | BEKRÄFTAD | Ingen automatisk CRL-hämtning från CDP; CRL är obligatorisk i förtroendekontrollen | lib/ediel/security/certificateTrust.ts:35,64-70; lib/ediel/security/expisoftCertificateDirectory.ts:504-507 | T 24.A r7 Bilaga A.3.2.1–A.3.2.2 och A.3.5 (ägarsvar 19): hämta CRL från CDP; CRL genereras varje timme och gäller 24 timmar; föregående CRL med larm om hämtni… |
| C2-X1131 | 2 | BEKRÄFTAD | Extra värde i oanvänd 1131 (CAV+:X::L641Q) ger 42/242 | lib/ediel/rulebook/prodatProductScope.ts:104-108 (produktkontrollen avvisar kompositen) | T 24.A r7 §7.5 s. 37: extra information i element som "används ej (X eller -)" ska accepteras och "får inte resultera i negativt APERAK" |
| A-SMIME-KVITTENS | 1 | BEKRÄFTAD | Kvittenser (CONTRL/APERAK/UTILTS-ERR) tvingas till S/MIME i produktion | lib/ediel/transport/index.part-2.ts:473-491,516-519; lib/ediel/transport/index.part-1.ts:590-602; supabase/migrations/20261006205324_ediel_production_all_famil… | T 24.A r7 §3.1 s. 20: ”krypteras samtliga typer av PRODAT-meddelanden. Däremot inte tillhörande kvittenser.” Ägarens svar Svk25 (kontroll_svar_v4_38v2.md): ”S/… |
| V2-Z15-C829 | 1 | BEKRÄFTAD | Extra C829 (258, oanvänt i Z15) ger negativ APERAK 42/258 | lib/ediel/prodat/prodat26AFieldMatrix.ts:53 (258 = - i Z15); registerstrukturkontroll (PRODAT_REGISTER_STRUCTURE_INVALID) | T 24.A r7 §7.5; P Bilaga 4 s.121 "extra information ... där villkoret inte är uppfyllt inte ska avvisas med negativt APERAK" |

### 5.2 MEDEL (57 sakfrågor)

| Kluster | Rader | Verdikt | Sakfråga | Kodställe | Källa |
|---|---:|---|---|---|---|
| V2-ED-DGI | 951 | BEKRÄFTAD | Energidelning som DGI: PRODAT Z13-Z18 med S17 jan-mar 2027 och S19, fält och prov | lib/ediel/rulebook/guideRegistry.ts:15-23 (activation held); lib/ediel/core/futureCapabilityPolicy.ts:16-21 | P 26.A r4 §2.3 s.35; P 27.A §2.3 s.36; verksamhetsbeslut 2026-12-05: kommersiell start för energidelning är öppen |
| G-S19-ENERGIDELNING-PRODAT | 312 | BEKRÄFTAD | PRODAT 27.A energidelning (S19, Z13S–Z18S) saknas; energidelning spärras medvetet | lib/ediel/core/futureCapabilityPolicy.ts:10-25; lib/ediel/rulebook/guideRegistry.ts:15-23 | P 27.A r1 §1.7 s. 8: ”En ny transaktionstyp införs, S19 start eller slut av energidelning. Används i PRODAT Z13, Z14, Z15 och Z18”. |
| F-VILLKOR | 265 | TROLIG | Villkorade D-fält och observationsfält (530a, 520, 309, 259, 262, 507a/b, 516 m.fl.) utvärderas inte | lib/ediel/utilts/fieldMatrixProjection.ts:129-130 (dependent_condition, branch_condition); lib/ediel/utilts/fieldMatrixConditions.ts | U 25.A-5 §3.7 villkor per fält; Bilaga 1 |
| F-ERR-MOTTAG | 116 | BEKRÄFTAD | Mottagen UTILTS-ERR får alltid positiv APERAK utan anvisningskontroll | lib/ediel/utiltsEngine.part-1.ts:1473-1485 | U 25.A-5 Bilaga 1 (ERR-fälten 528/529/531/504 kontrolleras som övriga UTILTS) |
| V2-KODLISTA-MOTT | 87 | BEKRÄFTAD | Kodlistor 217/220/222/242/254/259 kontrolleras inte i mottagen Z02/Z04/Z06/Z10 (positiv APERAK i stället för 42) | lib/ediel/prodat/prodat26AFieldMatrix.ts:68,73,74,76,77,78 (inga allowedValues); lib/ediel/rulebook/prodatProductScope.ts:59-60 (bara Z06/Z10) | P 26.A r4 Bilaga 4 s.123-124: 217 Z01-Z04, 220 P/A, 222 D/W/M/Q/Y, 259 Svk kodlista, 254 Z31/Z32, 242 produkttabell; fälten är inte gråmarkerade (bild b4-123, … |
| F-ERR-531 | 60 | BEKRÄFTAD | Avvisningsorsakerna E29, E16, E18, E47 och E55 genereras aldrig; E87 skrivs om till E10 | lib/ediel/ack.ts:608-628; lib/ediel/utiltsEngine.part-1.ts | U 25.A-5 Bilaga 2 s. 129–131 (E29, E16, E18, E47, E55) |
| V2-Z14-MOTT | 53 | BEKRÄFTAD | Mottagen Z14V/VH: kodlistor (217/222/513), entydighet och 233=209 kontrolleras bara utgående | lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:303-304; lib/ediel/rulebook/prodatZ14Policy.ts:15-31 | P 26.A r4 Bilaga 4 s.124 (217, 222, 513 E17-E19) och s.126 (233 "Om med, alltid samma värde som fält 209"); L-Svk9 (ägarens svar: 42 vid upprepning) |
| V2-205 | 50 | BEKRÄFTAD | Meddelandedatum 205 framåt i tiden godkänns vid mottagning | lib/ediel/prodat/prodatDateFields.ts:53-59; lib/ediel/core/runtimeDecision.ts:453 | P 26.A r4 Bilaga 4 s.122 fält 205 "Korrekt datum/rätt format (CCYYMMDDHHmm), ej framåt i tiden" (ej gråmarkerat, bild b4-122) |
| F-E87 | 50 | TROLIG | Antal observationer (E87) prövas bara för E66/S02; S02 prövas inte mot tolv framtida månader | lib/ediel/utiltsEngine.part-1.ts:1112-1130,1177-1200 | U 25.A-5 §3.3 S02 (tolv kalendermånader); Bilaga 2 E87 |
| F-506 | 48 | BEKRÄFTAD | Otillåten produktkod (506) godtas | lib/ediel/utilts/fieldMatrixProjection.ts:52-58; lib/ediel/utilts/profiles.ts | U 25.A-5 Bilaga 1 LIN-koduppräkning (8716867000030 m.fl.) |
| V2-311-312 | 44 | BEKRÄFTAD | Felaktig 311 (Application Reference) eller 312 (version) ger manual_review utan APERAK i stället för 42/311 resp. 42/312 | lib/ediel/rulebook/versionSelector.ts:61; lib/ediel/prodat/prodatGasApplicability.ts:100; lib/ediel/prodat/prodatRegisterReadings.ts:64 | P 26.A r4 Bilaga 4 s.122 (311: rätt kod i APERAK-svarets UNB; 312); beslut Svk13/K-02: E2SE5A och annan utgången version ger BGM 27, 42/312 |
| F-254-513 | 42 | BEKRÄFTAD | R-fälten 254 och 513 prövas inte (saknat eller otillåtet värde godtas) | lib/ediel/utilts/fieldMatrixProjection.ts:48-51 (settlement_method och metering_point_type finns inte i requiredTransactionReaders) | U 25.A-5 §3.7 (254 R i S03/E31, 513 R i E66/E31); Bilaga 1 |
| F-516-AGG | 40 | TROLIG | Saknad 516 får A904 511a/QTY/6060, och negativt aggregat ger APERAK 41/511a i stället för UTILTS-ERR E98 | lib/ediel/utiltsEngine.part-1.ts:1205-1246; lib/ediel/utilts/profiles.ts:169 | U 25.A-5 Bilaga 2 (E98/E90); rättelsepost K-07 |
| V2-260 | 39 | BEKRÄFTAD | Nätområdes-id 260 prövas bara för närvaro (format treställigt/känt område/upprepning) i mottagen PRODAT | lib/ediel/rulebook/prodatZ14Policy.ts:123-129 (bara utgående Z14); lib/ediel/prodat/prodat26AFieldMatrix.ts:88 | P 26.A r4 §2.2 s.21 "3-ställig nätområdeskod"; Bilaga 4 s.125 fält 260 (ej gråmarkerat): samma omr.id som i avsänd Z01/Z03 resp. måste finnas i mottagarens sys… |
| F-PRODKATALOG | 39 | BEKRÄFTAD | Tidsserieproduktkatalogen används bara för S01; E31/S03 prövas inte mot produktens fält | lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts | Tidsserieprodukter (Svk 2026-09-28) och U 25.A-5 §3.9 |
| F-511 | 37 | BEKRÄFTAD | Femdelad produktkombination (511a–e, PIA) prövas inte utanför S01 | lib/ediel/utilts/fieldMatrixConditions.ts; lib/ediel/utilts/fieldMatrixProjection.ts:52-58 | U 25.A-5 §3.9 PIA och Tidsserieprodukter (Svk) per kortkod |
| F-223 | 36 | BEKRÄFTAD | Otillåten 223 (även Z03 som togs bort 2026-10-01) godtas | lib/ediel/rulebook/utilts25A4.ts:196-205 (assertUtiltsTransactionReasonAllowed anropas inte vid mottagning) | U 25.A-5 Bilaga 1: STS+7 fält 223 giltiga koder E03, E20, E23 … E88, Z01 |
| F-502 | 30 | BEKRÄFTAD | Skede (502) prövas bara mot E02/E03/E04, inte mot typen | lib/ediel/rulebook/fieldMatrix.ts:326; lib/ediel/utilts/headerGuide.ts:88-113 | U 25.A-5 §3.7 typtabeller (E66/E31 E02 eller E03, S02/S03 E04) |
| F-509 | 25 | BEKRÄFTAD | Saknad underordnad roll-NAD (509) godtas | lib/ediel/utilts/headerGuide.ts:26-37 | U 25.A-5 §3.7: 509 R i E66/E31/S02/S03/S05; Bilaga 1: saknat R ger 41 |
| F-SG5-999 | 23 | BEKRÄFTAD | Mottaget UTILTS med fler än 999 SG5 godtas; utvärderingsprojektionen ger tyst null | lib/ediel/core/receivedUtiltsTransactionValidation.ts:17,26; lib/ediel/core/messageBuilder/payloadPreflight.ts:458-465 | U 25.A-5 §3.9 s. 77: "Svensk tryckt max 999" (SG5) |
| V2-227 | 19 | BEKRÄFTAD | Kund-id 227: kontrollsiffra, längd och födelsedatum kontrolleras inte | lib/ediel/prodat/prodatPartyFields.ts:108-112 | P 26.A r4 Bilaga 4 s.126 fält 227 (ej gråmarkerat): orgnr 10 tecken och korrekt checksiffra, personnummer 12 tecken och korrekt checksiffra, födelsedatum CCYYM… |
| A-UNB-ELEMENT | 12 | BEKRÄFTAD | UNB-element (syntaxpar, längd an..14/an..35/an..4, kvalificerare) kontrolleras inte vid mottagning | lib/ediel/core/edifactValidation.ts:74-84,117-136; lib/ediel/core/messageBuilder/payloadPreflight.ts:685-690 (bara sändning) | T 24.A r7 s. 12–13 (CONTRL: ”dataelementens format stämmer”); s. 24: 0001 UNOC måste användas för UTILTS/PRODAT och deras APERAK, 0002 = 3 med UNOC och 2 med U… |
| C1-Z04-BEVAKNING | 12 | BEKRÄFTAD | Gridex bevakning av Z04 efter sänd Z03: inline 24 h från APERAK-mottagning, för alla Z03 (L/LK/C), utan datumstyrning; katalogen säger 3 dagar | lib/inbound-mail/inboundOverdueMonitor.ts:42,82-89; lib/inbound-mail/edielMailboxPoller.part-3.ts:105; lib/ediel/rulebook/deadlinePolicy.ts:101-103 | Ägarens svar F-016 (Tillämpning i Gridex): "Mät Z04L:s 24 timmar från nätföretagets verifierade tidpunkt för mottagen Z03L"; EIFS 2025:1 11 kap. 6 § (tredje da… |
| E-FEL-MOTTAGARE-208 | 11 | BEKRÄFTAD | Fel juridisk mottagare (NAD+DO) ger inget negativt APERAK 42/208 | lib/ediel/core/runtimeDecision.ts; lib/ediel/aperakEngine.ts:342-351; lib/ediel/tenant/resolveInboundTenant.ts:109-136 | P 26.A r4 s. 90: ”Om PRODAT-meddelandet skickas till fel mottagare ska ett negativt APERAK sändas (applikationsfel).” |
| C2-SANDFRIST | 11 | TROLIG | Sändfrister för Gridex Z08H, Z09D och Z09F/G finns bara som katalogdata, ingen spärr | lib/ediel/rulebook/deadlinePolicy.ts:121,124,126-127,339 (evaluateCanonicalEdielActionDeadline hanterar inte dessa) | Elmarknadshandboken 26B: Z08H "senast det datum som den avser" (s. 46); Z09F/G får inte ha retroaktiv tidpunkt (s. 104–105) |
| V2-SEND-KODLISTA | 10 | TROLIG | Sändning: 217 (Z03/Z09F/G), 222 och 506 (Z13) tas som fri text utan kodlistekontroll | lib/ediel/prodat/builders/profileRenderer.ts:139-140,245-257; lib/ediel/services/evidenceReview.ts:9 (z.string().max(35)); lib/ediel/intent/renderers/servicePe… | P 26.A r4 §2.6 och Bilaga 4 s.123-124 (giltiga koder för 217, 222, 506) |
| C2-SISTAHAND | 9 | TROLIG | Sistahandsleverantör och ny Z04A-roll från 2027-07-01 saknas | lib/ediel (ingen träff på sistahand/last resort) | Elmarknadslag 2026:1281 11 kap. 26–33 §§ (i kraft 2027-07-01); P 27.A r1 §2.1 s. 14–15 |
| G-PROVREGISTER | 8 | BEKRÄFTAD | AGT/TGT-registrets facit avviker från provanvisningarna | lib/ediel/testing/tgtRegistry.part-1.ts:875,892-930; lib/ediel/testing/tgtRegistry.part-2.ts:30-48; lib/ediel/testing/tgtRegistry.part-3.ts:178,1006,1057,1107 | AGT PRODAT 5.0.2 §3.3.3 s. 18–19 (E5): ”Aktören skickar ett negativt APERAK eftersom Z14V-meddelandet … innehåller uppgifter som testaktören inte har”; TGT 6.0… |
| A-NUM-NOLLOR | 7 | BEKRÄFTAD | Inledande nollor i numeriska räknare (UNT/0074, UNZ/0036) godtas | lib/ediel/core/edifactValidation.ts:38-42,160-163,191-194; lib/ediel/core/unsmGrammar.ts:116-120 | T 24.A r7 s. 13: ”däremot tillåts inte flera inledande nollor i numeriska fält, utan det leder till negativt CONTRL.” |
| G-Z04L-24H | 7 | BEKRÄFTAD | 24-timmarsfristen för Z04L (2026-12-31/2027-01-01) saknas i fristdata och bevakning | lib/ediel/rulebook/deadlinePolicy.ts:101; lib/ediel/businessExpectations.ts:25-45 | Energiföretagen 2026-09-04: ”Z04L ska skickas inom 24 timmar från och med mottagen Z03L”; EU 2026/855 art. 3; beslut F-016. |
| V2-Z18-E37 | 7 | BEKRÄFTAD | Z18 kan byggas och valideras med 324=E37 | lib/ediel/services/evidenceReview.ts:9; lib/ediel/services/administration.ts:12; supabase/migrations/20260930162005_ediel_service_permission_origination_v1.sql… | P 26.A r4 s.36 Modell för PRODAT Z18 (bild z36-036): "Orsak till att tillstånd upphör" = B77, B78, B79, B80; E37 "Ej giltigt nätavtal" är nätets orsak i Z15 |
| G-SISTAHAND | 6 | BEKRÄFTAD | Sistahandsleverantör (Z04A/Z26, 42/260, från 2027-07-01) saknas | lib/ediel/rulebook/deadlinePolicy.ts:95-107 | P 27.A r1 s. 15 §2.1; Svk5: från 2027-07-01 används Z04A bara i undantagsfall vid förlorat balansansvar. |
| V2-Z06E-UD | 6 | BEKRÄFTAD | Elanvändare (NAD+UD, 227/228/231/232/316) kontrolleras inte i mottagen Z06E | lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:304 (isSourceBoundEndUserField undantas inkommande); lib/ediel/prodat/prodatSubtypeRequirement.ts:31-35 | P 26.A r4 §2.2 s.22-23 "Elanvändaren anges i Z06E, men inte i Z06F eller Z06G"; Bilaga 4 s.125-126 (227/228/231/232 "Ej blankt") |
| A-KVITTENSKLOCKOR | 5 | BEKRÄFTAD | Bara en klocka (message_received_at + 30 min); ingen mätning av 3 min från EDI-konverteraren eller av avsändarens sändtid | lib/ediel/sla/createAckTimers.ts:24-39; lib/ediel/specRegistry.ts:49; vercel.json (cron) | T 24.A r7 s. 12: ”CONTRL ska normalt sändas inom 3 (tre) minuter från det att meddelandet har kommit fram till mottagarens EDI-konverterare, och senast inom 30… |
| C2-Z10M | 5 | BEKRÄFTAD | Mottaget Z10M: 216 kl 06:00 godtas och 224 = 225 godtas | lib/ediel/prodat/prodatDateValidation.ts; lib/ediel/prodat/prodat26AFieldMatrix.ts (224/225 utan jämförelse) | P 26.A r4 Bilaga 4 s. 125: "Z10: fält 224 får ej ha samma värde som fält 225" (renderad sida fp/v3/img/p26-125.png); Bilaga 1 s. 112: tid kl 00:00 för el |
| F-311-BPI | 5 | TROLIG | BPI-suffix (-T/-S) och rollen i 311 prövas inte mot upplösning och NAD/3035 (509) | lib/ediel/rulebook/utiltsApplicationReference.ts:20-45; lib/ediel/utilts/parseUtilts.ts:12-20; lib/ediel/utilts/headerGuide.ts:23-37 | L-Svk30 (tillfälligt val 42/311); U-06-S2/RU-02: rollen i 311 ska vara samma som 509 |
| F-E10 | 5 | TROLIG | E10 (okänd anläggning) prövas bara för E30/E66, inte för S02/S07 | lib/ediel/utiltsEngine.part-1.ts:377-394 | TGT U1.2.2 (E10 för okänd anläggning i S02); U 25.A-5 Bilaga 2 |
| F-A503 | 5 | BEKRÄFTAD | APERAK DOC skrivs alltid med 1131=SVK | lib/ediel/aperakEngine.ts:309 | U 25.A-5 §3.9 DOC: 1131 "SVK" status D; exempel "DOC+E66::260+12345", "DOC+S01:SVK:260+…" |
| A-UTILTS-SUBADRESS | 4 | BEKRÄFTAD | Utgående UTILTS skriver registrerad subadress i UNB S002/0008 och S003/0014 | lib/ediel/utilts.ts:550-583; lib/ediel/core/edifactEnvelopeCodec.ts:139-141; __tests__/ediel-imp-04-env-03-utilts-envelope.test.ts:32-36 | T 24.A r7 s. 24: ”0008 … Eventuell subadress (Används inte för UTILTS med tillhörande APERAK)”, samma för 0014; s. 1419: ”subadresser används inte i UTILTS”. |
| G-BEVAKNING-PATAL | 4 | BEKRÄFTAD | Påtal inom tre vardagar vid utebliven kvittens saknas | lib/ediel/sla/createAckTimers.ts:25-37 | EIFS 2025:1 1 kap. 4 §: ”Vid saknad kvittens ska mottagaren uppmärksammas på detta förhållande inom tre vardagar.” |
| G-INTERN-BEVAKNING | 4 | BEKRÄFTAD | Gridex interna frister (E40, E46, E45 och E18) saknas eller går inte att konfigurera | lib/ediel/sla/createAckTimers.ts:35-36; lib/ediel/businessExpectations.ts:25-45 | Ägarens punkter E40, E45, E46 (GRIDEX) och E18 (BESLUT). |
| V2-KORRELATION | 4 | TROLIG | Konstaterat fel LI/tillstånds-id/undertyp mot eget original ger intern granskning i stället för 42/226, 42/325, 42/223 | lib/ediel/prodat/prodatPriorPermissionFlow.ts:63-101; lib/ediel/prodat/receivedZ14ReportingContext.ts:118-156 | Gridex tolkning F-028/F-029; P Bilaga 4 s.125 (226 samma som motsvarande Z13/Z18; 325 id ska vara känt) |
| C1-SE2 | 4 | BEKRÄFTAD | Mottaget Z02 (fält 227, NAD+UD): SE2 prövas inte för 12 tecken och kontrollsiffra (inte heller SE1 10 tecken eller 1=CCYYMMDD) | lib/ediel/prodat/prodatPartyFields.ts:112; lib/ediel/rulebook/prodatEndUserPolicy.ts:13-14 | P 26.A r4 Bilaga 4 s. 125 (fält 227): "om personnummer (eller samordningsnummer), kontrolleras 12 tecken och korrekt checksiffra" |
| A-BLANK-CRLF | 3 | BEKRÄFTAD | Avslutande blanktecken/NBSP i dataelement upptäcks inte; CR/LF tas tyst bort även inne i element | lib/ediel/core/edifactTokenizer.ts:31-43,72-75; lib/ediel/core/edifactValidation.ts:138-151 | T 24.A r7 s. 12: ”inte tillåtet med avslutande blanktecken i dataelement”; kap. 6: ”Icke synliga tecken (styrtecken …) är inte tillåtna och resulterar i negati… |
| A-SMTP-FROM | 3 | TROLIG | SMTP From för alla svar är global EDIEL_SMTP_FROM, inte adressen originalet kom till | lib/ediel/mailReadiness.ts:107-119; lib/ediel/transport/index.part-2.ts:502-503; lib/ediel/inbound/duplicateResponses.ts:50 | T 24.A r7 s. 16, 30–33 (T-15): svaret ska skickas från den adress ursprunget skickades till. |
| E-F205-FRAMTID | 3 | BEKRÄFTAD | Mottaget PRODAT med meddelandedatum 205 i framtiden godtas | lib/ediel/prodat/prodatHeaderDateRejection.ts:31-36 | P 26.A r4 Bilaga 4 s. 122 fält 205: ”Korrekt datum/rätt format (CCYYMMDDHHmm), ej framåt i tiden”. |
| E-UTILTS-DOC-SVK | 3 | BEKRÄFTAD | UTILTS-APERAK DOC får alltid 1131=SVK, även för E-koder | lib/ediel/aperakEngine.ts:306-309 | UTILTS-APERAK UG 25-A-5 (s2/lay 9247232c rad 5635-5641): ”Example: DOC+E66::260+12345 … 1131: Used if 1001 is S01–S07.” |
| E-UTILTS-KODLISTOR | 3 | TROLIG | Kodlistor för UTILTS 506, 264 och 309 saknas som fullständiga listor | lib/ediel/rulebook/utiltsFieldMatrix.ts:68-139; lib/ediel/utilts/quantityUnitScope.ts:41; lib/ediel/utilts/qualifyReceivedStructure.ts:75 | U 25.A-5 Bilaga 1 s. 124, 126 och 128 (kodlistor för 506, 264 och 309). |
| G-UTGANGEN-VERSION | 2 | BEKRÄFTAD | Utgången PRODAT-version (t.ex. E2SE5A) ger manuell granskning i stället för BGM 27 med 42/312 | lib/ediel/rulebook/guideRegistry.ts:128-141; lib/ediel/core/runtimeDecision.ts | Svk13 (härledd): ”E2SE5A och annan utgången version utanför fönstret ger BGM 27 med ERC 42, A904 312”. |
| C1-HELGDAG | 2 | BEKRÄFTAD | Ingen svensk helgdagskalender (vardag enligt EIFS 1 kap. 2 § och 1989:253) | lib/ediel/calendar/marketCalendar.ts:13-41 (fallback lör/sön); supabase/migrations/20260602152000_ediel_operations_completion_hardening.sql:216 (tom tabell) | EIFS 2025:1 1 kap. 2 §: "Med vardag avses dag som inte är söndag, annan allmän helgdag, lördag, midsommarafton, julafton eller nyårsafton." |
| C2-GEMEN | 2 | BEKRÄFTAD | Produktkod med gemener (l641q) godtas efter toUpperCase | lib/ediel/rulebook/prodatProductScope.ts:106 | P 26.A r4 s. 70–71 produkttabell (versala koder) och Bilaga 4 s. 124 (242 giltiga koder enligt tabell) |
| E-Z10-224-225 | 1 | BEKRÄFTAD | Z10 med 224 = 225 godtas | lib/ediel/rulebook/fieldMatrix.ts; lib/ediel/prodat/prodatFieldRules.ts | P 26.A r4 Bilaga 4 s. 125: ”Z10: fält 224 får ej ha samma värde som fält 225”. |
| G-E7-UTILTS-531-ORDNING | 1 | BEKRÄFTAD | Funktionskontrollerna i UTILTS följer inte beslutad ordning, och flera 531 kan förekomma per transaktion | lib/ediel/utilts/utiltsErrorReason.ts:21-30; lib/ediel/core/receivedUtiltsFunctionalValidationV2.ts:7-8 | Beslut E7 (R-UTILTS-531-001), U 25.A-5 s. 130. |
| G-26A-REVISION | 1 | BEKRÄFTAD | Koden är bunden till 26.A revision 3 (260630), inte r4 (261104) | lib/ediel/rulebook/guideRegistry.ts:132-134; lib/ediel/rulebook/prodatRulebook.ts:61-66 | P 26.A r4 (261104), V02. |
| V2-Z14VH-321 | 1 | TROLIG | Mottagen Z14VH utan 321 godkänns när skyddad originalkontext saknas | lib/ediel/prodat/receivedZ14ReportingContext.ts:148; lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:304 | P 26.A r4 §2.6 DTM+91 "Rapportslutdatum, fält 321" (R i Z14VH enligt matrisen) |
| V2-BLANDADE | 1 | TROLIG | Blandade PRODAT-funktioner i samma överföring ger manual_review i stället för negativ APERAK 27 | lib/ediel/prodat/prodatTransactionReason.ts:23-25 | P 27.A §2.1 s.15 "Det är inte tillåtet att blanda olika PRODAT-funktioner i samma EDIFACT-överföring"; Gridex tolkning F-004 (APERAK 27) |
| D-Z13-FRAMTIDSSTART | 1 | TROLIG | Z13V med senare avtalad start (EIFS-fallet) kan inte sändas; koden förbjuder start efter dagens datum | lib/ediel/rulebook/deadlinePolicy.ts:381 | REV3-FLOW-05 (P 26.A r4 Z13V-exempel; EIFS) |

### 5.3 LÅG (14 sakfrågor)

| Kluster | Rader | Verdikt | Sakfråga | Kodställe | Källa |
|---|---:|---|---|---|---|
| F-E74 | 492 | BEKRÄFTAD (bilateralt, medvetet ej infört) | Ingen E74-byggare (begäran om aggregerade serier) | lib/ediel/rulebook/utiltsMarketSemantics.ts:52 (bilateralRequired true, supplierSupport manual_review) | U 25.A-5 s. 26–27: "Meddelandet används efter bilateral överenskommelse"; "UTILTS-Request kan användas av samtliga aktörer ... om meddelandet är implementerat" |
| F-S07 | 87 | BEKRÄFTAD (bilateralt, medvetet ej infört) | Ingen S07-byggare | lib/ediel/rulebook/utiltsMarketSemantics.ts:46 (bilateralRequired true, manual_review) | U 25.A-5 §3.3: S07 används efter bilateral överenskommelse |
| E-DTM137-SOMMARTID | 4 | TROLIG | APERAK DTM+137 (A205) byggs i Europe/Stockholm med sommartid i stället för normaltid UTC+1 | lib/ediel/aperakEngine.ts:121-134,318 | P 26.A r4 DE 2380 s. 45: ”Vid rapportering inom Ediel används dock endast s k normaltid som är UTC+1 under hela året.” APERAK-delen saknar uttrycklig tidszon (… |
| E-A905-KUNDID | 4 | BEKRÄFTAD | A905 för 42/227 blir ”Felaktigt Kund-id” i stället för TGT:s ”Felaktigt kund-id” | lib/ediel/prodat/prodatAperakText.ts:21,73 | TGT 6.0.6 (s2/lay 18758f4c rad 2284): FTX+AAO/C108/4440 = ”Felaktigt kund-id 196408233235”. |
| A-CERT-POLICY | 3 | TROLIG | Certifikatpolicy-OID och RSA-nyckellängd kontrolleras inte | lib/ediel/security/certificateTrust.ts:27-74 | CP-SVK v5 / T Bilaga A.3.7: policy-OID 1.2.752.54.9.2.16.1; 2048/4096 bitar. |
| C2-L654Q | 3 | BEKRÄFTAD | L654Q saknar startdatum 2026-10-01 i produktlistan | lib/ediel/prodat/prodatMeterChangeFacts.ts:3 | P 26.A r4 §1.7 s. 8: L654Q första användningsdag 1 oktober 2026 |
| E-UTILTS-A509-ROLL | 2 | BEKRÄFTAD | Ogiltig underordnad roll (t.ex. BY) kopieras till UTILTS-APERAK | lib/ediel/aperakEngine.ts:310-314,481-490 | Beslut E38: ett ogiltigt 509 ska inte återges i svarshuvudet; U Bilaga 1 tillåtna koder DDK…PQ. |
| A-CONTRL-UNH | 1 | BEKRÄFTAD | Mottaget CONTRL kontrolleras inte mot CONTRL:2:2:UN:EDIEL2 | lib/ediel/ack/inboundAckOutcome.ts:143-165; lib/ediel/core/unsmGrammar.ts:149-152 | T 24.A r7 s. 12 och 15: UNH 0052=2, 0054=2, 0057=EDIEL2. |
| A-CONTRL-0026 | 1 | BEKRÄFTAD | CONTRL-kuvert utan 0026 får tomma avslutande element (++) | lib/ediel/core/edifactEnvelopeCodec.ts:135-157 | Rad CONTRL-UNB-0026 (T §4.2.1 s. 25): ”Utelämna när originalet saknar 0026”. |
| A-CERT-SERIAL | 1 | BEKRÄFTAD | Reservmatchning vid avkryptering sker på serienummer utan utfärdare | lib/ediel/transport/smime.ts:114-124,134-136 | CERT-SERIAL: knyt serienumret till utfärdaren. |
| E-DUBBLETT-SG4 | 1 | BEKRÄFTAD | Dubblettsvaret 40/103 lägger alla RFF+Z07/LI under ett ERC (SG4 > 2) | lib/ediel/inbound/duplicateResponses.ts:58-70 | P 26.A r4 s. 97: SG4 D 2 per SG3. |
| G-E16-E31T-BPI | 1 | BEKRÄFTAD | E31-T godtas som giltig BPI för DDQ/DDK/DDX | lib/ediel/rulebook/utiltsApplicationReference.ts:22-27 | Beslut E16: E31-T och UTILTS med okänd processtyp i BPI avvisas med 42/311. |
| G-E48-MIME-FILNAMN | 1 | BEKRÄFTAD | Egna MIME-filnamn innehåller siffror | lib/ediel/classify.ts:160-168; lib/ediel/transport/index.part-1.ts:224-226 | Beslut E48 och T Bilaga A.1.3 (rekommenderad teckenmängd). |
| V2-UNOC | 1 | TROLIG | UNB med UNOA:3 eller UNOC:2 godtas för PRODAT | lib/ediel/core/edifactValidation.ts:74-76,127 | T 24.A r7 s.8 och 34: UNOC ska användas i UNB för PRODAT med APERAK |

## 6. Hårdkodning och dubbletter

Detta är underlag för arkitekturen. Detaljer med fil:rad finns i `underlag/granskning_*.md`.

- **Ackfristen 30 min:**
  - `lib/ediel/specRegistry.ts:49`
  - `lib/ediel/ack/acknowledgementEngine.ts:30`
  - `lib/ediel/fileEngine.ts:614`
  - `lib/inbound-mail/inboundOverdueMonitor.ts:41`
  - sex SQL-migreringar
- **Frister för Z04 och Z14:** 24 h inline i `inboundOverdueMonitor.ts:42–43`, medan katalogen säger 3 dagar respektive 21 dagar. Datumberäkningen finns i tre kopior: `deadlinePolicy.ts`, `supplierSwitchScheduler.ts` och `switchStartDate.ts`.
- **Version och BPI:** `E2SE6A` står inline på över 40 ställen, bland annat `buildProdat.ts:194`, `ack.ts:876,926` och `versionSelector.ts:45,61`. `23-DDQ-PRODAT` finns i 36 filer och 20 migreringar. `E5SE5A` ger 76 träffar i 27 filer under `lib/ediel`. Literaltyperna i `prodatRulebook.ts` och `prodatRuntimeProfileRegistry.ts` låser versionen till 26.A.
- **Kodlistor och fältstatus:**
  - Kodlistorna för 217, 222, 254, 242, 323, 506 och 513 är inbyggda lokalt i policyer, till exempel `prodatZ14Policy.ts:16–18`, och körs bara vid sändning. Det är grundorsaken till de flesta mottagningsfelen.
  - Fältstatus finns i fyra lager. Det finns två parallella fältmatriser för PRODAT och två för UTILTS (`fieldMatrix.ts` respektive `prodat26AFieldMatrix.ts` och `utiltsFieldMatrix.ts`).
- **Felkoder:**
  - ERC 41 eller 42 väljs med strängmatchning på "MISSING" (`decisionEngine.ts:212`, `prodatAperak.ts:14`). Det gäller bara beslutsspåret, men det är skört.
  - Texterna för A903 finns på fler än tio ställen, flera på engelska.
  - `mapEdielError.ts:25–26` ger ERC 41 för fel innehåll i fält 322 och 324.
  - `ack.ts:150–155` har en död reservväg med fieldCode `'40'`.
- **Testdata i produktionsvägen:** `ack.ts:584–673` innehåller mätpunkter och nätområdet `TES` från TGT-fallet U1.2.2. Grenen är i praktiken död, men styr fortfarande om E87 skrivs om till E10.
- **Inaktuellt och dött:**
  - `CURRENT_UTILTS_GUIDE = 25-A-3` (`utiltsRulebook.ts:71–77`)
  - `utiltsErrorReason.ts`
  - `inboundStatusUpdater.ts:151` (UCI 7)
  - äldre versioner i `specRegistry.ts:110–150`
- **Kalender:** tabellen `ediel_market_calendar_entries` är tom. Det finns ingen helgdagskalender, så ingen helgflytt enligt SFS 1930:173 görs.

## 7. Metod och kontroll

1. **Förberedelse.** Main checkades ut i en skrivskyddad worktree (`2137cb87`). Exportens 41 634 rader delades i 9 områden: A, B1, B2, C1, C2, D, E, F och G.
2. **Jämförelse.** Nio parallella granskare prövade varje rad mot koden. De läste koden och körde befintliga tester; drygt 6 000 tester i drygt 240 testfiler, alla gröna. De skrev också egna prov mot den riktiga koden, sammanlagt flera tusen körfall, varav drygt 6 600 bara i B1. Proven låg utanför repot. B1 och B2 jämfördes dessutom maskinellt mot kodens fälttabeller, och varje avvikelse kontrollerades manuellt. Av 110 slumpade maskinella OK var alla riktiga.
3. **Felkontroll.** Tre oberoende verifierare, som inte hade gjort jämförelsen, grupperade alla FEL- och SAKNAS-rader (17 697) i sakfrågor. De prövade varje sakfråga mot källcitatet och koden, med egna prov där det gick, och stickprovade radmedlemskapet. 27.A verifierades en gång för alla områden (27A-GLOBAL). Falskt positiva rader har bytt utfall; skälet står i `fp_skal` (finns bara i de omklassade posterna). Ändringar från slutgranskningen står i `slutgranskning`.
4. **Sammanställning.** `JAMFORELSE_v54_mot_main.jsonl.gz` innehåller en post per id med följande fält: `id`, `omrade`, `sakerhet`, `meddelande`, `falt`, `giltig_fran`, `utfall_granskare`, `utfall`, `kluster`, `verdikt`, `allvarlighet`, `kodstalle`, `test`, `motivering`, samt `fp_skal` och `slutgranskning` där de finns.
5. **Slutgranskning.** En oberoende slutgranskare drog 190 rader med fast seed och prövade dem mot kod och källa. Felandelen för OK var 1,7 % och för FEL högst 1,7 %; målet var högst 2 %. Granskaren bekräftade de tio första HÖG-sakfrågorna och fann ett systematiskt mönster: 255 Z06-rader var felaktigt OK och har ändrats till FEL. Dessutom flyttades 306 rader för andra roller till UTANFÖR-ANM. E74 och S07 är nu SAKNAS I KODEN (bilateralt, medvetet ej infört). Sju sakfrågor sänktes från HÖG till MEDEL, eftersom de gäller felaktiga data som godtas. Övriga rättelser står i `slutgranskning` per post.
6. **Begränsningar.**
   - Rader med samma kodställe klassades som grupp.
   - Omkring 650 UTILTS-rader i flikar för kvittens och samband bedömdes utifrån en representativ meddelandetyp.
   - D-villkoren bedömdes på status och villkorsmotor, inte varje villkor i sak.
   - 27.A-rader som beskriver samma fältregel som 26.A är SAKNAS bara för att profilen 27.A saknas. Själva fältregeln är prövad på 26.A-raden.
