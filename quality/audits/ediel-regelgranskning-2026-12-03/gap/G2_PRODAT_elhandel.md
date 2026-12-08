# Gap-analys G2: elhandelsföretagets PRODAT-flöden, APERAK på PRODAT och AI-listan

Kod: `main` vid `4c48aab` (ingen skillnad mot `bf0689f` i `lib/`, `app/`, `supabase/`, `__tests__/`; `git diff --stat` är tom). Inga ändringar i repot. Allt är kört lokalt med syntetiska data, utan databas och utan nätanrop.

## Läs detta först

- **Levande väg in:** cron `/api/internal/inbound-mail/cron` → `processInboundEdielMessage` (`lib/ediel/flows/inboundProcessing.ts:933`) → `resolveCanonicalRuntimeDecisionWithRegistry` (`lib/ediel/core/runtimeDecision.ts:808`) → APERAK via `prepareSourceAckDraft` → `buildAperakDraft` (`lib/ediel/ack.ts:1036`) → outbox.
- **Levande väg ut:** `prepareAndQueueProdatSwitch` (Z03, Z03C), `prepareAndQueueSupplyRescissionZ08`, `prepareAndQueueBrpChangeZ09`, `prepareAndQueueProductionContractZ09`, `prepareAndQueueMeteringMethodChangeZ09`, `prepareAndQueueProdatRequestedChange`, `prepareAndQueueProdatZ01FromDataRequest` → `renderProdat26A` (`lib/ediel/prodat/engine.ts:186`) → sändspärr `assertRegistryRulebookAllowsSend` (`lib/ediel/transport/index.part-2.ts:419`).
- **Vad proven täcker:** regelbeslutet (ren funktion `resolveCanonicalRuntimeDecision`), APERAK-bygget, PRODAT-bygget, sändvalideringen i regelboken, tolkning av mottaget APERAK och AI-listans tolk/byggare. Proven ligger i `g2/` (`p1`–`p6`, `matris.py`) med utfall i `g2/p*.out`.
- **Vad proven inte täcker:** allt som avgörs i databasfunktioner (`ediel_apply_supply_source_v1`, `gridex_apply_inbound_ack_source_v1`, `ediel_switch_cancellation_source_v1`, `gridex_ai_bi_reconcile_source_v1` m.fl.). Därför är ärendets tillståndsövergångar (avsnitt 2.2–2.3) till stor del EJ PRÖVAT. Regelbeslutet är dessutom kört utan de källkontexter den levande vägen läser ur databasen (dödsfallskontext, egen Z03-källa för Z04, Z10-källa); där det kan ändra utfallet står det i noten.
- Repots tester är inte körda. Där jag hänvisar till dem är det som lästa, inte som bevis.

Fältmatrisen: `lib/ediel/prodat/prodat26AFieldMatrix.ts` jämförd maskinellt mot bilaga B4 §5.1 — 74 numrerade fält × 13 typer = 962 celler, 0 avvikelser; de tre gruppraderna (elanvändare, anläggning, fakturamottagare) stämmer också (`g2/matris.out`). Matrisen bär bara R/D/O/–; villkoren per undertyp ligger i andra moduler och är bara delvis bundna (se EL-27).

---

## 1. Status per krav

Bevis: "prov pN xx" = eget kört prov (`npx vitest run --config g2/vitest.config.mts pN.test.ts`, rad xx i `g2/pN.out`). "läst" = läst kod, inte kört.

### ACK — APERAK på PRODAT

