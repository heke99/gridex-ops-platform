# Område A – kuvert, syntax, CONTRL, dubbletter, transport och certifikat

Jämförelse av Gridex OPS main (commit 2137cb87) mot byggmatris v54, 402 rader (`omrade_A.jsonl.gz`). Resultat per id finns i `ut_A.tsv` (402 rader + rubrik, kontrollerat mot indata).

Underlag: läsning av koden, 35 befintliga testfiler (598 tester, alla gröna) och egna sonderingar mot den verkliga koden (`validateEdifactEnvelope`, `validateEdifactSyntax`, `buildContrlDraft`, `readInboundAckSourceCorrelation`, `qualifyInboundAckSourceCandidates`). Sonderingarna kördes i en egen vitest-konfiguration i granskningskatalogen; inga filer i repot ändrades.

## a) Antal per utfall

| Utfall | Antal | varav KÄLLA | HÄRLEDD | GRIDEX | PROV |
|---|---:|---:|---:|---:|---:|
| OK | 305 | 214 | 65 | 25 | 1 |
| FEL | 42 | 29 | 11 | – | 2 |
| AVVIKELSE MOT GRIDEX-KRAV | 4 | – | – | 4 | – |
| SAKNAS I KODEN | 11 | 5 | 6 | – | – |
| EJ PRÖVAD | 40 | 13 | 15 | 12 | – |
| FEL MOT BESLUT / LUCKA | 0 | | | | |

Området har inga BESLUT- eller LUCKA-rader. Luckorna L-Svk33 (UNA) och L-Svk36 (Å/Ä/Ö i identifierare) står på KÄLLA-rader. Koden följer det tillfälliga valet för L-Svk33: tecknen läses enligt UNA, och negativt CONTRL sänds bara när en syntaxregel träffar. För L-Svk36 hittades ingen egen spärr, så å/ä/ö i identifierare ger inget negativt svar.

## b) De viktigaste felen och luckorna, per sakfråga

### 1. Ett återanvänt UNB/0020 ger inget negativt CONTRL
Gäller T-05, V36-AK-T-UNB-DUP, V35-AK-T-UNB-DUP, RA-02, V44-ST-F15, BP-06 (prov för BD-06), CONTRL-SÄND-NÄR och RA-03 (GRIDEX).
- Källa: T-05 säger "Dubblett av samma interchange-id från avsändaren ger negativt CONTRL enligt mottagarens aktuella dubblettkontroll". Beslut E11 (T 24.A r7 §2.1.2) säger "ett återanvänt UNB/0020 ger negativt CONTRL (0083 = 4)".
- Koden: `lib/ediel/core/dedupe.ts:90-100` hittar dubbletten (samma avsändare och UNB/0020), och `lib/ediel/core/kernelLegacy.ts:139-148` återanvänder den befintliga raden. Mottagningen klassas som `protocol_duplicate` (migrationen `20261001000459…sql:88-91`). Därefter får PRODAT en negativ APERAK 103 "Dubblett av meddelandet" (`lib/ediel/inbound/duplicateResponses.ts:62-70`, `lib/ediel/orchestrator/autoAckOrchestrator.ts:40-52`). Övriga familjer hålls för manuell granskning. Inget CONTRL skapas för den nya leveransen.
- Varför fel: syntaxnivån ska avvisa utbytet med UCI/0083=4. Ersättningssvaret är en applikationskvittens, och den gäller bara PRODAT. Dubblettsökningen gäller dessutom över all tid, inte bara aktiva meddelanden i loggen (E11).

### 2. Kvittenser tvingas till S/MIME i produktion
Gäller CONTRL-TRANSPORT.
- Regeln: "Kvittenser krypteras inte med S/MIME, men förbindelsen ska alltid använda TLS" (T 24.A r7 s. 20, 40).
- Koden: `lib/ediel/transport/index.part-2.ts:490-491` och `:518-519` kastar fel om ett produktionsmeddelande inte går med S/MIME. Klartextundantaget i `lib/ediel/transport/exception/source.ts:26-27` gäller bara `message_family === 'PRODAT'`.
- Varför fel: CONTRL, APERAK och UTILTS-ERR i produktion krypteras alltid. Saknas ett mottagarcertifikat stoppas sändningen helt. Då kan också kvittensfristen på 30 minuter (EIFS 1 kap. 4 §) missas.

