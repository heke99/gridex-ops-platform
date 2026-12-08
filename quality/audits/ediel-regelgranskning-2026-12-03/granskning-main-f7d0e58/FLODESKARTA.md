# Flödeskarta: hur Gridex OPS ska fungera och fungerar i dag

Underlag: main `f7d0e58` (2026-12-07), byggmatris v54 omgång 19b och ägarbesluten från 2026-12-06/07. Varje flöde beskrivs steg för steg med NÄR (utlösare, frist och giltighet), HUR (regel-ID ur v54 och källa), VAR (fil:rad på main) och STATUS (OK, FEL eller SAKNAS, med fel-ID).

Fel-ID hänvisar till `FELREGISTER.md`. "Nytt" betyder att felet hittades i granskning 2. Felkontrollen har sedan gett varje fel ett verdikt, och några sakfrågor visade sig vara falskt positiva. Det är `FELREGISTER.md` som gäller.

Sökvägar som börjar med `granskning2/` och `granskning1/` pekar på prov i lokala arbetskataloger. Proven finns kopierade i `underlag/prov/`.

## Slutligt status efter felkontrollen (läs först)

Flödeskartan skrevs av områdesgranskarna före felkontrollen. Därför använder kartan ibland granskarnas egna arbets-ID, och några fel som kartan pekar ut avfärdades senare. Det slutliga utfallet står i `FELREGISTER.md` och i `JAMFORELSE_v54_mot_main.jsonl.gz`.

**Avfärdade i felkontrollen** (kartan markerar dem som fel, men de är inte fel):
- **FS-10 [OK, avfärdat]:** Z13 kräver redan avtal med nätföretaget. Kontrollen görs i SQL-lagret.
- **C2N-Z03Z25-14M [avfärdat, nätets kontroll]:** gränsen på 14 månader kontrolleras av nätet.
- **D-AVGIFT-DGI [avfärdat]:** avgiften är nätets rätt, inte Gridex plikt.
- **E2-Z04A-BILATERAL [avfärdat]:** Z26 kräver bilateral överenskommelse, så det är rätt att hålla meddelandet.
- **F-508-TIMAVTAL [avfärdat]:** avtalskravet gäller avsändaren, och mottagarens kontroll är frivillig.
- **G2-D13-REVISIONSORDNING [avfärdat, OK]:** en äldre revision som kommer sent sparas som icke aktuell historik sedan migrering 20261003150200.

**Rättad klassning och rättade datum:**
- B-F327-KLOCKA [FEL MOT BESLUT E19] är **FEL MOT BESLUT** (E19), inte FEL.
- 24 h för Z04L gäller **från 2026-12-31** (ägarbeslut F-016 och EU 2026/855). Där kartan skriver 2027-01-01 är det branschens besked.

**Översättning av granskarnas arbets-ID till registrets fel-ID.** Regel-ID ur matrisen, till exempel EIFS-D-…, U-F-… och U-K-…, är inte fel-ID och står inte i tabellen.

| Arbets-ID i kartan | Fel-ID i FELREGISTER | Anmärkning |
|---|---|---|
| A-3 | 27A-GLOBAL | samma fel |
| A-4 | F-509 | samma fel |
| A-5 | F-511, G2-ELEMENT-MOTT | samma fel |
| A-BILAGA5-PROV | G2-A-BILAGA5-PROV | samma fel |
| A-KATALOG-IDENTITET | G2-A-KATALOG-IDENTITET | samma fel |
| A-OMSANDNING-UNB | G2-A-OMSANDNING-UNB | samma fel |
| B-F327-KLOCKA [FEL MOT BESLUT E19] | G2-F327-KLOCKA | samma fel |
| B-STRUKTUR-MAX | G2-STRUKTUR-MAX | samma fel |
| B-TLS-KLARTEXT | G2-TLS-KLARTEXT | samma fel |
| B-Z06-210 | G2-Z06-210 | samma fel |
| B-Z10M-214 | G2-Z10M-214, C2-Z10M | samma fel |
| C1A-DUBBEL-LI | G2-DUBBEL-LI | samma fel |
| C1A-KUNDBESKED-ANNULLERING | G2-KUNDBESKED-ANNULLERING | samma fel |
| C1A-SE2-SAND | G2-SE2-SAND | samma fel |
| C1A-SKYDDAD-ID | G2-SKYDDAD-ID | samma fel |
| C1A-SLUTFAKTURA | G2-SLUTFAKTURA | samma fel |
| C1A-TVIST | G2-TVIST | samma fel |
| C1A-Z05-BRP | G2-Z05-BRP | samma fel |
| C1b-N1 | G2-Z03C-SPARR | samma fel |
| C1b-N10 | G2-DTM51-DUBBEL | samma fel |
| C1b-N11 | G2-BINDNINGSTID-SPARR | samma fel |
| C1b-N12 | G2-FELKOD-41-42 | samma fel |
| C1b-N13 | – (falskt positiv: grått fält får kontrolleras) | samma fel |
| C1b-N14 | V2-KORRELATION | samma fel |
| C1b-N16 | C2-SANDFRIST (bevakning Z08H → Z05) | samma fel |
| C1b-N2 | G2-Z04LK-DATUM | samma fel |
| C1b-N3 | G2-SG14-KARDINALITET | samma fel |
| C1b-N4 | G2-233-209 | samma fel |
| C1b-N5 | V2-313 | samma fel |
| C1b-N6 | V2-311-312 (närliggande: UNB/0026 ger intern granskning) | samma fel |
| C1b-N7 | V2-KORRELATION | samma fel |
| C1b-N8 | E-A903-KODER | samma fel |
| C1b-N9 | V2-KODLISTA-MOTT | samma fel |
| C2N-210-FRAMTID | G2-Z06-210 | samma fel |
| C2N-314-TOM | – | inget fel efter felkontroll |
| C2N-319-DUBBEL | G2-Z04D-319 | samma fel |
| C2N-319-OKAND | G2-Z04D-319 | samma fel |
| C2N-ANVISAD-INFO | G2-ANVISAD-INFO | samma fel |
| C2N-BRP-BORTFALL | G2-BRP-BORTFALL | samma fel |
| C2N-REG2-242 | G2-REG2-242 | samma fel |
| C2N-RFF-DUBBEL | G2-SANDKONTROLL | samma fel |
| C2N-SAND-XKOMP | G2-SANDKONTROLL | samma fel |
| C2N-UPPSAGNING-2027 | G2-UPPSAGNING-2027 | samma fel |
| C2N-Z03Z25-14M [avfärdat, nätets kontroll] | – | inget fel efter felkontroll |
| C2N-Z06E-ICKEDOD | G2-Z06E-ICKEDOD | samma fel |
| C2N-Z09D-SLUT-Z03 | G2-Z09D-SLUT-Z03 | samma fel |
| D-327-PERIOD-109 | G2-D-327-PERIOD-109 | samma fel |
| D-ACK-ERC-KATALOG | G2-D-ACK-ERC-KATALOG | samma fel |
| D-AVGIFT-DGI [avfärdat] | – | inget fel efter felkontroll |
| D-KUNDINFO-MINASIDOR | G2-D-KUNDINFO-MINASIDOR | samma fel |
| D-OMBUD-AVTAL | G2-D-OMBUD-AVTAL | samma fel |
| D-TENANT-ACK-OMBUD | G2-D-TENANT-ACK-OMBUD | samma fel |
| D-Z13-NATAVTALSSTART | G2-D-Z13-NATAVTALSSTART | samma fel |
| D-Z15-DYGNSSKIFTE | G2-D-Z15-DYGNSSKIFTE | samma fel |
| D-Z15C-693 | G2-D-Z15C-693 | samma fel |
| D-Z18-UTLOSARE | G2-D-Z18-UTLOSARE | samma fel |
| E2-PRODAT-BILAGA4 | G2-PRODAT-BILAGA4 | samma fel |
| E2-UNH-KATALOG | G2-UTILTS-UNH-KATALOG | samma fel |
| E2-UTILTS-BILAGA1 | G2-UTILTS-BILAGA1, G2-UTILTS-508-UPPLOSNING | samma fel |
| E2-UTILTS-FRAMTID | G2-UTILTS-FRAMTID | samma fel |
| E2-Z04A-BILATERAL [avfärdat] | – | inget fel efter felkontroll |
| E2-Z04L-KORRELATION | V2-KORRELATION, V2-260 | samma fel |
| E2-Z05H-FALTFEL | G2-Z05H-FALTFEL | samma fel |
| F-010 | G2-DUBBEL-LI | samma fel |
| F-011 | G-SISTAHAND | samma fel |
| F-025 | C2-SANDFRIST | samma fel |
| F-041 | G-SISTAHAND | samma fel |
| F-206-OFFSET | G2-206-OFFSET | samma fel |
| F-508-TIMAVTAL [avfärdat] | – | inget fel efter felkontroll |
| F-DGI-HOLD | G2-DGI-HOLD | samma fel |
| F-E73-260A | F-E73-BYGG, G2-E73-260A | samma fel |
| F-E73-TIDPUNKT | G2-E73-TIDPUNKT | samma fel |
| F-ELEMENT-MOTT | G2-ELEMENT-MOTT, F-E73-BYGG | samma fel |
| F-PAST | – | inget fel efter felkontroll |
| F-S05-532 | G2-S05-532 | samma fel |
| F-S05-VALUTA | G2-S05-VALUTA | samma fel |
| G2-D13-REVISIONSORDNING [avfärdat, OK] | – | falskt positiv i felkontrollen (inget fel) |
| G2-E13-KARANTAN | G2-UTILTS-E10-E50 | samma fel |
| G2-E14-E50 | G2-UTILTS-E10-E50 | samma fel |
| U-E66 | G2-E66-BYGG-SKALAR | samma fel |
| U-E66-BYGG-SKALAR | G2-E66-BYGG-SKALAR | samma fel |
| U-E66-DELNING | se FELREGISTER, samma flöde | ingen direkt motsvarighet |
| U-E66-TIMAVTAL | – | inget fel efter felkontroll |
| U-F | F-VILLKOR, F-ERR-MOTTAG | samma fel |
| U-TIMVARDE-AVTAL | – | inget fel efter felkontroll |
| U-UPPLOSNING-DELBARHET | G2-UTILTS-508-UPPLOSNING | samma fel |

## Innehåll