| Krav | Status | Kod (fil:rad, funktion) | Bevis | Not |
|---|---|---|---|---|
| ACK-06 | DELVIS | `core/runtimeDecision.ts:450`; `aperakEngine.ts:388–401`; `flows/receivedProdatStructuralAcks.ts:14` | prov p1 (två anläggningar), p2 A2 | Beslutet är per anläggning (bara den felaktiga får fel). Men ett APERAK med funktion 34 kan bara byggas när *alla* anläggningar har utfall; den godkända får sitt utfall först när affärseffekten är bokförd i databasen. Hålls den godkända, sänds inte heller det negativa (se avvikelse 4). |
| ACK-07 | DELVIS | `prodat/prodatAckMessageFunction.ts:17–77` | prov p2 A3, A4: `BGM+++27`, `ERC+42`, `FTX+AAO++314::260+Felaktigt Sekvensnummer 2` | Löpnummerfel ger funktion 27 med ERC 42/314 (designbeslut D10). Oläsligt huvud (ERC 40/FTX 102): texten finns (`prodat/prodatAperakText.ts:39`) men ingen levande kod bygger det. |
| ACK-08 | UPPFYLLT | `ack.ts:360` `buildAperakSegments`; `aperakEngine.ts` | prov p2 A1, A5, A6 | `RFF+ACW` = originalets BGM-id, ERC/FTX per anläggning, `RFF+Z07`, `RFF+LI`, `NAD+FR/DO` omvända, Application Reference som originalet. |
| ACK-09 | DELVIS | `inbound/duplicateResponses.ts:27` `prepareDuplicate103Response`, anropad från `lib/inbound-mail/edielInboundProcessor.ts` | läst | Bygger `BGM+++27`, `ERC+40`, `FTX+AAO++103::260+Dubblett av meddelandet`. Dubblettbeslutet fattas i RPC `ediel_prepare_duplicate_103_response_v1` (inte kört). Funktion 27 används, fast källan reserverar 27 för undantagsfall. |
| ACK-10 | SAKNAS | text i `prodat/prodatAperakText.ts:41` | sökning efter `'104'` i `lib/` | Ingen levande kod bygger ERC 40/104. |
| ACK-11 | UPPFYLLT | `core/referenceRegistry.ts:85–90`; `flows/prodatSwitch.ts:258` | läst | BGM-id och ärendereferens är slumpade per original; ett sänt original är oföränderligt och återanvänds inte. Något uttryckligt "rättat ärende"-flöde finns inte — rättning kräver nytt bytesärende. |
| ACK-12 | EJ PRÖVAT | outbox | — | Omsändningslogiken ligger i transport/outbox, utanför det här området. |
| ACK-19 | UPPFYLLT | `rulebook/canonicalPolicyFieldValidator.ts` | prov p2 A8 (DTM+93 i Z04), A9 (RFF+Z02 i Z04): positivt | Fält märkta "–" i mottaget meddelande ger inte fel. Repots `__tests__/ediel-prodat-incoming-unused-fields.test.ts` anropar koden (inte kört här). |
| ACK-24 | AVVIKER | `prodat/prodatHeaderDateRejection.ts`; `prodatAckMessageFunction.ts:38` | prov p1, p2 A7 | `NA` godtas (rätt). Saknad begäran i Z04 avvisas med `BGM+++27`, `ERC+41`, `FTX+AAO++313::260+Kvittensbegäran saknas`. Kravspecifikationen säger att systemet inte ska avvisa (Q30). `XX` avvisas (tillåtet). |
| ACK-25 | UPPFYLLT | `ack/sourceCorrelation.ts:122` `readPhysicalAckSourceCorrelation` | prov p5 R1–R3 | Mottaget APERAK tolkas per anläggning; delkvittens för en av två anläggningar ger utfall bara för den. Tillämpningen sker i RPC `gridex_apply_inbound_ack_source_v1` (inte kört). |
| ACK-26 | EJ PRÖVAT | — | — | Regeln gäller den som tar emot begäran (nätföretaget). För vår mottagning (två Z04 för samma anläggning och datum) avgör databasfunktionen. |
| ACK-27 | DELVIS | `prodat/prodatAperakText.ts:37–48`; `rulebook/ackGuidePolicy.ts:216` | prov p5 R5, R6 | Kodlistan är rätt (100, 102–110; 101 finns inte) och mottaget 101 underkänns. Av koderna byggs i levande kod bara 103 och 109 (`rulebook/prodatDateEventPolicy.ts:57`). 104–108 och 110 byggs aldrig. |
| ACK-28 | UPPFYLLT | `prodat/prodatAperakText.ts:55` `composeProdatAperakText` | prov p2 A5 (`Ärendereferens saknas, kundid=195705172590`), A6, A11 | Form och fältnummer stämmer. Fältnamnen tas ur kolumnen i §2.2 (`Nätområdesid`), inte ur exemplen i §3.6 (`nätområdes-id`); se avvikelse 9 om mottagning. |
| ACK-29 | UPPFYLLT | `aperakEngine.ts:404–`; `ack/sourceCorrelation.ts` | prov p2 A6 (två ERC-grupper), p5 R4 | Både sändning och mottagning. |
| ACK-30 | AVVIKER | `flows/inboundProcessing.ts:1085–1100` | läst | Kan mottagande bolag inte avgöras stannar behandlingen: "No negative CONTRL is created for this routing issue", och inget APERAK. Filen hålls tyst. |
| ACK-31 | DELVIS | `rulebook/ackGuidePolicy.ts:188`; `ack/sourceCorrelation.ts` | prov p5 R8 | Funktion 9 ger positivt CONTRL (rätt, inget syntaxfel) men korrelationen kastar `prodat_aperak_bgm_function_invalid`. Att en handläggaruppgift skapas är inte prövat. Larm för anläggningar som aldrig kvitteras efter en delkvittens är inte prövat. |
| ACK-32 | DELVIS | `ack.ts:806–813` (`commonHeaderReplyApplicationReference`) | prov p1 (Z04 med `23-DGI-PRODAT`) | Saknad Application Reference har en egen väg (fält 311; läst, inte kört). Felaktig referens ger `internal_review` utan APERAK. |
| ACK-33 | UPPFYLLT | `prodat/prodatPartyFields.ts` | prov p1 (SE9 → 227), p2 A11 (3055=999 → `Felaktigt Kund-id 999`) | Fel på kvalificerare rapporteras på fältet den hör till. |
| ACK-34 | UPPFYLLT | — | prov p2 A10 | Kravet är en frihet. Koden kontrollerar ändå vissa grå fält när gruppen sänds (fel kodlista i `NAD+IV` → ERC 42/250). |
| ACK-35 | UPPFYLLT | `aperakEngine.ts` | prov p2 A1 (båda), A5 (bara `RFF+Z07` när ärendereferens saknas), A7 (inga vid huvudfel) | `DTM+178` sänds. |
| ACK-36 | UPPFYLLT | `prodat/prodatDependentConditionEngine.ts` | prov p1 (RFF+Z07 i Z04L godtas), p2 A8–A9 | D-fält vars villkor inte kan avgöras ger varning, inte avvisning. |
| ACK-T23 | UPPFYLLT | som ACK-29 | prov p2 A6 | Alla fel rapporteras, med exakt ERC och fältnummer; texten är aldrig tom. |
| ACK-T24 | UPPFYLLT | som ACK-28 | prov p2 A5 | `ERC+41`, `226`, `Ärendereferens saknas, kundid=<id>`. |
| ACK-T25 | AVVIKER | `flows/inboundProcessing.ts:1307–1342`; `flows/supplyMarketTransition.ts:52` | läst | I produktionsvägen finns ingen kod som bygger ERC 40/105 eller 42/209 för okänd anläggning. Hålls objektet av databasfunktionen sänds inget APERAK. 105 byggs bara av testmotorerna (`testing/agtEngine.ts:813`, `testing/tgtAutoMatcher.ts:753`, `decisionEngine.ts:230` — styrt av registrerat testfall). |
| ACK-T33 | AVVIKER | samma | läst | Samma orsak: tystnad eller håll, inte negativt APERAK. |