### 3. Kuvertets element kontrolleras inte vid mottagning
Gäller FK-ENV-UNB-S001-0001/-0002, ENV-UNB-S001-0001/-0002, FK-ENV-UNB-S002-0004/-0007, FK-ENV-UNB-S003-0010/-0007, FK-ENV-UNB-0020, FK-ENV-UNB-0026, V36- och V35-AK-T-FORMAT.
- Källa: fältkatalogen säger "vid mottagning: Syntaxfel: negativt CONTRL med UCI/0083=4 (T 24.A r7 §2.1.1–2.1.2)". T s. 24 säger att PRODAT, UTILTS och deras APERAK kräver UNOC:3.
- Koden: `lib/ediel/core/edifactValidation.ts:74-84,117-136` godtar UNOA, UNOB och UNOC med syntaxversion 1–3 för alla familjer och kontrollerar inte paret. Utöver datum, tid, testflagga och syntax prövas inga UNB-element. Längd kontrolleras bara vid sändning (`payloadPreflight.ts:685-690`).
- Sonderingarna gav inga syntaxfel och alltså positivt CONTRL för:
  - APERAK i `UNOB:2`, `UNOA:1` och `UNOC:2`;
  - S002/0004 med 40 tecken;
  - UNB/0026 med 22 tecken;
  - UNB/0020 med 15 tecken;
  - kvalificeraren `ZZZZZ`.

### 4. Inledande nollor i numeriska räknare godtas
Gäller ENV-LEX-NUMBER, VW-06, VW-06-LUCKA, T-27, K15-K01, FK-ENV-UNT-0074, FK-ENV-UNZ-0036, V36- och V35-AK-T-NUM-ZERO.
- Källa (T 24.A r7 s. 13): "flera inledande nollor godkännas i alfanumeriska fält, däremot tillåts inte flera inledande nollor i numeriska fält, utan det leder till negativt CONTRL."
- Koden: `lib/ediel/core/edifactValidation.ts:38-42` (`/^\d+$/`) och `lib/ediel/core/unsmGrammar.ts:116-120`. Sonderingen gav inga fel för `UNT+003` och `UNZ+01`.

### 5. Avslutande blanktecken och CR/LF i nyttolasten upptäcks inte
Gäller T-08, T-27 och VW-06.
- Källan: avslutande blanktecken i dataelement är otillåtna. NBSP behandlas som blanktecken (T s. 34). Styrtecken i nyttolasten ger negativt CONTRL. Ingen CR/LF får ingå i nyttolasten.
- Koden: `lib/ediel/core/edifactTokenizer.ts:31-43` tar bort blanktecken som ramar in ett segment. `:72-75` tar tyst bort CR och LF överallt, även inne i ett dataelement, så värdet ändras.
- Sonderingarna gav inga fel för `BGM+313+X1 +9`, för `DOC1` följt av NBSP och för `RE\r\nF1`. Andra C0-tecken (t.ex. U+0007) ger korrekt syntaxfel.

### 6. Utgående UTILTS skriver subadress i UNB
Gäller ENV-UNB-S002-0008, ENV-UNB-S003-0014, FK-ENV-UNB-S002-0008 och FK-ENV-UNB-S003-0014.
- Källa (T s. 24): "0008 Address for reverse routing O an..14 Eventuell subadress (Används inte för UTILTS med tillhörande APERAK)".
- Koden: `lib/ediel/utilts.ts:552-583` skickar en registrerad subadress till kuvertet. Testet `__tests__/ediel-imp-04-env-03-utilts-envelope.test.ts:32-36` kräver uttryckligen att `GRIDEX` bevaras i UNB/S002/0008.