- [Kuvert, transport och CONTRL](#a)
- [PRODAT mottagning och fältkontroll](#b)
- [Leverantörsbyte och flytt](#c1a)
- [Avbrott, annullering, frister och kalender](#c1b)
- [Hävning, BRP-byte, masterdata, produktion, anvisning](#c2)
- [Tillstånd Z13–Z18, energidelning, tenant och ombud](#d)
- [APERAK](#e)
- [Mätvärden, avräkning och UTILTS-ERR](#f)
- [Version och giltighet, provregister](#g)

## <a id="a"></a>Flödeskarta område A: kuvert, transport och CONTRL

Underlag: WT = origin/main f7d0e58. Rad-ID är v54-ID. Kluster-ID kommer ur KLUSTER.tsv; "nytt" betyder att felet hittades i granskning 2 (se ut2_A.tsv).
Parter:
- Gridex (Ediel-id 21660) är DDQ, DGI och ombud.
- Motparten är nätföretag, Edielportalen (91100) eller annan aktör.
- Transporten går med SMTP och S/MIME till och från Gridex brevlåda.

Egna prov ligger i granskning2/A/prov/:
- cert.test.ts: certifikat;
- utilts.test.ts: UTILTS-validering;
- grace.test.ts: tvåveckorsfönster;
- s19.test.ts: S19 i 26.A;
- bi.test.ts: BI-listan.

Alla körs med `npx vitest run --config granskning2/A/prov.config.mjs`.

---

## Flöde 1: Kuvert och transport

### Mottagning (motpart → Gridex)

**M1 Hämtning från brevlådan**
- NÄR: Cron var 5:e minut (vercel.json:13-14, `0-55/5`). Kvittensfristen på 30 minuter räknas från mottagningstiden (EIFS 1 kap. 4 §).
- HUR: Teknisk anvisning T 24.A r7 §5 (SMTP, en interchange per brev). TD-03/T-34 kräver separata klockor.
- VAR: lib/inbound-mail/edielMailboxPoller.part-1.ts:706 (`selectDueEdielMailboxes`) och part-2.ts:76 (sparar from_address och to_address i inbound_email_messages). lib/ediel/sla/createAckTimers.ts:24-39.
- STATUS: OK för hämtning. Separata klockor för 3 min/postserver/expediering saknas: FEL, A-KVITTENSKLOCKOR.

**M2 S/MIME-uppackning**
- NÄR: För varje brev som är S/MIME-krypterat.
- HUR: CERT-CMS-ALGO (3DES 1.2.840.113549.3.7), CERT-MIME-INNER (T Bilaga A).
- VAR: lib/ediel/transport/smime.ts:231 (`unpackInboundSmimeIfNeeded`). Reservmatchningen på serienummer finns i :114-136.
- STATUS: OK för algoritmen. Reservmatchningen sker utan utfärdare: FEL (LÅG), A-CERT-SERIAL.

**M3 DSN- och MIME-karantän**
- NÄR: När brevet är en leveransrapport eller har en avvikande MIME-struktur.
- HUR: Gridex krav (inget affärssvar på transportrapport).
- VAR: lib/inbound-mail/edielInboundProcessor.ts:212-311.
- STATUS: OK.

**M4 Tenant- och partbindning**
- NÄR: Före all affärsbehandling.
- HUR: SYS-23 (exakt en tillåten bindning, annars karantän); kvittenser binds via vända UNB-parter.
- VAR: lib/inbound-mail/inboundTenantResolver.ts:132-164 och edielInboundProcessor.ts:448-470 (unassigned/ambiguous ger manual_review och en uppgift).
- STATUS: OK för bindningen. Att originalets adress inte används som From är AVVIKELSE, A-SMTP-FROM (se S4).

**M5 Tokenisering och UNA**
- NÄR: Direkt efter uppackning.
- HUR: T §4.1.1 s. 23 (UNA). L-Svk33 (saknad UNA läses enligt standard). T s. 13 och 34 (inga avslutande blanksteg; CR/LF och styrtecken ger negativt CONTRL).
- VAR: lib/ediel/core/edifactTokenizer.ts:31-43 och :72-75; lib/ediel/core/una.ts.
- STATUS: UNA och L-Svk33 OK. Blanksteg, NBSP och CR/LF tas bort tyst: FEL, A-BLANK-CRLF.

**M6 Kuvertkontroll (UNB, UNH, UNT, UNZ)**
- NÄR: Före CONTRL-beslutet.
- HUR: T §2.1.1–2.1.2 (syntaxfel ger UCI/0083=4). T s. 24: UNOC:3 för PRODAT, UTILTS och deras APERAK. ENV-LEX-NUMBER (inga inledande nollor). Unik UNH/0062. Antal i UNT och UNZ.
- VAR: lib/ediel/core/edifactValidation.ts:89 (`validateEdifactEnvelope`), :117-136 (S001), :38-42 (numeriskt), :181 (UNH/0062); lib/ediel/core/unsmGrammar.ts:116-120 och :152.
- STATUS:
  - Antal, referensmatchning och unik UNH/0062 är OK.
  - S001-paret och elementlängder prövas inte: FEL, A-UNB-ELEMENT.
  - Inledande nollor godtas: FEL, A-NUM-NOLLOR.
  - Ett mottaget CONTRL prövas inte mot `CONTRL:2:2:UN:EDIEL2`: FEL, A-CONTRL-UNH.

**M7 Version och guide**
- NÄR: Utifrån mottagningsdatum och UNH/0057.
- HUR: T §1.4 (två veckor med föregående guide). P 27.A r1 (E2SE7A från 2027-04-01).
- VAR: lib/ediel/rulebook/guideRegistry.ts:278-317 och lib/ediel/core/messagePolicy.ts:187-199.
- STATUS:
  - UTILTS 1–14 oktober 2026 prövas mot 25-A-5 och 25-A-3: OK (V33-GRÄNS-16, prov grace.test.ts).
  - PRODAT/APERAK 27.A saknas: FEL, 27A-GLOBAL.

**M8 Dubblettkontroll av UNB/0020**
- NÄR: Vid registrering av originalet.
- HUR: T s. 24 och beslut E11 (återanvänt UNB/0020 ska ge negativt CONTRL 0083=4). SYS-37 (nytt kuvert är eget original).
- VAR: lib/ediel/core/dedupe.ts:60-117, kernelLegacy.ts:139-148 och lib/ediel/orchestrator/autoAckOrchestrator.ts:36-54.
- STATUS:
  - Nytt kuvert som nytt original är OK (SYS-37).
  - Ett återanvänt UNB/0020 ger APERAK 103 (PRODAT) eller hålls (övriga familjer) i stället för CONTRL: FEL, A-UNB-DUBBLETT.

**M9 Lagring**
- NÄR: Vid registrering.
- HUR: SYS-37 (rå mottagnings-id, UNB och originalhash som bevis).
- VAR: ediel_messages med raw_payload, immutable_payload_hash, interchange_reference, mailbox_message_id och receiver_email; lib/ediel/core/dedupe.ts.
- STATUS: OK.

### Sändning (Gridex → motpart)

**S1 Kuvertbygge**
- NÄR: När ett utkast köas.
- HUR: T s. 24 (UNOC:3, 0020 an..14, 0026 BPI). UTILTS saknar subadress. Testflaggan återges.
- VAR: lib/ediel/core/edifactEnvelopeCodec.ts:139-153; lib/ediel/core/messageBuilder/payloadPreflight.ts:659 och :685-690 (längder); lib/ediel/utilts.ts:552-583.
- STATUS:
  - UNOC:3 och längder är OK.
  - Subadress i utgående UTILTS: FEL, A-UTILTS-SUBADRESS.
  - Tomma avslutande element i CONTRL-UNB: FEL (LÅG), A-CONTRL-0026.

**S2 Mottagarcertifikat**
- NÄR: Före kryptering. LDAP-uppslaget hålls mot cache i 1 timme. Beredskapen uppdateras varje natt 02:25 (vercel.json:41-42).
- HUR: CERT-DIR-DN/O/CN (katalogobjektet ska tillhöra styrkt aktör). CERT-CP-SPÄRR (inget spärrat eller okontrollerbart certifikat). CERT-CP-CA-NYCKEL (styrkt kedja). CERT-SKI.
- VAR:
  - lib/ediel/security/expisoftCertificateDirectory.ts:379-545: LDAP-sökning med `mail`, `uid`, `cn=*id*`, `o=id` och `serialNumber=id`.
  - lib/ediel/security/outboundRecipientCertificate.ts:118-130 och :465-477.
  - lib/ediel/security/certificateTrust.ts:26-80: ägarregistrets fingeravtryck, PKIX och `-crl_check_all`.
- STATUS:
  - Förtroendebeslutet är OK. Provet cert.test.ts visar att spärrat certifikat, saknad CRL, fel rot och okänd kritisk extension hålls, medan SKI godtas.
  - Katalogobjektets DN, O och CN prövas inte, och ägar-id härleds ur subject: FEL (LÅG), **nytt A-KATALOG-IDENTITET**.
  - Ingen automatisk CRL-hämtning: FEL, A-CRL-HAMTNING.
  - Policy-OID och nyckellängd prövas inte: FEL, A-CERT-POLICY.

**S3 Kryptering**
- NÄR: För varje sändning.
- HUR: T s. 20 och 40. Ägarbeslut TR-09: kvittenser (CONTRL och APERAK) för PRODAT går utan S/MIME men över TLS.
- VAR: lib/ediel/transport/index.part-1.ts:365 och :397 (3DES); lib/ediel/transport/index.part-2.ts:490-491 och :518-519 (S/MIME tvingas i produktion); lib/ediel/transport/exception/source.ts:26-27.
- STATUS: 3DES är OK. Kvittenser krypteras ändå i produktion, och saknat certifikat stoppar kvittensen: FEL mot ägarbeslut TR-09, A-SMIME-KVITTENS.

**S4 SMTP-sändning**
- NÄR: Utkorgen körs var 5:e minut med 1 minuts förskjutning (vercel.json:17-18).
- HUR: BD-11 och T-15 (From ska vara adressen som originalet kom till). TLS krävs alltid.
- VAR: lib/ediel/transport/index.part-2.ts:494-503 (`assertRouteTransportSecurity` och global `EDIEL_SMTP_FROM`). lib/ediel/ack.ts:300-304 sparar rätt adress, men den används inte.
- STATUS: TLS-kravet är OK. From är global: AVVIKELSE eller FEL, A-SMTP-FROM (även SYS-23).

**S5 Bevakning av certifikat och CRL**
- NÄR: Dagligen. Larm vid utgångsdatum eller CRL-fel.
- HUR: CERT-CRL-FEL (närmast föregående CRL med administratörslarm).
- VAR: lib/ediel/security/certificateStatus.ts:99-183; lib/ediel/transport/exception/previousCrl.ts; administratorAlarms.
- STATUS: Reservvägen är OK. Ett hämtfel upptäcks aldrig automatiskt eftersom ingen hämtning görs (A-CRL-HAMTNING).

**S6 Omsändning efter negativt CONTRL**
- NÄR: Manuellt, efter ett negativt CONTRL med interchange-omfång.
- HUR: KRAV-3086540 (rätta hela meddelandet, nytt unikt UNB/0020, länk till originalet, BGM får behållas).
- VAR: lib/ediel/recovery/prodatRecovery.ts:84-190 (kind `contrl_correction`); supabase/migrations/20260930164804_ediel_prodat_retry_correction_authority.sql:88-92.
- STATUS: Länken och helhetskravet är OK. Systemet genererar och kontrollerar inget nytt UNB/0020: AVVIKELSE, **nytt A-OMSANDNING-UNB**.

---

## Flöde 2: CONTRL

### Gridex sänder CONTRL (svar på mottaget original)

**C1 Utlösare**
- NÄR: Varje mottaget EDIFACT-original vars familj har teknisk kvittens CONTRL enligt kvittensregistret.
- HUR: T §2.1 (CONTRL på varje interchange: positivt om syntaxen är godkänd, annars negativt).
- VAR: lib/ediel/core/runtimeDecision.ts:134-153 (`technicalResponsePlan`).
- STATUS: OK.

**C2 Syntaxbeslut**
- NÄR: Efter M5–M6.
- HUR: Syntaxfel ger UCI/0083=4, annars 1.
- VAR: lib/ediel/core/edifactValidation.ts:89 och lib/ediel/core/syntaxValidator.ts.
- STATUS: Beslutet följer M6, så A-UNB-ELEMENT, A-NUM-NOLLOR och A-BLANK-CRLF ger falskt positivt CONTRL. En UNB-dubblett ger inget CONTRL alls (A-UNB-DUBBLETT).

**C3 Bygg UCI**
- NÄR: Samtidigt med C2.
- HUR:
  - UCI/0020 är originalets UNB/0020, avkortat till de första 14 tecknen.
  - S002 och S003 är originalets parter, oförändrade.
  - 0083 är 1 (godkänt) eller 4 (avvisat).
  - Basprofilen saknar UCM, UCS och 0085 (VW-02-LUCKA, beslut D2/D12/E11).
- VAR: lib/ediel/contrlEngine.ts:44-75 (`contrlSourceEnvelope` och `renderContrl2Ediel2`).
- STATUS: OK.

**C4 Bygg kuvert**
- NÄR: Samtidigt med C3.
- HUR: `UNH+1+CONTRL:2:2:UN:EDIEL2`. UNB-parterna vänds och subadressen bevaras. Originalets testflagga och 0026 återges.
- VAR: lib/ediel/ack.ts:338 (`buildContrlSegments`) och :1021 (`buildContrlDraft`); lib/ediel/core/edifactEnvelopeCodec.ts:139-153.
- STATUS: OK, utom tomma avslutande element när 0026 saknas: FEL (LÅG), A-CONTRL-0026.

**C5 Sändning**
- NÄR: Inom 30 minuter från mottagningen (EIFS 1 kap. 4 §).
- HUR: Steg S3–S4. TR-09 gäller: ingen S/MIME, men TLS.
- VAR: lib/ediel/transport/index.part-2.ts:490-519.
- STATUS: FEL, A-SMIME-KVITTENS (mot TR-09) och A-SMTP-FROM.

**C6 Fristbevakning**
- NÄR:
  - Varning 10 minuter före fristen.
  - Kritisk nivå 5 minuter före fristen.
  - Utgången efter 30 minuter.
- HUR: EIFS 1 kap. 4 §. TD-03 och GT7-06 kräver separata klockor.
- VAR: lib/ediel/sla/createAckTimers.ts:24-39 och lib/ediel/sla/checkAckDeadlines.ts:30. Fristkonstanten finns i lib/ediel/specRegistry.ts:49, men literaler finns också i lib/inbound-mail/inboundOverdueMonitor.ts:41 och i SQL.
- STATUS: En klocka finns. Separata mätpunkter saknas: FEL, A-KVITTENSKLOCKOR.

**C7 Lagring**
- NÄR: Efter sändning.
- HUR: Utkastet sparas som ett utgående ediel_messages med original_message_id. Statusen sparas på originalet (contrl_status).
- VAR: lib/ediel/ack.ts:1021 och vidare.
- STATUS: OK.

### Gridex tar emot CONTRL (svar på eget utskick)

**R1 Mottagning och klassning**
- NÄR: M1–M6. Varje CONTRL går till den kanoniska klassaren.
- HUR: UCI/0083=1 är positivt, 4 är negativt, och annan kod är ogiltig.
- VAR: lib/inbound-mail/edielInboundProcessor.ts:496-535; lib/ediel/ack/inboundAckOutcome.ts:67 och :143-165.
- STATUS:
  - Tolkningen är OK.
  - Profilen `CONTRL:2:2:UN:EDIEL2` prövas inte: FEL, A-CONTRL-UNH.
  - En död gren tolkar kod 7 fel (lib/inbound-mail/inboundStatusUpdater.ts:151-152). Den nås inte.

**R2 Korrelation till eget original**
- NÄR: Direkt efter R1.
- HUR:
  - UCI/0020 ska vara lika med originalets UNB/0020 (de första 14 tecknen).
  - UCI-parterna ska vara originalets parter.
  - Miljö och applikationsreferens ska stämma.
  - Ingen statusbärande koppling får ske vid fel part eller tenant (V28-UPPGIFT-R06).
- VAR: supabase/migrations/20260930170932_ediel_inbound_ack_source_atomic_authority.sql:100-115 (`source_match_v1`); lib/ediel/ack/sourceCorrelation.ts:116-204.
- STATUS:
  - Korrelationen är OK (V28-UPPGIFT-R06; testerna ediel-ack-source-correlation och ediel-ack-06 är gröna).
  - Testflaggan används som bevis på miljön: FEL, A-TESTFLAGGA-KORR. Ett portal-CONTRL utan 0035 i testmiljön blir då ogiltigt.

**R3 Statuseffekt**
- NÄR: Efter R2.
- HUR: Positivt CONTRL ger contrl_status=received. Negativt CONTRL ger fel och larm (H 26B §10.3). En sen kvittens river inte upp ett marknadsbeslut (V29-S19-25, SC-036).
- VAR: lib/inbound-mail/canonicalInboundAckStatusUpdater.ts:552.
- STATUS: OK (SC-036 PASSED).

**R4 Uppföljning av negativt CONTRL**
- NÄR: Manuellt.
- HUR: KRAV-3086540, se S6.
- VAR: lib/ediel/recovery/prodatRecovery.ts.
- STATUS: AVVIKELSE, nytt A-OMSANDNING-UNB.

**R5 Utebliven CONTRL**
- NÄR: Efter fristen.
- HUR: Bevakning av originalets contrl_status.
- VAR: lib/inbound-mail/inboundOverdueMonitor.ts:41-88.
- STATUS: OK. Literalen 30 är dubblerad (se C6).

---

## Sammanfattning

**Antal per utfall (40 rader i ej_A):**

| Utfall | Antal |
|---|---:|
| OK | 21 |
| FEL | 7 |
| UTANFÖR | 7 |
| AVVIKELSE MOT GRIDEX-KRAV | 4 |
| SAKNAS I KODEN | 1 |
| FEL MOT BESLUT | 0 |
| EJ PRÖVAD | 0 |

**Viktigaste nya fel:**

1. **U-UPPLOSNING-DELBARHET** (V15-UK-DELINTERVALL, V15-UK-UPPLÖSNINGSFORMAT; MEDEL)
   - Mottagen UTILTS med period som inte går jämnt upp i upplösningen godtas med positiv APERAK. Exempel: 20 min med 15 min, eller 15 min med 60 min.
   - Upplösning som inte stämmer med formatet godtas också: PT15M:806, 15:802 och 1:804.
   - Orsak: `expectedObservationCountForResolution` ger null och kontrollen hoppas över (lib/ediel/utilts/resolution.ts:21-41 och :135-139).
2. **U-TIMVARDE-AVTAL** (V15-UK-TIMAVTAL; MEDEL)
   - 60:806 efter 2023-11-01 godtas utan bilateral överenskommelse (U 25.A-5 s. 48). Det finns ingen avtalsgren.
3. **A-OMSANDNING-UNB** (KRAV-3086540; MEDEL)
   - Rättelse efter negativt CONTRL länkas korrekt, men UNB/0020 tas ur operatörens nyttolast och prövas inte mot originalet.
4. **U-E66-BYGG-SKALAR** (V15-UK-BYGGTID; MEDEL)
   - Admin-flödet för utgående E66 bygger ett skalärt QTY (standard 0) för hela den begärda perioden (lib/ediel/utilts.ts:466-484).
5. **A-KATALOG-IDENTITET** (CERT-DIR-DN/O/CN, CERT-CP-NAMNFÄLT; LÅG)
   - LDAP-uppslaget prövar inte katalogobjektets tillhörighet och använder jokertecken i CN.
   - Ägar-id härleds ur subject.
   - Påverkan är låg: sändning skyddas av ägarregistrets fingeravtryck. Beredskapsvyn kan ändå visa felaktigt användbart certifikat.
6. **A-BILAGA5-PROV** (V31-WIRE-K01; LÅG)
   - Provsviten med de tryckta Bilaga 5-trådarna saknas.

Dessutom: TS2026-KOL-C är SAKNAS I KODEN. ProcessType-suffix för S01/S05 i UNB/0026 är inte infört, och S05 med suffix kastar ett undantag (hör till F-PRODKATALOG och F-311).

**UTANFÖR (7):**
- WD-15 och VW-17: MSCONS/DELFOR, BRP/eSett.
- EIFS-D-07-12-005 och EIFS-D-12-06-001: nätföretagets skyldighet.
- BI-ÄNDRING: BI byggs av nätet, samma bedömning som E-BI-D06.
- V29-S19-17 och V29-S19-25: ägarbeslutet om manuell energidelning från 2027-01-01. De generella principerna är ändå uppfyllda.

**EJ PRÖVAD:** inga. Två OK har förbehåll:
- E62 i V45-PORTAL-G09 kräver att det finns ett godkänt strukturunderlag (registerinventarium) från portalens tidigare Z04. Annars hålls meddelandet för granskning. Logiken är prövad med enhetstest, men det faktiska portalutfallet kan bara bekräftas i en portalkörning.
- Kontrollen av att CRL saknas fungerar (prov). Den automatiska hämtningen saknas fortfarande (A-CRL-HAMTNING, från GR1).


---

## <a id="b"></a>Flödeskarta B: mottaget och sänt PRODAT (fältvalidering per undertyp)

Koden är WT = origin/main f7d0e58. Alla sökvägar nedan är relativa till WT. Regel-ID är v54-ID. Kluster-ID kommer från KLUSTER.tsv. Nya kluster från den här granskningen börjar med `B-`. Egna prov ligger i `granskning2/B/prov/`:

- `b.probe.ts`: struktur, Z06 fält 210, Z15 fält 223, Z10M och exempelvärden.
- `ex4.probe.ts`: de tryckta exemplen i P 26.A r4 s. 128–142, körda genom koden.
- `rek.probe.ts`: kvittensråd.
- `t327.probe.ts`: tidsvärdet i fält 327.

Roller: Gridex är DDQ (elhandlare) och DGI (energitjänsteföretag) med Ediel-id 21660. Motparten är nätföretaget (N).

## Översikt

| Riktning | Roll | Undertyper |
|---|---|---|
| N → Gridex (mottaget) | DDQ | Z02L/LK, Z04L/LK/C/A/D, Z05L/LK/C, Z06E/F/G, Z10M. Bilaterala Z04/Z05-Z25 och Z08LK hålls för manuell granskning. |
| N → Gridex (mottaget) | DGI | Z14V/VH/N, Z15V/VH/C |
| Gridex → N (sänt) | DDQ | Z01L/LK, Z03L/LK/C, Z08H, Z09B/D/E/F/G |
| Gridex → N (sänt) | DGI | Z13V/VH, Z18V |
| Svar | båda | CONTRL (syntax) och PRODAT-APERAK (BGM 34/27, ERC 100/40/41/42) |

---

## 1. Mottaget PRODAT (N → Gridex)

### 1.1 Mottagning och transport
- **NÄR:** ett mejl kommer till Gridex Ediel-adress. Klockan för kvittensfristen startar här.
- **HUR:**
  - T-21 och RW-01-SVAR: TLS 1.2+ och S/MIME (3DES/RSA) för PRODAT (T 24.A r7 §3.1, A.2).
  - T-13: subadressen PRODAT.
  - T-14: ombud i UNB och juridisk part i NAD.
- **VAR:**
  - `lib/inbound-mail/edielInboundProcessor.ts:139,157`
  - `lib/ediel/transport/smime.ts:231` (avkryptering)
  - `lib/email/sendEdielEmail.ts:61` (TLS)
- **STATUS:**
  - OK: avkryptering och TLS.
  - FEL: reservmatchningen av mottagarcertifikat sker utan utfärdare (A-CERT-SERIAL).

### 1.2 Tenant, mottagare och dubblett
- **NÄR:** direkt efter avkryptering.
- **HUR:**
  - P-35 och TK-05-SVAR: fel mottagare i NAD+DO (208) ska ge negativ APERAK inom 30 min, även om kvittens inte begärts.
  - FP-06 och SF-05: samma UNB/0020 ska ge negativt CONTRL. Nytt UNB med återanvänt BGM/1004 ska ge APERAK 40/103.
- **VAR:**
  - `lib/ediel/tenant/resolveInboundTenant.ts:109-136`
  - `lib/ediel/core/dedupe.ts:90-100`
  - `lib/ediel/inbound/duplicateResponses.ts:58-70`
- **STATUS:**
  - FEL E-FEL-MOTTAGARE-208: ingen negativ APERAK vid fel mottagare.
  - FEL A-UNB-DUBBLETT: 103 ges för UNB-dubblett i stället för CONTRL. Återanvänt BGM med nytt UNB räknas som nytt original (dedupe.ts:95-97).
  - FEL E-DUBBLETT-SG4: dubblettsvaret har fler än 2 SG4 (KRAV-F51F560).

### 1.3 Syntax och struktur (CONTRL-nivå)
- **NÄR:** före all affärslogik. CONTRL ska normalt sändas inom 3 min och senast inom 30 min.
- **HUR:**
  - KRAV-1605773, KRAV-02EC4DA och KRAV-1D112E2: följden UNH, BGM, DTM×2, FTX 0–1, SG4 ×2 (SG6 0–1), SG8 1–999 (FTX 0–1, SG14 0–18, SG16 0–10, SG17 0–4), UNT (P 26.A r4 §2.5 s. 40).
  - P-S-040-SG4/SG6 och P-S-046-05/055-05: maxantal per grupp och segment.
  - T-02: UNOC:3.
- **VAR:**
  - `lib/ediel/core/edifactValidation.ts:89`
  - `lib/ediel/core/unsmGrammar.ts`
  - `lib/ediel/prodat/prodatFreeText.ts:52-63`
- **STATUS:**
  - FEL **B-STRUKTUR-MAX (nytt)**: följande gav positiv CONTRL och positiv APERAK (`b.probe.ts`):
    - två FTX i huvudet
    - två FTX i SG8
    - tre SG4
    - två SG6 under samma NAD
  - FEL V2-UNOC: UNOA/UNOC:2 godtas.
  - FEL A-UNB-ELEMENT: längd och kvalificerare i UNB prövas inte.
  - OK: fel UNT-antal och fel UNZ-referens ger negativt CONTRL. Det tryckta Z09F-exemplet med UNZ ≠ UNB avvisas (`ex4`).

### 1.4 Version och huvud (fält 202, 203, 205, 206, 311, 312, 313)
- **NÄR:** efter syntax, före objekten.
- **HUR:**
  - FK-PF-*-311/312: fel värde ger 42 och rätt kod i APERAK-UNB (Bilaga 4 s. 122; beslut KRAV-7E88640-LUCKA).
  - T-29, MC-09 och VP-07: utelämnad 313 ska inte avvisas.
  - FK-PF-*-205: inte framåt i tiden.
  - GT7-07: 206 = 1.
  - Från 2027-04-01 gäller 27.A/E2SE7A med två veckors överlapp.
- **VAR:**
  - `lib/ediel/rulebook/versionSelector.ts:61`
  - `lib/ediel/rulebook/guideRegistry.ts:128-140`
  - `lib/ediel/prodat/prodatHeaderDateRejection.ts:31-36`
  - `lib/ediel/ack/prodatCommonHeaderRejectionAuthority.ts:17,38-41`
  - `lib/ediel/prodat/prodatDateFields.ts:53-59`
- **STATUS:**
  - FEL V2-313 och E-F313-UTELAMNAD.
  - FEL V2-205.
  - FEL MOT BESLUT V2-311-312: rätt 311 i svarets UNB sätts bara när 311 saknas, och bara för 23-DDQ-PRODAT. Felaktig 311/312 ger manual_review utan APERAK.
  - SAKNAS 27A-GLOBAL.

### 1.5 Undertyp (fält 223) och gas/el
- **NÄR:** per LIN-objekt.
- **HUR:**
  - P-17, V31-TYP-*: 223 avgör undertypen (S17/S18/Z24/Z96, Z22/Z23/Z24, E64/E32/E34, E58, Z70, Z26).
  - V29-S19-K10-SVAR: gas utesluter Z09D/F/G och Z13–Z18.
- **VAR:**
  - `lib/ediel/rulebook/prodatSubtypeRegistry.ts:51-71`
  - `lib/ediel/prodat/prodatGasApplicability.ts:61`
- **STATUS:**
  - OK: S18 och Z24 i Z15 klassas som Z15VH respektive Z15C (`b.probe.ts`).
  - SAKNAS 27A-GLOBAL: S19.

### 1.6 Fältvalidering per undertyp: R, D, O och –
- **NÄR:** per objekt, efter huvudet.
- **HUR:**
  - R-fält som saknas ger ERC 41 med A904 = fält. Fel innehåll ger ERC 42 (P 26.A r4 §3.3 s. 93–96).
  - D-fält prövas först mot sitt villkor.
  - Ett fält som är – i undertypen och skickas med får inte ge negativ APERAK (T 24.A r7 §7.5).
  - Format kontrolleras enligt Bilaga 4.
- **VAR:**
  - `lib/ediel/prodat/prodat26AFieldMatrix.ts`
  - `lib/ediel/rulebook/fieldMatrix.ts:729-733`
  - `lib/ediel/prodat/prodatSubtypeRequirement.ts:18-49`
  - `lib/ediel/prodat/prodatDependentConditionEngine.ts:194-238,302`
  - `lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:303-304`
- **STATUS:** se tabellen. Huvuddragen:
  - R-fält: OK.
  - –-fält: OK.
  - D-fält som avgörs av "explicit faktum" eller registervillkor prövas inte vid mottagning.

| Undertyp | Kontroller som fungerar (prov) | Brister (kluster) |
|---|---|---|
| Z02L/LK | R-fält, 41/42 | 227 utan kontrollsiffra och längd (V2-227, C1-SE2) |
| Z04L/LK | 41/226, 41/213, 42/213, 41/210, 42/210, 209 | 217/220/222/242/254/259 utan kodlista (V2-KODLISTA-MOTT); konstant 214 krävs inte (**B-Z10M-214**); korrelation mot egen Z03 ger intern granskning (V2-KORRELATION); 260 bara närvaro (V2-260) |
| Z04D | 41/319 (TGT 1.4.3) | 217=Z02 och 242=L641 godtas (V16-EX-3338-130-Z04D, V2-KODLISTA-MOTT); 319/262 prövas inte mot egna data (PRODAT-15346F0-SVAR) |
| Z04A, Z04/Z05-Z25 | hålls för manuell granskning | sistahand från 2027-07-01 saknas (G-SISTAHAND, beslut PRODAT-F7C4506) |
| Z04C, Z05C | återtag med samma LI | – |
| Z05L/LK | 41/211, 42/211, 41/226; retroaktiv Z05LK godtas (PR-11-EDIEL) | okänd anläggning ger inte 40/105 eller 42/209 (E-A903-KODER; TGT 3.2.1, V46-PRODAT-G06) |
| Z06E | Z41 vid dödsfall | NAD+UD, 227/228/231/232/316 prövas inte (V2-Z06E-UD); 210 prövas inte (**B-Z06-210**) |
| Z06F | 41/218 (TGT 2.2.2) | 217/254-fel får A904=242 (V2-Z06-A904); 210 (**B-Z06-210**); okänd anläggning (TGT 2.2.1, E-A903-KODER) |
| Z06G | positiv för giltiga koder | 210 (**B-Z06-210**) |
| Z10M | 41/224, 41/225 | samma gamla och nya mätarnummer godtas (E-Z10-224-225, TGT 2.4.1); 214 saknas eller =0 godtas (**B-Z10M-214**, TGT 2.4.2); 216 kl 06 godtas (C2-Z10M) |
| Z14V/VH | 41/226, 41/325 | 217/222/513, 233=209 och 260 prövas bara utgående (V2-Z14-MOTT); 321 i VH (V2-Z14VH-321); korrelation (V2-KORRELATION, TGT 8.2.1) |
| Z14N | A13/A76 | – |
| Z15V/VH/C | 41/226, 41/325; tryckta exempel godtas | korrelation mot eget tillstånd ger intern granskning (V2-KORRELATION, TGT 9.2.1) |

### 1.7 Beslut och felkod (APERAK-plan)
- **NÄR:** när fältvalideringen är klar. Planen ska vara klar så att APERAK hinner sändas inom 30 min (KRAV-63A8F44, P §3.2).
- **HUR:**
  - T-30, PA-204 och TK-06: BGM 34 när originalet bearbetas med objektutfall, BGM 27 när hela originalet avvisas.
  - ERC 100/41/42 per anläggning, med A209/A226.
  - ERC 40 med A903 102–110 enligt fel.
  - TK-05: 40/102 vid oläsbart huvud.
- **VAR:**
  - `lib/ediel/core/runtimeDecision.ts:453`
  - `lib/ediel/prodat/prodatFieldDiagnostic.ts:24,120`
  - `lib/ediel/prodat/prodatAperakText.ts`
  - `lib/ediel/flows/prodatMixedObjects.ts`
- **STATUS:**
  - OK: 41/42 per objekt och godkända syskon.
  - FEL E-A903-KODER: bara 40/109 och 103.
  - FEL E-A905-KUNDID: texten för 42/227.

### 1.8 Kvittens (CONTRL och APERAK)
- **NÄR:**
  - CONTRL normalt inom 3 min och senast inom 30 min.
  - APERAK inom 30 min.
- **HUR:**
  - KRAV-7E88640: 0026 kopieras från originalet.
  - PA-255: A255 = originalets BGM/1004.
  - PA-901: A901 = DTM+178 i fast UTC+1.
  - T-21 och ägarbeslut TR-09: kvittenser utan S/MIME, med TLS.
  - KRAV-EE44403: två klockor.
- **VAR:**
  - `lib/ediel/aperakEngine.ts:197,318-348,388,422`
  - `lib/ediel/contrlEngine.ts:59`
  - `lib/ediel/core/edifactEnvelopeCodec.ts:135-157`
  - `lib/ediel/orchestrator/autoAckOrchestrator.ts:22`
  - `lib/ediel/sla/createAckTimers.ts:24-39`
  - `lib/ediel/transport/index.part-2.ts:473-491`
- **STATUS:**
  - OK: 0026, ACW, DTM+178 och parter.
  - FEL A-SMIME-KVITTENS (strider mot TR-09).
  - FEL A-KVITTENSKLOCKOR: bara en klocka, 30 min.
  - FEL A-CONTRL-0026.
  - FEL E-DTM137-SOMMARTID (TROLIG).

### 1.9 Vad som sparas och vad som händer efter beslut
- **NÄR:** efter kvittensen.
- **HUR:**
  - P-02: Z02 binds till egen Z01.
  - PRODAT-28EABE0: Z04 binds till egen Z03 på LI och objekt.
  - KRAV-46452A8: Z06E dödsfall knyts till kunden.
  - VS-4109: leveransen uppdateras först efter Z04 (accepted) och nått startdatum (completed).
- **VAR:**
  - `lib/ediel/prodat/prodatPriorPermissionFlow.ts:63-101`
  - `lib/ediel/ack/sourceCorrelation.ts:109-215`
  - `supabase/migrations/20260822012000_supplier_switch_effective_date_guard.sql:83`
  - `lib/ediel/flows/inboundCustomerLifeEvent.ts`
  - `lib/ediel/flows/supplyEndFollowup.ts`
- **STATUS:**
  - OK: originalet sparas, utfall lagras per objekt och leveransstatus följer Z04/Z05.
  - FEL V2-KORRELATION: konstaterat fel mot eget original ger intern granskning i stället för 42.

---

## 2. Sänt PRODAT (Gridex → N)

### 2.1 Utlösare och förkontroll
- **NÄR och HUR per meddelande:**

| Meddelande | Utlösare och förkontroll | Regel-ID |
|---|---|---|
| Z01 | Kontrollärende med fullmakt | P-01, PR-01 |
| Z03L | Signerat avtal med exakta accepter. Sänds tidigast 14 månader och senast 14 dagar före start. | EIFS-D-10-01-013, P-03 |
| Z03LK | Senast inflyttningsdagen | P-04 |
| Z03C | Ånger, senast 4 dagar före start eller senast inflyttningsdagen | KRAV-8E8ADC9 |
| Z08H | Godkänd hävningsgrund. Senast hävningsdagen. | PR-09, P-15 |
| Z09B | Senast en månad före BRP-bytet | P-12, ST-11 |
| Z09D | Senast avtalets start- eller slutdag | PR-06 |
| Z09E | Dödsfall, så snart det är känt | PRODAT-73E8AB2 |
| Z09F/G | Senast avtalsstart- eller slutdagen | PR-07 |
| Z13V/VH | Start högst 3 år bakåt; VH historisk | ES-03 |
| Z18V | Eget löpande tillstånd | PRODAT-9AA1D55 |

- **VAR:**
  - `lib/customer-operations/switchReadiness.ts:101,243-306`
  - `lib/ediel/rulebook/deadlinePolicy.ts:77-142,351-361`
  - `lib/ediel/flows/prodatSupplyRescission.ts:11-14`
  - `lib/ediel/flows/prodatBrpChange.ts:12-30`
  - `supabase/migrations/20260930200545_ediel_brp_change_source_origination.sql:226-228`
  - `lib/ediel/flows/prodatProductionContract.ts:10-18`
  - `lib/ediel/flows/prodatMeteringMethodChange.ts:12`
  - `lib/ediel/permissions/z13RequestAccess.ts`
  - `lib/ediel/permissions/z18RequestTermination.ts`
- **STATUS:**
  - OK: Z01, Z03L/LK/C och Z13-perioder.
  - FEL C2-Z09B: månadsspärren saknar H §4.2.2:s undantag (KRAV-E841611 och KRAV-0404DD0 spärras).
  - FEL C2-SANDFRIST: Z08H- och Z09F/G-frister är bara katalogdata.
  - SAKNAS EIFS-D-10-02-012: ingen spärr mot Z09D vid tvist.
  - SAKNAS FS-10 [OK, avfärdat]: Z13 spärras inte när avtal med nätföretaget saknas.
  - FEL V2-Z13-21D: 21-dagarsregeln för Z13 saknas.
  - SAKNAS VS-1202: samtycke till dynamiskt pris före avtal.

### 2.2 Bygg (fält per undertyp)
- **NÄR:** när källan är godkänd.
- **HUR:**
  - P-21: UNH PRODAT:D:97A:UN:E2SE6A, BGM 9/5 och AB i 313.
  - DTM i normaltid och DTM+ZZZ:1:805 (GT7-07).
  - R-fält enligt matrisen. D-fält kräver avgjort villkor; annars stoppas sändningen med UNDETERMINED.
  - VP-03: RFF+ANJ (261) i Z01, Z03 och Z13.
  - PRODAT-2BD35BC: Z09D har exakt ett av DTM+92 och DTM+93.
  - PRODAT-64A2FD4: Z09F har 217=Z04 och Z09G har 217=Z03.
  - FE-02: 327 i DTM+164 för Z18.
- **VAR:**
  - `lib/ediel/prodat/buildProdat.ts:194`
  - `lib/ediel/prodat/builders/profileRenderer.ts:139-140,245-257,319`
  - `lib/ediel/prodat/render/dateSegments.ts:73-88`
  - `lib/ediel/prodat/prodatDateFields.ts:117-124`
  - `lib/ediel/intent/renderers/*.ts`
  - `lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:153`
- **STATUS:**
  - OK: de tryckta exemplen för Z03L, Z08H, Z09B/D/F/G, Z13 och Z18 godtas av den utgående policyn (`ex4`).
  - FEL **B-F327-KLOCKA [FEL MOT BESLUT E19] (nytt)**: 327 skrivs som samma ögonblick i normaltid. Exempel: 2026-06-18 00:00 sommartid blir 202606172300, men provet kräver 202606180000. 2027-04-01 00:00 blir 202703312300, alltså fel dag. Gäller V31-TIDPROV-02/04/05/08/09.
  - TROLIG V2-SEND-KODLISTA: 217/222/506 tas som fri text.
  - FEL V2-Z18-E37.
  - SAKNAS 27A-GLOBAL: E2SE7A.

### 2.3 Sändning
- **NÄR:** direkt efter bygget.
- **HUR:**
  - T-21-SVAR: S/MIME (3DES/RSA) till alla giltiga mottagarcertifikat, över TLS 1.2+. Saknas mottagarcertifikat vid ett tillfälligt fel ska meddelandet gå i klartext över TLS med larm.
  - VW-12 och T-24: CRL kontrolleras. Kan ny CRL inte hämtas används föregående CRL med larm (T A.3.2.1).
  - T-13: subadress PRODAT.
  - BD-11: svar sänds från den adress originalet kom till.
- **VAR:**
  - `lib/ediel/transport/smime.ts:298,306`
  - `lib/ediel/transport/cmsRecipientSet.ts`
  - `lib/ediel/security/certificateTrust.ts:35-70`
  - `lib/ediel/transport/index.part-2.ts:490`
  - `lib/ediel/mailReadiness.ts:107-119`
  - `lib/ediel/utilts.ts:550-583`
- **STATUS:**
  - OK: kryptering och TLS.
  - FEL **B-TLS-KLARTEXT (nytt)**: sändningen stoppas tills ett klartextundantag har godkänts. Det finns ingen automatisk klartext med larm.
  - FEL A-CRL-HAMTNING: ingen hämtning från CDP, och föregående CRL används bara via ett godkänt undantag.
  - FEL A-SMTP-FROM (TROLIG).
  - FEL A-UTILTS-SUBADRESS (CT-06).

### 2.4 Bevakning av kvittens och affärssvar
- **NÄR:**
  - CONTRL och APERAK: 30 min efter sändning.
  - Påtal: inom 3 vardagar vid utebliven kvittens (EI 1 kap. 4 §).
  - Z04 efter Z03: ägarbeslut ger 24 h från 2026-12-31.
  - Z14: 24 h som intern påminnelse (ägarbeslut).
  - Z02: 30 min.
- **HUR:**
  - RS-03-SVAR: sändaren följer upp positiv APERAK.
  - P-34-SVAR: en Z04 som kommer före APERAK räknas som kvittens.
  - KRAV-E9DCF1A: påtal.
  - TD-05: annan kontaktväg.
- **VAR:**
  - `lib/inbound-mail/inboundOverdueMonitor.ts:42-43,56-89`
  - `lib/inbound-mail/canonicalInboundAckStatusUpdater.ts:45-55`
  - `lib/ediel/ack/inboundAckOutcome.ts:67-128`
  - `lib/ediel/sla/ackTimerCompletion.ts:14-30,93`
- **STATUS:**
  - OK: Z04 före APERAK och sen APERAK efter Z04 (test `ediel-sc-036-late-ack-after-z04`).
  - OK: mottagen APERAK klassas positiv eller negativ. BGM 27 med 100 klassas invalid.
  - OK: 24 h-bevakningen av Z04, men utan datumstyrning (C1-Z04-BEVAKNING).
  - FEL G-BEVAKNING-PATAL: påtal inom 3 vardagar saknas (KRAV-E9DCF1A, R-PRODAT-217-001/002, V27-TID-01, TD-05).

### 2.5 Kvittensråd i testmotorn
- **HUR:** REK-010–015, REK-051–054.
- **VAR:** `lib/ediel/testing/ackDecisionEngine.ts:86,566,693`
- **STATUS:**
  - OK: CONTRL på APERAK.
  - AVVIKELSE MOT GRIDEX-KRAV: textmarkören "1.5.1" i extern referens styr om rådet från CONTRL till APERAK/manual_review (R-PRODAT-X-004).
  - AVVIKELSE MOT GRIDEX-KRAV: syntaxfel efter redan sänd positiv CONTRL ger wait_for_counterparty i stället för manual_review (REK-051).

### 2.6 Godkännandeprov (TGT/AGT)
- **HUR:** registrets steg jämfördes maskinellt med 51 rader, och de lokala utfallen provades.
- **VAR:**
  - `lib/ediel/testing/tgtRegistry.part-3.ts:178,1006,1057,1107`
  - `lib/ediel/testing/agtRegistry.ts`
- **STATUS:**
  - FEL G-PROVREGISTER: 1.2.5 och 2.1.1–2.1.3 har fel riktning, AGT E5/E6 väntar fel utfall och 1.1.1 saknas.
  - FEL i lokala utfall:
    - 2.4.1 och 2.4.2: Z10M
    - 2.2.1, 3.2.1 och AGT L2/L3: okänd anläggning
    - 8.2.1 och 9.2.1: korrelation

---

## 3. Sammanfattning

**Antal per utfall (624 rader):**

| Utfall | Antal |
|---|---|
| OK | 350 |
| UTANFÖR | 123 |
| FEL | 101 |
| SAKNAS I KODEN | 25 |
| AVVIKELSE MOT GRIDEX-KRAV | 15 |
| EJ PRÖVAD | 8 |
| FEL MOT BESLUT | 2 |

UTANFÖR omfattar:
- nätets frister och processrutor (M/V)
- EIFS 11:10 och 11:12
- datumprov v17
- gas
- eSett/BRP

**Viktigaste nya fel:**

1. **B-Z10M-214.** Saknad eller nollställd konstant (214) godtas i mottagen Z10M och Z04. Villkoret utvärderas bara vid bygge (decisionPhase pre_wire_readings_aggregate i `prodatDependentConditionEngine.ts:204,321`). TGT 2.4.2 ger därför positiv APERAK i stället för negativ.
2. **B-Z06-210.** Villkoret för fält 210 i Z06E/F/G ("ändringen gäller före leveransstart") prövas aldrig vid mottagning. Saknat eller ogiltigt 210 (även 202613990000) ger positiv APERAK, fast Gridex känner sin egen leveransstart.
3. **B-STRUKTUR-MAX.** P:s maxantal för FTX (huvud och SG8), SG4 och SG6 kontrolleras inte vid mottagning.
4. **B-F327-KLOCKA [FEL MOT BESLUT E19].** Z18 fält 327 skrivs som normaltidsögonblick (…2300, ibland föregående dag) i stället för datum med klockdelen 0000.
5. **B-TLS-KLARTEXT.** Saknat mottagarcertifikat stoppar PRODAT tills ett undantag godkänts. Ingen automatisk klartext över TLS med larm.
6. **Testmotorn.** Kvittensrådet styrs av textmarkören "1.5.1" (`ackDecisionEngine.ts:86`).
7. **Kundsidan som elhandlare saknas helt:**
   - energimix och ursprung
   - gräns för preliminär fakturering (8 mån och 15 %)
   - underrättelse om villkors- och prisändring
   - ångerfunktion i kundgränssnittet
   - samtycke till dynamiskt pris
   - betalning vid tidig start
   - information 90–60 dagar före avtalsslut
   - incidenthantering i GDPR-modulen
   - frist när BRP upphör

**Bekräftade kända kluster som nu också gäller B-rader:** E-A903-KODER, V2-KORRELATION, V2-311-312, V2-313, C2-Z09B, G-PROVREGISTER, A-CRL-HAMTNING, A-SMIME-KVITTENS, G-BEVAKNING-PATAL, E-Z10-224-225, V2-Z06-A904, V2-KODLISTA-MOTT, E-AI-HUVUD-SEMIKOLON, A-UNB-DUBBLETT, E-FEL-MOTTAGARE-208, G-SISTAHAND och 27A-GLOBAL.

**Prövat och OK, trots att det såg ut som fel vid kodläsning:** P-34-SVAR och KRAV-E4B9DEC. En Z04 före APERAK räknas som kvittens och den sena APERAK:en rullar inte tillbaka (test SC-036).

**Fortfarande EJ PRÖVAD (8), med skäl:**

| Rad | Skäl |
|---|---|
| ST-05 | Övertag av portfölj kräver avtal med Svk om överföring av Ediel-id. |
| GS7-07 | Förvaringslandet avgörs av driftregionen, som inte finns i repot. |
| KRAV-ACBA385 | Provet saknar hela prisserien för fakturaperioden. |
| ES-32-LUCKA, KRAV-81F1EE2-LUCKA, REV3-FLOW-09-LUCKA | Kräver portalens faktiska godkännande och motpartens felgren i TGT/AGT. |
| T-39-SVAR | 90-dagarsfristen räknas från publiceringsdatumet på Edielportalen. |
| V16-O10 | Kräver kvalificerat driftunderlag för 16 driftfall. |


---

## <a id="c1a"></a>Flödeskarta C1a – leverantörsbyte och flytt (Z01/Z02, Z03L/LK–Z04L/LK, Z05L/LK)

Kod: WT = origin/main f7d0e58. Alla sökvägar nedan är relativa WT. Gridex är DDQ (elhandlare, Ediel-id 21660) och mottagare av nätets svar. Nätets egna skyldigheter är UTANFÖR.
Prov: `granskning2/C1a/prov/__tests__/c1a.test.ts` (utskrift i `granskning2/C1a/prov/out.txt`) och `granskning2/C1a/prov/__tests__/c1a-assert.test.ts` (6 gröna påståenden). Befintliga tester som citeras (28 filer, 887 test) är gröna på WT.

Gemensamma steg för alla mottagna PRODAT (gäller Z02, Z04, Z05):

| Steg | NÄR | HUR (regel, källa) | VAR | STATUS |
|---|---|---|---|---|
| Mottagning | Pollning/utkorg var 5:e min | Rå e-post och bytes sparas med hash (T-10, GRIDEX) | `lib/inbound-mail/edielInboundProcessor.ts:125-131,253-279` | OK |
| Syntax och CONTRL | Inom 30 min från tillhanda (EIFS 1 kap. 4 §; KRAV-46C237C) | Syntaxfel → negativt CONTRL; annars positivt (V18-Z04LK-26) | `lib/ediel/core/runtimeDecision.ts:382`; `lib/ediel/contrlEngine.ts:44-77`; klocka `lib/ediel/sla/createAckTimers.ts:25-39` | OK; 3-minutersmätning saknas (A-KVITTENSKLOCKOR) |
| Fältkontroll och APERAK | Samma 30 min | Statusmatris P 26.A r4 §2.2; saknat R → 41, ogiltigt → 42; extra -/falskt D ignoreras (V18-Z04L-K02-SVAR); bruten LIN-sekvens → BGM 27 (V23-Z03-K07); positiv 34/100/OK (TGT-6.1.1-c) | `lib/ediel/prodat/prodat26AFieldMatrix.ts:39-115`; `lib/ediel/rulebook/fieldMatrix.ts:646-658`; `lib/ediel/prodat/prodatAckMessageFunction.ts:22-30,79`; `lib/ediel/aperakEngine.ts:363-409` | OK; men dubbel RFF+LI i samma LIN ger positiv APERAK (FEL, nytt C1A-DUBBEL-LI, F-010); 260 prövas inte som 3 tecken (V2-260); DTM+137 i framtiden godtas (V2-205); saknad 313 avvisar (V2-313) |
| Sändning av kvittens | Direkt efter beslut | Ägarbeslut TR-09: CONTRL/APERAK för PRODAT utan S/MIME, med TLS | `lib/ediel/transport/index.part-2.ts:490,518` (tvingar S/MIME i produktion); TLS `lib/email/sendEdielEmail.ts:61,129` | FEL MOT BESLUT (A-SMIME-KVITTENS); TLS OK |

---

## Flöde 1: Z01/Z02 – kundinformation före byte eller inflytt

Gridex (DDQ) → nätet: PRODAT Z01L (223=Z22) eller Z01LK (Z23). Nätet → Gridex: CONTRL, ev. APERAK, och Z02L/LK (eller negativ APERAK). Gridex → nätet: CONTRL och APERAK på Z02.

| # | Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|---|
| 1.1 | Beslut att fråga | När kund saknar verifierade punktuppgifter, före Z03 (V28-FRIST-01/-03, TF-01) | Z01 kräver aktuellt avtal eller fullmakt (BD-02) | `lib/customer-operations/facilityResponseOrchestrator.ts:25-90`; `lib/ediel/intent/renderers/facilityLookupZ01.ts:80-100` | OK |
| 1.2 | Bygg Z01 | Direkt | 209 (18 siffror, agency 9), 210, 223, 226 LI, 260, 261 ANJ, NAD+UD (227/228), 313 O (AB); E2SE6A | `lib/ediel/intent/renderers/facilityLookupZ01.ts:90-160`; `lib/ediel/prodat/buildProdat.ts:177,194` | OK utom 227: SE2 tas oförändrat ur `customers.personal_number` (kan vara 10 siffror/bindestreck), ingen 12-teckens- eller Luhn-kontroll i PRODAT (`lib/ediel/prodat/customerIdentity.ts:34-44`, `prodatPartyFields.ts:112`) → FEL, nytt C1A-SE2-SAND. Skyddad identitet (89/födelsedatum) saknas (EIFS-D-10-01-014, nytt C1A-SKYDDAD-ID) |
| 1.3 | Sändning och bevakning | Vid SMTP-accept | Z02 ska komma inom 30 min från Z01 (TF-02; handbok 26A §10.2.1) | `lib/ediel/businessExpectations.ts:20-46`; `supabase/migrations/20260904090000_z01_parallel_sla_watchdog.sql:37-66`; katalog `lib/ediel/rulebook/deadlinePolicy.ts:77-78` | OK (30-minutersliteraler dubblerade, se C1-rapporten) |
| 1.4 | Mottagning Z02 | Inom 30 min | Gemensamma steg ovan. R: 209, 217, 223, 226, 260, UD, IT; - i övrigt (P26-E2SE6A-Z02L-*-SG8-*) | Matris ovan | OK (prov Z02L-base/-extras/-noLI/-no260/-no217). 227 SE2 prövas inte (C1-SE2, prov Z02L-SE2-badcheck) |
| 1.5 | Korrelation | Efter positiv syntax | Exakt ett eget Z01, exakt RFF+LI, L/LK-variant, kund/anläggning, omkastade parter; TN/ACW bara stöd (SF-25, V28-UPPGIFT-K03, -13, -37) | `supabase/migrations/20261007085618_received_z02_blocking_correlation_issue.sql:90-245`; `lib/onboarding/inboundEdielLinking.ts:182-310` | OK. Avvikelse → manuell granskning, ingen negativ 42/226 (V2-KORRELATION) |
| 1.6 | Tillämpning | Efter korrelation | Punkt, nätområde → elområde, kunduppgifter skrivs atomärt; därefter nästa steg (Z03) | `supabase/migrations/20260903213000_z02_snapshot_market_context_guard.sql:211-253`; `lib/customer-operations/facilityResponseOrchestrator.ts:25-90` | OK |
| 1.7 | Sparas | – | Z02-original, korrelationsdetaljer (source_li, inbound_li), kvalitetsärende vid avvikelse | samma migration :245-330 | OK |

---

## Flöde 2: Z03L/LK → Z04L/LK – anmälan och bekräftelse av byte/inflytt

Gridex (tillträdande) → nätet: Z03L (Z22) eller Z03LK (Z23). Nätet → Gridex: CONTRL, APERAK, sedan Z04L/LK. Gridex → nätet: CONTRL och APERAK på Z04. Återtag: Gridex → nätet Z03C (Z24); nätet → Gridex Z04C.

| # | Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|---|
| 2.1 | Förutsättning | Efter signerat avtal | Signerat avtal, giltig fullmakt, ingen ånger (EIFS-D-10-01-001, BD-02, V28-UPPGIFT-32/-33); ingen pågående tvist om avtalets giltighet (EIFS-D-10-01-012, TF-03-SVAR) | `lib/ediel/flows/prodatSwitch.ts:126-140`; `supabase/schema.sql:73210-73231`; `lib/operations/switchLifecycleBlocks.ts:22-33` | OK för avtal/fullmakt; tvistspärr SAKNAS (nytt C1A-TVIST) |
| 2.2 | Sändfönster | L: tidigast 14 mån, senast 14 kalenderdagar före start; LK: senast inflyttsdagen (TF-03, TF-04, V23-Z03-05/-06, GT7-03; giltigt även 2026-12-31–2027-01-01, FT-03) | Fönster per variant | `lib/ediel/rulebook/deadlinePolicy.ts:80-91`; `lib/operations/supplierSwitchScheduler.ts:135-150`; `lib/operations/switchStartDate.ts:125-150` | OK |
| 2.3 | Bygg Z03 | När fönstret är öppet | 207/208 från rutt och aktörsregister, 209, 210, 217 (signerad metod), 223, 226 LI, 260 (registrerat område), 261 ANJ, 262 BRP (signerad källa), UD, 313 AB (EIFS-D-10-01-002…011, V23-Z03-K02…K10) | `lib/ediel/prodat/compatAdapter.ts:496-560`; `lib/ediel/intent/switchRenderGateway.ts:13-73`; BRP `supabase/schema.sql:43771-43795` | OK utom 227 SE2 (FEL, C1A-SE2-SAND) |
| 2.4 | Sändning | Direkt | Originalet fryses (hash) och köläggs atomärt | `lib/ediel/intent/switchRenderGateway.ts:47-72` | OK |
| 2.5 | Kvittens från nätet | Inom 30 min | Positiv APERAK kvitterar bara dokumentet; start kräver Z04 (V23-Z03-12, R-Z03L-X-001) | `supabase/migrations/20260930201111_ediel_normal_switch_source_atomic_confirmation.sql:61-141` | OK. Påtal inom tre vardagar vid utebliven kvittens SAKNAS (G-BEVAKNING-PATAL) |
| 2.6 | Bevakning av Z04 | Nätet: senast tredje dagen (EIFS 11 kap. 6 §, Z04L-Z04LK-CONFIRM-3D); från 2026-12-31 Z04L inom 24 h efter nätets mottagning av Z03L (ägarbeslut; Z04L-SWEDISH-24H-2027-01-01, EU 2026/855) | Gridex intern bevakning per variant och datum, helg enligt 1930:173 vid tredagarsregeln | `lib/inbound-mail/inboundOverdueMonitor.ts:42,82-89` (inline 24 h från `acknowledged_at`, alla Z03 inkl. LK/C); katalog `deadlinePolicy.ts:101-103` (3 dagar, ingen datumgren) | FEL (C1-Z04-BEVAKNING); 24 h-grenen från 2026-12-31 SAKNAS i katalogen (G-Z04L-24H); helgdagskalender SAKNAS (`lib/ediel/calendar/marketCalendar.ts:13-40`, C1-HELGDAG) |
| 2.7 | Mottagning Z04 | När den kommer | Gemensamma steg. R: 210, 213, 217, 222, 223, 224, 226, 242, 254, 260, 262, 306, 508, IT (V18-Z04L-K03/-K04/-K10, R-Z04LK-223-001) | Matris ovan | OK (prov Z04L-*). Dubbel RFF+LI → positiv APERAK (FEL, C1A-DUBBEL-LI); 217/242/254 utan kodlista (C2-217-254-KOD) |
| 2.8 | Korrelation mot eget Z03 | Efter positiv bedömning | Exakt eget skickat Z03: LI, kund-id, start, 223 (L/LK), punkt, agency 9/89, omkastade parter, miljö, nätets id = punktens nätägare, 260 = registrerat område, signerat avtal, ingen överlappande period (V18-K-Z04LK-260-SVAR, V18-Z04L-K08, V22-C-15…21, V23-Z03-15…23) | `supabase/migrations/20260930201111_…sql:61-141` (gäller i `20261020230048_…sql:458-541`) | OK. Avvikelse ger hållen post utan effekt (ingen 42/226, V2-KORRELATION) |
| 2.9 | Effekt och kundbesked | Samma transaktion | switch → accepted, period → confirmed_by_grid_owner, kvitto i supply_source_transitions; kunden får switch.confirmed (FT-01, EU III.1 steg 1.16) | samma; `lib/ediel/flows/inboundBusinessStateMachineLegacy.ts:210-228,386`; `lib/customer-notifications/notificationOrchestrator.ts:59` | OK |
| 2.10 | Aktivering | När starttiden passerat | Period aktiveras bara efter bekräftad start (V18-K-Z04LK-START, V23-Z03-27/-29) | `lib/ediel/flows/supplyMarketTransition.ts:108-116`; cron `app/api/internal/customer-operations/cron/route.ts:145` | OK |
| 2.11 | Återtag Z03C | Omedelbart efter ånger; L senast 4 dagar före start, LK senast inflyttsdagen (TF-05, V22-C-09, V26-LEVERANS-15) | Kundens annullering prövas (avtal, före start, ångerfrist 14 dagar från information; EU-III2-2.2, VT-23); Z03C kopierar originalets frysta LI/ANJ/217/210/kund (V22-C-04…08) | `lib/customer-cases/engine.ts:255-325`; `lib/ediel/flows/prodatSwitchCancellation.ts:14-42`; `lib/ediel/production/switchCancellationSource.ts:17-91` | OK. Kundbesked med skäl vid misslyckad prövning SAKNAS (EU-III2-2.3/2.10, nytt C1A-KUNDBESKED-ANNULLERING). Obs: `engine.ts:266` använder 4 dagar även för LK |
| 2.12 | Mottagning Z04C | Nätet: snarast (UTANFÖR) | Stoppar väntande start; sen Z04 återaktiverar inte (V22-C-13/-14/-29/-31) | `lib/ediel/flows/supplyMarketTransition.ts:100-106` | OK |

---

## Flöde 3: Z05L/LK – avslut för Gridex som frånträdande leverantör

Nätet → Gridex: Z05L (Z22, vid byte) eller Z05LK (Z23, utflytt/dödsfall), ev. Z05C (Z24). Gridex → nätet: CONTRL och APERAK.

| # | Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|---|
| 3.1 | Nätets frist | Z05L inom tre dagar efter annans Z03L; från 2027-01-01 samtidigt med Z04L inom 24 h; Z05LK så snart känt; Z05C snarast, före ursprungligt slut (TF-11, TF-12) | Nätets skyldighet | katalog `lib/ediel/rulebook/deadlinePolicy.ts:105-112` | UTANFÖR (Gridex kan inte veta när nätet fick Z03L; ingen egen bevakning behövs) |
| 3.2 | Mottagning Z05 | När den kommer | Gemensamma steg. R: 211 (DTM+93), 223, 226, 260, 262, UD, IT; 210 och övriga - ignoreras; 310 vid dödsfall (V19-Z05L-K03/-K07/-K09/-K10, V27-E-13/-15) | Matris ovan | OK (prov Z05L-base, Z05LK-base, Z05L-no211, Z05L-210extra). DTM+137 i framtiden godtas (FEL, V2-205, V19-Z05L-K02); 260 som 3 tecken prövas inte (FEL, V2-260, V19-Z05L-K04, V19-K-Z05LK-260) |
| 3.3 | Kvittens | Inom 30 min | Positiv APERAK 34/100/OK (TGT-6.1.1-c, -6.1.2-c, V27-TGTK-3.1.2) | `lib/ediel/aperakEngine.ts:363-377` | OK; S/MIME-tvånget enligt gemensamma steg (A-SMIME-KVITTENS) |
| 3.4 | Korrelation och effekt | Efter positiv bedömning | Z05 tillämpas per eget objekt mot egen leveransperiod (punkt, kund-id, område, slut); dubblerade nycklar i ett objekt håller; Z05LK är eget meddelande, inte kvittens på Z09E (E34-K-Z05LK-AS-FOLLOW) | `lib/ediel/flows/supplyMarketTransition.ts:52-90`; `supabase/schema.sql:38444-38460, 43727-43765` | OK. BRP (262) jämförs inte med egen marknadsrelation (SAKNAS, V19-Z05L-K05, nytt C1A-Z05-BRP) |
| 3.5 | Periodslut | När market_end_at passerat | Period ending → ended (V19-K-Z05LK-211) | `lib/ediel/flows/supplyMarketTransition.ts:108-116`; `supabase/schema.sql:36915-36955` | OK |
| 3.6 | Återtag Z05C | Snarast | Återtar eget Z05 med samma LI och slut, prövar aktuell avsändare, återställer exakt tidigare tillstånd; ny Z05L/LK är ny händelse (RT-11, E9; V20-Z05C-K08/-K09) | `supabase/schema.sql:43436` (supply_end_retracted_v1), `:39878` | OK |
| 3.7 | Slutfaktura | Senast sex veckor efter leveransslut (ellagen/elmarknadslagen; FT-11, TM-18) | Uppföljningsuppgift final_invoice_pending | `lib/admin/supplyEndTaskReview.ts:12-23`; `lib/ediel/flows/supplyEndFollowup.ts:40-118` | SAKNAS: ingen sexveckorsfrist eller bevakning (nytt C1A-SLUTFAKTURA) |
| 3.8 | Sparas | – | Z05-original med hash, övergång (previous/resulting states), kvittenser | `supabase/schema.sql:38444-38460` | OK |

---

## Sammanfattning

**Antal per utfall (875 rader i `ut2_C1a.tsv`):** OK 586, UTANFÖR 224, SAKNAS I KODEN 33, FEL 13, AVVIKELSE MOT GRIDEX-KRAV 7, EJ PRÖVAD 12, FEL MOT BESLUT 0.
- Per säkerhet: KÄLLA 237 OK / 146 UTANFÖR / 17 SAKNAS / 9 FEL / 2 EJ PRÖVAD; HÄRLEDD 106 / 66 / 16 / 4 / 6; GRIDEX 239 OK / 11 UTANFÖR / 7 AVVIKELSE / 3 EJ PRÖVAD; PROV 3 OK / 1 UTANFÖR / 1 EJ PRÖVAD; BESLUT 1 OK (RT-11).

**Viktigaste nya fel:**
1. **C1A-SE2-SAND (FEL, KÄLLA):** egen Z01 och Z03 skickar SE2 med `customers.personal_number` utan normalisering till 12 tecken och utan kontrollsiffra (`lib/ediel/prodat/customerIdentity.ts:34-44`; databasen tar bara bort icke-siffror, `supabase/schema.sql:23812-23817`). Rader: P26-E2SE6A-Z01L(K)-227-SG8-1/N, EIFS-D-10-01-007, V23-Z03-K05, V46-EU-F02.
2. **C1A-DUBBEL-LI (FEL, HÄRLEDD F-010):** två RFF+LI i samma LIN i mottagen Z04 ger positiv APERAK. Två 223 eller två DTM+92 ger däremot korrekt 42. Rad: V18-Z04L-K02-LUCKA.
3. **C1A-TVIST (SAKNAS):** ingen spärr mot Z03 vid pågående tvist om avtalets giltighet (EIFS-D-10-01-012, TF-03-SVAR).
4. **C1A-SLUTFAKTURA (SAKNAS):** sexveckorsfristen för slutfaktura bevakas inte (FT-11, FT-11-SVAR, TM-18, KRAV-5292764, V46-SE-F-CHANGE).
5. **Övrigt SAKNAS:** kundbesked vid misslyckad annullering (EU-III2-2.3/2.10), skyddad identitet i Z03 (EIFS-D-10-01-014), BRP-kontroll i mottagen Z05 (V19-Z05L-K05), information 90–60 dagar före avtalsslut (TM-20, VT-24, VT-24-LUCKA), digital ångerfunktion (FT-12), avsändarbesked vid felskick (SF-13, SYS-14-SVAR) och återkallelse (SF-14).
6. **Bekräftade kända kluster i C1a-raderna:** V2-260 (V19-Z05L-K04, V19-K-Z05LK-260, V20-Z05C-K03, V22-C-K06), V2-205 (V19-Z05L-K02), C1-HELGDAG, 27A-GLOBAL, A-CRL-HAMTNING, G-BEVAKNING-PATAL, C1-Z04-BEVAKNING.

**Fortfarande EJ PRÖVAD (12) och varför:** BILAGA1-Z01 och BILAGA1-Z02 kräver motpartens bilaterala AGT-körning. CT-01, CT-03, CT-03-GRIDEX, CT-07, CT-07-SVAR och BP-12 kräver körning mot Edielportalen. T-17, WD-02 och VE-01-SVAR gäller registerdata i Edielportalen (avtal, kontakter, adressbyte). VW-14 kräver ett verkligt certifikat från Ediel CA för att avgöra skillnaderna i CA-giltighet och nyckellängd.


---

## <a id="c1b"></a>Flödeskarta C1b: avbrott och annullering (Z03C/Z04C/Z05C) samt frister och kalender

Kod: WT = origin/main f7d0e58. Alla fil:rad avser WT. Egna prov finns i `granskning2/C1b/prov/` (p1–p5, utdata out1/out2/out5).
Roller: Gridex är DDQ (elhandlare) och DGI med Ediel-id 21660. Nätföretaget (DSO) är motpart. Nätets egna skyldigheter är UTANFÖR men visas i flödet så att kedjan blir hel.
Kluster-ID är från `jamforelse-main-2137cb87/KLUSTER.tsv`. Nya fel har ID `C1b-Nx` (förklaras i sammanfattningen).

---

## Flöde 1a: Gridex återtar egen anmälan (Z03C → Z04C)

Gridex skickar Z03C till nätet. Nätet svarar med CONTRL och APERAK. Om nätet redan skickat Z04L/LK svarar det också med Z04C. Det frånträdande elhandelsföretaget kan få Z05C.

| # | Steg | NÄR | HUR (regel-ID v54, källa) | VAR i koden | STATUS |
|---|---|---|---|---|---|
| 1 | Utlösare: kunden ångrar (distansavtal) eller bytet ska inte genomföras | Kunden begär återtag. Ångerfrist 14 dagar från information/avtal | V46-EU-R43, V46-EU-R58, V46-SE-R-CANCEL (EIFS 11 kap.: ”omedelbart”) | `lib/customer-cases/engine.ts:255-330` (assessWithdrawal), `lib/customer-cases/db.ts:301` | **FEL** C1b-N1: `switchStopDeadline = start−4` gäller alla varianter, även LK där återtag får ske till och med startdagen (rad 264-266). Efter fristen blir det bara manuell uppföljning. Kunden får inget besked med skäl (V46-EU-R44: SAKNAS). |
| 2 | Underlag och behörighet | När ärendet skapar Z03C | Eget sänt, oförändrat Z03L/LK; samma kund, avtal, punkt och nätägare; aktör med `communication.write` (V46-EU-R13, C-OUT-ORIGIN-LUCKA, C-BEVAKAD-ANMÄLAN) | `supabase/migrations/20260930214933_ediel_switch_cancellation_source_origination.sql:28-67`; `lib/ediel/production/switchCancellationSource.ts:33-110` | OK |
| 3 | Fristkontroll före bygge | ”idag” jämförs med start−4 (L, Z22) eller startdagen (LK, Z23) | Z03C senast fyra dagar före start (L) / senast inflyttningsdagen (LK): handbok 26A 10.2.1 s. 197; EIFS: ”så långt som möjligt”, ”omedelbart” (V46-SE-R-CANCEL, Z05C-WITHDRAW-ORIGINATOR) | SQL ovan rad 26 (`today:=(clock_timestamp()+interval '1 hour')::date`) och rad 68-70; katalog `lib/ediel/rulebook/deadlinePolicy.ts:88-91`; fönster `lib/operations/supplierSwitchScheduler.ts:107-158` | **FEL** C1b-N1: hård spärr (`source_z03_cancellation_calendar_window`) i stället för ”skicka omedelbart, så långt som möjligt inom fristen”. ”Idag” = UTC+1 året runt, under sommartid en timme för sent. Ingen helgflytt behövs här (Gridex egen frist i kalenderdagar). |
| 4 | Bygg Z03C | Direkt efter steg 3 | BGM Z03, CCI++Z13/CAV+Z24, originalets 209, 210 (start och minut), 226 (LI), 261 (ANJ), 217, UD, Z02; 313=AB; 0026=23-DDQ-PRODAT (Z03C-F-223, Z03C-F-311, C-FIELD-DATE, V22-C-K08-LUCKA, C-ACK-ORDER) | `lib/ediel/intent/renderers/switchCancellation.ts:21-50` (Z24 rad 34, LI/ANJ rad 38, policykontroll rad 42-50) | OK |
| 5 | Bindning och lagring | När utkastet sparas | Oföränderligt original, en reservation per original, bytet → `cancellation_requested` | `...switch_cancellation_source_origination.sql:84-140` (`origins`, `bind_message_v1`, rad 126 och 140); `lib/ediel/intent/switchCancellationGateway.ts:17-80` | OK |
| 6 | Sändning | Köas direkt | Outbox, SMTP/S/MIME, 0031=1 (CONTRL begärs), 0035=1 bara i test (V28-UPPGIFT-K10-SVAR) | `lib/ediel/flows/shared.ts` (queuePreparedEdielMessage); `lib/ediel/core/edifactEnvelopeCodec.ts:145-147` | OK |
| 7 | Bevaka CONTRL/APERAK från nätet | 30 min efter `sent_at` | Avsändaren följer upp kvittens; saknad kvittens påtalas inom tre vardagar (V23-Z03-08-SVAR, EIFS 1 kap. 4 §) | `lib/inbound-mail/inboundOverdueMonitor.ts:41,56-80` (ack_overdue) | Larm OK; **FEL**: påtal inom tre vardagar saknas (G-BEVAKNING-PATAL) |
| 8 | Nätet kvitterar och bekräftar | Positiv APERAK inom 30 min. Z04C senast dagen före start (övertagande) eller inom tre kalenderdagar (påbörjande), bara om Z04L/LK redan skickats | C-IN-LEGAL-TAKEOVER, C-IN-LEGAL-START, C-AFTER-Z04, Z03C-Z04C-K-FOLLOW-Z04C | – | UTANFÖR (nätets) |
| 9 | Gridex bevakning av Z04C | `z04_overdue` 24 h efter `acknowledged_at` för alla `message_code='Z03'`, även Z03C | Katalogen: 3 dagar (Z04C) | `lib/inbound-mail/inboundOverdueMonitor.ts:42,82-89`; katalog `deadlinePolicy.ts:103` (används inte); `lib/ediel/businessExpectations.ts:23-29` (ingen förväntan för Z03) | **FEL** C1-Z04-BEVAKNING: fel ankare och fel frist. Larmar också när ingen Z04C ska komma (Z04L inte skickad). |
| 10 | Ta emot Z04C | Vid mottagning; CONTRL och APERAK inom 30 min | Fältkontroll enligt 26A §2.2/Bil. 4; ERC 41/42/40, 314 → BGM 27 (Z03C-Z04C-K-*) | `lib/ediel/core/runtimeDecision.ts`; `lib/ediel/prodat/prodat26AFieldMatrix.ts`; `lib/ediel/prodat/prodatAckMessageFunction.ts:17-80` | OK för närvaro och 314. **FEL**: 260 tre tecken (V2-260), 233≠209 (C1b-N4), två CAV per CCI (C1b-N3), 104 ärendedubblett (C1b-N8) |
| 11 | Beslut och affärsverkan | Efter positiv APERAK | Z04C binds till exakt sänt Z03 (punkt, LI, kund, start, reason Z22/Z23). Avsändaren ska stå i aktuellt nätregister. Redan påbörjad leverans → kompensation (C-EXECUTED-EFFECT, V46-EU-R55) | `supabase/migrations/20260930161624_ediel_supply_market_source_lifecycle.sql:121-136`; `...20261018100000_ediel_z04c_current_sender_registry.sql:25-38`; `...20261019170000_ediel_z04c_executed_start_compensation_receipt.sql` | OK |
| 12 | Sen Z04L efter egen C | När den kommer | Sen Z04L som ersatts av C har ingen verkan (SC-039) | `supabase/migrations/20261019150000_ediel_sc039_late_normal_z04_superseded_by_cancellation.sql` | OK |
| 13 | Lagring och kundverkan | Vid tillämpning | Period `cancelled`, bytet `cancelled_before_start`, kvitton i `supply_source_transitions`. Ingen aktivering. Kunden aviseras inte. | SQL rad 121-136; `__tests__/ediel-at-z04c-supplier-acceptance.test.ts` | OK |

## Flöde 1b: Nätet återtar en bekräftad start (Z04C utan Gridex Z03C) och ny Z04LK

| # | Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|---|
| 1 | Nätet skickar Z04C för tidigare Z04LK och sedan ny Z04LK med rätt 210 och ursprungligt LI | ”Snarast”, även efter aviserad dag | C-DSO-WRONG-DATE, C-DSO-NO-START, Z04LK-CHANGE-AND-CANCEL, Z05C-RETROACTIVE-START | – | UTANFÖR (nätets) |
| 2 | Gridex tar emot Z04C | Som steg 10-11 ovan | Om leveransen redan startat: `z04c_effect_already_executed_compensation_required` | SQL rad 133-136 | OK |
| 3 | Gridex tar emot ny Z04LK | Efter Z04C | Ska bekräfta inflytten med styrkt datum (±15 dagar, Z04LK-MONITOR-MOVE-IN-15) | `supabase/migrations/20261020230048_ediel_supply_source_runtime_prerequisites.sql:869-879` (kräver `o->>'start'=own->>'start'` och status i väntelistan) | **FEL** C1b-N2: Z04LK med annat startdatum än eget Z03LK, eller efter `cancelled_before_start`, hålls (`normal_z04_exact_sent_original_required`) och leveransen aktiveras inte. |

## Flöde 1c: Gridex som frånträdande får Z05C (återtaget avslut)

Någon annan återtar sitt byte (Z03C), eller nätet rättar ett felaktigt avslut. Nätet skickar Z05C till Gridex, som behåller leveransen.

| # | Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|---|
| 1 | Nätet skickar Z05C | Snarast, bör nå Gridex före ursprungligt slutdatum. Övertagande: senast dagen före planerad start | Z05C-SUMMARY-TIMING, Z05C-WITHDRAW-LEGAL-INCUMBENT, C-OLD-SUPPLIER (26B 10.2.1 s. 198) | katalog `deadlinePolicy.ts:111` (inbound, används inte i bevakning) | UTANFÖR. Gridex har ingen bevakning (inte krävt). |
| 2 | Mottagning och syntax | Vid ankomst | Syntaxfel → negativ CONTRL. Därefter APERAK inom 30 min (Z05C-R-TX-ACK) | `lib/ediel/core/runtimeDecision.ts`; `lib/ediel/sla/createAckTimers.ts:24-39`; `lib/ediel/specRegistry.ts:49` | OK. Ankaret är lokal mottagning (A-KVITTENSKLOCKOR). |
| 3 | Fältkontroll | – | 223=Z24 (K, C, LK, Z21, Z26 → 42/223), 226, 260, 211, UD, IT, Z02 är R; 310 bara vid dödsfall; 314 → BGM 27; 258 → 42/258 | `prodat26AFieldMatrix.ts:51-115`; `prodatAckMessageFunction.ts:27-31,79`; prov p1/p2 | OK för närvaro, koder och 314. **FEL**: 260 med fem tecken godtas (V2-260); två CAV för 223 godtas (C1b-N3); saknad/fel 0026 ger intern granskning (C1b-N6); utelämnad 313 ger 41/313 (C1b-N5); tom 314 ger 41 i stället för 42 (C1b-N12) |
| 4 | Kvittens | ≤ 30 min | BGM 34 per objekt med ERC 100 för godkända. A255 = Z05C:s 203, A226 = dess 226 (Z05C-ACK-CORRELATION). 203 saknas → hålls, ACW lånas inte | `lib/ediel/ack/prepareSourceAckDraft.ts:50-72`; `lib/ediel/ack.ts:298-305,865`; `prodatAckMessageFunction.ts:96-161` | OK |
| 5 | Korrelation och beslut | Efter APERAK | Exakt tidigare avslut (punkt, LI, slutdatum, avsändare och mottagare). Originalet ska vara behandlat först (Z05C-R-ORDNING). Avsändaren ska stå i aktuellt nätregister | `supabase/migrations/20260930161624_ediel_supply_market_source_lifecycle.sql:146-156`; `...20261010101233_ediel_z05c_current_sender_registry.sql:13-22` | OK. **FEL** C1b-N7: fel LI mot känt original ger positiv APERAK och sedan hållning, inte 42/226 (Z05C-K-R226-MISMATCH, Z05C-K-MIXED-SG8). |
| 6 | Verkan och lagring | Vid tillämpning | `restore_end`: perioden återställs, avtalet löper vidare. Ingen slutfaktura- eller mätvärdesuppgift (V22-C-K07-SVAR, Z05C-CONTINUING-CONTRACT) | SQL rad 151-156; `__tests__/ediel-at-z03c-z05c-supplier-profile.test.ts:144-180` | OK |
| 7 | Z15C (DGI) skiljs från Z05C | – | Z24 under BGM Z15 går till tillståndsägaren (P26-B5-Z15C) | `lib/ediel/prodat/prodatPriorPermissionFlow.ts:72` | OK |

---

## Flöde 2: Frister och kalender

### 2a. Frister för Gridex egen sändning

| Meddelande | NÄR (frist och ankare) | HUR (regel-ID, källa) | VAR | STATUS |
|---|---|---|---|---|
| Z03L | Tidigast 14 månader och senast 14 kalenderdagar före start; skickas när fönstret öppnar | V46-B02, Z03-L-2026-DAY14, Z03-L-2027-LAW-DAY14, V46-SE-R-14(-CALENDAR); 26A 10.2.1 s. 197 | `lib/ediel/rulebook/deadlinePolicy.ts:80-83,352-360`; `lib/operations/supplierSwitchScheduler.ts:107-158` | OK |
| Z03LK | Tidigast 14 månader före, senast inflyttningsdagen | V23-Z03-06-GRIDEX, V46-SV-LK-FLYTT-NYANSLUTNING | `deadlinePolicy.ts:84-87` | OK |
| Z03C | L: senast start−4; LK: senast startdagen | V46-SE-R-CANCEL, Z05C-WITHDRAW-ORIGINATOR | TS `deadlinePolicy.ts:88-91,307-320`; SQL `...switch_cancellation_source_origination.sql:26,68-70`; `lib/customer-cases/engine.ts:264-266` | **FEL** C1b-N1 (hård spärr, UTC+1 året runt, D−4 också för LK i assessWithdrawal) |
| Z08H | Senast hävningsdagen | Z05-RESCIND-CONDITIONS | `deadlinePolicy.ts:121` (bara katalog) | **FEL** C2-SANDFRIST |
| Z09B | Senast en månad före byte av balansansvarig | R-ALLM-X-043 | `deadlinePolicy.ts:123`; SQL-spärr `20260930200545_ediel_brp_change_source_origination.sql:226-228` | OK (undantag saknas, C2-Z09B) |
| Z09D/F/G | Senast avtalsstart-/slutdagen; Z09D normalt tidigast tio dagar före | Z05-STOP-PROD-EXPLICIT-AGREEMENT | `deadlinePolicy.ts:124-127` (bara katalog) | **FEL** C2-SANDFRIST |
| Z01 | Ingen sändfrist | Z0102-K-REQ-L | – | OK |
| Egen CONTRL/APERAK på mottaget | Inom 30 min | Z03C-Z04C-K-APERAK-30MIN, T 24.A r7 | `lib/ediel/specRegistry.ts:49`; `lib/ediel/sla/createAckTimers.ts:24-39` (varning −10, kritisk −5 min) | OK. Ankaret är lokal mottagning, inte avsändarens sändtid (A-KVITTENSKLOCKOR). |
| Anmälan av egen uppsägning till systemansvarig | Samma dag (från 2027-01-01) | V46-SE-R-TERMINATION, Z05C-2027-JANUARY, Z05-SUPPLIER-TERMINATION-2027 | – | **SAKNAS** |
| Slutfaktura | Inom sex veckor från leveransslut | V46-SE-R-TERMINATION, V46-EU-R11 | `lib/admin/supplyEndTaskReview.ts:15-23` (bara uppgift) | **SAKNAS** (frist) |

### 2b. Bevakning av motpartens frister

| Bevakning | NÄR (Gridex larm) | HUR (källa) | VAR | STATUS |
|---|---|---|---|---|
| CONTRL/APERAK på eget utgående | 30 min efter `sent_at`, ärende `ack_overdue` | Motpart svarar inom 30 min (T 24.A r7) | `lib/inbound-mail/inboundOverdueMonitor.ts:41,56-80`; anrop `lib/inbound-mail/edielMailboxPoller.part-3.ts:105`; RPC `supabase/migrations/20261123204700_register_atomic_ediel_overdue_task.sql:6` | OK |
| Påtal av saknad kvittens | Inom tre vardagar | EIFS 1 kap. 4 §; V23-Z03-08-SVAR | – | **SAKNAS** G-BEVAKNING-PATAL |
| Z02 efter Z01 | 30 min (TM-Z02) | Z0102-K-REQ-L; 26A 10.2.1 s. 197 | `lib/ediel/businessExpectations.ts:23-41`; `deadlinePolicy.ts:77-78,178-196`; `supabase/migrations/20260904090000_z01_parallel_sla_watchdog.sql:37-66` | OK |
| Z04L/LK efter Z03 | 24 h efter `acknowledged_at`, alla Z03 (även LK och C) | Före 2026-12-31: 3 dagar från nätets mottagning (Z04L-Z04LK-CONFIRM-3D); från 2026-12-31: 24 h (ägarbeslut); LK och C har egna regler; vid förordningsfrist: godta nästa vardag (R-Z03L-X-004, 1930:173) | `inboundOverdueMonitor.ts:42,82-89`; katalog `deadlinePolicy.ts:101-103` (används inte) | **FEL** C1-Z04-BEVAKNING (fel ankare, ingen datumstyrning, LK/C med L-regeln) |
| Z04C efter Z03C | Ingen egen bevakning; fångas av Z04-larmet ovan (24 h) | C-IN-LEGAL-TAKEOVER (dagen före start), C-IN-LEGAL-START (3 dagar), bara om Z04 skickats | samma | **FEL** C1-Z04-BEVAKNING |
| Z05 efter eget Z08H | Förväntan utan tidsgräns (`untimed_business_response`) | Z05L senast tre dagar efter Z08H (Z05-RESCIND-DSO-ACK-END; `deadlinePolicy.ts:108`) | `lib/ediel/businessExpectations.ts:37-41` (offset null för Z08) | **SAKNAS** (tidsgräns i bevakningen), ny C1b-N16 |
| Z14 efter Z13 | 24 h efter `acknowledged_at` | Ägarbeslut: 24 h är avsiktlig intern påminnelse (katalog 21 dagar) | `inboundOverdueMonitor.ts:43,108-132` | OK enligt ägarbeslutet |
| TGT-prov | 24 h från provstart | VD01-PROV, Z04L-Z04LK-TGT-24H-PORTAL (§2.12) | `lib/ediel/sla/createAckTimers.ts:36` | OK |

### 2c. Kalender, helgflytt och tidsräkning

| Del | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| Kalenderdagar och Stockholmsdatum | Alla egna sändfrister | Handbokens frister i kalenderdagar, svensk tid | `deadlinePolicy.ts:230-258`; `supplierSwitchScheduler.ts:51-98` | OK. Tre kopior av datumaritmetiken (C1-rapporten). |
| Vardag och helgdag | Uppföljningsfrister, ”nästa vardag” för motpartens förordningsfrister | Vardag = inte lördag, söndag, allmän helgdag, midsommar-, jul- eller nyårsafton (EIFS-D-01-02-004; V46-KLOCK-R01; 1989:253) | `lib/ediel/calendar/marketCalendar.ts:13-41`; tabellen `supabase/migrations/20260602152000_ediel_operations_completion_hardening.sql:216` fylls inte | **SAKNAS** C1-HELGDAG |
| Tidsräkning enligt 1182/71 | 24-timmarsfrister och dagfrister | Händelsetimmen räknas inte. Frist som slutar på helgdag flyttas till nästa arbetsdag. Tillämpning från första timmen (V46-KLOCK-R02, -R03) | `inboundOverdueMonitor.ts:46-48` (exakta minuter) | **FEL** C1-Z04-BEVAKNING och C1-HELGDAG |
| Datumstyrning | 2026-12-31 (24 h), 2027-01-01 (elmarknadslagen), 2027-04-01 (27.A), 2027-07-01 (sistahand) | V46-B03, V46-SE-R-TIMELINE, V46-KLOCK-R03 | `deadlinePolicy.ts:34-49` (allt låst till 26A från 2026-04-01) | **SAKNAS** (G-Z04L-24H, 27A-GLOBAL, C2-SISTAHAND) |
| Svensk normaltid | Start/slut 00:00 normaltid (UTC+1) | Z03-START-NORMAL-TIME, Z04L-Z04LK-FUTURE-START-00 | `...supply_market_source_lifecycle.sql:133` (Etc/GMT-1); `__tests__/ediel-switch-cancellation-source.test.ts:44` | OK. Avvikelse: Z03C-fristens ”idag” räknas också i UTC+1 (C1b-N1). |

---

## Sammanfattning

**Antal per utfall (875 id i `ut2_C1b.tsv`):** OK 557, UTANFÖR 214, FEL 60, SAKNAS I KODEN 38, AVVIKELSE MOT GRIDEX-KRAV 5, EJ PRÖVAD 1. Inga rader med FEL MOT BESLUT.
Per säkerhet: KÄLLA 286 OK / 22 FEL / 22 SAKNAS / 52 UTANFÖR; HÄRLEDD 189 / 24 / 16 / 87; PROV 47 OK / 14 FEL / 72 UTANFÖR; GRIDEX 35 OK / 5 AVVIKELSE / 3 UTANFÖR / 1 EJ PRÖVAD.
UTANFÖR är främst mottagning av Z01 och Z03 (nätet är mottagare; 105 lokala prov och källbeslut), nätets och mätpunktsadministratörens processteg (EU 2026/855 och processkartor) och TGT-blad för nätägare.

**Viktigaste nya fel (ej i KLUSTER.tsv):**
- **C1b-N1** Z03C spärras helt efter start−4 (L) eller startdagen (LK) i stället för att skickas omedelbart ”så långt som möjligt”. ”Idag” räknas som UTC+1 året runt, och assessWithdrawal använder start−4 även för LK. (V46-SE-R-CANCEL, Z05C-WITHDRAW-ORIGINATOR, V46-EU-R43.)
- **C1b-N2** Z04LK med styrkt avvikande inflyttsdatum (±15 dagar), eller ny Z04LK efter Z04C, hålls eftersom startdatumet måste vara exakt lika med eget Z03LK. Leveransen aktiveras inte. (Z04LK-MONITOR-MOVE-IN-15, Z04LK-CHANGE-AND-CANCEL.)
- **C1b-N3** SG14-kardinaliteten prövas inte: en CCI med två CAV (223) och dubbla motstridiga SG14 för 217, 242 och 254 godtas med positiv APERAK. (Z03C-Z04C-G-GEM-SG8-SG14 och sju prov.)
- **C1b-N4** 233 ≠ 209 godtas i mottagen Z02, Z04 och Z05. (Z04L-LK-PROV-ADR-LIN-NAD, P26-…-233-rader.)
- **C1b-N5/N6** Utelämnad 313 ger helavvisning 41/313 trots T 24.A r7 §2.2. Saknad eller fel 0026 ger intern granskning utan APERAK.
- **C1b-N7** Ett korrelationsfel mot eget original (fel LI eller fel 211) ger positiv APERAK och sedan hållning, i stället för 42/226 eller 42/211.
- **C1b-N8** Dubbletter: 40/103 för BGM/1004 i nytt UNB och 40/104 (ärendedubblett) produceras aldrig.
- **C1b-N9** Värdet i mottaget 217 (även Z99), 242 mot produktlistan och paret 242/217 prövas inte för Z02/Z04.
- **C1b-N10/N12/N15** Dubbel grå DTM+51 ger intern granskning. Felkodsval: tom 314 ger 41 i stället för 42, 223 i fel komponent ger 42 i stället för 41, saknat 209 ger 42 i stället för 41. Grått 251 kontrolleras.
- **C1b-N11** Bindningstid och brytavgift hos nuvarande leverantör spärrar Z03 tills manuell granskning görs (V46-EU-R21: kontrollerna får inte försena bytet).
- **C1b-N13** Z02-korrelationen jämför inte 260. **C1b-N14** TGT-provdata för felproven 1.3.1–1.3.4b saknas. **C1b-N16** Bevakningen Z08H → Z05L saknar tidsgräns.
- Bekräftade befintliga kluster i området: C1-Z04-BEVAKNING, C1-HELGDAG, G-BEVAKNING-PATAL, V2-260, C2-SANDFRIST, C2-SISTAHAND, 27A-GLOBAL.

**SAKNAS i övrigt:** anmälan av egen uppsägning till systemansvarig (2027), slutfaktura inom sex veckor, underrättelse till socialnämnden vid hävning, nätavtal före leveransavtal (12 kap. 2 §), kundbesked med skäl när ett återtag avslås, saknade serier och kontakt inom 12 dagar, tre års historik.

**EJ PRÖVAD (1):** VD01-PROV-LUCKA. Kravet är en separat, korrelerad körning mot motpart (TGT/AGT) för det EU-tekniska bytet. Det kan bara avgöras med motpartens körning, inte i koden.


---

## <a id="c2"></a>Flödeskarta C2: hävning, BRP-byte, masterdata och livshändelser, produktion och mottagningsplikt, anvisning

Kodställen gäller WT (origin/main f7d0e58). Gridex är DDQ/DGI med Ediel-id 21660. N = elnätsföretaget och EH = elhandelsföretaget, dvs. Gridex.

Status anges per steg och hänvisar till ett kluster i KLUSTER.tsv. Nya kluster har prefixet C2N-.

Egna prov ligger i `granskning2/C2/prov/__tests__/`:
- `lok.test.ts`, 137 mutationer av egna Z08H/Z09B/Z09D/Z09E/Z09F/Z09G och mottagen Z06E;
- `z06.test.ts`, 38 Z06F/G-prov;
- `z04d.test.ts`, 25 Z04D-prov med kvalificerad reglerad grund;
- `bygg.test.ts`, `ack.test.ts`, `e310.test.ts`, `z10.test.ts`, `c.test.ts` och `dir.test.ts`.

Utdata från proven ligger i `granskning2/C2/prov/*.json` och `granskning2/C2/prov/*.out`. Befintliga tester har körts: 19 testfiler med 236 tester och 4 testfiler med 68 tester, alla gröna.

## Gemensam ram för alla flöden

| Steg | NÄR | HUR (regel, källa) | VAR | STATUS |
|---|---|---|---|---|
| **Mottagning** | När ett mejl kommer till Ediel-brevlådan. Kvittens ska komma inom 30 minuter (EIFS 1 kap. 4 §). | Avkryptering, därefter kuvert och tenant. | `lib/inbound-mail/edielInboundProcessor.ts:157`, `lib/ediel/flows/inboundProcessing.ts:950`, `lib/ediel/sla/createAckTimers.ts:24-39` | OK för 30-minutersklockan. Påtal inom tre vardagar vid utebliven kvittens saknas: SAKNAS, G-BEVAKNING-PATAL. |
| **Parsning och syntax** | Direkt vid mottagning. | UNSM D.97A (T 24.A). Syntaxfel ger negativ CONTRL före APERAK. | `lib/ediel/core/runtimeDecision.ts:453`, `lib/ediel/core/unsmGrammar.ts` | OK. Matrisens 41/42 för tom CAV och tomt LIN-nummer är samma matrisfråga som C2-7111-CONTRL. |
| **Kvittens som skickas** | Efter beslut. | ERC och A904 per objekt med A204 34. Bruten 314-sekvens ger helavvisning A204 27 (Bil. 4 s. 122). | `lib/ediel/prodat/prodatAckMessageFunction.ts:17-29`, `lib/ediel/ack/prepareSourceAckDraft.ts:50-71` | OK. Tomt LIN-nummer ger 41/314 i stället för 42/314: observation C2N-314-TOM. Utelämnad 313 avvisas med 41/313: FEL, V2-313. Fel 311 ger manuell granskning: FEL, V2-311-312. Framtida 205 godtas: FEL, V2-205. |
| **Kvittens som tas emot** (på egen sändning) | När CONTRL eller APERAK kommer. | Korrelation via ACW och Z07/LI. BGM/1225 27 betyder helavvisning och 34 objektutfall. | `lib/ediel/ack/inboundAckOutcome.ts:67-170`, `lib/ediel/ack/sourceCorrelation.ts:116-219`, `lib/inbound-mail/canonicalInboundAckStatusUpdater.ts:552` | OK |
| **Bygg och sändkontroll** | Före kö. | Fältmatris 26.A r3 med R/D/–, källbunden basis och engångsreservation. | `lib/ediel/core/kernel.ts:594-672`, `lib/ediel/rulebook/validator.ts:566-584`, `lib/ediel/flows/shared.ts:282` | OK med följande undantag. Sändkontrollen godtar ifyllda X-komponenter: FEL, C2N-SAND-XKOMP. Upprepat RFF+LI/Z05 i samma LIN godtas: C2N-RFF-DUBBEL. 260 prövas bara för närvaro: FEL, V2-260. Renderarna skriver dock aldrig dessa former. |
| **Version** | Varje meddelande. | E2SE6A till 2027-03-31. Från 2027-04-01 gäller E2SE7A. | `lib/ediel/rulebook/guideRegistry.ts:129` | SAKNAS, 27A-GLOBAL |

## 1. Hävning (Z08H; bilateral Z08LK)

Flödet: EH (Gridex) skickar Z08/Z25 till N. N svarar med CONTRL och APERAK och därefter med Z05L (samma LI och 211) till Gridex. Gridex skickar CONTRL och APERAK på Z05L och avslutar perioden.

1. **Underlag (mandat)**
   - NÄR: Gridex har prövat de materiella förutsättningarna för hävning (avtalsbrott, rättelsetid, betalningsuppmaning och delgivning).
   - HUR: Z08-H-CONSUMER-MATERIAL, Z08-H-CONSUMER-NONPAYMENT, Z08-H-DISCONNECT-CHOICE, RT-13 (H 26B §4.1.6). Ordinarie avtalsslut, flytt och konkurs ger ingen Z08H (Z08-H-SEPARATE-ORDINARY, Z08-H-BANKRUPTCY-PARTY).
   - VAR: `lib/ediel/production/supplyRescissionIntake.ts:30-34` (arkiverat original och granskning) och `supabase/migrations/20261001093425_ediel_national_supply_rescission_archived_mandate.sql:50-62` (scope: kvalificerad uttagsperiod, kund, punkt och nät).
   - STATUS: OK. Prövningen är manuell granskning.
2. **Bygg**
   - NÄR: Efter auktoriserat mandat.
   - HUR: Z08-R-H, FK-PF-Z08H-211/223/262 och FK-P27-PF-Z08H-226/260. Meddelandet har BGM Z08, CCI Z13/CAV Z25, DTM+93 (211), RFF+LI, RFF+Z05, NAD+UD och NAD+Z02. 210, 216, 217, 310 och 508 skickas inte.
   - VAR: `lib/ediel/intent/renderers/supplyRescission.ts:17-25`, `lib/ediel/flows/prodatSupplyRescission.ts:13`
   - STATUS: OK enligt `lok.test`: 40 av 45 Z08-fältprov och 2 av 2 byggprov är OK. Avvikelserna redovisas i steg 3 och i den gemensamma ramen.
3. **Sändkontroll och frist**
   - NÄR: Senast den dag hävningen avser. Ingen retroaktiv hävning (TF-16; H s. 46).
   - VAR: `lib/ediel/rulebook/deadlinePolicy.ts:121` innehåller bara katalogdata. `evaluateCanonicalEdielActionDeadline` (`deadlinePolicy.ts:339`) tar inte med Z08H.
   - STATUS: SAKNAS, C2-SANDFRIST. Prov V21-Z08-DATUM-211-RETRO-MOT-205: sändkontrollen godtar 211 som ligger före 205.
4. **Sändning**
   - NÄR: Direkt efter att kontrollerna gått igenom.
   - HUR: BPI 23-DDQ-PRODAT, AB och E2SE6A (V21-Z08-K10).
   - VAR: `lib/ediel/core/kernel.ts:594`
   - STATUS: OK
5. **Kvittens från N**
   - NÄR: Inom 30 minuter.
   - HUR: V21-Z08-26: ACW, Z07 och LI.
   - VAR: `sourceCorrelation.ts`, `canonicalInboundAckStatusUpdater.ts:552`
   - STATUS: OK
6. **Bevakning av Z05L**
   - NÄR: N skickar Z05L inom tre dagar.
   - HUR: Bevakningen gäller bara H och har ingen numerisk timer. Z05L matchas på samma punkt, LI och 211 (V19-H-TIMER-02..06, V21-Z08-R05).
   - VAR: `supabase/migrations/20261001115200_ediel_national_supply_rescission_business_watch.sql:57-93`; test `__tests__/ediel-national-supply-rescission-business-watch.test.ts:8-10`
   - STATUS: OK
7. **Mottagning av Z05L och periodslut**
   - HUR: Periodslut sätts först när en matched end receipt finns (V21-Z08-33). Gridex skickar CONTRL och APERAK.
   - VAR: `lib/inbound-mail/supplyEndBirthProfile.ts:16`, `lib/ediel/flows/supplyEndFollowup.ts:16`, `...115000_..._atomic_original_and_matched_end.sql`
   - STATUS: OK
8. **Z08LK (bilateral)**
   - HUR: Z23 får bara användas med verifierad bilateral profil. Ingen nationell Z05L-bevakning startas (Z08-R-LK, V21-Z08-04/05).
   - VAR: `lib/ediel/flows/prodatBilateralClosure.ts:13`, `lib/ediel/intent/renderers/bilateralClosure.ts:17-24`; test `__tests__/ediel-at-z08lk-supplier-acceptance.test.ts`
   - STATUS: OK
9. **Från 2027-01-01: egen uppsägning anmäls samma dag** (FT-04, EML 12 kap. 10–12 §§)
   - HUR: Ingen gren finns. Raden kräver publicerad kodmappning innan en Ediel-sändning byggs.
   - STATUS: SAKNAS, C2N-UPPSAGNING-2027. Uppgift eller bevakning saknas.

## 2. BRP-byte (Z09B)

Flödet: Gridex skickar Z09/Z27 till N, en per anläggning. N svarar med CONTRL och APERAK. Gridex binder den daterade BRP-versionen först när en positiv APERAK har kommit.

1. **Underlag**
   - NÄR: Ett signerat avtal med ny BRP finns. AI-listan används bara för avstämning.
   - HUR: V26-Z09B-K02 och -SVAR, Z09B-ACTOR-ASSIGNMENT, Z09B-AI-RECOMMENDED-RECONCILIATION.
   - VAR: `lib/ediel/production/brpChangeSource.ts:5-23`, `lib/ediel/production/signedBrpDeclarationIntake.ts`
   - STATUS: OK
2. **Frist och tidpunkt**
   - NÄR: Övertagandet ska träda i kraft den första dagen i en kalendermånad och meddelas senast en kalendermånad före (TF-17). Efter en Z04 (L/LK/A/D) som kommer sent ska Z09B skickas samma dag och med samma startdatum (V26-Z09B-35, Z04D-BRP-RETARGET; NEMHB 26B s. 103, H s. 95).
   - VAR: `supabase/migrations/20260930200545_ediel_brp_change_source_origination.sql:225-226` (notice är alltid true).
   - STATUS: FEL, C2-Z09B. Spärren har inget undantag, så Z09B för en tillkommande punkt efter Z04A/Z04D/L/LK kan inte skickas. Kravet på första dagen i månaden kontrolleras inte.
3. **Bygg**
   - HUR: FK-PF-Z09B-223/262 och FK-P27-PF-Z09B-209/226/260. Meddelandet har BGM Z09 9 AB, Z13/Z27, DTM+157/203, RFF+LI, RFF+Z05 och NAD+Z02 med 160/SVK. 217, 210, 211, UD, IT och IV skickas inte.
   - VAR: `lib/ediel/intent/renderers/brpChange.ts:20-29`
   - STATUS: OK enligt 47 av 49 fältprov och 6 av 6 byggprov. Avvikelser: NAD+Z02 med adressfält godtas av sändkontrollen (FEL, C2N-SAND-XKOMP), och utelämnad 313 avvisas i Gridex mottagningslogik (V2-313).
4. **Sändning**
   - HUR: Färsk källa och engångsreservation (V26-Z09B-K10).
   - VAR: `lib/ediel/flows/prodatBrpChange.ts:14`
   - STATUS: OK
5. **Kvittens och bekräftelse**
   - HUR: BRP bekräftas bara när både CONTRL och APERAK är positiva och inget scope är negativt (V26-Z09B-40). Den daterade historiken bevaras (V26-Z09B-38).
   - VAR: `supabase/migrations/20261011170000_ediel_brp_change_ack_received_confirmation.sql`; tester `__tests__/ediel-at-z09b-brp-ack-confirmation.test.ts:13` och `ediel-at-z09b-brp-dated-history.test.ts`
   - STATUS: OK
6. **Bortfall av balansansvar 2027**
   - NÄR: Tio vardagar, dock högst femton kalenderdagar (EML 11 kap. 22 §).
   - HUR: Första underrättelsen ska sparas och fristen bevakas (Z09B-LOSS-NOTICE-CHAIN, Z09B-RESTORE-10-WORK-15-CALENDAR, FT-05).
   - STATUS: SAKNAS, C2N-BRP-BORTFALL. eSett-delarna ligger utanför avgränsningen.

## 3. Masterdata och livshändelser

### 3a. Gridex skickar Z09E (dödsfall), Z09F (kvart) och Z09G (nätet avgör)

1. **Underlag**
   - Z09E: ett verifierat dödsfall med känd bedömning (E34-SUPPLIER-FIRST). Konkurs ger aldrig Z41 (E34-K-BANKRUPTCY). Icke-dödsfalls-Z09E byggs inte (E34-K-Z09E-NONDEATH).
   - Z09F/G: ett kundavtal som kräver kvartsmätning ingås eller avslutas (EIFS-D-10-05-001, TF-19).
   - VAR: `lib/ediel/production/lifeEventSource.ts:15-57`, `lib/ediel/production/meteringMethodChangeSource.ts:10-38`, `...225504_customer_agreed_metering_method_origination.sql`
   - STATUS: OK
2. **Frist**
   - Z09E skickas så snart uppgiften är känd (TF-13). Z09F/G skickas senast på avtalsdagen, och 216 får inte ligga bakåt i tiden (V25-Z09FG-R03, Z09F-G-K-F216-PAST; H s. 104–105). Beslut F-025 säger att ett passerat datum inte rättas med ett retroaktivt Z09G.
   - VAR: `lib/ediel/rulebook/deadlinePolicy.ts:125-127` innehåller bara katalogdata.
   - STATUS: SAKNAS och FEL MOT BESLUT (Z09F-G-K-UNDO-F-PAST), C2-SANDFRIST.
3. **Bygg**
   - Z09E: E34, CCI Z17/CAV Z41, NAD+UD och IV när fakturaadressen skiljer sig (E34-R-IV). 210 och 211 skickas inte.
   - Z09F: E64 med 217=Z04. Z09G: E32 med 217=Z03. Båda med DTM+157 och NAD+Z02.
   - VAR: `lib/ediel/intent/renderers/lifeEvent.ts:13-20`, `lib/ediel/intent/renderers/meteringMethodChange.ts:19-25`
   - STATUS: OK enligt `lok.test` (10 F/G-prov och 3 Z09E-prov) och `bygg.test`.
4. **Kvittens och uppföljning**
   - HUR: Positiv APERAK ändrar bara kvittensstatus (V27-E-38). F/G har en intern väntan på Z06F, där positiv APERAK räcker när metoden redan gäller (V25-Z09FG-36).
   - VAR: `...234515_ediel_accepted_metering_method_watch_projection.sql`; test `__tests__/ediel-at-z09f-z09g-supplier-profile.test.ts`
   - STATUS: OK. Uppföljningsfristen på 40 dagar gäller nätet och ligger utanför avgränsningen.

### 3b. Gridex tar emot Z06E, Z06F, Z06G och Z10M från N

1. **Mottagning och fältkontroll**
   - HUR: Fältmatris med produktkontroll (242, 254 och 217) per första register (R-Z06F-X-008-LUCKA).
   - VAR: `lib/ediel/core/runtimeDecision.ts:453`, `lib/ediel/rulebook/prodatProductScope.ts:57-140`
   - STATUS: OK enligt 36 av 38 Z06-prov. FEL (2 rader, F och G): 242 i senare register avvisas med 42/242 trots att det ska ignoreras (C2N-REG2-242). Kända avvikelser: A904 läggs på 242 (V2-Z06-A904), extra X i 1131 (C2-X1131) och kodlistor för 217/254 (C2-217-254-KOD).
2. **Z06E**
   - HUR: 310 är bara tillåtet vid dödsfall. Z42 ger 42/310, och utanför E ignoreras fältet (V27-E-08 och -11).
   - VAR: `lib/ediel/prodat/prodatDeathStatus.ts:56-76`
   - STATUS: OK enligt `e310.test`. FEL: UD saknas utan att det upptäcks (V27-E-K06, V2-Z06E-UD). FEL: icke-dödsfall utan bilateral grund godtas (E34-K-BILAT-OTHER-PARTY, C2N-Z06E-ICKEDOD). FEL: 260 med fem tecken godtas (V2-260).
3. **Z10M**
   - HUR: 242 krävs när produkten ändras. 254 krävs när avräkningen ändras eller värdet ligger under gränsen. Okänt läge förblir U (27 villkorsrader).
   - VAR: `lib/ediel/prodat/prodatMeterChangeFacts.ts:181-203`; test `__tests__/ediel-prodat-meter-change.test.ts:37-106`
   - STATUS: OK för villkoren. FEL: 216 kl. 06:00 godtas och 224=225 godtas (C2-Z10M). FEL: framtida 205 godtas (V2-205). SAKNAS: 210 före egen leveransstart prövas inte vid mottagning (C2N-210-FRAMTID).
4. **Tillämpning**
   - HUR: Egen ärendeägare och klassning före kunduppdatering (V27-E-33).
   - VAR: `lib/ediel/flows/inboundCustomerLifeEvent.ts:6`, `lib/inbound-mail/customerSourceFgBirthProfile.ts:13`, `meterChangeSourceBirthProfile.ts:15`
   - STATUS: OK

## 4. Produktion och mottagningsplikt (Z04D in, Z09D ut)

Flödet: N skickar Z04/Z70 (Z04D) till Gridex för en inmatningspunkt med 319 till uttagspunkten. Gridex skickar CONTRL och APERAK. Gridex skickar Z09D (start eller slut) för egna produktionsavtal. N svarar med CONTRL och APERAK och skickar vid behov Z05L eller Z04D.

1. **Mottagning av Z04D**
   - NÄR: N skickar från tre dagar före till tre dagar efter giltighetsdatum. Det är nätets frist, och Gridex avvisar inte på tidpunkt.
   - HUR: Reglerad grund (production_receipt_obligation) krävs. Utan grund går meddelandet till manuell granskning (V24-Z09D-14, V17-Z04D-K06).
   - VAR: `lib/ediel/core/runtimeDecision.ts:932-958`, `lib/inbound-mail/assignedSupplyBirthProfile.ts:13-43`; test `__tests__/ediel-at-z04a-z04d-supplier-contract.test.ts`
   - STATUS: OK
2. **Fältkontroll av Z04D**
   - HUR: 508, 210, 319, LI och 223 Z70. Saknat fält ger 41 och felaktigt 42.
   - VAR: `lib/ediel/prodat/prodat26AFieldMatrix.ts:54,61,91,93`
   - STATUS: OK enligt 19 av 25 prov; 3 rader UTANFÖR (facit gäller nätets sändning). FEL: två olika 319 godtas (C2N-319-DUBBEL). FEL: 319 kontrolleras inte mot en känd egen uttagspunkt (C2N-319-OKAND). FEL: L641 eller ogiltig 217/254 godtas (C2-217-254-KOD). FEL: utelämnad 313 (V2-313) och 23-DGI-PRODAT (V2-311-312).
3. **BRP-rättelse efter Z04D**
   - HUR: Z09B ska skickas snarast med Z04D:s startdatum (Z04D-BRP-RETARGET).
   - STATUS: FEL, C2-Z09B, eftersom månadsspärren hindrar det.
4. **Underlag för Z09D**
   - HUR: Signerat eller upphört produktionsavtal med datumkontext (V24-Z09D-03..10).
   - VAR: `lib/ediel/production/contractSource.ts:13-39`, `supabase/migrations/20260930174333_ediel_production_contract_source_commands.sql:112`, `lib/ediel/prodat/prodatDateEventAuthority.ts:23-60`
   - STATUS: OK. SAKNAS: ett slut efter leverans som sökts via Z03L/LK kräver en registrerad signed-händelse, och ingen spärr hindrar en överflödig Z09D-start (V24-Z09D-12, Z09D-K-Z03-START, C2N-Z09D-SLUT-Z03).
5. **Bygg av Z09D**
   - HUR: Z09, Z70 och exakt en av DTM+92 och DTM+93, samt 262 (Z09D-ONE-DATE-ONLY, MSG-P-Z09D).
   - VAR: `lib/ediel/intent/renderers/productionContract.ts:15-27`
   - STATUS: OK enligt 18 av 18 prov.
6. **Frist för Z09D**
   - NÄR: Senast på avtalsstart- eller avtalsslutsdagen (TF-18). "Omgående" enligt EIFS 10 kap. 6 §.
   - VAR: `deadlinePolicy.ts:124` innehåller bara katalogdata.
   - STATUS: SAKNAS, C2-SANDFRIST.
7. **Kvittens på Z09D**
   - HUR: Bekräftelsen kräver en egen positiv APERAK. Z04D:s kvittens får inte lånas (V24-Z09D-15..28).
   - VAR: `supabase/migrations/20261010233000_ediel_production_contract_ack_received_confirmation.sql`
   - STATUS: OK
8. **2027-01-01**
   - HUR: Från detta datum omfattar undantaget även egen energidelning (MSG-P-Z04D, Z04D-SWEDISH-2027-SELF-SHARING).
   - STATUS: OK. Prövningen görs av nätet, och energidelningen hanteras manuellt enligt ägarbeslutet. Tidigare SAKNAS byggde bara på datumet.

## 5. Anvisning och sistahandsleverantör (Z04A in)

Flödet: N skickar Z04/Z26 (Z04A) till Gridex som anvisad leverantör. Gridex skickar CONTRL och APERAK. N skickar Z05L till den tidigare leverantören.

1. **Mottagning**
   - NÄR: Z04A kommer från dag 1 till dag 3 efter inflytt (EIFS 11:12–13). Gridex avvisar inte på tidpunkt (R-Z04A-X-001).
   - HUR: Z26 bara med Z04 (V32-WIRE-K01). Reglerad grund krävs. Utan grund går meddelandet till granskning och ingen kund aktiveras (FT-05-GRIDEX).
   - VAR: `lib/inbound-mail/assignedSupplyBirthProfile.ts:13-43`, `runtimeDecision.ts:932-958`
   - STATUS: OK
2. **Fältkontroll**
   - HUR: 260 ska finnas i mottagarens system (Z04AZ25-R-A-AREA).
   - VAR: `prodat26AFieldMatrix.ts:88`
   - STATUS: FEL, V2-260. Bara närvaro prövas.
3. **Kvittens**
   - HUR: 34/100 med ACW och objektets referenser (Z04AZ25-K-ACK-POS).
   - VAR: `prepareSourceAckDraft.ts:50-71`
   - STATUS: OK
4. **Information till kunden**
   - NÄR: Utan dröjsmål (INF 23 §). Uppsägningstiden får vara högst 14 dagar.
   - STATUS: SAKNAS, C2N-ANVISAD-INFO.
5. **Bilateral Z25 (Z03/Z04/Z05)**
   - HUR: Z25 kräver verifierad bilateral kapabilitet per motpart (V32-TYP-*, V32-BESLUT-11/12).
   - VAR: `lib/ediel/core/prodatBilateralSourceCapability.ts`
   - STATUS: OK. SAKNAS: 14-månadersgränsen för Z03/Z25 prövas inte (C2N-Z03Z25-14M [avfärdat, nätets kontroll]).
6. **Från 2027-07-01: sistahandsleverantör**
   - HUR: Z04A ska bara användas vid övertagande. F260 ska kontrolleras mot leverantörens roll. Beslut F-011 och F-041 gäller. Anvisade avtal konverteras.
   - VAR: `git grep sistahand/last_resort` ger inga träffar. `lib/ediel/rulebook/deadlinePolicy.ts:93-96`
   - STATUS: SAKNAS, C2-SISTAHAND och G-SISTAHAND. FEL MOT BESLUT: Z04A-BILAT-CLARIFICATION (F-041), eftersom det inte finns någon datumgräns 2027-07-01.

## Sammanfattning

**Utfall för 970 rader i `granskning2/ut2_C2.tsv`:**

| Utfall | Antal |
|---|---|
| OK | 789 |
| UTANFÖR | 84 |
| SAKNAS I KODEN | 43 |
| FEL | 38 |
| AVVIKELSE MOT GRIDEX-KRAV | 14 |
| FEL MOT BESLUT | 2 |
| EJ PRÖVAD | 0 |

UTANFÖR gäller nätets egna kontroller, frister och sändningar (EIFS 11 kap., Z06F/Z10M-frister, AGT/TGT-roll som nätägare) samt eSett.

**Viktigaste nya fel**, alla bevisade i egna prov:

- **C2N-Z06E-ICKEDOD:** mottagen Z06E (E34) om annat än dödsfall godtas med positiv APERAK, utan kontroll av bilateral överenskommelse med motparten (P26 §2.6).
- **C2N-319-DUBBEL och C2N-319-OKAND:** Z04D med två olika RFF+Z07 godtas, och 319 prövas inte mot en egen känd uttagspunkt (förväntat 42/319).
- **C2N-REG2-242:** Z06F/G med ett annat 242 i register 2 avvisas med 42/242. Enligt Bilaga 2 ska det ignoreras.
- **C2N-SAND-XKOMP och C2N-RFF-DUBBEL:** sändkontrollen godtar ifyllda X-komponenter (CAV 223, NAD+Z02-adress) och upprepade RFF+LI/Z05. Skyddet saknas, men renderarna skriver aldrig dessa former.
- **C2N-UPPSAGNING-2027, C2N-BRP-BORTFALL och C2N-ANVISAD-INFO:** nya skyldigheter från 2027-01-01 saknar stöd. Det gäller samma-dags-anmälan av egen uppsägning, fristen för återställt balansansvar och information till kunden som anvisad leverantör.
- **C2N-Z09D-SLUT-Z03 och C2N-210-FRAMTID:** Z09D-slut efter leverans via Z03L/LK, och 210 i mottagen Z06/Z10 före egen leveransstart.
- **Observationer:**
  - LIN utan nummer ger 41/314 i stället för 42/314 (C2N-314-TOM).
  - Inkommande Z09 besvaras med positiv APERAK, trots att Z09 bara går från EH till N (`dir.test`).

**Bekräftade befintliga kluster:**

- C2-Z09B (11 rader);
- V2-260 (10 rader);
- C2-SANDFRIST (9 rader, varav FEL MOT BESLUT F-025);
- G-PROVREGISTER (9 rader: TGT-registret saknar block för Z09D/Z09F/Z09G);
- C2-SISTAHAND och G-SISTAHAND (13 rader, varav FEL MOT BESLUT F-041);
- C2-217-254-KOD;
- V2-311-312;
- C2-Z10M;
- V2-Z06E-UD;
- V2-313;
- 27A-GLOBAL;
- G-BEVAKNING-PATAL;
- E-A903-KODER.

**EJ PRÖVAD: 0.** Alla rader kunde avgöras mot kod, egna prov eller befintliga tester. Några OK bygger på kodläsning när proven saknade källkontext:
- V21-Z08-PART-229 (kundkällan jämförs i `customerMasterdataAuthority.ts:48-57`);
- V21-Z08-PART-IV-252 (`prodatInvoiceePolicy.ts:85`);
- P26-R4-10-MISSING-259 (gäller bara senare register).

**Matrisfrågor, satta som OK med notering:**
- tom CAV i 310/223 och tomt LIN-nummer ger negativ CONTRL före APERAK, som C2-7111-CONTRL;
- facit för mottagarsidan av Z08 och Z09, som Gridex bara skickar, beskriver nätets beteende. Gridex sändkontroll är prövad i stället.


---

## <a id="d"></a>Flödeskarta område D: DGI-tillstånd, energidelning, tenant och ombud

Granskad kod: WT = origin/main f7d0e58. Sökvägar i tabellerna är relativa till WT. `MIG/` står för `supabase/migrations/`.

Status:
- OK: koden gör det regeln säger.
- FEL: koden gör något annat än regeln.
- SAKNAS: kodvägen finns inte.

Kluster-ID kommer från KLUSTER.tsv. Nya ID börjar med `D-`.

Egna prov ligger i `granskning2/D/prov/` och körs mot WT med `vitest.probe.config.ts`. Resultaten finns i `ut_ack.txt`, `ut_flow.txt` och `ut_tenant.txt`. Dessutom kördes 18 befintliga testfiler (368 tester), alla gröna.

Roller: Gridex är DGI (energitjänsteföretag) och DDQ (elhandlare) med Ediel-id 21660. Gridex är också transportombud för andra bolag (tenants). Nätet är motpart.

---

## Flöde 1. Tillstånd för energitjänsteföretag (Z13, Z14, Z15, Z18)

### 1A. Begäran: Gridex skickar Z13V eller Z13VH till nätet

| Steg | NÄR | HUR (regel-ID v54, kort) | VAR | STATUS |
|---|---|---|---|---|
| Underlag | Operatören skapar ett uppdrag (kund, nät, läge V eller VH, syfte, objekt, period) och laddar upp evidens: kundavtal, nätavtal, tjänsteavtal och, vid ombud, `transport_mandate`. | Endast granskad och aktuell evidens ger rätt (SF-08, KRAV-575BDDA). | `lib/ediel/services/administration.ts:15-38`; `lib/ediel/services/evidenceReview.ts:9-43`; `MIG/20260930184042_ediel_service_administration_commands_v1.sql:69-81` (ombudsmandat krävs när en transportrelation finns) | OK |
| Periodbeslut | När begäran skapas. Begärandedagen fryses i Stockholmstid. | Z13V: start högst 3 år bakåt eller från nätavtalets start, och senast idag. Z13VH: start och slut senast igår (H 26B §11.3, REV5-FLOW-03). | `MIG/20261001043917_ediel_service_source_network_period_timing.sql:186-205`; `lib/ediel/rulebook/deadlinePolicy.ts:364-384` | OK |
| Nätavtalets start saknas | Begäran när nätavtalets datum inte finns i evidensen. | KRAV-575BDDA: nätets bekräftelse får fastställa perioden. | Samma fil `:217-222`: kräver `permission_network_contract_start`, annars hålls begäran | **FEL**, D-Z13-NATAVTALSSTART (nytt) |
| Senare avtalad start (EIFS-fallet) | Z13V med start efter idag. | Rapportering från ett senare startdatum enligt tillståndet (EIFS 12:8). | `deadlinePolicy.ts:381-382`; SQL `:197` | FEL, D-Z13-FRAMTIDSSTART |
| Spärr mot upprepning (21 dagar) | Ny Z13 inom 21 dagar efter en begäran som kunden inte godkänt. | TE-09, ES-15: Z13 som inte godkänts får begäras igen först efter 21 dagar. | `MIG/20260930184042…sql:333-347` (återanvänder bara aktiva statusar, annars skapas en ny begäran direkt) | **SAKNAS**, V2-Z13-21D |
| Återanvändning | Samma kund, nät, läge, syfte och omfång. | En marknadsbegäran per kund och scope. | Samma fil `:333-347` | OK |
| Bygg | Efter `request_access`. | 23-DGI-PRODAT, E2SE6A, NAD+FR = juridisk DGI, UNB = transport. F223 S17 (V) eller S18 (VH), F513 = E19, ingen 249. | `lib/ediel/flows/prodatServicePermission.ts:17-68`; `lib/ediel/intent/renderers/servicePermission.ts:45-87`; test `ediel-p-06-z13-birth-date` | OK |
| Sändning | Utkorgen (SMTP/S-MIME). Kontroll att rutten hör till samma bolag och juridiska ESCO. | — | `prodatServicePermission.ts:36-41`; `lib/cis/db-outbound.ts:262-264` | OK |
| Kvittens in (CONTRL och APERAK) | Inom 30 minuter från nätet. | V30-DGI-13: BGM 27 med ERC 100 är ogiltig. V30-DGI-10: bara ERC 40, 41, 42 och 100 gäller. | `lib/ediel/ack/inboundAckOutcome.ts:105-137`; `lib/inbound-mail/canonicalInboundAckStatusUpdater.ts:25-32,306-451` | 27/100: OK. ERC 43: **FEL**, D-ACK-ERC-KATALOG (nytt; prov: e-postvägen klassar ERC 43 som negativ och avvisar Gridex egen Z13) |
| Påtal vid utebliven kvittens | Inom 3 vardagar. | EIFS-D-01-04-003 | `lib/ediel/sla/createAckTimers.ts:25-38` (bara 30 minuter) | SAKNAS, G-BEVAKNING-PATAL |
| Kundinformation | Efter positiv APERAK. | KRAV-8248C6D: informera kunden om att godkänna på nätets Mina sidor. | `lib/ediel/permissions/permissionStateMachine.ts:38-39` (bara tillståndsbyte) | **SAKNAS**, D-KUNDINFO-MINASIDOR (nytt) |
| Bevakning av svar | 21 dagar för Z14 (TM-ESCO21) och en intern påminnelse efter 24 timmar. Ägaren har beslutat att 24 timmar är avsiktligt. | H §11.3 | `lib/ediel/businessExpectations.ts:31-46`; `lib/inbound-mail/inboundOverdueMonitor.ts:43,108-126` | OK |
| Avgift till nätet | Vid varje Z13-åtgärd. | KRAV-CBDE568 | Ingen kodväg | SAKNAS, D-AVGIFT-DGI [avfärdat] (nytt, lågt) |

### 1B. Svar: nätet skickar Z14V, Z14VH eller Z14N till Gridex

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| Mottagning och tenant | Via IMAP. | Den juridiska mottagaren tas från NAD+DO och transportmottagaren från UNB. Båda verifieras mot bolagets identitet och roll (TEN-05/06). | `lib/inbound-mail/inboundTenantResolver.ts:136-162`; `lib/ediel/tenant/resolveInboundTenant.ts:442-507` | OK (prov `ut_tenant.txt`: Z14 till ett företrätt bolag går till rätt bolag) |
| Parsning och fältkontroll | Direkt vid mottagning. | Kodlistor 217, 222 och 513, entydighet, 233 = 209 | `lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:303-304` (kontrollerna körs bara utgående) | FEL, V2-Z14-MOTT |
| | | F205 i framtiden ska ge fel. | `lib/ediel/prodat/prodatDateFields.ts:53-59` | FEL, V2-205 |
| | | F260 ska vara treställig och känd. | `prodat26AFieldMatrix.ts:88` | FEL, V2-260 |
| | | Saknad F316 | `prodat26AFieldMatrix.ts:101` | V2-316: falskt positivt (kluster) |
| Korrelation mot egen Z13 | Före effekt. | LI, kund och läge ska matcha. Konstaterat fel ger 42/226 (Z1314-K-LI-WRONG). | `lib/ediel/prodat/prodatPriorPermissionFlow.ts:63-96` | **FEL**, V2-KORRELATION (prov: fel LI ger `internal_review`). Tenant: kandidater från andra bolag ignoreras (prov). |
| Okänd anläggning | — | 40/A903 105 (Z1314-K-AREA-NOTFOUND) | `receivedZ14ReportingContext.ts:129-135` (`local_unknown`) | FEL, E-A903-KODER |
| Skyddad rapporteringskontext | Z14 utan färsk kvalificerad källa. | V30-DGI-28 | `receivedZ14ReportingContext.ts:64-135` | OK |
| Treveckorsregeln | Fält 326 mot tidpunkten för Z13. | Godkännande inom 3 veckor (D11/E12) | `lib/ediel/prodat/parser.ts:175` | FEL MOT BESLUT, G-Z13-TREVECKOR |
| Beslut och effekt | Efter kvalificering. | V: aktivt tillstånd, sites med start och slut. N (A13/A76): nekat utan rättighet (V30-DGI-R02). | `MIG/20261001044351_ediel_partial_permission_source_effects.sql:139-150`; `lib/ediel/permissions/z14HandleResponse.ts:9-15` | OK |
| Kvittens ut | Inom 30 minuter. | BGM 34 och ERC 100 per objekt, eller blandat svar med egna fel (Z1314-K-ACK-PARTIAL). | `lib/ediel/prodat/prodatAckMessageFunction.ts:20-78`; `lib/ediel/flows/receivedProdatStructuralAcks.ts:49-60` | OK (prov: BGM+++34). Ett blandat svar kräver handläggningens effektkvitto. |
| Rätt till data (grant) | Efter godkänd site. | Bara godkänd del ger rätt (KRAV-8248C6D, SF-08). | `MIG/20261001043917…sql:140-147` | OK |
| Leverans till förmånstagare | Vid läsning och vid köad export. | Grant och källa prövas på nytt vid varje användning (SF-08). | `MIG/20261005101500_ediel_beneficiary_export_jobs.sql:120-175`; `app/api/ediel/beneficiary/series/[seriesId]/route.ts:10-27` | OK |
| E66 inom en vecka efter godkännande | Nätets frist enligt EIFS 12:8. | DGI-DELIVERY-SLA | Ingen Gridex-bevakning av utebliven E66 | UTANFÖR (nätets skyldighet). En bevakning saknas men krävs inte av raden. |
| VH när V är aktivt | Z13VH sänds medan V löper. | DGI-VH-OVERLAP, V30-TID-KÄLLA-03 | Kompatibilitet per läge (`MIG/…administration_commands_v1.sql:333-347`); VH-revision `MIG/20261012212000_ediel_vh_history_delivery_sc023.sql:120-160` | OK. Iakttagelse: revisionen visar `missing_values` om nätet klipper historiken vid V-start men inte klipper 321. |

### 1C. Avslut: Gridex skickar Z18V, nätet skickar Z15V, Z15VH eller Z15C

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| Utlösare för Z18 | Så snart ESCO:s kundavtal upphört. | TF-25, KRAV-78337AA | `lib/ediel/services/commands.ts:4-15` (`end_assignment` ger `market_termination_required` men ingen uppgift); `deadlinePolicy.ts:146`; `businessExpectations.ts:43` (ingen timer för Z18) | **SAKNAS**, D-Z18-UTLOSARE (nytt) |
| Bygg Z18 | På uttryckligt kommando. | Avslutsorsak B77–B80. E37 får inte användas i Z18. | `evidenceReview.ts:9`; `servicePermission.ts:69` | FEL, V2-Z18-E37 |
| | | 327 i format 203 och fast UTC+1 (E19, FT-15) | `lib/ediel/prodat/render/dates.ts:1-4` | OK |
| Grants vid avslut | `end_assignment` | Återkallelse verkställs omedelbart (SF-08). | `MIG/…administration_commands_v1.sql:324-326` | OK |
| Mottagning av Z15 och kontroll | Inkommande. | F260 bara närvaro | — | FEL, V2-260 |
| | | Extra C829 | — | FEL, V2-Z15-C829 |
| | | 327 som period ska ge 40/109 (Z1518-K-F327-PERIOD) | Fältmatrisen avvisar utan APERAK-plan (prov) | **FEL**, D-327-PERIOD-109 (nytt) |
| | | Okänt objekt eller obunden part ska ge 40/105 eller 40/107 | `prodatPriorPermissionFlow.ts:92` (`internal_review`, prov) | FEL, E-A903-KODER |
| | | Fel 311 (Z1518-K-DGI-ROUTE) | `lib/inbound-mail/prodatAssignedHeaderRejectionIntake.ts:24-33` (311-svar bara för Z04) | FEL, V2-311-312 (prov: `manual_review` utan APERAK) |
| Korrelation | Z15V/VH mot egen Z18 eller aktivt tillstånd. Z15C mot tidigare Z15. | Punkt, tillstånds-id, 327, LI och läge ska matcha. | `prodatPriorPermissionFlow.ts:72-93`; `MIG/20261001044351…sql:150-172` | OK. **FEL** för DTM+693 i Z15C: värdet jämförs aldrig (FT-17-LUCKA), D-Z15C-693 (nytt). Saknad korrelation ger 42/226 eller 42/325 i stället för intern granskning: FEL, V2-KORRELATION. |
| Effekt och tider | Efter kvalificering. | Separata fält för beslut, 327, rapportgräns och ankomst. Stopp vid nästa dygnsskifte (EIFS 12:10, R-Z15-X-001). | `MIG/20261001044351…sql:186-199` (`end_at = least(end_at, 327)`) | Fälten: OK. Dygnsskiftet: **FEL**, D-Z15-DYGNSSKIFTE (nytt) |
| Kvittens ut | Inom 30 minuter. | BGM 34 (Z15-Z18-APERAK-F-A204); blandat svar 100 + 41/325 (Z1518-K-ACK-PARTIAL) | Se 1B | OK |
| Rättad inflyttning | Nätet korrigerar inflyttningsdatum. | Ursprungligt godkännande ligger kvar; ny Z13 vid framflyttning; Z15C kräver bundet avslut (REV5-FLOW-04, V31-BESLUT-07) | `MIG/20261001044351…sql:160-172`; inga andra skrivare av tillståndsdatum | OK |

---

## Flöde 2. Energidelning

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| Som elhandlare (DDQ): anmälan, register och avdrag per kvart | Från 2027-01-01. | Lagkrav för elleverantören. Ägaren beslutade 2026-12-06/07 att det hanteras manuellt från 2027-01-01. | Systemet håller: `lib/ediel/core/futureCapabilityPolicy.ts:16-21` kastar `EDIEL_ENERGY_SHARING_HELD`; `lib/ediel/rulebook/guideRegistry.ts:15-23` | SAKNAS i koden, men det följer ägarbeslutet om manuell hantering (V2-ED-DDQ, G-ENERGIDELNING-ANMALAN). Ett manuellt register eller avdragsunderlag finns inte heller i koden, så rutinen ligger helt utanför systemet. |
| Som DGI: S17 för energidelning (jan–mar 2027) | 2027-01-01 till 2027-03-31. | P 26.A §2.3 s. 35: kvart, produktion, S18 förbjuden. | `guideRegistry.ts:15-23` (`activation: 'held'`). En mottagen S17 kan inte skiljas från vanlig datadelning (`futureCapabilityPolicy.ts:9-14`). | SAKNAS (hålls), V2-ED-DGI |
| Som DGI: S19 och Z13S/Z14S/Z15S/Z18S (27.A) | Från 2027-04-01. | P 27.A r1 | Inget E2SE7A. En mottagen S19 ger 42/A904 223. | SAKNAS, G-S19-ENERGIDELNING-PRODAT och 27A-GLOBAL |

---

## Flöde 3. Tenant och ombud

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| Ediel-id per bolag | Alltid. | Ett juridiskt Ediel-id och en aktör per bolag och miljö; roller per aktör (DDQ `electricity_supplier`, DGI `energy_service_company`). | `lib/ediel/tenant/tenantEdielIdentity.ts:145-194` | OK |
| Transportombud | Bolag med relationen `ediel_transport_agent`. | UNB bär ombudets id och NAD+FR/DO det juridiska bolaget (V30-DGI-K01). Ombudet ska ha ett separat id. | `tenantEdielIdentity.ts:161-193` | OK |
| Ombudets avtal | Från 2027-01-01 (AVTAL/5686). | Ombud bara för aktörer med EDI-avtal; Svk:s förhandsgodkännande; ny AGT inom två veckor vid byte av ombud (OM-06-LUCKA, OM-06-SVAR). | Relationen saknar avtalsfält. `lib/ediel/testing/retestInvalidation.ts:18` (`ombud_status_change` anropas aldrig). | **SAKNAS**, D-OMBUD-AVTAL (nytt) |
| Routning av inkommande PRODAT/UTILTS | Vid IMAP-mottagning. | Bolaget väljs bara om NAD+DO/MR, UNB-mottagaren och rollen verifieras mot exakt ett bolag. Brevlådan får inte styra valet. | `resolveInboundTenant.ts:469-507` | OK (prov: Z14 till ett företrätt bolag går till det bolaget; UNB direkt till bolagets eget id eller saknad DO ger `unassigned`) |
| Routning av inkommande CONTRL/APERAK | Vid IMAP-mottagning. | Kvittensen ska bindas till sitt original. | E-postvägen: `lib/inbound-mail/inboundTenantResolver.ts:74-116,145-162`, där marknadsaktören sätts till UNB-mottagaren. Kärnvägen `lib/ediel/core/tenantResolver.ts:346-414` använder bara referenser. | **FEL**, D-TENANT-ACK-OMBUD (nytt, se nedan) |
| Bindning i korrelation | Z14/Z15 mot egen Z13/Z18. | Endast kandidater från samma bolag och miljö. | `prodatPriorPermissionFlow.ts:76` | OK (prov: Z13 från annat bolag ignoreras) |
| Utgående rutt | Vid bygget. | Rutten ska höra till bolaget; juridisk ESCO kontrolleras. | `lib/cis/db-outbound.ts:262-264`; `prodatServicePermission.ts:39` | OK |
| Data till förmånstagare (annat bolag) | Läsning och export. | Medlemskap, behörighet `metering.read`, aktuell grant och källa | Export-SQL `:96-104`, `:120-175` | OK |

### Var tenant-isoleringen kan brista

1. **D-TENANT-ACK-OMBUD (nytt, MEDEL, prövat).** CONTRL och APERAK routas i e-postvägen på UNB-mottagaren, eftersom bara PRODAT och UTILTS läser en juridisk NAD (`resolveInboundTenant.ts:105-136`). Id 21660 är både Gridex juridiska id och ombudets transport-id. Provet `ut_tenant.txt` visar två följder:
   - En CONTRL för ett företrätt bolag X, med känd referens, blir `ambiguous` (kandidaterna Gridex och X). Kvittensen går då till manuell hantering, och alla kvittenser till företrädda bolag fastnar i e-postvägen.
   - En CONTRL vars referens inte finns blir `resolved` till **Gridex eget bolag**. X:s kvittens med referenser och motpart sparas då under Gridex tenant.

   Kärnvägen (`core/tenantResolver.ts:346-414`) gör rätt: kvittensfamiljer löses bara via originalreferenser. De två lösarna är alltså inkonsekventa. APERAK bär NAD+FR och NAD+DO, men e-postvägen läser dem inte.
2. **D-ACK-ERC-KATALOG.** Statusuppdateringen för inkommande kvittenser kör inte guiden. En APERAK med en kod som inte används i Sverige (ERC 43) markerar Gridex egen Z13 som avvisad. Det är ingen läcka mellan bolag men ger fel status i rätt bolag.
3. **Diagnostiskt ägarskap (TROLIG, LÅG, inte prövat mot RLS).** `core/tenantResolver.ts:241-268` sparar ett ouppklarat ärende med `company_id` = meddelandets tidigare ledtråd och `suggested_matches` med andra bolags bevis. Om ledtråden är fel kan det bolaget se uppgifter om andra kandidatbolag.
4. **Identitet prövas mot nu, inte mot meddelandets tid** (`resolveInboundTenant.ts:478-480`). Om ombudsrelationen byts innan ett meddelande bearbetas hålls meddelandet. Det felar slutet och läcker inte.
5. **Mindre:** när en meddelandekod är okänd blir `expectedRoles` tom och rollkontrollen hoppas över (`resolveInboundTenant.ts:481-491`). En PRODAT med okänd kod kan då routas utan rollbevis.

Det som fungerar: brevlådan får inte styra bolagsvalet (`resolveInboundTenant.ts:370-387, 499-503`). Kunder är bundna med en sammansatt främmande nyckel (company_id, id). Korrelation, export och grants filtrerar på bolag.

---

## Sammanfattning

ut2_D.tsv har 62 rader, en per id, med följande utfall:

| Utfall | Antal |
|---|---|
| OK | 31 |
| FEL | 12 |
| SAKNAS I KODEN | 7 |
| UTANFÖR | 12 |
| FEL MOT BESLUT | 0 |
| AVVIKELSE MOT GRIDEX-KRAV | 0 |
| EJ PRÖVAD | 0 |

FEL per säkerhet: HÄRLEDD 11 och KÄLLA 1.

**Viktigaste nya felen**
1. D-TENANT-ACK-OMBUD: CONTRL/APERAK till bolag som Gridex företräder routas fel i e-postvägen. De blir tvetydiga, eller hamnar hos Gridex eget bolag när referensen inte hittas. Prövat med prov.
2. D-ACK-ERC-KATALOG: en inkommande APERAK med ERC utanför 40/41/42/100 avvisar Gridex egen Z13 (V30-DGI-10). Prövat med prov.
3. D-Z13-NATAVTALSSTART: ingen Z13 kan skickas när nätavtalets startdatum är okänt, trots att nätet får fastställa perioden (KRAV-575BDDA).
4. D-Z18-UTLOSARE: ingen utlösare eller bevakning för Z18 när kundavtalet upphör (TF-25, KRAV-78337AA).
5. D-OMBUD-AVTAL: inget krav på EDI-avtal eller Svk-godkännande för ombudet, och ingen ny AGT vid byte av ombud (OM-06).
6. D-327-PERIOD-109: 327 som period avvisas utan APERAK, i stället för 40/109.
7. D-Z15-DYGNSSKIFTE: rapporteringen stoppas vid 327-tidpunkten, inte vid nästa dygnsskifte.
8. D-Z15C-693: DTM+693 i Z15C jämförs inte med originalet.
9. D-KUNDINFO-MINASIDOR och D-AVGIFT-DGI [avfärdat] saknas (lågt).

**Tidigare kluster som bekräftas för raderna:** V2-KORRELATION och E-A903-KODER (bekräftade med prov), V2-311-312, G-BEVAKNING-PATAL och G-PROVREGISTER (AGT E5/E6 förväntar positiv APERAK).

**EJ PRÖVAD:** inga rader. Alla rader som tidigare var EJ PRÖVAD kunde avgöras med kod, prov eller rollavgränsning. Tolv rader är UTANFÖR eftersom de är nätets skyldigheter: AGT N9–N12, EIFS 7 kap., rapportfrister och Z15-sändning.

Följande kunde inte prövas körbart och bygger på kodläsning:
- SQL-RPC:erna (timing, Z15-effekter, export) kördes inte mot en databas.
- RLS för `ediel_unresolved_items` i punkt 3 ovan prövades inte.


---

## <a id="e"></a>Flödeskarta område E: APERAK för PRODAT och UTILTS

Kod: WT = origin/main f7d0e58 (ingen ändring i lib/ediel sedan 2137cb87). Alla sökvägar nedan är relativa till WT. Egna prov finns i `granskning2/E/prov/` (`*.probe.ts`, utdata i `*.out`) och körs med `PROBE=<fil> OUTF=<ut> npx vitest run --config granskning2/E/prov/vitest.probe.config.mjs` från WT. Inga filer i repot eller WT har ändrats.

Roller: Gridex är DDQ och DGI (Ediel-id 21660) och ombud. Gridex skickar bland annat PRODAT Z01, Z03, Z08, Z13 och Z18 samt UTILTS E73, och tar emot PRODAT Z02, Z04, Z05, Z06, Z10, Z14 och Z15 samt UTILTS E66, E31, S02, S03, S05 och ERR.

Statusord: OK, FEL eller SAKNAS. Kluster-ID är från `KLUSTER.tsv`; nya fynd i den här granskningen har prefixet `E2-`.

---

## Flöde 1. Mottagen APERAK på Gridex meddelanden

Nätet (eller annan motpart) skickar APERAK på ett PRODAT eller UTILTS som Gridex har sänt. Gridex svarar med CONTRL på APERAK:n (aldrig APERAK på APERAK), kopplar den till originalet och uppdaterar ärendet.

| Steg | NÄR | HUR (regel-ID, kort regel, källa) | VAR i koden | STATUS |
|---|---|---|---|---|
| 1. Mottagning | Motparten ska kvittera inom 30 min från sin mottagning (EIFS 2025:1 1 kap. 4 §; BD-03). Giltigt nu. | Mail hämtas, dedupe på mailbox-id och UNB/0020, familj APERAK ur UNH. Redan sparat kvitto spelas upp utan ny effekt. | `lib/inbound-mail/edielMailboxPoller.ts`; `lib/ediel/core/dedupe.ts:60-100`; `lib/ediel/core/canonicalMessage.ts:92-100`; `lib/ediel/flows/inboundProcessing.ts:968-975` | OK |
| 2. Syntax och CONTRL | Direkt vid mottagning. | REK-018: syntaxfel i mottagen kvittens ger negativt CONTRL (T 24.A r7 s. 12). Okänd UNH-katalog hålls utan kvittens. | `lib/ediel/core/syntaxValidator.ts:72-126`; `lib/ediel/flows/inboundProcessing.ts:1001-1060` | OK (REK-018). Observation: okänd meddelandetyp ger grammatik `not_applicable` och positivt CONTRL (område A). |
| 3. Parsning och utfall | Direkt. | PRODAT-APERAK (D96A/E2SE6A): BGM/1225 27 = hela meddelandet avvisat, 34 = behandlat; ERC 100 = godkänt objekt, annat ERC = fel. UTILTS-APERAK (D04A/E5SE5A): BGM 312 positiv, 313 negativ. Annat 1225 klassas `invalid` och ger inte negativt CONTRL (V32-AK-APP-BGM-INVALID, P s. 92/100). | `lib/ediel/ack/inboundAckOutcome.ts:30-160` | OK |
| 4. Korrelation | Direkt. | Avsändare/mottagare i UNB och NAD ska vara spegelvända mot originalet, samma BPI, RFF+ACW = originalets BGM/1004 (A255). Varje RFF+LI måste finnas i originalet; objekt matchas på LI och RFF+Z07 (A209/A226) och exakt en träff krävs. Positivt objektsvar utan LI är förbjudet (V32-AK-APP-BAD-OBJECT, P s. 92, 107). UTILTS: DOC = originalets BGM, RFF+ACW måste vara egna IDE; positivt svar kräver ACW. | `lib/ediel/flows/inboundAckProcessing.ts:185-193`; `supabase/migrations/20260930170932_ediel_inbound_ack_source_atomic_authority.sql:100-126`; `supabase/migrations/20260930231746_ediel_native_prodat_ack_immutable_scope.sql:17-40`; `supabase/migrations/20261001140000_ediel_inbound_prodat_physical_outcome_owner.sql:60-72`; `supabase/migrations/20261202160020_ediel_ack_authority_accepts_canonical_receipt_status.sql:50-70` | OK |
| 5. Beslut och effekt i ärendet | Direkt när kvittensen är korrelerad. | Kvittensen skrivs oföränderligt per omfattning (meddelande eller objekt). BGM 27 eller negativt CONTRL gör originalet `failed`. När både CONTRL och APERAK finns och allt är positivt blir originalet `acknowledged`. CONTRL-status sätts bara av faktiskt CONTRL (FW-09, T s. 18). Negativ kvittens sätter leverantörsbytet till `failed`; slutlig positiv kvittens sätter det till `submitted`. Ej kopplad kvittens ger händelse "Kräver manuell kontroll". | `supabase/migrations/20261202160020_...sql:50-100` (final_ack, source_accepted); `lib/ediel/flows/inboundAckProcessing.ts:297-400` (byte), `:400-442` (nätägarbegäran), `:465-520` (okopplad) | OK |
| 6. Kvittens | Inom 30 min. | Gridex skickar CONTRL på mottagen APERAK, ingen APERAK. | `lib/ediel/flows/inboundProcessing.ts:1026-1060` | OK |
| 7. Bevakning | Från egen sändning. | Saknat CONTRL eller APERAK visas som `awaiting_contrl`, `awaiting_aperak` eller `ack_overdue` i kontrolltornet. Z04 efter egen Z03 bevakas inline. EIFS-påtal inom tre vardagar vid utebliven kvittens (V46-B05, V46-SV-ANKOMST-APERAK) saknas. Z04L inom 24 h från 2027-01-01 (BD-03-LUCKA, BP-03, TD-07) saknas i fristdata; bevakningen räknar 24 h från mottagen APERAK utan datumstyrning. | `lib/ediel/core/ackPolicy.ts:360-380`; `lib/ediel/operations/controlTower.ts:446,583`; `lib/inbound-mail/inboundOverdueMonitor.ts:42,82-89`; `lib/ediel/rulebook/deadlinePolicy.ts:95-107` | OK för status. SAKNAS: påtal 3 vardagar (G-BEVAKNING-PATAL). FEL från 2027-01-01: Z04L 24 h (G-Z04L-24H, C1-Z04-BEVAKNING). |
| 8. Det som sparas | – | `gridex_ack_authority.source_correlations` och `scope_outcomes` (oföränderliga), originalets `contrl_status`, `aperak_status`, `status`, `failure_reason`, händelser på bytet. | SQL ovan; `lib/ediel/flows/inboundAckProcessing.ts:195-207` | OK |

Nätets egna skyldigheter i samma kedja (VD01-115, V22-EU-02, TD-07 nätdelen, V32-AK-Z04A-MOVE-*, -PRODUCTION, -C-REISSUE) är UTANFÖR.

---

## Flöde 2. Sänd APERAK på mottagna PRODAT och UTILTS

Nätet (eller BRP för S05) skickar PRODAT eller UTILTS till Gridex. Gridex svarar med CONTRL (syntax) och APERAK (applikation), för UTILTS ibland UTILTS-ERR (funktion) i stället för APERAK.

| Steg | NÄR | HUR (regel-ID, kort regel, källa) | VAR i koden | STATUS |
|---|---|---|---|---|
| 1. Mottagning och dubbletter | Frist 30 min räknas från Gridex mottagning (`message_received_at`). | Dedupe på mailbox-id och avsändare + UNB/0020. Återanvänt UNB/0020 ska ge negativt CONTRL (T s. 24, beslut D12/E11). Koden ger PRODAT-APERAK 40/103 "Dubblett av meddelandet" med alla RFF+Z07/LI under ett ERC; UTILTS-dubbletter hålls utan kvittens. Återanvänt UTILTS 203/505 (nytt UNB) ger 42/203 eller 42/505 (U-K-122-1-08, U-K-123-1-09). Återanvänt PRODAT BGM/1004 med nytt UNB betraktas som nytt original. | `lib/ediel/core/dedupe.ts:60-100`; `lib/ediel/orchestrator/autoAckOrchestrator.ts:36-52`; `lib/ediel/inbound/duplicateResponses.ts:26-80`; `lib/ediel/utiltsEngine.ts:487-505` | FEL (A-UNB-DUBBLETT, E-DUBBLETT-SG4). OK för UTILTS 203/505. |
| 2. Syntax och CONTRL | Direkt. | Syntax ger CONTRL 1 eller 4. Okänd UNH-katalog (0051/0052/0054) ger grammatik `unavailable`; meddelandet hålls utan CONTRL och utan APERAK (U-K-121-1-05..07). | `lib/ediel/core/syntaxValidator.ts:72-126`; `lib/ediel/flows/inboundProcessing.ts:1001-1060` | OK för vanlig syntax. FEL: E2-UNH-KATALOG (ny). |
| 3. Mottagare och tenant | Direkt. | Fel juridisk mottagare (NAD+DO, 208) eller fel subadress ska ge negativ APERAK (P s. 90; WD-17, V31-AK-A-SUB). Koden ger positiv APERAK för fel NAD+DO och stoppar utan APERAK vid olöst routing. | `lib/ediel/tenant/resolveInboundTenant.ts:91-136,196-215`; `lib/ediel/flows/inboundProcessing.ts:1103-1117` | FEL (E-FEL-MOTTAGARE-208) |
| 4. Version och policy | PRODAT 26.A till 2027-03-31, 27.A (E2SE7A) från 2027-04-01 med två veckors överlapp (T §1.4). UTILTS 25.A-5 från 2026-10-01 med 25-A-3 t.o.m. 2026-10-14. | Profil väljs ur UNH/0057 och datum. Okänd UTILTS-version eller BPI kastar undantag i stället för 42/312 eller 42/311. Z04A (Z26) kräver bilateral förmåga och hålls annars för manuell granskning utan APERAK, fast P §2.6 bara kräver avtal för "övrig" användning. Z25 (H) kräver bilateral förmåga; Z04H har egen gren för fysiska fältfel, Z05H saknar den. | `lib/ediel/rulebook/guideRegistry.ts:128-155,278-317`; `lib/ediel/utiltsEngine.ts:1096-1100`; `lib/ediel/rulebook/utiltsApplicationReference.ts:152`; `lib/ediel/rulebook/prodatSubtypeRegistry.ts:55-57`; `lib/ediel/core/runtimeDecision.ts:560-580,935-1060`; `lib/ediel/flows/inboundProcessing.ts:536-544` | FEL: 27A-GLOBAL (E2SE7A saknas), F-311, F-312, E2-Z04A-BILATERAL [avfärdat] (ny), E2-Z05H-FALTFEL (ny). OK: UTILTS övergångsfönster, Z04H. |
| 5a. Validering PRODAT | Direkt. | Fältmatris R/D/O/– (P §2.2), datumformat, kodlistor och korrelation enligt Bilaga 4. Fungerar: saknat R-fält (41), datumformat (42/210, 302, 326, 327), 306, 323, 324, 506, 213 < 0, tomma 226/228/231/232/234, saknad NAD+IT. Saknas: 205 i framtiden; kodlistor 217, 220, 222, 242, 254, 259, 310, 513 (Z14); 214/218 > 0; 233 = 209; 227 kontrollsiffra; 262 och 207 mot Ediel-registret (A903 110); 260 och 319 i mottagarens system; 209/226/260 mot egen Z03/Z01/Z13/Z18. Utelämnad 313 avvisar hela meddelandet (41/313). Fält som inte används (–) avvisas inte, utom extra C829 i Z15. | `lib/ediel/prodat/prodat26AFieldMatrix.ts:39-115`; `lib/ediel/rulebook/fieldMatrix.ts:617-760`; `lib/ediel/prodat/prodatHeaderDateRejection.ts:31-36`; `lib/ediel/prodat/prodatPriorPermissionFlow.ts:63-101`; `lib/ediel/flows/inboundProcessing.ts:733-788` | FEL: E-F205-FRAMTID, V2-KODLISTA-MOTT, C2-217-254-KOD, V2-Z14-MOTT, V2-227, V2-260, V2-KORRELATION, E-A903-KODER, E-F313-UTELAMNAD, V2-Z15-C829, E2-PRODAT-BILAGA4 (ny), E2-Z04L-KORRELATION (ny) |
| 5b. Validering UTILTS | Direkt. | Rubrik (headerGuide), fältmatris (bara närvaro och X), nätområde (3 tecken, SVK, 260), 209/533 GS1 och 9/89, IDE+24, decimaler, enhet. Funktionsfel (E-koder) ger UTILTS-ERR i stället för APERAK (U §5). Saknas: värde- och kodkontroller i Bilaga 1 för transaktionens NAD, LIN/3055, PIA 7143/1131/3055, STS+7 1131/3055 och 223-lista, CCI/CAV 3055 och koder, SEQ ej blankt, RFF MG/SE/AES och GS1 för SE, QTY/6063, SG11 DTM och STS+8, SG12, MOA/PRI/CUX, 508 mot 2379 (utom S02), framtidskontroll för 245/512/532/530. Mottagen UTILTS-ERR prövas inte alls. | `lib/ediel/utilts/headerGuide.ts:11-229`; `lib/ediel/utilts/fieldMatrixProjection.ts:48-58,129-141`; `lib/ediel/utiltsEngine.ts:527-700`; `lib/ediel/utilts/quantityPrecision.ts:25-64`; `lib/ediel/utiltsEngine.part-1.ts:1140-1150,1473-1485` | OK för det som finns. FEL: E2-UTILTS-BILAGA1 (ny), E2-UTILTS-FRAMTID (ny), F-223, F-254-513, F-506, F-511, F-VILLKOR, F-ERR-MOTTAG, F-264, F-OANVANT-X |
| 6. Felkodsval | Direkt. | PRODAT: ERC 41 = saknas, 42 = fel innehåll, A904 = fältnummer, A905 = "<fältnamn> saknas" eller "Felaktigt <fältnamn> <värde>", max 70 tecken, ett ERC per fel (P §3.3 s. 92–96). ERC 40 + A903 används bara för 103 (dubblett) och 109; 100, 102, 104–108 och 110 genereras inte (AP-PRODAT-A903, V31-AK-A903-*). A905 för 227 skrivs "Kund-id" (TGT: "kund-id"). Reservgren ger ERC 40 med A903 "40". UTILTS: ERC 41/42 med A904 och "MANDATORY FIELD MISSING" eller "INCORRECT DATA <värde>". | `lib/ediel/prodat/prodatDiagnosticProjection.ts:12-71`; `lib/ediel/prodat/prodatAperakText.ts:5-80`; `lib/ediel/prodat/prodatFieldDiagnostic.ts:24,120`; `lib/ediel/aperakEngine.ts:156-195`; `lib/ediel/utiltsEngine.part-1.ts:1487-1500` | OK för 41/42. FEL: E-A903-KODER, E-A905-KUNDID. |
| 7. BGM 27/34 | Direkt. | BGM 27 när hela PRODAT avvisas (huvudfel 202/204/206/311/313 eller bruten LIN-sekvens, Svk3); BGM 34 när objekten behandlats, med ERC 100 + "OK" + RFF+Z07/LI per godkänt objekt. Guiden stoppar fel kombination (V22-C-K10-LUCKA). UTILTS: BGM 312/313. | `lib/ediel/prodat/prodatAckMessageFunction.ts:24-168`; `lib/ediel/rulebook/ackGuidePolicy.ts:20,205-230`; `lib/ediel/aperakEngine.ts:276` | OK |
| 8. Bygg | Direkt. | PRODAT: `APERAK:D:96A:UN:E2SE6A`, DTM+137 (A205), DTM+178 (fast UTC+1), RFF+ACW, NAD FR/DO speglade, ERC/FTX, RFF+Z07/LI. DTM+137 byggs i `Europe/Stockholm` med sommartid i stället för fast UTC+1 (FK-AP-PRODAT-A205). UTILTS: DTM+137 och DTM+735 +0100, DOC, NAD MS/MR och underordnad roll. DOC får alltid 1131=SVK (AP-UTILTS-A503) och ogiltig underordnad roll kopieras (AP-UTILTS-A509, beslut E38). | `lib/ediel/aperakEngine.ts:121-134,296-350,481-490` | FEL: E-DTM137-SOMMARTID, E-UTILTS-DOC-SVK, E-UTILTS-A509-ROLL. Övrigt OK. |
| 9. Regeln om först sänd | Före sändning. | Ett slutligt utfall per original och omfattning får inte ändras; positivt efter negativt (eller tvärtom) blockeras. Kvarhållen positiv objektkvittens återanvänds. | `lib/ediel/decisionEngine.ts:518-530`; `lib/ediel/flows/receivedProdatStructuralAcks.ts:28-40`; SQL `ack_immutable_scope_outcome_conflict` i `supabase/migrations/20260930170932_...sql` | OK |
| 10. Sändning | Inom 30 min. | Beslut TR-09 (2026-12-06/07): kvittenser CONTRL/APERAK för PRODAT sänds utan S/MIME, med TLS. Koden kräver S/MIME i produktion för alla familjer om inget godkänt undantag finns; saknat mottagarcertifikat stoppar kvittensen. | `lib/ediel/transport/index.part-2.ts:473-491`; `supabase/migrations/20261006205324_ediel_production_all_family_smime.sql` | FEL MOT BESLUT TR-09 (A-SMIME-KVITTENS) |
| 11. Bevakning | 30 min från mottagning; varning 20 min, kritisk 25 min. | En klocka per mottaget meddelande med kvittenskrav; ingen mätning från avsändarens sändtid. | `lib/ediel/specRegistry.ts:49`; `lib/ediel/sla/createAckTimers.ts:24-39`; `lib/ediel/sla/ackTimerCompletion.ts:16-70` | OK för 30 min. FEL (låg): A-KVITTENSKLOCKOR (ankare). |
| 12. Det som sparas | – | Utgående APERAK som `ediel_messages` (direction outbound, `related_message_id` = originalet), kvittenskedja och ACK-timer; för UTILTS transaktionsdisposition per IDE. | `lib/ediel/flows/inboundProcessing.ts:154-215,565-600` | OK |

---

## Sammanfattning

**Del 1, `ut2_E.tsv` (244 rader):** OK 108, FEL 106, SAKNAS I KODEN 5, UTANFÖR 25, FEL MOT BESLUT 0, AVVIKELSE MOT GRIDEX-KRAV 0, EJ PRÖVAD 0.

**Viktigaste nya fel (E2-):**
1. **E2-UTILTS-BILAGA1 och E2-UTILTS-FRAMTID:** mottagen UTILTS prövas i stort sett bara för närvaro. Felaktiga koder och kvalificerare (NAD-roll, fyrsiffrigt Ediel-id, 1131/3055, 223-lista, 7143, SEQ tom, RFF MG/SE/AES, QTY/6063, SG11/SG12, MOA/PRI/CUX, 508 mot 2379) och framtida 245/512/532/530 ger positiv APERAK. Det rör 60 rader, kopplat till F-klustren.
2. **E2-Z04A-BILATERAL [avfärdat]:** varje mottaget Z04A behandlas som bilateralt och hålls för manuell granskning utan APERAK (`prodatSubtypeRegistry.ts:56-57`). P §2.6 kräver avtal bara för "övrig" användning, så ett giltigt anvisningsärende missar 30-minutersfristen.
3. **E2-Z04L-KORRELATION:** Z04L/Z02/Z04C som inte stämmer mot egen Z03/Z01/Z04A får positiv APERAK och läggs i adminkö (`inboundProcessing.ts:733-788`). Bilaga 4 kräver negativ APERAK (samma 209, 226, 260).
4. **E2-UNH-KATALOG:** avvikande UNH 0051/0052/0054 hålls helt utan kvittens (`inboundProcessing.ts:1001-1007`).
5. **E2-PRODAT-BILAGA4:** 214/218 > 0, 233 = 209, 262 mot Ediel-registret, 310 = Z41 och 319 i mottagarens system prövas inte.
6. **E2-Z05H-FALTFEL:** Z05 med Z25 saknar Z04H:s gren för fysiska fältfel.

Bekräftade befintliga kluster: E-A903-KODER, E-FEL-MOTTAGARE-208, V2-KODLISTA-MOTT, C2-217-254-KOD, V2-260, V2-227, V2-KORRELATION, V2-Z14-MOTT, F-311, F-312, F-223, F-254-513, F-506, F-511, F-VILLKOR, F-ERR-MOTTAG, G-SISTAHAND, G-Z04L-24H, G-BEVAKNING-PATAL, A-SMIME-KVITTENS (FEL MOT BESLUT TR-09 i flödet).

**EJ PRÖVAD:** inga rader. Det som inte går att avgöra utan produktionsdata (till exempel om Gridex alls är anvisad leverantör i något nätområde, eller vilka bilaterala tariffkoder som finns) är bedömt mot koden, och skälet står i motiveringen. UTANFÖR omfattar nätets egna skyldigheter (Z13-mottagning, Z04A-förfarandet, nätets kvittens av Gridex Z03/Z18), gas (320), Allmän APERAK 05.B.5 (DELFOR/MSCONS) och 7 rubrikrader ur källtabellen.


---

## <a id="f"></a>Flödeskarta område F: mätvärden, avräkning, UTILTS-ERR och E74/S07

Kod: WT = origin/main `f7d0e58`. Alla fil:rad avser WT. Roller: Gridex är DDQ och DGI (Ediel-id 21660) och ombud. Nätets egna skyldigheter, BRP, eSett och gas ligger utanför.

Egna prov finns i `granskning2/F/prov/` (`r1`–`r7`, `b1`; resultat i `out_*.txt`). `r5`, `r6` och `r7` körs med kanonisk policy (produktionsvägen, guide 25-A-5, 2026-11-18). `b1` bygger E73, UTILTS-ERR och UTILTS-APERAK med de riktiga byggarna. Körning: `cd WT && PROV=r5 npx vitest run --config granskning2/F/prov/vitest.config.mjs`.

Status: OK, FEL eller SAKNAS med kluster-ID ur KLUSTER.tsv. Nya fel har prefixet "ny:".

---

## 1. Mätvärden

### 1a. E73: Gridex begär E66 eller S02 av nätet

Vem till vem: Gridex (DDQ/DGI, NAD+MS 21660) skickar till nätägaren (MDR, NAD+MR). Svaret blir E66 eller S02 från nätet, eller UTILTS-ERR eller APERAK på E73.

| Steg | NÄR | HUR (regel v54, källa) | VAR | STATUS |
|---|---|---|---|---|
| Utlösare | Månadsautopiloten körs via cron var sjätte timme (`20 */6 * * *`) för föregående månad. Den körs också från kundkalender och personalens bulkbegäran. | UTILTS-E73-MONTH-NO-REPORT och TM-09: efterlys tidigast efter femte vardagen efter leveransperioden. NULL räknas som rapporterat (H §7.2.5 s. 155–156, E 7 kap. 7 §). | `lib/metering/monthlyAutopilot.ts:59-170`; `lib/billing/monthlyAutomation.ts:30,129`; `vercel.json` | FEL. Ny: F-E73-TIDPUNKT. Begäran skickas samma dygn som månaden tar slut, utan grind på femte vardagen och utan att skilja NULL från uteblivet meddelande. |
| Dubblettskydd | När begäran skapas. | R-E73-X-001 (GRIDEX): aldrig två likalydande E73 öppna samtidigt. | `monthlyAutopilot.ts:130-160` (automationKey); `supabase/migrations/20261002218000_grid_owner_data_request_atomic.sql:80`; `utiltsSupplierRequest.ts:341` (idempotensnyckel) | OK |
| Bilateral grund | Före bygget. | U-06-S1, V33-BESLUT-02, V47-REQ-R13: E73 används bara efter bilateral överenskommelse (U §3.3). | `utiltsSupplierRequest.ts:166-197,247` | OK |
| Typ och BPI | Före bygget. | U-06-S2 och V47-REQ-F01: en begärd typ per meddelande, `RFF+E66/S02` utan referens, svarets BPI i UNB/0026. | `utiltsSupplierRequest.ts:39-57,280-292`; `lib/ediel/utilts.ts:500-513` | OK |
| Period | Före bygget. | V47-T22: `DTM+324` i format 719 och normaltid UTC+1. | `utiltsSupplierRequest.ts:59-101,297-303`; `supabase/migrations/20261124022100_queue_prepared_supplier_e73.sql:99-100` | OK |
| Bygg huvud | Vid bygget. | RU-02, KRAV-D6A1F14, FK-U-F-062-1-14/E73 och FK-U-F-062-1-17/E73: skede (502) E02/E03 enligt svaret och E04 vid S02; roll-NAD (509) för begäraren. | `lib/ediel/utilts.ts:448-455` | FEL (F-E73-BYGG). `MKS+23+E02` är hårdkodad och roll-NAD saknas. Dessutom byggs ett extra `RFF+TN` i huvudet. |
| Bygg SG5 | Vid bygget. | FK-U-F-064-1-12/E73 (223 som i svaret, Z01:SVK vid S02), FK-U-F-065-1-04/E73 (513), U-02-1F3ED9C (ingen 512 i begäran). | `lib/ediel/utilts.ts:457-513` | FEL (F-E73-BYGG). Prov b1 ger `STS+7++E73::260`, ingen `CCI+++E12`, `DTM+597` och två FTX. |
| 260a | Vid bygget. | FK-U-F-063-1-06/E73 och U-DE-078-21: `LOC+239` med anläggningens treställiga nätområdesid. | `utiltsSupplierRequest.ts:405` (`gridOwner.owner_code ?? ediel_id`); `utilts.ts:462-463` | FEL. Ny: F-E73-260A. Prov b1 ger `LOC+239+91100`. `customer_sites.grid_area_code` finns men används inte. |
| 260b/c | Vid bygget. | FK-U-F-063-1-07/E73 och FK-U-F-063-1-08/E73: bara vid gränspunkt. | `utilts.ts:457-464` | OK. Villkoret är aldrig uppfyllt för DDQ/DGI. |
| BGM och IDE | Vid bygget. | UTILTS-F203-02 (GRIDEX): dokumentets id ska vara skilt från IDE. | `utiltsSupplierRequest.ts:324,395-396` | AVVIKELSE. Samma värde används i 203 och 505. |
| Sändning | Efter bygget. | UT-S07: intent, förseglad kö och preflight. | `utiltsSupplierRequest.ts:330-456`; RPC `gridex_queue_prepared_supplier_e73_v1` | OK. Observera att det finns en äldre parallell producent, `utiltsDataRequest.part-2.ts:41-210`, som inte exporteras via barrel-filen. |
| Kvittens från nätet | När nätets CONTRL, APERAK eller ERR kommer, normalt inom 30 minuter. | V43-REQ-G22 och ACK-U-04/05: kvittensen binds via DOC, ACW eller TN och omvända parter. | `lib/ediel/ack/sourceCorrelation.ts:125-185` | OK. Miljökravet vid testflagga är A-TESTFLAGGA-KORR. |
| Bevakning och svar utan data | Efter sändning. | UTILTS-OPEN-NODATA och V43-REQ-R10-LUCKA (GRIDEX): ERR eller APERAK utan data ska registreras och larmas. | `lib/ediel/ack/receivedErrApplicationResponseAuthority.ts:13` (`authorizesBusinessEffect:false`); `supabase/migrations/20261124152330_verify_mixed_e66_e73_reply_basis.sql:1` | AVVIKELSE. Begäran får ingen status och inget larm. Ett datasvar stänger inte begäran. |
| Påtal vid utebliven kvittens | Inom tre vardagar. | R-UTILTS-X-014-LUCKA och EIFS 1 kap. 4 §. | `lib/ediel/sla/createAckTimers.ts:25-39` | FEL (G-BEVAKNING-PATAL) |

### 1b. Mottagen E66 (MDR till DDQ eller DGI)

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| Mottagning | När brevlådan avläses. Originalet sparas med hash. | SYS-03 | `lib/ediel/inbound/receptions.ts`; `lib/ediel/flows/inboundProcessing.ts:950-1006` | OK. Okänd UNSM-katalog hålls före kvittens. |
| Syntax och CONTRL | Direkt efter mottagning. Fristen är 3 minuter normalt och högst 30 minuter. | V33-AC-CODE-4 och V33-AK-T-TIME | `inboundProcessing.ts:1001`; `lib/ediel/utiltsEngine.ts:1032-1045`; `lib/ediel/flows/utiltsDataRequest.part-1.ts:731-740` | OK för syntax. FEL (A-KVITTENSKLOCKOR): bara en 30-minutersklocka från mottagningen. Dubblett av UNB ger ingen negativ CONTRL (A-UNB-DUBBLETT). |
| Val av guide | Efter referensdag. | SYS-02 och UTILTS-VERSION-INBOUND: 25-A-5 från 2026-10-01 och föregående guide i två veckor. | `lib/ediel/rulebook/guideRegistry.ts:82-125,235-317` | OK. Prov r1 mot r1b: LOC+172-byrån prövas efter 2026-10-14. |
| Huvud | Efter syntaxkontrollen. | 311, 312, 202, 313, 205, 206, 207/208 och 509 (FK-U-F-053-1-04/E66 m.fl.) | `lib/ediel/utilts/headerGuide.ts:23-215`; `lib/ediel/rulebook/utiltsApplicationReference.ts:152-159`; `utiltsEngine.ts:1096-1100` | FEL (F-311, F-312, F-202): undantag ges i stället för APERAK. FEL (F-313, F-509, F-311-BPI). FEL, ny: F-206-OFFSET (`+0200` godtas). 205, 207/208 och 204 är OK. |
| Paketering | Efter huvudet. | KRAV-25404EB och SF-06: blandad upplösning ger 42/508 och blandad orsak 42/223. Högst 999 SG5. | `lib/ediel/utilts/packagingGuide.ts`; `utiltsEngine.ts:1117-1140` | OK. FEL (F-SG5-999): mer än 999 SG5 godtas. |
| Transaktionsfält | Per IDE. | 209, 260a, 506, 245, 508, 512, 223, 513, 264 och SG11 (FK-U-F-054…058/E66) | `utiltsEngine.ts:656-716`; `lib/ediel/utilts/fieldMatrixProjection.ts:48-58,129-163`; `lib/ediel/utilts/quantityUnitScope.ts:41-81` | 209, 245, 508, 512 och 520 (NULL/46) är OK. FEL: F-223, F-254-513, F-506, F-264, F-OANVANT-X och F-VILLKOR (530a). FEL, ny: F-ELEMENT-MOTT (R-element som 3055 i LIN/STS/CCI/CAV, SEQ/C286, 354 med 805, SG11 DTM 204, okänd STS+8-kod och 3 SG8-RFF godtas). FEL, ny: F-508-TIMAVTAL [avfärdat] (`60:806` godtas utan avtal). |
| Objekt | Per IDE. Objektfel prövas före period och antal. | R-UTILTS-X-094/095 (AGT): okänd anläggning ger negativ UTILTS. | `lib/ediel/utiltsEngine.part-1.ts:344-411` | OK för DDQ (E10). FEL, ny: F-DGI-HOLD. DGI-E66 utan uppdrag hålls internt utan ERR (`supabase/migrations/20261001041152_ediel_periodic_dgi_reason_source_review.sql:106-170`; `lib/ediel/utilts/periodicReasonGuide.ts:9-37`). |
| DGI-behörighet | Per IDE. | U4-E66-DGI-T och UTILTS-DGI-GRANT: uppdrag för punkt, produkt och period. Orsak E23 (V48-B10). | `periodicReasonGuide.ts:9-37` | OK: 42/223 vid fel orsak. Utan uppdrag hålls meddelandet. |
| Funktion | Per IDE. | Bilaga 2: E87 (antal), E50 (period/registrering), E51 (decimaler) och E73 (enhet). | `utiltsEngine.part-1.ts:1268-1310`; `lib/ediel/utilts/quantityPrecision.ts:62-71` | OK för E87, E50 och E51. FEL (F-264): fel enhet ger ERR E73 i stället för 42/264. |
| Beslut och kvittens | Efter kontrollerna, inom 30 minuter. | V43-REQ-R08: 313 per felande IDE, ERR vid funktionsfel och 312 för godkänd. U-07-B71058C (GRIDEX): högst en positiv APERAK, en negativ och ett ERR per original. | `utiltsEngine.part-1.ts:1440-1535`; `utiltsDataRequest.part-1.ts:709-845` | OK mot källan. AVVIKELSE mot U-07-B71058C: en APERAK eller ett ERR skickas per IDE. FEL (E-UTILTS-DOC-SVK): `DOC+E66:SVK:260`. Positiv APERAK skickas i produktion bara när `4343=AB` (`utiltsEngine.part-1.ts:1356-1362`). |
| Lagring | Före positiv APERAK. | U-06-S3-SVAR och UR-023: positiv APERAK först när transaktionen är lagrad. Rättelse hanteras som ny revision. | `lib/ediel/utilts/transactionPersistence.ts:139-145,354`; `lib/ediel/utilts/utiltsReplyAfterStore.ts:45-84`; `lib/ediel/utilts/consumptionSinks.ts:11-60` | OK. Äldre revision ger `late_older_history`. |
| Kundvy | Efter lagring. | EIFS-D-07-01-006: kvartsvärden visas för kunden. | `lib/customer-portal/consumptionRoutes.ts:175` | OK |
| Bevakning av inkommande | Löpande. | H-7.4.3-01 och H-7.4.3-05: daglig kontroll av serier senast 09.00 och av kvalitet senast dag 12/30. | Endast månadskontroll i `lib/metering/validation.ts:95-165` | SAKNAS (ny) |

### 1c. Upplösning och paketering (gemensamt)

| Kontroll | Regel | VAR | STATUS |
|---|---|---|---|
| 354-format | V15-U-E66-UPPLÖSNINGSFORMAT: bara 801/802/804/806 är tillåtna. | `utiltsEngine.part-1.ts:513-537`; `lib/ediel/utilts/resolution.ts:21-155` | FEL, ny: F-ELEMENT-MOTT (805 godtas) |
| Timupplösning | V15-U-E66-TIMAVTAL: `60:806` kräver avtal efter 2023-11-01. | `resolution.ts` | FEL, ny: F-508-TIMAVTAL [avfärdat] |
| Antal och sommartid | V15-U-E66-DELNING och beslut Svk29: E87 och E50. | `utiltsEngine.part-1.ts:758-778,1300-1305` | OK |
| S02 1:802 | FK-U-F-051-1-19/S02 | `utiltsEngine.part-1.ts:1140-1157` | OK (42/508) |
| Blandning och antal SG5 | Beslut E42 och U §3.9 s. 77 | `packagingGuide.ts`; `receivedUtiltsTransactionValidation.ts:17,26` | OK för blandning. FEL för SG5 (F-SG5-999). |

---

## 2. Avräkning: E31, S02, S03 och S05 (Gridex tar emot)

Vem till vem: nätet (MDA) skickar E31, S02 och S03 till DDQ. BRP skickar S05 till DDQ.

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| BPI | Vid mottagning. | FK-U-F-050-1-04/S02 och FK-U-F-053-1-04/S05. U-01-CEB36B7: inget E31-TIM till DDQ sedan 2017-08-01. V35-S05-5031: `23-DDQ-S05-<processtyp>`. | `lib/ediel/rulebook/utiltsApplicationReference.ts:8-45` | FEL (G-E16-E31T-BPI): `23-DDQ-E31-T` godtas. SAKNAS: S05 med processtyp kastar undantag utan kvittens (prov r5 'S05 BPI A06'). |
| Huvud och roll | Vid mottagning. | 202 (SVK för S-koder), 502 och 509 | `headerGuide.ts:23-142`; `lib/ediel/rulebook/fieldMatrix.ts:326` | OK för 202. FEL (F-502): skedet prövas inte mot typen. FEL (F-509): saknad roll-NAD godtas. |
| Produkt och PIA | Per IDE. | UR-050 och FK-U-F-0xx/S03 511a–e: PIA+1 med PC/PT/OT/LOD/BAP och produkt enligt katalogen. | `lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts`; `lib/ediel/utilts/fieldMatrixConditions.ts` | FEL (F-511, F-PRODKATALOG). Fel kod, fel ordning och fyra C212 godtas. |
| Avräkningsmetod och riktning | Per IDE. | 254 och 513 är R i S03/E31. | `fieldMatrixProjection.ts:48-51` | FEL (F-254-513) |
| Orsak | Per IDE. | 223: Z01 för S02/S03, E43/E44 för S05/E31. | `lib/ediel/rulebook/utilts25A4.ts:196-205` | FEL (F-223): E88 i S05/E31 godtas. |
| Kvantitet och värdeslag | Per observation. | 515/516 (FK-U-F-052-1-12/S03, FK-U-F-061-1-06/E31). Valuta 269a/269b vid MOA och PRI. | `utiltsEngine.part-1.ts:1195-1246`; `fieldMatrixConditions.ts:140-156` | OK: saknad QTY ger 41 och pris eller belopp utan QTY godtas. FEL, ny: F-S05-VALUTA (MOA utan valuta och PRI utan CUX godtas). FEL (F-516-AGG): negativt E31 ger APERAK 41/511a i stället för ERR E98. |
| S02-prognos | Per IDE. | S02 avser tolv månader med 1:802. 56 används när historik saknas. | `utiltsEngine.ts:886-932`; `utiltsEngine.part-1.ts:1140-1200` | Delvis OK: fel antal ger E87. FEL (F-E87): tolv månader krävs inte. FEL (F-E10): okänd anläggning godtas. SAKNAS: ingen avtalskontroll för S02 (V36-AK-S02-BILATERAL; AVVIKELSE mot V36-S02-KOMB-097…112). |
| Objekt | Per IDE. | R-UTILTS-X-093/097 (AGT): okänt område ger negativ UTILTS. | `utiltsEngine.part-1.ts:395-410` | OK för S03 och E31 (E49) |
| Tidsgräns 532 | Per IDE. | AVR-S01-S05-TIME-EDGE: periodens slut får inte vara efter 532 (Bilaga 2). | – | FEL, ny: F-S05-532 (prov r7) |
| Kvittens | Inom 30 minuter. | Som för E66: en kvittens per IDE och DOC med SVK för S-koder. | `utiltsDataRequest.part-1.ts:760-845`; `lib/ediel/aperakEngine.ts:304-309` | OK. A-KVITTENSKLOCKOR gäller. |
| Lagring | Efter positivt beslut. | S02 är prognos och används aldrig för fakturering. S03, E31 och S05 lagras som aggregat utan kundkoppling. | `transactionPersistence.ts:139-145`; `lib/ediel/utilts/inboundBusinessOutcome.ts:23-78` | OK |
| Kontroll av andelstal | Månadsvis. | H-7.5.4-01/02/03: kontrollera fullständighet och riktighet och jämför med BRP. | – | SAKNAS (ny) |

---

## 3. UTILTS-ERR

### 3a. Gridex skickar ERR

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| Utlösare | Funktionsfel i en IDE efter godkänt huvud och godkänd anvisningskontroll. | V33-BESLUT-12 och V36-TYP-ERR | `utiltsEngine.part-1.ts:1504-1525` | OK |
| Val av 531 och ordning | Per avvisad IDE. | Beslut E7: fast ordning E55, E10, E49, E29, E50, E73, E61, E62, E51, E87, E98/E97/E90, E14 och ett 531 per transaktion. FK-U-F-067-1-13/ERR. | `utiltsEngine.part-1.ts:1365-1415`; `lib/ediel/ack.ts:608-628` | FEL (G-E7-UTILTS-531-ORDNING): ordningen följer kontrollernas körordning, varje kod blir en egen SG5 för samma IDE, och E87 skrivs om till E10/E49 i byggaren. FEL (F-ERR-531): E29, E16, E18, E47 och E55 genereras aldrig. TGT-hårdkodning i produktionsvägen: `ack.ts:584-596,630-673`. |
| Bygg | – | FK-U-F-066…068/ERR och U4-ERR-STATUS: `BGM+ERR::260`, 9 och AB, omvända parter, kopierad MKS och roll, kopierad SG5-identitet och STS+7, `STS+E01::260+41+<531>::260`, `RFF+TN` och `RFF+<typ>:<BGM>`. | `lib/ediel/ack.ts:675-755`; `lib/ediel/utilts/errSourceCopy.ts` | OK (prov b1) |
| Omfång | Ett ERR per felande IDE. | V43-REQ-R07: ett ERR per original med de felande IDE:na. U-07-B71058C (GRIDEX): ett ERR per original. | `utiltsDataRequest.part-1.ts:768-795` | Godtas av källan och TGT b-fallen. AVVIKELSE mot U-07-B71058C. |
| Sändning och frist | Inom 30 minuter. | V33-AK-T-TIME | `createAckTimers.ts:25-39` | FEL (A-KVITTENSKLOCKOR) |
| Kvittens på eget ERR | När motparten svarar. | ERR begär APERAK (AB). Svaret binds via DOC/ACW. | `sourceCorrelation.ts:130-185` | OK |

### 3b. Gridex tar emot ERR (t.ex. på egen E73 eller egen APERAK)

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| Korrelation | Vid mottagning. | `RFF+TN` mot eget IDE och `RFF+<typ>:<BGM-id>` mot eget original, med omvända parter. | `sourceCorrelation.ts:130-185`; `receivedErrApplicationResponseAuthority.ts:25-45` | OK |
| Anvisningskontroll | Vid mottagning. | V36-REGEL-13, R-UTILTS-X-003 och ACK-E-04: ERR kontrolleras som övriga UTILTS (STS+E01, 4343, 531). | `utiltsEngine.part-1.ts:1470-1482` | FEL (F-ERR-MOTTAG): alltid positiv APERAK |
| Kvittens | Inom 30 minuter. | CONTRL och APERAK med DOC för ERR:s BGM. | `aperakEngine.ts:304-309` | FEL (E-UTILTS-DOC-SVK): `DOC+ERR:SVK:260` |
| Affärseffekt | Efter kvittens. | V43-REQ-R10-LUCKA (GRIDEX): begäran registreras som besvarad utan data och går till handläggning. | `receivedErrApplicationResponseAuthority.ts:13` | AVVIKELSE: ingen effekt och inget larm |

---

## 4. Bilaterala E74 och S07 (manuellt beslut)

Ägarbeslut 2026-12-06/07: E74 och S07 hanteras med manuellt beslut.

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| E74 (begäran om E31/S03) | Ingen automatisk utlösare. | U4-E74-E31, U4-E74-S03 och VU-06 | `lib/ediel/rulebook/utiltsMarketSemantics.ts:52` (manual_review); `lib/ediel/utilts/utiltsMessageSupportRegistry.ts:30-37` | OK enligt beslutet. Ingen byggare och inget felaktigt E74 kan sändas. |
| S07 (tidsserie per objekt) | Vid mottagning. | UTILTS-V36-P-S07-* och U-F-054-1-15/S07 | `utiltsMarketSemantics.ts:46`; `inboundBusinessOutcome.ts:65-75`; BPI i `utiltsApplicationReference.ts:32-38` | OK enligt beslutet. Mottaget S07 kontrolleras (bl.a. 209 och 202) och kvitteras, men läses inte in till fakturering. |
| Manuell handläggning | Efter kvittensen. | Beslutet | `lib/ediel/rulebook/businessSemantics.ts:321` (`autoStateMutationAllowed` är false för manual_review) | OK |

---

## Sammanfattning

**Del 1** (`ut2_F.tsv`, 1 174 rader, en per id i samma ordning som `ej_F`):

| Utfall | Antal |
|---|---|
| OK | 562 |
| FEL | 341 |
| UTANFÖR | 216 |
| AVVIKELSE MOT GRIDEX-KRAV | 34 |
| SAKNAS I KODEN | 17 |
| EJ PRÖVAD | 4 |
| FEL MOT BESLUT | 0 |

UTANFÖR gäller nätets och BRP:s bygg- och rapporteringsregler (E66/S02/S03-bygge, EIFS-skyldigheter för nätet, S01/S06, L654Q) och navigeringsrader. Den enda BESLUT-raden, V47-E-R-GROUP-EQUAL, gäller nätets klassning av L654Q och är UTANFÖR.

**Viktigaste nya fel** (ej i KLUSTER.tsv):
1. **F-E73-260A**: E73:s `LOC+239` byggs av nätägarens owner_code eller Ediel-id, inte av anläggningens nätområde (`utiltsSupplierRequest.ts:405`). Prov b1 ger `LOC+239+91100`.
2. **F-E73-TIDPUNKT**: autopiloten skickar E73 direkt efter månadens slut. Den väntar inte till femte vardagen och skiljer inte NULL från uteblivet meddelande.
3. **F-DGI-HOLD**: DGI-E66 för en anläggning utan uppdrag hålls internt utan UTILTS-ERR. AGT UE1/UE2 förväntar sig negativ UTILTS.
4. **F-ELEMENT-MOTT**: R-element utan fältnummer kontrolleras inte vid mottagning, till exempel 3055 i LIN, STS, CCI och CAV, SEQ/C286, 354-format 805, SG11-DTM 204, okänd STS+8-kod, tre SG8-RFF och ofullständig SG5-NAD.
5. **F-S05-VALUTA och F-S05-532**: MOA utan valuta och PRI utan CUX godtas. S05 med 532 före periodens slut godtas.
6. **F-206-OFFSET och F-508-TIMAVTAL [avfärdat]**: `DTM+735 +0200` godtas, och `60:806` godtas utan avtal.
7. **SAKNAS**: S05 med processtyp i BPI (kastar undantag utan kvittens). Elhandlarens dagliga och månatliga kontroller enligt H 7.4.3/7.5.4. Z15-hanteraren saknar anropare och F325-kontroll.
8. **Gridex-avvikelser**: en kvittens per IDE (U-07-B71058C), samma id i BGM och IDE i E73, inget utfall eller larm när E73 besvaras utan data, ingen avtalskontroll för S02 och inga delperioder vid partiellt E73-svar.

Bekräftade befintliga kluster: F-E73-BYGG, G-E7-UTILTS-531-ORDNING, F-ERR-531, F-ERR-MOTTAG, E-UTILTS-DOC-SVK, F-311/312/202, F-223, F-254-513, F-511, F-PRODKATALOG, F-509, F-502, F-E10, F-OANVANT-X, G-E16-E31T-BPI, A-UNB-DUBBLETT, A-KVITTENSKLOCKOR, A-UTILTS-SUBADRESS och G-BEVAKNING-PATAL.

**Fortfarande EJ PRÖVAD (4):**
- R-UTILTS-X-471 och R-UTILTS-X-474 (TGT U1.4.1/U2.4.1): raden anger inte vilket anvisningsfel portalens testfil innehåller. Gridex kontrollerar inte PIA och produkt, så utfallet beror på filen hos Svk.
- V45-PORTAL-R02: valideringsrapporten skapas av Edielportalen per körning.
- V49-U03: tidsankaret för Z14-beskedet måste knytas till ett korrelerat motpartsprov.

**Begränsningar:**
- Proven går genom `runUtiltsRuntimeForMessage` med kanonisk policy men utan databasen. DGI-utfallet är därför härlett ur SQL-funktionen, inte kört.
- 30-minutersfristerna och kvittenskorrelationen mot riktiga motparter är inte körda mot tjänst.


---

## <a id="g"></a>Flödeskarta G: version och giltighet

**Underlag**
- Kod: WT = origin/main f7d0e58. Alla kodställen nedan är `fil:rad` i WT.
- Matris: v54. Källorna är T 24.A r7 (teknisk anvisning), P 26.A r4 och P 27.A r1 (PRODAT), U 25.A-5 (UTILTS), TGT 6.0.6 samt AGT PRODAT 5.0.2 och AGT UTILTS 5.0.0.
- Kluster-ID kommer ur `KLUSTER.tsv`. Prefixet `G2-` betyder att felet är nytt i den här granskningen.

**Prov och tester**
- Eget prov: `granskning2/G/prov/g2.prov.ts`, med resultat i `granskning2/G/prov/g2.out.json`.
- Befintliga tester som körts och är gröna:
  - `granskning2/G/prov/existing_tests1.txt`: 10 filer och 75 tester, bland annat accepted-guide-package, guide-transition-selection, gov-04-send-time-guide, version-time-anchors, ack-01-contrl och tgt-unb-service-positions.
  - `granskning2/G/prov/existing_tests2.txt`: 11 filer och 306 tester.

Provet visar vilken version som väljs på varje datum:

| Datum | PRODAT ut | APERAK på PRODAT | APERAK på UTILTS | UTILTS in | UTILTS ut | CONTRL |
|---|---|---|---|---|---|---|
| 2026-09-30 | E2SE6A | E2SE6A | E5SE5A | 25-A-3 | 25-A-3 | EDIEL2 |
| 2026-10-01 till 10-14 | E2SE6A | E2SE6A | E5SE5A | 25-A-5 + 25-A-3 | 25-A-5 | EDIEL2 |
| 2026-10-15 och senare | E2SE6A | E2SE6A | E5SE5A | 25-A-5 | 25-A-5 | EDIEL2 |
| 2027-04-01, 04-14 och 04-15 | **E2SE6A** | **E2SE6A** | E5SE5A | 25-A-5 | 25-A-5 | EDIEL2 |

Mottagen E2SE7A 2027-04-02 kastar `ediel_guide_resolution_missing`. Mottagen E2SE5A i dag kastar samma fel.

---

## 1. Guideval vid sändning

Gridex skickar till nätägaren, och i test till portalen 91100. Gridex skickar PRODAT som DDQ eller DGI, UTILTS-begäran E73, CONTRL, APERAK och UTILTS-ERR.

| Steg | NÄR | HUR (regel, källa) | VAR | STATUS |
|---|---|---|---|---|
| 1.1 Tidsankare | Vid varje sändförsök. Ett köat meddelande prövas om vid faktisk sändtid (pre_send = nu, Europe/Stockholm). | GOV-04, V05 och V43-REQ-R22: en sändning och en omsändning använder den anvisning som gäller när meddelandet skickas (T 24.A r7 §1.4 s. 4). | `lib/ediel/core/messagePolicy.ts:66-82,150`; `__tests__/ediel-gov-04-send-time-guide.test.ts:29-37` | OK |
| 1.2 Utgående anvisning | Samma tidpunkt. | Bara den aktuella anvisningen får användas utgående, även inne i tvåveckorsfönstret (T §1.4). | `lib/ediel/rulebook/guideRegistry.ts:262-299` (`acceptedOutbound=[current]`); `lib/ediel/rulebook/canonicalEdielPolicy.ts:223-235` | OK |
| 1.3 PRODAT-version i UNH | Till och med 2027-03-31: E2SE6A (26.A). Från 2027-04-01: E2SE7A (27.A). | V03 och P27-PF-*-312: "Anvisningen tas i bruk 2027-04-01 … ny version i UNH (E2SE7A)" (P 27.A r1 s. 8). PV-001 och PV-003: profilen väljs efter sändtid. | `lib/ediel/prodat/buildProdat.ts:194` är hårdkodad till E2SE6A. `guideRegistry.ts:128-141` har bara 26-A med `effectiveTo: null`. `versionSelector.ts:61` | **FEL/SAKNAS**, 27A-GLOBAL. Efter 2027-04-15 sänds en utgången profil. |
| 1.4 Revision av 26.A | Nu. | V02: 26.A r4 (261104) gäller. | `guideRegistry.ts:132-134` och `prodatRulebook.ts:61-66` pekar på r3 (260630). | **FEL**, G-26A-REVISION |
| 1.5 APERAK-version | Varje svar. | APERAK följer originalets familj: PRODAT ger D:96A E2SE6A eller E2SE7A (P 27.A s. 99), UTILTS ger D:04A E5SE5A. | `lib/ediel/ack.ts:870-877,920-927` är hårdkodad; `lib/ediel/inbound/duplicateResponses.ts:66` | Gäller till och med 2027-03-31. **SAKNAS** för E2SE7A (27A-GLOBAL). |
| 1.6 UTILTS-version | Varje E73 eller UTILTS-ERR. | E5SE5A, där 25-A-5 gäller från 2026-10-01 (U 25.A-5 omslag). | `guideRegistry.ts:113-126`; `ack.ts:877` | OK |
| 1.7 CONTRL-version | Varje CONTRL. | CONTRL:2:2:UN:EDIEL2, utan UNB/0031 i egen CONTRL (T §4.2.1 s. 25). | `versionSelector.ts:68`; `ack.ts:871-872`; `lib/ediel/core/edifactEnvelopeCodec.ts:146` | OK. Teknisk regel registrerad som 24-A-6, inte r7 (G-26A-REVISION). |
| 1.8 Kuvert | Varje fil. | UNA:+.? ', UNOC:3, 0031=1 när kvittens begärs och 0035=1 i test (T §4.1.1 s. 23). | `edifactEnvelopeCodec.ts:135-150` | OK |
| 1.9 Preflight | Före kö. | Profilens förväntade UNH-token. | `lib/ediel/core/messageBuilder/segmentSchema.ts:58-59,99-100` är bunden till E2SE6A. | SAKNAS för 27.A (27A-GLOBAL). |

## 2. Guideval vid mottagning

Nätägaren eller portalen skickar till Gridex, som tar emot PRODAT, UTILTS, APERAK, CONTRL och UTILTS-ERR.

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| 2.1 Tolkning av UNH och UNB | Vid IMAP-intag. | Läser 0057 (version) och 0026 (BPI). | `lib/inbound-mail/edielEmailParser.ts:130,145` | OK |
| 2.2 Tidsankare | Mottagningsdagen enligt svensk tid (`admissionDate`), inte dokumentdatum. | T §1.4 räknar från när anvisningen börjar gälla. | `messagePolicy.ts:66-82,150`; `__tests__/ediel-version-time-anchors.test.ts:9-31` | OK |
| 2.3 Godkända anvisningar | Mottagningsdagen. | Aktuell anvisning, plus den närmast föregående från ikraftträdandet till och med 13 dagar efter (T §1.4: "två veckor … även kunna hantera den närmast föregående"). | `guideRegistry.ts:262-299` (`graceEnd = effectiveFrom+13`) | OK för UTILTS. **SAKNAS** för PRODAT, eftersom det inte finns någon efterföljare (27A-GLOBAL, N27-11, V04). |
| 2.4 Val mellan U5 och U3 | Bara i fönstret 2026-10-01–14. | Pröva U5 först. Om syntax eller anvisning faller, pröva U3. Ett funktionsfel byter inte anvisning. | `messagePolicy.ts:186-200`; `__tests__/ediel-guide-transition-selection.test.ts:9-33` | OK |
| 2.5 Bindning till version | Policyupplösning. | Versionen i UNH måste höra till en godkänd anvisning. | `lib/ediel/rulebook/canonicalEdielPolicy.ts:175-187,241-245` | OK som kontroll. Utfallet vid fel version, se avsnitt 7. |
| 2.6 Mottaget CONTRL | Vid mottagning. | V09: svensk UCI-profil. Utfallet tolkas ur UCI/0083 (1 eller 4). | `lib/ediel/ack/inboundAckOutcome.ts:143-165` | **FEL** (låg), A-CONTRL-UNH: UNH prövas inte mot CONTRL:2:2:UN:EDIEL2. |
| 2.7 Kuvertsyntax | Före CONTRL. | Svk33-SVAR3 och E43: UNA ska alltid skickas, och UNOC:3 utan UNA ger negativt CONTRL. Svk33-SVAR2: UNOC för PRODAT och UTILTS. | `lib/ediel/core/edifactValidation.ts:58-84` | **FEL**. Provet ger ok=true för en fil utan UNA (nytt, G2-UNA-SAKNAS) och för UNOB:2 och UNOA:3 (A-UNB-ELEMENT). |
| 2.8 Testflagga | Korrelation av svar i testmiljön. | D6 och E54: TGT sänder inte 0035. | `lib/ediel/ack/sourceCorrelation.ts:46-52`; `edifactEnvelopeCodec.ts:250-270` | **FEL MOT BESLUT**, A-TESTFLAGGA-KORR |

## 3. PRODAT 26.A r4 → 27.A den 2027-04-01

| Period | Ska (källa) | Kod i dag | STATUS |
|---|---|---|---|
| Till och med 2027-03-31 | Sänd och ta emot E2SE6A enligt 26.A r4 (V02). | E2SE6A, men bunden till r3. | OK på tråden. FEL i revisionen (G-26A-REVISION). |
| 2027-04-01 till 04-14 | Sänd E2SE7A. Ta emot E2SE7A och E2SE6A (T §1.4; N27-11, Svk19, V29-ÖVERGÅNG-04/05). | Sänder E2SE6A. Mottagen E2SE7A ger `ediel_guide_resolution_missing`, alltså manuell granskning utan APERAK. | **FEL/SAKNAS**, 27A-GLOBAL |
| Från 2027-04-15 | Bara E2SE7A. E2SE6A ska ge 42/312 (Svk13). | E2SE6A godtas och sänds utan slutdatum. | **FEL**, 27A-GLOBAL |
| Från 2027-04-01 | Energidelning S19 i Z13–Z18 och APERAK 27.A. | Finns inte. Energidelning är spärrad (`lib/ediel/core/futureCapabilityPolicy.ts:16-21`). | SAKNAS, G-S19-ENERGIDELNING-PRODAT (V29-S19-R03, R06) |
| Från 2027-07-01 | Z04A och Z26 som sistahandsleverantör (PV-008). | Finns inte. | SAKNAS, G-SISTAHAND |

Fältvillkoren för 26.A som är oförändrade i 27.A finns redan, till exempel PV-006, PV-007, PV-009, PV-010 och PV-012, som har OK i `ut2_G.tsv`. Rättningen är därför en ny post för PRODAT och APERAK 27-A i `guideRegistry.ts` med:
- `effectiveFrom 2027-04-01`;
- ett slutdatum för 26-A, 2027-03-31;
- att hårdkodningen av E2SE6A tas bort på cirka 20 ställen (`git grep E2SE6A lib`).

## 4. UTILTS 25-A-5

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| 4.1 Registrering | Från 2026-10-01. | U 25.A-5 ersätter 25-A-4 från samma dag. 25-A-3 gäller till och med 2026-09-30. | `guideRegistry.ts:78-126` (25-A-4 har `supersededFrom`) | OK |
| 4.2 Övergångsfönster | 2026-10-01 till 10-14. | Ta emot U3 och U5, sänd bara U5. | Provet: in = [25-A-5, 25-A-3], ut = [25-A-5]. `__tests__/ediel-gov-04-send-time-guide.test.ts:16-24` | OK. Fönstret har passerat, och i dag godtas bara 25-A-5. |
| 4.3 Fält och kvittens | Vid mottagning. | U5 som policyöverlägg. | `lib/ediel/utilts/fieldMatrixProjection.ts:83` | Fältfel ligger i område F (F-311, F-312, F-502 m.fl.). |

## 5. CONTRL, från mottagning till bevakning

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| 5.1 Plan | Varje mottaget EDIFACT-meddelande utom CONTRL. | D2: CONTRL alltid, positivt (0083=1) eller negativt (4). CONTRL besvaras aldrig med CONTRL (T §2.1–2.1.2). | `lib/ediel/core/runtimeDecision.ts:134-154` | OK |
| 5.2 Kontroll | Före all affärsprövning. | Bara UNSM-syntax; anvisningen prövas aldrig i CONTRL (Svk11, Svk9-SVAR). | `lib/ediel/core/syntaxValidator.ts:72-80` | OK. Undantag: saknad UNA (2.7). |
| 5.3 Dubblett | Vid intag. | D12 och VF-10: återanvänt UNB/0020 ska ge negativt CONTRL (T s. 24). | `lib/ediel/core/dedupe.ts:85-98`; `lib/ediel/orchestrator/autoAckOrchestrator.ts:40-53` | **FEL**, A-UNB-DUBBLETT. PRODAT får 40/103 och övriga familjer hålls. |
| 5.4 Bygge | Direkt. | Kuvertet vänds. Svaret skickas från adressen originalet kom till (1a2). | `ack.ts:866-877`; `lib/ediel/mailReadiness.ts:107-119` | OK, med en gemensam SMTP-adress. |
| 5.5 Kryptering | Vid sändning. | TR-09 (2026-12-06/07): kvittenser skickas utan S/MIME, med TLS. | `lib/ediel/transport/index.part-2.ts:473-491` | **FEL MOT BESLUT**, A-SMIME-KVITTENS: produktion kräver S/MIME eller ett godkänt klartextundantag. |
| 5.6 Bevakning | contrl_due när CONTRL är sänt. aperak_due avbryts av sänt negativt CONTRL. | ACK-S-08. | `lib/ediel/sla/ackTimerCompletion.ts:24-28` | OK. Påtal inom tre vardagar saknas (G-BEVAKNING-PATAL). |
| 5.7 Sparat | Varje utväxling. | Utväxlingsloggen sparas i minst 30 dagar (E47, J2). | `supabase/migrations/20260602152000_ediel_operations_completion_hardening.sql:53` | OK |

## 6. Hur BPI väljs (UNB/0026, fält 311)

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| 6.1 PRODAT ut | Vid bygge. | Processgruppen styr: `metering_access` (Z13–Z18) ger 23-DGI-PRODAT, allt annat 23-DDQ-PRODAT. Samma Ediel-id 21660 i båda rollerna (1a1, Svk15). | `lib/ediel/rulebook/prodatApplicationReference.ts:17-21` | OK |
| 6.2 PRODAT in | Policyupplösning. | Fel eller saknad 311 ska ge 41/42 med 311, och APERAK:s UNB ska ange rätt kod (P Bilaga 4 s. 121). | `canonicalEdielPolicy.ts:274-281` kastar | **FEL**, V2-311-312: manuell granskning utan APERAK |
| 6.3 UTILTS | Vid bygge och mottagning. | En statisk lista per meddelande (U 25.A-3/5 fält 311), plus suffix -T eller -S per upplösning (Svk30). | `lib/ediel/rulebook/utiltsApplicationReference.ts:15-45,137-160` | Listan finns. **FEL**: suffix och roll prövas inte (F-311-BPI, Svk24, Svk30). Saknad BPI kastar (F-311). |
| 6.4 Kvittens | Vid svar. | Svaret speglar originalets BPI. | `lib/ediel/sla/ackTimerCompletion.ts:74-85` | OK |

## 7. Vad som händer med fel version

| Fall | Ska | Gör | Status |
|---|---|---|---|
| PRODAT med okänd eller utgången version (t.ex. E2SE5A) | BGM 27 och 42/312 (P Bilaga 4; E2) | `canonical_ediel_association_not_allowed` eller `ediel_guide_resolution_missing` klassas som `internal_failure` och ger `manual_review` utan APERAK (`runtimeDecision.ts:556-596`; `lib/ediel/core/failureDisposition.ts:17-21`). Provet: E2SE5A kastar. | **FEL**, G-UTGANGEN-VERSION och V2-311-312. 30-minutersfristen missas. |
| PRODAT E2SE7A från 2027-04-01 | Normal behandling | Kastar och ger manuell granskning. | **FEL**, 27A-GLOBAL |
| UTILTS med fel 312 | 42/312 | Kastar `ediel_guide_resolution_missing` (`lib/ediel/utiltsEngine.ts:1094-1100`). | **FEL**, F-312 |
| UTILTS U3 efter 2026-10-14 | Avvisa | Bara U5 godtas. | OK |

## 8. Provregister (TGT/AGT) och hur systemtest körs

**Roller i testerna.** Systemtestet (TGT) körs med Gridex systemidentitet 92825. Aktörstestet (AGT) körs med bolagets eget Ediel-id mot portalens testmotpart 91100 (1a6, D6).

| Steg | NÄR | HUR | VAR | STATUS |
|---|---|---|---|---|
| 8.1 Register | Statiskt. | TGT-fallen per roll och svit finns i `getEdielTgtTestCases`. AGT för elhandelsföretaget gäller L1–L5 och L7 (PRODAT) samt UL1–UL4 och UL6 (UTILTS). AGT för DGI gäller E3–E8 (PRODAT) och UE1–UE2 (UTILTS). Status och facit per fall står i testCaseRuleRegistry. | `lib/ediel/testing/tgtRegistry.part-4.ts:7`; `lib/ediel/testing/agtRegistry.ts:188-360`; `lib/ediel/testing/tgtRegistry.part-2.ts:9-88`; `lib/ediel/rulebook/testCaseRuleRegistry.ts:43-51` | **FEL**, G-PROVREGISTER: facit skiljer mellan register, t.ex. E5/E6 positiv APERAK mot negativ. |
| 8.2 Paket | Vid start av körning. | Paketet styr portal-id 91100, BPI, kryptering (S/MIME för PRODAT till portalen) och SMTP. | `lib/ediel/systemTestPackages.ts:71-130` | OK |
| 8.3 Spärrar | Före körning. | AGT-readiness kräver bekräftad testresurs, portalinloggning och val av system, och omtest efter ändring. 92825 spärras i AGT. | `lib/ediel/testing/environmentGate.ts:29-60`; `lib/ediel/testing/agtEngine.ts:227-232` | OK |
| 8.4 Start | Operatören startar körningen i Gridex och samma fall i portalen ("Test och certifiering > Initiera Aktörtest"). | Gäller alla 19 portalsteg (AGT PRODAT 5.0.2 s. 15–19, AGT UTILTS 5.0.0 s. 15–20). | `app/admin/ediel/system-tests/cases/[id]/page.tsx:1111-1113`; `app/admin/ediel/system-tests/actions.part-3.ts:750,800-820,878` | OK |
| 8.5 Aktören skickar först | Fallen L1, L7, E3, E4 och E8. | Gridex bygger utkastet och skickar till 91100:ZZ:PRODAT. Därefter väntas positivt CONTRL och negativt APERAK in. | `agtRegistry.ts:188-230,265-300`; `lib/ediel/testing/tgtRegistry.part-1.ts:762-820` | OK. L7 använder Z09G med 223 E32 och 217 Z03 (`agtRegistry.ts:68-75`). |
| 8.6 Portalen skickar först | Övriga fall. | Gridex hämtar inkommande via IMAP, kopplar till körningen (tgtAutoMatcher eller Autopilot) och svarar med CONTRL och APERAK eller UTILTS-ERR. | `lib/ediel/testing/tgtAutopilot.ts:479,650`; `lib/ediel/testing/tgtAutoMatcher.ts:34-108` | OK. Korrelationen kräver dock 0035 (A-TESTFLAGGA-KORR). |
| 8.7 Sparat | Per steg. | Körnings-id, steg, förväntat och observerat utfall (Ö-10, V46-I07). | `actions.part-3.ts:800-878` | OK. Själva portalgodkännandena (V43-I09, R-ALLM-X-064) kan bara styrkas med portaldata (EJ PRÖVAD). |

---

## Sammanfattning

### Del 1: utfall i `granskning2/ut2_G.tsv`

Filen har 247 rader, en per id i ordning med indata.

| Utfall | Antal |
|---|---:|
| OK | 138 |
| FEL | 41 |
| FEL MOT BESLUT | 14 |
| SAKNAS I KODEN | 20 |
| AVVIKELSE MOT GRIDEX-KRAV | 7 |
| UTANFÖR | 18 |
| EJ PRÖVAD | 9 |

### De viktigaste nya felen

Inget av dessa finns i KLUSTER.tsv.
- **G2-E6-A905-KAPNING (FEL MOT BESLUT E6).** När felcitatet gör texten längre än 70 tecken kortas den inte. Den blir `unready/capacity` och objektet går till intern granskning utan APERAK (`lib/ediel/prodat/prodatAperakText.ts:76`, `lib/ediel/prodat/prodatDiagnosticProjection.ts:42-45`). Provet bekräftar detta.
- **G2-D13-REVISIONSORDNING [avfärdat, OK] (FEL MOT BESLUT D13, E37, VF-07).** En ny UTILTS-serie ersätter den gamla i ankomstordning (`version_no+1`) utan jämförelse av 532/512. En försenad äldre revision blir därmed aktuell (`supabase/migrations/20260813124500_ediel_utilts_transactional_persistence_v1.sql:274-289`).
- **G2-UNA-SAKNAS (FEL Svk33-SVAR3 och VF-13, AVVIKELSE E43).** En UNOC:3-fil utan UNA ger positivt CONTRL. Provet: envelope ok=true.
- **G2-E13-KARANTAN och G2-E14-E50 (FEL MOT BESLUT).** En okänd mätpunkt ger direkt E10, utan karantän när behörighetskopplingen saknas. E50 för en känd punkt utanför leveransperioden saknas.
- **G2-E22-302 (FEL MOT BESLUT E22).** Mottagen Z14 med 302 före den begärda starten prövas inte. Kontrollen av 321 finns.
- **G2-E1-SG14-ORDNING (FEL E1).** Byggaren skriver CCI++Z13 före Z04 och Z12, trots att SG14 ska ligga i stigande kod enligt eget beslut nr 1.

### Befintliga kluster som bekräftas i WT

27A-GLOBAL, G-26A-REVISION, G-UTGANGEN-VERSION, V2-311-312, A-UNB-DUBBLETT, A-SMIME-KVITTENS (står nu mot TR-09), A-TESTFLAGGA-KORR, A-CONTRL-UNH, E-AI-HUVUD-SEMIKOLON, E-FEL-MOTTAGARE-208, E-A903-KODER, F-SG5-999, F-311-BPI och G-PROVREGISTER.

### Fortfarande EJ PRÖVAD (9) och varför

Alla nio är bevisrader som kräver motpartens eller driftens faktiska utfall:
- **V13-O08:** motpartens kvitton per öppet fall.
- **R-PRODAT-X-010:** motpartens felväg vid oläsbart BGM.
- **R-ALLM-X-064:** faktiska TGT/AGT-godkännanden och två isolerade bolag i drift.
- **R-APERAK-X-006:** en verklig mätvärdesrättning dag 13–30 och mottagarens APERAK.
- **R-ALLM-X-065:** verklig drift vid oklar transportstatus.
- **V43-I09:** portalkvitton och verklig transport för sexton driftfall.
- **V45-I01:** nätets faktiska filer med preliminära kvartsvärden.
- **V45-I05:** faktiskt VD-08-utbyte.
- **V46-I06-LUCKA:** körning av provfallen mot motpart.

Kodens del av dessa rader (lagring av körnings-id, steg och status) har prövats och är OK på Ö-10 och V46-I07.


---