### EL — elhandelsföretag (1.2)

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| EL-01 | UPPFYLLT | `prodat/engine.ts:186`; `prodat/compatAdapter.ts:918` `buildProdatZ03FromSwitch` | prov p3 U1 (samma segment som anvisningens exempel) | Balansansvarig krävs först vid sändning (EL-H38). |
| EL-02 | EJ PRÖVAT | `flows/prodatSwitch.ts:132` (`gridex_assert_supplier_switch_ready`) | — | Spärren ligger i en databasvy (`customer_contract_lifecycle_readiness_v`). Ingen tvistflagga hittad i TypeScript-koden. |
| EL-03 | EJ PRÖVAT | `lib/operations/edielAutomation.ts:285` | — | Automatiken finns; "omedelbart" är inte mätt. |
| EL-04 | DELVIS | `lib/operations/supplierSwitchScheduler.ts:107`; `rulebook/deadlinePolicy.ts:79–82` | `bevis/win.out` (fönstret); prov p3b U3–U5 | Fönstret räknas rätt, men kontrolleras bara i `startSupplierSwitch`, `edielAutomation` och `switchReadiness`. Se avvikelse 6. |
| EL-05 | DELVIS | samma; `deadlinePolicy.ts:83–86` | prov p3b U7 | Som EL-04. Z03LK med start i går byggs och passerar sändvalideringen. |
| EL-06 | EJ PRÖVAT | `flows/prodatSwitchCancellation.ts:15`; RPC `ediel_switch_cancellation_source_v1` | prov p3 U11 (Z03C byggs) | Fristen ("deadline") fryses i databasfunktionen, som inte är läst i sak. |
| EL-07 | GÄLLER INTE | — | — | Nätföretagets besked. Mottagningen täcks av ACK-25/27/29. |
| EL-08 | DELVIS | `rulebook/canonicalPolicyFieldValidator.ts`; `lib/inbound-mail/inboundOverdueMonitor.ts:72` | prov p1 (Z04L giltigt) | Z04 kontrolleras mot fältmatrisen. Bevakningen larmar efter 24 timmar, inte tre dagar. |
| EL-09 | DELVIS | `flows/supplyMarketTransition.ts:52` | prov p4 I1 | Z05L godtas i regelbeslutet. Slutdatumet sätts i `ediel_apply_supply_source_v1` (inte kört). |
| EL-10 | EJ PRÖVAT | samma | prov p4 I3, I6 (Z05C, Z04C godtas i beslutet) | Effekten ligger i databasen. |
| EL-11 | DELVIS | `flows/prodatBrpChange.ts:14`; `supabase/schema.sql:5815` | prov p3b U30–U32; läst schema | Z09B byggs rätt. Enmånadsgränsen finns i databasen. Kravet "första dagen i månaden" hittas inte (se EL-H36). |
| EL-12 | DELVIS | `flows/prodatMeteringMethodChange.ts`; `flows/inboundProcessing.ts:1293` | prov p3b U36–U39; p4 I10, I15 | Z09F/G byggs med rätt mätmetod. Mottaget Z06F/Z10 läggs i manuell granskning. 40-dagarsbevakningen är inte spårad. |
| EL-13 | DELVIS | `flows/prodatProductionContract.ts`; `app/api/admin/ediel/production-contracts/route.ts` | prov p3b U33–U35 | Z09D kräver källbundet datumunderlag, annars stopp. Z03 för produktion inte prövat. |
| EL-14 | AVVIKER | `rulebook/canonicalEdielPolicy.ts` (bilateral kapacitet) | prov p4 I5, I8 | Z04D tas emot. Z04A ger `prodat_bilateral_capability_required:Z04:A` → intern granskning, inget APERAK (avvikelse 2). |
| EL-15 | DELVIS | `flows/prodatSupplyRescission.ts:13`; `supabase/schema.sql:34556` | prov p3b U23, U24 | Z08H byggs. Hävningsdag i går stoppas varken av byggaren eller sändvalideringen; om databasens `scope_v1` gör det är inte fastställt. Svarets koppling (samma ärendereferens) görs i `gridex_supply_rescission.matched_end_v1` (läst namn, inte innehåll). |
| EL-16 | EJ PRÖVAT | `flows/inboundProcessing.ts:1307–1342` | läst | TypeScript-vägen kräver inte att APERAK kommit före Z04. Avgörandet ligger i databasfunktionen. |
| EL-17 | UPPFYLLT | `flows/inboundAckProcessing.ts:406–410`; `inboundOverdueMonitor.ts` (Z04-frågan) | läst | Negativt APERAK sätter ärendet till `failed`; Z04-bevakningen väljer bara ärenden med godkänd kvittens. Inte kört. |
| EL-18 | EJ PRÖVAT | — | — | UTILTS S02; hör till annan delgranskning. |