### 7. Testflaggan används som miljöbevis vid ACK-korrelation
Gäller ENV-UNB-0035, T-07, RW-02 och RW-02-LUCKA (GRIDEX).
- Källa (AGT PRODAT 5.0.2 s. 7): "Inga testflaggor används i testfilerna från Edielportalen ... Däremot spelar det ingen roll om aktören själv använder testflagga". T-07: "Trafikklass avgörs genom den verifierade vägen".
- Koden: `lib/ediel/core/edifactEnvelopeCodec.ts:250,270` härleder miljön ur 0035. `lib/ediel/ack/sourceCorrelation.ts:48-51` kräver att den stämmer med meddelandets miljö.
- Sonderingen: ett mottaget CONTRL utan 0035 i testmiljön ger `ack_correlation_wire_context_invalid`, och korrelationen mot originalet blir `invalid`. Detta påverkar tenant-bevis och kvittensbindning för portalens CONTRL.

### 8. Svarets SMTP-avsändare är en global adress
Gäller T-15, BP-11 (prov för BD-11) och RW-03 (GRIDEX).
- Regeln: "SMTP-frånadressen ska vara den adress ursprunget skickades till."
- Koden: `lib/ediel/mailReadiness.ts:107-119` tar `EDIEL_SMTP_FROM`, och `lib/ediel/transport/index.part-2.ts:502-503` använder den. `duplicateResponses.ts:50` kräver till och med att `senderEmail === smtp.from`.
- Varför fel: det stämmer bara när plattformen har en enda brevlåda. Vid adressbyte, eller när bolag har egna brevlådor, blir avsändaren fel.

### 9. Mottaget CONTRL kontrolleras inte mot profilen
Gäller ENV-UNH-CONTRL.
- Källan (T s. 15): `UNH+1+CONTRL:2:2:UN:EDIEL2`.
- Koden: `lib/ediel/ack/inboundAckOutcome.ts:143-165` klassar bara på UNH/0065=CONTRL och UCI/0083. UNSM-grammatiken gäller inte CONTRL (`unsmGrammar.ts:152`). Ett `CONTRL:D:96A:UN:1.0` godtas därför.

### 10. 27.A och CRL-hämtning saknas
- **27.A:** ENV-UNH-S009-0057 och V31-WIRE-K02. `E2SE7A` förekommer inte i `lib/ediel` (0 träffar), så det finns ingen datumstyrd växling från 2027-04-01.
- **Spärrlistor:** CERT-CACHE och CERT-CRL-PUBLICERING. Ingen kod hämtar CRL från CDP. CRL:er kommer bara som registrerade original i trust-auktoriteten (`lib/ediel/security/certificateTrust.ts:35,64-70`). Katalogkoden noterar själv "revoked status requires CRL fetch support in deployment" (`expisoftCertificateDirectory.ts:504-507`).
- **Reserv vid hämtfel:** CERT-CRL-FEL är OK. Närmast föregående CRL kan användas med administratörslarm (`previousCrl.ts`, `administratorAlarms.ts`, testerna `ediel-transport-exception-crl` och `ediel-tr09-administrator-alarms`). Men eftersom ingen kod hämtar CRL upptäcks ett misslyckat hämtningsförsök aldrig automatiskt.
- **Certifikatpolicy och nyckelstorlek:** CERT-POLICIES, CERT-CP-OID och CERT-PUBLIC-KEY. Policy-OID och RSA-nyckellängd kontrolleras inte.

### 11. Separata klockor för kvittensfristen saknas
Gäller KRAV-B6C5856, TD-03, GT7-06, T-34 och FW-03 (GRIDEX).
- Det finns bara en klocka: `message_received_at` + 30 minuter (`lib/ediel/sla/createAckTimers.ts:24-39`).
- Ingen separat mätning finns för 3 minuter från EDI-konverteraren, för postserverns tillhandatid eller för faktisk expediering.
- Pollning och utkorg körs var 5:e minut med 1 minuts förskjutning (`vercel.json`), så den faktiska sändningen ligger sannolikt inom kraven, men den mäts inte.