### EL — tillägg (1.3)

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| EL-19 | UPPFYLLT | `flows/prodatCustomerMasterdata.ts`; `rulebook/deadlinePolicy.ts:77,178`; `operations/processNextAction.ts:65` | prov p3 U21 (Z01 byggs med `AB`), p4 I18 (Z02 → positivt APERAK) | Förväntan "Z02 eller negativt APERAK" inom 30 min finns (läst). |
| EL-20 | DELVIS | `supplierSwitchScheduler.ts`; ingen kontroll i `prodat/engine.ts` eller regelbokens sändvalidering | prov p3b U4 (Z03 +15 mån), U22 (Z01 +15 mån): båda passerar | 14-månadersgränsen finns bara i schemaläggaren för Z03. För Z01 finns den inte alls. |
| EL-21 | DELVIS | `prodat/builders/profileRenderer.ts` (`z09_metering_method_normalized`) | prov p3b U9, U10, U36–U39 | Z09F tvingas till `Z04`, Z09G till `Z03`. Z03 med `Z02` eller `Z01` byggs och passerar sändvalideringen; värdet hänger på källan `requestedMethodSource` (`compatAdapter.ts:543`). |
| EL-22 | DELVIS | `rulebook/prodatDateEventPolicy.ts:53–59`; byggaren | prov p3b U35 (`prodat_date_z09d_contract_start_end_exclusive`) | Båda datum stoppas vid bygge; mottaget ger ERC 40/109 (läst). Resten av Z09D-innehållet är inte byggt i prov. |
| EL-23 | DELVIS | fältmatris 210 = D i Z06/Z10 | prov p4 I13 | Z06F med `DTM+92` godtas. Vidarekoppling till ett ännu inte startat ärende är inte prövad. |
| EL-24 | DELVIS | `rulebook/prodatMeterChangePolicy.ts` | prov p4 I15, I17 | Z10 godtas, även med giltighetstid 12:30. Förväntan på två avläsningar är inte spårad. |
| EL-25 | DELVIS | — | prov p4 I10, I11 | E64 och E32 godtas. Skillnaden "följs av UTILTS / följs inte" är inte spårad i kod. |
| EL-26 | UPPFYLLT | `flows/inboundProcessing.ts:1293–1305`, `730–755`; `operationalVerification.ts` `buildSafeMasterdataProposal` | läst | Z06/Z10 skriver aldrig över grunduppgifter; förslag och granskningsärende skapas. |
| EL-27 | DELVIS | `prodat/prodatDependentConditionEngine.ts` | prov p1 (varning `PRODAT_DEPENDENT_CONDITION_UNDETERMINED` för 214, 218, 259) | Villkoret "räkneverkskod finns ⇒ konstant och siffror obligatoriska" avgörs inte; det blir en varning. |
| EL-28 | DELVIS | `prodat/prodatRegisterGroups.ts` | prov p4 I19 (två register godtas); p2 A3–A4 (löpnummer) | Registerstrukturen tolkas. Regeln "övriga uppgifter tas från register 1" är inte prövad. |
| EL-29 | AVVIKER | `prodat/customerIdentity.ts:33–55` `resolveSwedishProdatCustomerIdentity` | läst; prov p3 U15, U16 (byggaren klarar `1` och `89` om de ges) | Källan ger bara organisationsnummer (SE1) eller personnummer (SE2). Födelsedatum och nätföretagets kund-id väljs aldrig, och `DTM+329` sänds inte. Avvikelse 7. |
| EL-30 | SAKNAS | — | prov p3b U13, U13b, U13c, U15b (utgående); p1, p4 I20 (inkommande) | Ingen kontroll av checksiffra, längd (10/12) eller giltigt födelsedatum, i någon riktning. Avvikelse 5. |
| EL-31 | DELVIS | `rulebook/canonicalEdielPolicy.ts` (`bilateralCapabilityVerified`) | prov p3 U12 (Z03/Z25), U25 (Z08LK), p3b U41 (Z09E/E34): alla stoppas utan inställning | Utgående är rätt. Samma spärr stoppar mottagning av Z04A (avvikelse 2). |
| EL-32 | GÄLLER INTE | — | — | Nätföretagets svar. |
| EL-33 | DELVIS | `rulebook/prodatProductScope.ts:59–60`; `prodat/prodatEnergyProduct.ts` | prov p1 (Z04 med `L999` och `L654Q` godtas), p4 I14 (Z06 med `L999` → ERC 42/242) | Produktkoden kontrolleras i Z06 men inte i Z04. `L917` med mätmetod `Z02` godtas i Z04 (prov p1); för Z06/Z10 tillåter `prodatProductScope.ts:59` bara `Z01`/`Z04` — inte prövat. |
| EL-34 | DELVIS | `prodat/customerIdentity.ts:44–53`; `prodat/render/segments.ts` | prov p3 U17 (54 tecken → `prodat_party_field_invalid`), p3b U18 (två namnrader byggs om de ges), U26 | Långa företagsnamn delas inte. Namn sätts ihop som "förnamn efternamn" i ett fält. Regeln om `.` i tom adressrad 1 hittas inte. Tecken utanför ISO 8859-1 passerar byggare och sändvalidering. |
| EL-35 | DELVIS | se EL-H38 | prov p3b U2 | Balansansvarig krävs vid sändning. "Omedelbart" inte mätt. |
| EL-36 | EJ PRÖVAT | — | — | Ingen kod mäter tre veckor. |
| EL-37 | DELVIS | se EL-11, EL-H36 | — | — |
| EL-38 | EJ PRÖVAT | — | — | Kundportal och lagringstid; utanför PRODAT. |
| EL-39 | EJ PRÖVAT | — | — | Fakturering; utanför PRODAT. |
| EL-H01 | UPPFYLLT | `core/referenceRegistry.ts:85–90` | läst; prov p3 (`RFF+LI`) | Egen ärendereferens är slumpad (34 tecken). Att mottagna referenser nycklas med avsändare är inte prövat. |
| EL-H02 | DELVIS | `flows/prodatSwitchCancellation.ts:31` (`transactionReference:basis.li`) | läst | Z03C bär originalets referens. Matchning av Z04C/Z05C sker i databasen. |
| EL-H03 | DELVIS | — | läst | Nytt Z03 kräver nytt bytesärende och får ny referens. Ordningen Z03C → nytt Z03 tvingas inte i den kod jag läst. |
| EL-H04 | EJ PRÖVAT | — | — | Bekräftad → återtagen → bekräftad igen: avgörs i `ediel_apply_supply_source_v1`. Ärendestatusen i TypeScript (`lib/operations/types.ts:149–160`) har `cancelled_before_start` men ingen återgång. |
| EL-H05 | EJ PRÖVAT | — | prov p4 I6 | Z04C godtas i beslutet; effekten är i databasen. |
| EL-H06 | DELVIS | `flows/supplyEndFollowup.ts` via `inboundProcessing.ts:1328–1333` | läst | Uppgift om slutmätvärden skapas efter Z05. Att inga mätvärden väntas efter C är inte prövat. |
| EL-H07 | EJ PRÖVAT | — | — | Databasen. |
| EL-H08 | DELVIS | — | prov p4 I2 | Retroaktivt Z05LK avvisas inte i regelbeslutet. |
| EL-H09 | EJ PRÖVAT | — | — | Databasen. |
| EL-H10 | DELVIS | som EL-04 | `bevis/win.out`; prov p3 U1 (`DTM+92:…0000`, `DTM+ZZZ:1:805`) | Klockslag och normaltid rätt. |
| EL-H11 | SAKNAS | `lib/operations/types.ts:149–160` | sökning efter `bevak`/`monitored` | Inget tillstånd "bevakas" och ingen manuell registrering av avvisning per e-post. Z04-larmet går efter 24 timmar även för bevakade Z03LK. |
| EL-H12 | EJ PRÖVAT | — | — | Ingen löpande avtalskontroll hittad. |
| EL-H13 | DELVIS | `flows/prodatSwitch.ts:48–60` | läst | Inflytt (`request_type = move_in`) ger LK. Nyanslutning särskiljs inte. |
| EL-H14 | GÄLLER INTE | — | — | Nätföretagets kontroll. |
| EL-H15 | EJ PRÖVAT | — | — | — |
| EL-H16 | AVVIKER | som EL-29 | — | Första hand rätt; andra och tredje hand saknas. Jämförelse av kundidentitet i Z04 mot Z03 är inte prövad. |
| EL-H17 | SAKNAS | `prodat/customerIdentity.ts` | läst | Ingen hantering av skyddad folkbokföring i identitetsvalet. |
| EL-H18 | DELVIS | fältmatris 229 (3 komponenter à 35) | läst | Formatet stöds; hur raderna fylls är inte prövat. |
| EL-H19 | UPPFYLLT | som EL-19 | som EL-19 | — |
| EL-H20 | DELVIS | `inboundOverdueMonitor.ts:72,120–140` | läst | Larm "Z04-svar saknas" finns, men efter 24 timmar. Kontroll av Z04 mot sänt Z03 görs i databasen. |
| EL-H21 | EJ PRÖVAT | status `manual_followup_required` finns | — | Vägen är inte spårad. |
| EL-H22 | DELVIS | `operations/processNextAction.ts:99–103` | läst | Z06-bevakning finns; när den startas är inte spårat. |
| EL-H23 | DELVIS | — | prov p4 I13 | Mottagning före leveransstart godtas i beslutet. |
| EL-H24 | EJ PRÖVAT | fältmatris 306 (`Z11`,`Z12`) | — | Lagringen är inte spårad. |
| EL-H25 | DELVIS | som EL-33 | — | — |
| EL-H26 | AVVIKER | som EL-14 | prov p4 I5 | — |
| EL-H27 | DELVIS | — | prov p4 I8; p1 (Z04D utan 319) | Z04D godtas med `RFF+Z07`, avvisas utan. Att en mottagning skapas oombett är inte prövat. |
| EL-H28 | DELVIS | `supabase/schema.sql:5613–5832` (parametern `notice`) | läst | Undantag från enmånadsregeln är möjligt i databasen; när det används är inte spårat. |
| EL-H29 | DELVIS | som EL-22 | prov p3b U35 | Tidsreglerna (tio dagar, samma dag) hittas inte i byggare eller sändvalidering. |
| EL-H30 | EJ PRÖVAT | — | — | — |
| EL-H31 | EJ PRÖVAT | — | — | — |
| EL-H32 | DELVIS | som EL-15 | prov p3b U24 | — |
| EL-H33 | EJ PRÖVAT | — | — | — |
| EL-H34 | EJ PRÖVAT | — | — | Databasen. |
| EL-H35 | EJ PRÖVAT | — | — | — |
| EL-H36 | DELVIS | `supabase/schema.sql:5815` | prov p3b U31 (giltig den 15:e byggs och passerar); sökning i schemat | Ett Z09B per händelse/anläggning och enmånadsgräns finns. Ingen kontroll av "första dagen i månaden" hittad, varken i TypeScript eller i schemat. |
| EL-H37 | EJ PRÖVAT | — | — | — |
| EL-H38 | UPPFYLLT | `transport/index.part-2.ts:419`; `rulebook/validator.ts:724` | prov p3b U2: `FIELD_MATRIX_REQUIRED_FIELD_MISSING: NAD+Z02 … krävs för PRODAT Z03` | Byggaren ger inget fel (se N2), men sändvalideringen blockerar. |
| EL-H39 | DELVIS | `flows/aiListFlow.ts:21` | läst | AI-lista kan begäras manuellt; ingen automatik kring byte av balansansvarig. Rekommendation. |
| EL-H40 | DELVIS | `prodat/builders/profileRenderer.ts` | prov p3b U36–U40 | Mätmetoden tvingas rätt. Retroaktivt datum stoppas inte i byggare eller sändvalidering (U40). |
| EL-H41 | DELVIS | — | prov p4 I10, I15 | Svaren tas emot; att "bara positivt APERAK" avslutar bevakningen är inte prövat. |
| EL-H42 | DELVIS | — | prov p4 I10, I11 | — |
| EL-H43 | EJ PRÖVAT | — | — | — |
| EL-H44 | AVVIKER | `rulebook/prodatMeterChangePolicy.ts` | prov p4 I16 | Se EL-T21. |
| EL-H45 | DELVIS | — | prov p3b U41 (utgående stoppas); p4 I12 (Z06E utan kundstatus godtas i beslutet) | Mottaget Z06E/E34 utan kundstatus ger inget negativt APERAK i mitt prov. Den levande vägen skickar med dödsfallskontext ur databasen, vilket kan ändra utfallet — inte prövat. |
| EL-N4 | DELVIS | som EL-05 | — | — |
| EL-N5 | GÄLLER INTE | — | — | Nätföretagets kontroll; avvisningen tas emot som negativt APERAK. |
| EL-N6 | DELVIS | `intent/intentEngine.ts:134`; sändvalideringen | prov p3b | Före sändning kontrolleras id:n, balansansvarig och fältmatris. "I tid" bara delvis (EL-04), kundidentitet inte alls (EL-30). |
| EL-N7 | SAKNAS | som EL-H17 | — | Rekommendation. |
| EL-N8 | GÄLLER INTE | — | — | Handläggningsfall hos nätföretaget. |
| EL-N9 | EJ PRÖVAT | — | — | Z03 för produktion. |
| EL-N10 | DELVIS | som EL-13 | — | — |
| EL-N11 | GÄLLER INTE | — | — | Nätföretagets bekräftelse. |
| EL-N12 | GÄLLER INTE | — | prov p4 I3 | Nätföretagets frist; Z05C tas emot. |
| EL-N13 | DELVIS | `flows/inboundProcessing.ts:1293` | prov p4 I10 | Oanmält Z06F godtas i beslutet och läggs i granskning. |
| EL-N14 | EJ PRÖVAT | — | — | UTILTS. |
| EL-N15 | EJ PRÖVAT | — | — | Z04A utan kund-id är inte prövat; Z04A stoppas redan av avvikelse 2. |
| EL-N16 | DELVIS | som EL-H27 | — | — |
| EL-T19 | UPPFYLLT | som EL-19 | prov p4 I18 | — |
| EL-T20 | AVVIKER | `flows/inboundProcessing.ts:1293–1305` | läst | Z06F/Z06G/Z10M får bara CONTRL automatiskt. Positivt APERAK och uppdatering kommer först efter manuell granskning. Avvikelse 3. |
| EL-T21 | AVVIKER | `rulebook/prodatMeterChangePolicy.ts` | prov p4 I16 | Z10 med samma nya och gamla mätarnummer ger positivt utfall i regelbeslutet, inte ERC 42/224. |
| EL-T22 | UPPFYLLT | `rulebook/canonicalPolicyFieldValidator.ts` | prov p1: `Referens till anläggning saknas` (41/319) | — |

### AI — AI- och BI-lista

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| AI-01 | DELVIS | `aiBiReconciliation.ts:14–36`; `aiBiImportEngine.ts:11`; RPC `gridex_ai_bi_reconcile_source_v1` | läst; prov p6 AI13, AI14 | Listan skriver aldrig över grunduppgifter och avvikelser kräver beslut. Vad som jämförs avgörs i RPC:n (inte kört); TypeScript-funktionen `discrepancyReasonsForAiBiRow` jämför bara anläggning, nätområde och nätföretag. |
| AI-02 | AVVIKER | `aiListFormat.ts:28–31`; `aiList.ts:130–178` | prov p6 AI0, AI4, AI11 | Semikolon, `.csv`, `Ver20140401` och filnamn stämmer. Men huvudposten godtas bara med exakt tio fält utan avslutande semikolon. Avvikelse 1. |
| AI-03 | DELVIS | `aiListFormat.ts:40–52` | prov p6 AI1, AI2, AI6, AI7 | Flera rader per anläggning och periodkontrollen fungerar när huvudet saknar avslutande semikolon. Sorteringsordning kontrolleras inte. |
| AI-04 | DELVIS | `aiList.ts:179–204`; `aiListFormat.ts:61–68` | prov p6 AI11 | Rätt fält lämnas tomma, obligatoriska fält krävs, detaljraden slutar med semikolon. Huvudposten sänds utan avslutande semikolon. |
| AI-05 | DELVIS | `aiListFormat.ts:21`, `aiBiReconciliation.ts:49` | prov p6 AI8, AI12 | BI tolkas och får inte sändas av elhandelsföretag. Förslag i stället för automatiskt id-byte: läst, inte kört. |
| AI-06 | UPPFYLLT | `aiBiReconciliation.ts:24–36` `assertAiBiNeverOverwritesMasterdata` | läst | — |
| AI-07 | DELVIS | `aiList.ts:357` (`transportType:'smtp'`); `intent/intentEngine.ts:150` | läst | Inget Ediel-kuvert. TLS-kravet är inte granskat. |
| AI-H01 | DELVIS | `aiBiPersonalDataStorage.ts`; `aiBiProcessingDecision.ts` | läst | Lagring kräver ett uttryckligt beslut per bolag. Att listan kasseras efter avstämning är inte prövat. |