### Mindre fel
- **CONTRL-UNB-0026:** när originalet saknar 0026 skriver koden tomma avslutande element, `UNB+…+7FD199063994E0++'` (`edifactEnvelopeCodec.ts:149-153`). Påverkan är låg för Gridex flöden.
- **CERT-SERIAL:** vid avkryptering matchas reservposten bara på serienummer, utan utfärdare (`lib/ediel/transport/smime.ts:114-124,135-136`). Påverkan är låg.

### Prövade kandidater som inte är fel
- **3DES** (`-des3`, `des-EDE3-CBC`) är källans profil: CERT-CMS-ALGO anger 1.2.840.113549.3.7. Raden är OK.
- **CONTRL utan UCM/UCS/0085** är korrekt basprofil (VW-02-LUCKA, KRAV-8A92398, FK-CONTRL-UCI-0085). Raderna är OK.
- **Avkrypterad S/MIME läses som UTF-8** (`smime.ts:144-147`). UTF-8 väljs när innehållet innehåller `Content-Type:` eller `UNB+`. För källenlig inre del (base64, ASCII) är det förlustfritt. Det blir fel bara när en motpart, i strid med CERT-MIME-INNER, skickar inre 8bit/rå EDIFACT med å/ä/ö: byte 0xE5 blir då U+FFFD och ger falskt negativt CONTRL (teckenrepertoar). Det är en robusthetsrisk som inte bryter mot någon av områdets regler, så den ger inget FEL.
- **Död kod:** `lib/inbound-mail/inboundStatusUpdater.ts:151-152` (`isNegativeContrL`) tolkar UCI-kod 7 som negativ och 4 som positiv. Grenen nås inte för CONTRL, eftersom `edielInboundProcessor.ts:496-535` skickar alla CONTRL till den korrekta `classifyCanonicalInboundAck`. Den bör tas bort innan någon återanvänder den.

## c) Hårdkodning och dubbletter
Underlag för "en regel i en fil":

| Värde | Förekomster (lib/) | Exempel |
|---|---:|---|
| `'E2SE6A'` | 34 | `lib/ediel/ack.ts:926`, `lib/ediel/rulebook/versionSelector.ts:45,61`, `lib/ediel/rulebook/validator.ts:280,286,321,336`, `lib/ediel/ack/inboundAckOutcome.ts:38`, `lib/ediel/core/edifactReferenceConstraints.ts:18-19` |
| `'E5SE5A'` | 40 | `lib/ediel/ack.ts:875,927,928`, `lib/ediel/core/edifactReferenceConstraints.ts:23-24` |
| `'23-DDQ-PRODAT'` | 55 | `lib/ediel/ack.ts:266`, `lib/ediel/ack/inboundAckOutcome.ts:39`, `lib/customer-cases/engine.ts:232,582` (som standardvärde) |
| `'23-DGI-PRODAT'` | 14 | `lib/ediel/prodat/prodatEnergyProduct.ts:30`, `lib/ediel/prodat/loadPriorPermissionFlow.ts:36` |
| `CONTRL:2:2:UN:EDIEL2` | 5 | `lib/ediel/ack.ts:872`, `lib/ediel/rulebook/versionSelector.ts:68`, `lib/ediel/core/messageBuilder/segmentSchema.ts:150`, `lib/ediel/testing/tgtAutopilot.ts:151`, `lib/ediel/testing/tgtEdifact.part-2.ts:733` |
| `UNOC:3` | 3 i logik | `lib/ediel/core/edifactEnvelopeCodec.ts:139`, `lib/ediel/core/edifactEncoding.ts:46`, `lib/ediel/core/messageBuilder/payloadPreflight.ts:659` (mottagningens tillåtna mängd står separat i `edifactValidation.ts:76`) |
| Kvittensfrist 30 min | konstant + literaler | `lib/ediel/specRegistry.ts:49` (`EDIEL_ACK_DEADLINE_MINUTES`), men literalen `30` i `lib/inbound-mail/inboundOverdueMonitor.ts:41` och `interval '30 minutes'` i `supabase/migrations/20260904090000_z01_parallel_sla_watchdog.sql:37-66` |
| UCI 14 tecken | 3 | `lib/ediel/contrlEngine.ts:59`, `lib/ediel/ack/technicalSyntaxAuthority.ts:52`, `lib/ediel/ack/sourceCorrelation.ts:172` |
| 3DES | 4 | `lib/ediel/transport/index.part-1.ts:365,397`, `lib/ediel/transport/smime.ts:298,345` (dubblerad krypteringsfunktion i `smime.ts` och `index.part-1.ts`) |
| UCI-åtgärdskod | 3 tolkningar | `lib/ediel/contrlEngine.ts:71` (sändning), `lib/ediel/ack/inboundAckOutcome.ts:156-157` (korrekt), `lib/inbound-mail/inboundStatusUpdater.ts:152` (fel kod 7, död gren) |
| Testflagga ↔ miljö | 2 | `lib/ediel/core/edifactEnvelopeCodec.ts:147,270`; används som miljöbevis i `lib/ediel/ack/sourceCorrelation.ts:51` |
| Portalens test-id 91100/91109 | 2 | `lib/ediel/core/productionGuards.ts:70`, `lib/ediel/productionReadiness.part-1.ts:279` |