---

## 2. Avvikelser, viktigast först

**1. AI-listans huvudpost: anvisningens eget exempel avvisas — BEKRÄFTAT (AI-02, AI-03, AI-04)**
- Kod: `parseAiBiTechnicalFile`, `lib/ediel/aiListFormat.ts:28–31` (`fields.length!==10`); `buildHeader`, `lib/ediel/aiList.ts:150–178`.
- Faktiskt: `AI;99999;Elverket;88888;Elhandlaren;201406010832;;20140501;20140601;Ver20140401;` ger `ai_list_header_invalid`. Egen lista byggs med huvudet `…;Ver20140401` utan avslutande semikolon.
- Förväntat: bilaga B4 §5.13 återger huvudposten och alla exempelrader med avslutande semikolon.
- Konsekvens: en AI- eller BI-lista från ett nätföretag som följer exemplet kan inte läsas in, så avstämningen av grunduppgifter (inklusive balansansvarig och kund per anläggning) uteblir. Egen lista kan avvisas av mottagaren.
- Verifierat: prov p6 AI0 (kastar) mot AI1 (samma fil utan semikolon i huvudet: två rader). Repots test `__tests__/ediel-ai-list-format.test.ts:16` låser formen utan semikolon.
- Förbehåll: jag har läst bilagans återgivning, inte originalet (AI 14-A-3 s. 8–11).
- Rättning: godta och sänd huvudposten med avslutande semikolon.

**2. Anvisad leverans (Z04A) tas inte emot utan bilateral inställning — BEKRÄFTAT i regelbeslutet (EL-14, EL-H26, avsnitt 2.3)**
- Kod: policyvalet i `lib/ediel/rulebook/canonicalEdielPolicy.ts`; följden i `lib/ediel/flows/inboundProcessing.ts:1203–1207` och `508–528`.
- Faktiskt: Z04 med `Z26` ger `internal_review` med skälet `prodat_bilateral_capability_required:Z04:A`. Bara CONTRL planeras; inget APERAK och ingen leverans skapas.
- Förväntat: Z04A "tas alltid emot"; kravet på bilateral överenskommelse får inte stoppa mottagningen (fråga Q24).
- Konsekvens: bolaget blir leverantör enligt föreskriften utan att systemet vet om det — ingen leverans, inga mätvärden kopplas, ingen faktura. Nätföretaget får ingen kvittens.
- Verifierat: prov p4 I5. Samma sak för Z04 med `Z25` (I9).
- Rättning: skilj sändning från mottagning; ta alltid emot Z04A och skapa leveransen, med en handläggaruppgift om överenskommelse saknas.

**3. Mottaget Z06 och Z10 får inget APERAK automatiskt — TROLIGT (EL-T20, EL-12, EL-N13; även ACK-04)**
- Kod: `processInboundEdielMessage`, `lib/ediel/flows/inboundProcessing.ts:1293–1305`.
- Faktiskt: för Z06 och Z10 skapas ett granskningsärende och enbart positivt CONTRL. Händelsetexten säger "Egna slutliga svar följer deras beständiga skrivkvitton" — positivt APERAK byggs först när en handläggare godkänt.
- Förväntat: APERAK inom 30 minuter; i systemtestet uppdatering och positiv kvittens.
- Konsekvens: nätföretaget får ingen applikationskvittens i tid för mätarbyten och strukturändringar, och måste larma. Uppgifterna (mätare, avräkningsmetod) ligger kvar oförändrade tills någon handlagt.
- Verifierat: läst kod. I testmiljö kan testmotorn (`syncActorTestingGlobally`, rad 1245) svara i stället; den vägen är styrd av testfall och säger inget om produktion.
- Rättning: kvittera positivt när meddelandet är mottaget och lagrat som ärende, och håll tillämpningen av uppgifterna som ett eget steg.

**4. Negativt APERAK hålls tillbaka när en annan anläggning i samma meddelande väntar — BEKRÄFTAT i byggaren, följden TROLIG (ACK-06)**
- Kod: `lib/ediel/aperakEngine.ts:388–401`; `createAutomaticPositiveAcks`, `lib/ediel/flows/inboundProcessing.ts:612–632`; `rad 1341–1342`.
- Faktiskt: med två anläggningar där en är felaktig kastar bygget `APERAK_PRODAT_OBJECT_OUTCOME_MISSING` om inte den godkända anläggningen också har ett utfall. Felet fångas och blir en logghändelse. Den godkända får utfall först när dess affärseffekt är bokförd.
- Förväntat: den felaktiga avvisas, övriga godkänns; flera APERAK för samma PRODAT är tillåtet (ACK-25).
- Konsekvens: om den godkända anläggningen hålls (t.ex. okänd hos oss) får nätföretaget ingen kvittens alls, inte ens för den som är fel.
- Verifierat: prov p2 A2 (bygget kastar); fångsten läst.
- Rättning: sänd det negativa utfallet för sig, och det positiva när effekten är bokförd.

**5. Kund-id kontrolleras inte — BEKRÄFTAT (EL-30, EL-N6)**
- Kod: ingen; `lib/ediel/prodat/customerIdentity.ts`, `lib/ediel/prodat/prodatPartyFields.ts`.
- Faktiskt: Z03 byggs och passerar sändvalideringen med personnummer med fel checksiffra, organisationsnummer med fel checksiffra, tio siffror märkta `SE2` och födelsedatumet `19681340`. Mottaget Z04 med fel checksiffra eller tio siffror som `SE2` godtas.
- Förväntat: 10 tecken och checksiffra för organisationsnummer, 12 tecken och checksiffra för personnummer, giltigt datum.
- Konsekvens: nätföretaget avvisar anmälan (ERC 42/227) och bytet försenas; åt andra hållet sparas en felaktig kundidentitet.
- Verifierat: prov p3b U13, U13b, U13c, U15b; p1; p4 I20.
- Rättning: en gemensam kontrollfunktion i byggaren och i mottagningsvalideringen.

**6. Sändfönstret för Z03 kan kringgås — TROLIGT (EL-04, EL-05, EL-20, EL-H10)**
- Kod: fönstret finns i `lib/operations/supplierSwitchScheduler.ts:107`. `prepareAndQueueProdatSwitch` (`lib/ediel/flows/prodatSwitch.ts:109`) kontrollerar det inte, och skickar inte med `sendWindowOpensAt`/`sendWindowClosesAt` till ärendet. Direktanrop utan schemakontroll: `app/admin/cis/actions.ts:770`, `app/admin/ediel/actions.part-4.ts:585`.
- Faktiskt: Z03L med start om 5 dagar, om 15 månader och i går byggs utan fel och passerar regelbokens sändvalidering.
- Konsekvens: en handläggare kan sända en anmälan som nätföretaget avvisar, eller en Z03LK som kommer för sent så att kunden blir anvisad.
- Verifierat: prov p3b U3–U5, U7; anropen lästa. Om databasspärren `gridex_assert_supplier_switch_ready` fångar det är inte prövat.
- Rättning: lägg fönsterkontrollen i `prepareAndQueueProdatSwitch` eller i sändspärren, så att alla vägar går genom den.

**7. Kund-id väljs bara som person- eller organisationsnummer — TROLIGT (EL-29, EL-H16, EL-H17, EL-N7)**
- Kod: `resolveSwedishProdatCustomerIdentity`, `lib/ediel/prodat/customerIdentity.ts:33–55`.
- Faktiskt: saknas båda blir id tomt; nätföretagets kund-id och födelsedatum används aldrig, skyddad folkbokföring hanteras inte, `DTM+329` sänds inte.
- Konsekvens: kunder utan svenskt personnummer eller med skyddad identitet kan inte anmälas; för skyddad identitet sänds personnumret där handboken kräver nätföretagets kund-id.
- Verifierat: läst kod. Byggaren klarar formerna om de ges (prov p3 U15, U16).
- Rättning: prioritetsordning i tre steg och en markering för skyddad identitet.

**8. Okänd anläggning ger tystnad i stället för negativt APERAK — TROLIGT (ACK-T25, ACK-T33, ACK-30)**
- Kod: `lib/ediel/flows/inboundProcessing.ts:1085–1100` (okänt bolag), `1307–1342` (objekt som hålls).
- Faktiskt: ingen produktionskod bygger ERC 40/105, 40/107 eller 42/209. Kan bolaget inte avgöras, eller hålls objektet av databasfunktionen, sänds inget APERAK.
- Konsekvens: nätföretaget vet inte att meddelandet inte kunde tas om hand; i aktörstestet underkänns det.
- Verifierat: läst kod och sökning; databasfunktionens utfall för okänd anläggning är inte kört.
- Rättning: översätt "objektet kan inte identifieras" till ERC 40/105.

**9. Mottaget APERAK underkänns på ordalydelse — BEKRÄFTAT i regelbeslutet, följden inte prövad (ACK-27, ACK-28, ACK-T23, ACK-T25)**
- Kod: `validateCanonicalAckGuide`, `lib/ediel/rulebook/ackGuidePolicy.ts:216–219`.
- Faktiskt: ett negativt APERAK med texten `Felaktigt nätområdes-id SUV` (formen i anvisningens exempel) ger `applicationDecision=rejected` med `ACK_PRODAT_INVALID_TEXT_INVALID`, eftersom koden kräver `Felaktigt Nätområdesid …`. Samma sak väntas för 105 med den engelska texten som testhandledningen godtar.
- Förväntat: textens innehåll kontrolleras inte; ERC och fältnummer avgör.
- Konsekvens: korrelationen per anläggning fungerar ändå (prov p5 R4). Om underkännandet hindrar att avvisningen slår igenom på ärendet är inte prövat — i så fall blir en avvisad anmälan liggande som obesvarad.
- Rättning: behandla textavvikelser som anmärkning, aldrig som skäl att inte tillämpa utfallet.

**10. Saknad kvittensbegäran avvisar hela meddelandet — BEKRÄFTAT (ACK-24)**
- Kod: `lib/ediel/prodat/prodatAckMessageFunction.ts:38–60`.
- Faktiskt: Z04 utan `BGM/4343` ger `BGM+++27`, `ERC+41::260`, `FTX+AAO++313::260+Kvittensbegäran saknas`.
- Förväntat enligt kravspecifikationen: avvisa inte, sänd APERAK ändå (Q30). Källorna säger olika, så beteendet är tillåtet enligt PRODAT Bilaga 4.
- Konsekvens: en bekräftad leverans avvisas på en formalitet.
- Verifierat: prov p1, p2 A7.