Syntaxreglerna för kuvertet är spridda:
- teckenrepertoar och syntaxpar i `edifactValidation.ts`;
- UNOC:3 vid sändning i `edifactEncoding.ts` och `transport/index.part-2.ts:385`;
- längder bara i `payloadPreflight.ts`;
- UCI-regeln i `contrlEngine.ts`.

En gemensam kuvertregel som används vid både sändning och mottagning skulle stänga felgrupperna 3, 4 och 5.

## d) EJ PRÖVAD (40) och varför

| Grupp | Rader | Skäl |
|---|---|---|
| UTILTS-mätvärdesregler märkta CONTRL | V15-UK-DELINTERVALL, -PERIODFÄLT, -REGTID, -QTYANTAL, -NULL, -UPPLÖSNINGSFORMAT, -TIMAVTAL, -BYGGTID, V15-K-ACK-U-UNH | U 25.A-5 (QTY+136, STS+8+46, DTM+354:15:806, 719) hör till UTILTS-området |
| PRODAT-fält- och affärsregler märkta UNB/CONTRL | V22-C-20, V22-C-23, V28-UPPGIFT-R01, -R05, -R06, V29-S19-05, -17, -25 | F202/F203/F210/F223/F226/F313 hör till PRODAT-området |
| Utanför Gridex roller eller kod | WD-15, VW-17 (MSCONS/DELFOR), EIFS-D-07-12-005, EIFS-D-12-06-001 (nätföretagets skyldighet), BI-ÄNDRING (BI-listan), TS2026-KOL-C (S01/S05-processkod) | Inte Gridex CONTRL- eller kuvertbeteende |
| UTILTS-ERR/APERAK-delar | UA-311-LUCKA, V45-PORTAL-G09 | CONTRL-delen täcks av andra rader; ERR- och APERAK-delen hör till UTILTS-området |
| CA:s och PCA:s processkrav | CERT-CP-NAMNFÄLT, CERT-CP-REG-UTF, CERT-CP-SPÄRR, CERT-CP-CA-NYCKEL, CERT-CPS-OMFATTNING | Utförs av utfärdaren, inte av Gridex-koden |
| Katalogobjekt | CERT-DIR-DN, -O, -OU, -CN | LDAP söker också på uid/cn/o=Ediel-id utan DN-kontroll; bindningen görs i stället med registrerade fingeravtryck och e-post. Likvärdigheten kan inte avgöras |
| Ej avgörbart | CERT-SKI, KRAV-3086540, SYS-23, SYS-37, V31-WIRE-K01, V33-GRÄNS-16 | SKI används inte. Inget verifierat omsändningsflöde med länk till originalet. Lagring av originalets externa adress per kvittens ej verifierad. Effektidentitet hör till affärslagret. Bilaga 5-proven saknas. Datumstyrningen av tvåveckorsfönstret i `versionRegistry` ej verifierad |