**11. Z10 med samma nya och gamla mätarnummer godtas — BEKRÄFTAT i regelbeslutet (EL-T21, EL-H44)**
- Faktiskt: positivt utfall i beslutet (prov p4 I16); förväntat ERC 42/224 `Felaktigt mätarnummer <nr>`. Den levande vägen läser dessutom en Z10-källkontext ur databasen som inte fanns i provet.

**12. Byte av balansansvarig kontrolleras inte mot månadsskifte — TROLIGT (EL-11, EL-37, EL-H36)**
- Faktiskt: Z09B med giltighetsdatum den 15:e byggs och passerar sändvalideringen (prov p3b U31). Enmånadsgränsen finns i `supabase/schema.sql:5815`; någon kontroll av första dagen i månaden hittas inte.

**13. Tillståndet "bevakas" saknas — BEKRÄFTAT genom sökning (EL-H11)**
- Ärendestatus (`lib/operations/types.ts:149–160`) saknar tillståndet, och Z04-larmet (`lib/inbound-mail/inboundOverdueMonitor.ts:72`) går efter 24 timmar för alla Z03. Handboken ger tre dagar, och för bevakade Z03LK väntas inget Z04 alls.

**Mindre:** produktkod kontrolleras i Z06 men inte i Z04 (EL-33, prov p1/p4 I14). Z03 kan byggas med mätmetod `Z02` (EL-21, prov p3b U9). Z01 saknar 14-månadersgräns (EL-20, prov p3b U22). Z08H och Z09F med datum bakåt i tiden stoppas inte i byggare eller sändvalidering (EL-15, EL-H40; prov p3b U24, U40) — databasens villkor är inte lästa i sak. Databasens regelpaket för Z08 är låst till `guide_revision='3'` (`supabase/schema.sql`, `gridex_supply_rescission.scope_v1`), samma sak som F8.

Sidoiakttagelse utanför området: ett APERAK med `E2SE5A` i UNH ger negativt CONTRL (`UNSM_MESSAGE_STRUCTURE_INVALID`, prov p5 R12), fast CONTRL bara ska pröva syntax. PRODAT med `E2SE5A` eller `E2SE7A` ger `internal_review` utan APERAK (prov p1). Jämför F9.

---

## 3. Tidigare fynd

| Fynd | Hör till | Läge |
|---|---|---|
| F2 (flera meddelanden plattas ihop) | ACK-06, ACK-25 | Inte omprövat här; koden är oförändrad. Mina prov använder ett meddelande per överföring. |
| F3 (två bilagor i ett mail) | ACK-08 (indirekt) | Inte omprövat. |
| F4 (CONTRL-kontroller) | — | Utanför området. |
| F5, F9, F10, N4 | — | UTILTS; utanför området. Samma mönster som F9 syns för PRODAT (okänd version → ingen kvittens). |
| F6 (testflagga) | — | Utanför området. Not: mina exempel-UNB med `++1` sist är kvittensbegäran, inte testflagga; APERAK-bygget återger originalets testflagga. |
| F7 | — | Utanför området. |
| F8 (låst mot rev 3; namnsammanslagning) | EL-34, ACK-28 | Stämmer. Tillägg: `guide_revision='3'` är också ett villkor i databasfunktionen för Z08. Fältmatrisen är identisk med rev 4 (962 celler). |
| F11 (`.or()`-filter) | ACK-25 | Inte omprövat. |
| F12 (strängmatchande skript) | — | Stämmer i sak; inte omprövat. |
| F1, N1 | — | Mätvärden och Z14; utanför området. |
| N2 (Z03 utan balansansvarig) | EL-01, EL-35, EL-H38 | **Ändrat.** Byggaren ger fortfarande inget fel, men regelbokens sändvalidering blockerar (`FIELD_MATRIX_REQUIRED_FIELD_MISSING`, prov p3b U2), och den anropas från den levande sändvägen (`transport/index.part-2.ts:419`). Kvar: felet upptäcks sent, efter att originalet skapats. |
| N3 (långa namn, tecken utanför ISO 8859-1) | EL-34 | Stämmer (prov p3 U17). Tillägg: två namnrader fungerar om de ges färdigdelade (p3b U18), och tecken utanför ISO 8859-1 passerar också sändvalideringen (U26). |
| N5 (`buildProdatMessage`) | — | Inte omprövat; bara nåbar från tester. |
| N6 (27.A) | — | Stämmer: `E2SE7A` ger `internal_review` (prov p1). |
| A1 (APERAK per anläggning) | ACK-06, 08, 28, 29, 35 | Nu kört: struktur, koder, texter och referenser stämmer (prov p2). Se avvikelse 4 och 8. |
| A2 (dubblett 103) | ACK-09 | Koden finns på levande väg; fortfarande inte körd (kräver databas). |
| P9 (fönstret kan kringgås?) | EL-04, EL-05 | Besvarat: troligen ja, se avvikelse 6. |

---

## 4. Summering

134 krav-ID.

| Status | Antal |
|---|---|
| UPPFYLLT | 22 |
| DELVIS | 59 |
| AVVIKER | 12 |
| SAKNAS | 5 |
| GÄLLER INTE | 7 |
| EJ PRÖVAT | 29 |

Per prefix: ACK (25) — 12 uppfyllt, 6 delvis, 4 avviker, 1 saknas, 2 ej prövat. EL 1.2 (18) — 2 uppfyllt, 8 delvis, 1 avviker, 1 gäller inte, 6 ej prövat. EL 1.3 (83) — 7 uppfyllt, 39 delvis, 6 avviker, 4 saknas, 6 gäller inte, 21 ej prövat. AI (8) — 1 uppfyllt, 6 delvis, 1 avviker.

De flesta "DELVIS" och "EJ PRÖVAT" beror på samma sak: ärendets tillstånd och affärseffekten av Z04, Z05, Z04C och Z05C avgörs i databasfunktioner som inte går att köra här (Postgres 17 krävs, se RAPPORT del 1). Avsnitt 2.2–2.3 i kravspecifikationen kan därför inte bedömas förrän de funktionerna körs mot en databas med två bolag.
