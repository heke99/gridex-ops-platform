# Gap-analys G4: UTILTS, mätvärden och kvittenser på UTILTS

Omfattning: UTL-01–11, UTL-U…, UTL-N…, MV-01–11, MV-H…, MV-U…, MV-N… samt ACK-13–18, ACK-U29–U36, ACK-N62–N65 och ACK-T28–T32. Totalt 128 krav-ID. Inga ändringar är gjorda i repot.

## Läs detta först

**Levande väg.** Cron `/api/internal/inbound-mail/cron` → `processInboundEmailMessage` (lib/inbound-mail/edielInboundProcessor.ts) → `processInboundEdielMessage` (lib/ediel/flows/inboundProcessing.ts:933) → `processInboundUtiltsMessage` (= `processInboundUtiltsMessageByCanonicalPolicy`, lib/ediel/flows/utiltsInboundPolicyProcessor.ts:232) → för E66 `processActualMeteringUtiltsMessage` (lib/ediel/flows/utiltsDataRequest.part-2.ts:362). Där körs i tur och ordning: regelmotorn `runUtiltsRuntimeForMessage` (lib/ediel/utiltsEngine.ts:1052), strukturjämförelsen, lagringsförberedelsen `prepareUtiltsConsumptionContracts` (:488), databaslagringen `gridex_persist_utilts_consumption_v1` (:490), mätvärdesskrivningen (:888) och sist kvittenserna `createUtiltsRuntimeAcks` (:945). S02, S03 och E31 går samma väg fram till lagringen men ger aldrig mätvärde eller fakturaunderlag.

Vid sidan av finns den äldre importvägen `importUtiltsMeteringValue` (lib/inbound-mail/inboundStatusUpdater.ts:809), som fortfarande anropas från `applySafeInboundStatusUpdate` (lib/inbound-mail/edielInboundProcessor.ts:372) när ett inkommande UTILTS matchar en utgående begäran.

**Vad som är kört och inte.** Regelmotorn, lagringsförberedelsen och kvittensbyggarna är körda med syntetiska meddelanden (fem provfiler, se sist). Allt som ligger i databasen – revisioner, dubblettkontroll, avsändarunderlag, fakturaspärr – är bara läst i `supabase/schema.sql` och TypeScript-koden. Det finns ingen databas i den här miljön. Sådana rader har beviset "läst kod" och avvikelserna är märkta TROLIGT.

**Korsning mellan bolag.** Jag har inte hittat någon väg i det här området där ett bolags mätvärden kan hamna hos ett annat. Anläggningen matchas alltid med bolagets id (lib/ediel/flows/utiltsDataRequest.part-1.ts:853), lagringsfunktionen kontrollerar att källmeddelandet tillhör samma bolag och miljö (supabase/schema.sql:36588–36592), och både serienyckeln och mätvärdesnyckeln börjar med bolagets id. Detta är läst, inte kört.

## 1. Status per krav

### Kvittenser på UTILTS (ACK)

| Krav | Status | Kod (fil:rad, funktion) | Bevis | Not |
|---|---|---|---|---|
| ACK-13 | DELVIS | lib/ediel/utiltsEngine.ts:459 applyUtiltsHeaderGuide; lib/ediel/utilts/headerGuide.ts:12; lib/ediel/flows/utiltsDataRequest.part-1.ts:682 | eget prov p1 #03, #04, #37 (hdr=true, alla transaktioner guide_rejected); p3 C (BGM 313, ingen RFF+ACW) | Fungerar för fält 202–208, 313, 501, 502. Fel version (312) ger undantag i stället (UTL-U12). Saknad roll (509) upptäcks inte av UTILTS-motorn (p5 c). |
| ACK-14 | UPPFYLLT | lib/ediel/utiltsEngine.part-1.ts:199 resolveUtiltsTransactionDispositions; lib/ediel/flows/utiltsDataRequest.part-1.ts:744 | eget prov p1 #20, #56, #57, #67; p3 B | Negativt APERAK per transaktion med ERC 41/42 och fältnummer. Vilka fel som faktiskt upptäcks: se UTL-raderna. |
| ACK-15 | DELVIS | lib/ediel/utiltsEngine.part-1.ts:344, :1263–1300; lib/ediel/utilts/quantityPrecision.ts:51; lib/ediel/utilts/qualifyReceivedStructure.ts:117 | eget prov p1 #11, #12, #55; p4 #5, #8, #11, #14 | UTILTS-ERR ges för E10, E87, E51, E73, E61/E62 och ett E50-fall. Flera lagringshinder ger i stället undantag utan någon kvittens (delmånad, reaktiv energi, bakvänd period, okänd kvalitetskod). |
| ACK-16 | DELVIS | lib/ediel/aperakEngine.ts:197; lib/ediel/flows/utiltsDataRequest.part-1.ts:770 | eget prov p3 A (BGM 312, ERC 100, FTX OK); läst kod för levande väg | Byggaren är rätt och blandar aldrig positivt och negativt (ett APERAK per transaktion). I levande väg hålls godkända transaktioner utan kvittens tills avsändarunderlag lagts in för hand (avvikelse 1). |
| ACK-17 | UPPFYLLT | lib/ediel/flows/utiltsDataRequest.part-2.ts:490 (lagring), :888 (mätvärde), :945 (kvittens); lib/ediel/utilts/utiltsReplyAfterStore.ts:46 | läst kod | Ordningen är lagra serie → skriv mätvärde → skapa APERAK. Samma förbehåll som ACK-16. |
| ACK-18 | DELVIS | lib/ediel/ack.ts:675 buildUtiltsErrSegments | eget prov p3 D, D4 | Bara avvisad transaktion, RFF+TN, RFF+E66, BGM …+AB. Avvikelser: E87 skrivs om till E10 när källraden saknar objektkoppling (p3 D, D3; ack.ts:608); hårdkodade testanläggningar för S02 (ack.ts:648–652). |
| ACK-U29 | DELVIS | lib/ediel/utiltsEngine.part-1.ts:199; lib/ediel/flows/utiltsDataRequest.part-1.ts:710 | eget prov p1 #54 (ok / negativt APERAK / UTILTS-ERR i samma meddelande) | Tre undantag utan kvittens: internal_review (responseType none), undantag i lagringsförberedelsen, och avsändarunderlag som saknas. Kontroll av att våra egna sända transaktioner (E73) alla kvitterats: EJ PRÖVAT. |
| ACK-U30 | AVVIKER | lib/ediel/flows/utiltsDataRequest.part-1.ts:710–790 | läst kod; p3 A | Ett APERAK respektive ett UTILTS-ERR skapas per transaktion, inte ett per typ och meddelande. Tillåtet i dag (b-testfall) men mot rekommendationen och mot det planerade kravet 2027. Ett meddelande med 999 transaktioner ger 999 kvittensmeddelanden. |
| ACK-U31 | UPPFYLLT | lib/ediel/utiltsEngine.part-1.ts:1469 (ERR → positivt APERAK); lib/ediel/flows/inboundProcessing.ts:209, :950, :1262 | läst kod; eget prov p5 g misslyckades på egen testdata och är inget bevis | Mottaget UTILTS-ERR ger CONTRL och APERAK, aldrig ERR. Mottaget APERAK går till kvittenshanteringen utan eget APERAK. |
| ACK-U32 | DELVIS | lib/ediel/ack.ts:675 | eget prov p3 D, D2 | Svarskod 41, samma referens till ursprungligt dokument, identifierande fält återges. Två avvisningsorsaker för samma transaktion ger två ERR-transaktioner (p3 D2), vilket regeln avråder från. |
| ACK-U33 | DELVIS | lib/ediel/aperakEngine.ts:300–315 | eget prov p3 A, B, B2, C; p5 f | Allt stämmer utom DOC: koden skriver alltid `DOC+<typ>:SVK:260`, även för E66 och E31 (aperakEngine.ts:309). Regeln har SVK bara för S01–S07. |
| ACK-U34 | UPPFYLLT | lib/ediel/utiltsEngine.ts:459; lib/ediel/aperakEngine.ts:197 | eget prov p3 B2 (två ERC/FTX med samma RFF+ACW), p3 C |  |
| ACK-U35 | GÄLLER INTE | — | — | Tillåtelse, inget krav. |
| ACK-U36 | DELVIS | supabase/schema.sql:36560 persist_series_v2 (låst kvittensutfall per transaktion) | läst kod | Ingen andra kvittens kan skapas för samma transaktion. Begreppet avisering finns inte; koden lagrar alltid före APERAK och har ingen väg för "fel meddelas på annat sätt". |
| ACK-N62 | DELVIS | lib/ediel/aperakEngine.ts:300–330 | eget prov p3 A–C | Som ACK-U33: DOC har `:SVK:260` i stället för `::260` för E66. Application Reference, NAD, RFF+DM och RFF+ACW stämmer. Flera negativa transaktioner samlas inte i ett APERAK. |
| ACK-N63 | DELVIS | lib/ediel/aperakEngine.ts:219–254 | eget prov p3 C; p5 c | Huvudfel: ERC, FTX, RFF+DM, ingen RFF+ACW. Fallet "rollen saknas" finns inte: meddelande utan NAD+roll godkänns av UTILTS-motorn (p5 c). Om kontrollen görs i ett tidigare led är inte prövat. |
| ACK-N64 | UPPFYLLT | lib/ediel/utilts/aperakSourceText.ts; lib/ediel/utiltsEngine.part-1.ts:723 | eget prov p3 B, C; p5 a, b (`INCORRECT DATA 1,234`, `INCORRECT DATA 1000`) | Fält 264 sänds utan suffix, som specifikationen anger. |
| ACK-N65 | DELVIS | lib/ediel/ack.ts:675; lib/ediel/utilts/errSourceCopy.ts | eget prov p3 D, D4 | Strukturen stämmer med exempel F. Avvisningsorsaken kan bli fel (E87 → E10, se ACK-18). Aggregerade serier (NAD+DDK, PIA) bara läst, inte kört. |
| ACK-T28 | DELVIS | lib/ediel/flows/utiltsDataRequest.part-1.ts:710–790 | läst kod; p3 A | Ett APERAK per transaktion (b-varianten) är det enda som byggs i transaktionsvägen. 312/313 stämmer. |
| ACK-T29 | DELVIS | lib/ediel/flows/utiltsDataRequest.part-1.ts:721–743 | läst kod; p3 D | Ett UTILTS-ERR per transaktion (b-varianten). Svar på mottaget ERR: se ACK-U31. |
| ACK-T30 | DELVIS | lib/ediel/utiltsEngine.part-1.ts:344 (E10, E49); lib/ediel/utilts/quantityPrecision.ts:51 | eget prov p1 #55, #11, #14 | Okänd anläggning och fel antal ger UTILTS-ERR. Okänt nätområde kontrolleras inte för E66. Omvänt fel finns också: okänd enhetskod ger UTILTS-ERR E73 fast det är ett anvisningsfel (UTL-07). |
| ACK-T31 | UPPFYLLT | lib/ediel/utilts/aperakSourceText.ts | eget prov p3 B, C; p5 a, b |  |
| ACK-T32 | EJ PRÖVAT | — | — | Gäller PRODAT och en manuell anmälan till Ediel kundtjänst; ligger utanför UTILTS-kedjan som granskats här. |

### UTILTS (UTL)

| Krav | Status | Kod (fil:rad, funktion) | Bevis | Not |
|---|---|---|---|---|
| UTL-01 | UPPFYLLT | lib/ediel/utilts/timezone.ts:44 localEdifactDateTimeToUtc; lib/ediel/utilts/consumptionPreparation.ts:35 | eget prov p4 #1 (första kvart 2026-12-01T23:00Z, 96 st), p4 #9 (2026-03-29: 96 kvartar); p3 (egna kvittenser `DTM+735:?+0100:406`) | Gäller den nya vägen. Den äldre importvägen tolkar tid som UTC (F1). |
| UTL-02 | DELVIS | lib/ediel/utilts/consumptionPreparation.ts:70–78 | eget prov p4 #1 (halvöppna intervall); p1 #08 | Intervallen lagras från och med start till slut. Start = slut avvisas inte (UTL-U16). |
| UTL-03 | AVVIKER | lib/ediel/utilts/headerGuide.ts:207 (bara fält 205) | eget prov p1 #04 (205: negativt APERAK 42, hela meddelandet), #05 (framtida 245: godkänt), #06 (framtida 512: godkänt) | Framtida leveransperiod och framtida registreringstid kvitteras positivt. |
| UTL-04 | AVVIKER | ingen kontroll; lib/ediel/utilts/resolution.ts expectedObservationCountForResolution ger null vid slut ≤ start | eget prov p1 #07, #09, #10 (alla godkända); p4 #11, #12 | Slut före start: godkänt i kontrollen, sedan undantag i lagringsförberedelsen, alltså ingen kvittens alls. Två dygn kvartsvärden: godkänt och 192 värden lagras. Slut efter registreringstid: godkänt. |
| UTL-05 | UPPFYLLT | lib/ediel/utilts/profiles.ts:99; lib/ediel/utiltsEngine.ts:352 | eget prov p1 #11 (E87), p2 #71 (S02 elva månader: E87) |  |
| UTL-06 | UPPFYLLT | lib/ediel/utilts/quantityPrecision.ts:51 | eget prov p1 #12, #13 (E51); p2 #72d, #74b |  |
| UTL-07 | DELVIS | lib/ediel/utilts/quantityPrecision.ts:68; lib/ediel/utilts/quantityUnitScope.ts:43; lib/ediel/utiltsEngine.part-1.ts:344; lib/ediel/utilts/qualifyReceivedStructure.ts:176 | eget prov p1 #14 (okänd enhet XXX → E73), #15, #18 (E73), #17 (reaktiv produkt med KWH: godkänd), #55 (E10) | Okänd enhetskod ska ge negativt APERAK 42 fält 264 men ger UTILTS-ERR E73. Enheten kontrolleras bara för produkten aktiv energi. Fel nätområde (E49) kontrolleras inte för E66. E61/E62 finns (jämförelse mot godkänd PRODAT-struktur) men kräver databasläsning och är inte kört. |
| UTL-08 | AVVIKER | supabase/schema.sql:36860 require_current_esco_storage_v1 (bara ESCO); ingen kontroll för elhandel | läst kod | Elhandel: anläggningen behöver bara finnas hos bolaget; perioden jämförs inte med leveransen, värdena lagras och kvitteras positivt. ESCO: lagringen nekas i databasen med undantag, men inget UTILTS-ERR E50 sänds. |
| UTL-09 | DELVIS | lib/ediel/utilts/periodicReasonGuide.ts:9; lib/ediel/utilts/packagingGuide.ts:38 | eget prov p1 #32, #33 (E44, E23 till DDQ godkänns), #34 (två anledningar avvisas), #62, #63 (DGI hålls utan avtalsunderlag) | För ESCO kräver koden ett särskilt granskat underlag per meddelande (`gridex_read_periodic_dgi_e66_reason_v1`); saknas det hålls transaktionen utan kvittens. Rollen avgörs på Application Reference, inte på NAD (F10). |
| UTL-10 | UPPFYLLT | ingen kontroll av RFF+TN | eget prov p1 #29, #30, #31 |  |
| UTL-11 | DELVIS | lib/ediel/utilts/canonicalObservationScope.ts:42; lib/ediel/utilts/consumptionPreparation.ts:119–121 | eget prov p1 #19–#26; p4 #4, #14 | Ingen kod = godkänt, 56 → "estimated", 21 lagras som 21, NULL/46 lagras inte. Ogiltig kod (99) avvisas inte i kontrollen; lagringsförberedelsen kastar `utilts_quantity_quality_unsupported`, alltså ingen kvittens. 56 likställs inte med godkänt i fakturaspärren (MV-H15). |
| UTL-U1 | UPPFYLLT | lib/ediel/utilts/packagingGuide.ts:6 | eget prov p1 #34, #39, #40 | Flera UNH, blandade anledningar och blandad upplösning ger negativt APERAK per transaktion. Flera anläggningar i en transaktion är inte prövat. |
| UTL-U2 | GÄLLER INTE | — | — | Avsändarregel för den som rapporterar mätvärden. Bolagen sänder inte E66 (lib/ediel/flows/utiltsDataRequest.ts:10 spärrar). |
| UTL-U3 | GÄLLER INTE | — | eget prov p1 #60 (1000 transaktioner godkänns) | Avsändarrekommendation. Mottagningen har ingen gräns; se ACK-U30 om antalet kvittenser. |
| UTL-U10 | UPPFYLLT | lib/ediel/rulebook/fieldMatrix.ts:321–322 | eget prov p1 #35, #36; p3 (egna meddelanden har 9 och AB) |  |
| UTL-U11 | DELVIS | lib/ediel/utiltsEngine.ts:478 applyUtiltsIssuerIdentityGuide; supabase/schema.sql:37674 capture_insert_v1 | läst kod; eget prov p1 #61 | Dubblett av 203 och 505 upptäcks bara mot avsändare som lagts in för hand i `gridex_utilts_issuer.issuer_versions`. Samma transaktions-id två gånger i ett meddelande godkänns av motorn (#61) och stoppas först i lagringen med undantag. Egna id är slumpade och unika. |
| UTL-U12 | AVVIKER | lib/ediel/utiltsEngine.ts:972–980; lib/ediel/utiltsEngine.part-1.ts:1073 | eget prov p1 #38 (`ediel_guide_resolution_missing`) | Fel version ger undantag, inget APERAK med fält 312. F9 gäller fortfarande. |
| UTL-U13 | AVVIKER | lib/ediel/utilts/headerGuide.ts:185; lib/ediel/utilts/timezone.ts:7 | eget prov p1 #02 (godkänt), p4 #2 (lagras två timmar förskjutet) | Alla giltiga förskjutningar godtas och används. `+0200` från svensk avsändare ska ge fel på fält 206. |
| UTL-U14 | DELVIS | lib/ediel/utilts/headerGuide.ts:88 | eget prov p1 #64, #65 | Skedet kontrolleras mot en gemensam lista, inte per meddelandetyp: E66 med E04 godkänns. |
| UTL-U15 | DELVIS | lib/ediel/utilts/periodicReasonGuide.ts; ingen kontroll per typ | eget prov p2 #72c (S02 med E88 godkänns); p3 D (ERR återger originalets kod) | Anledningen kontrolleras bara för E66 till ESCO. |
| UTL-U16 | AVVIKER | ingen kontroll | eget prov p1 #08 | Godkänns i kontrollen. |
| UTL-U17 | AVVIKER | lib/ediel/utiltsEngine.part-1.ts:1223–1245 | eget prov p2 #75 (E31 med negativt andelstal: negativt APERAK ERC 41 fält 511a), #76 (positivt: godkänt), #73, #74 (S03: båda godkänns) | Tecknet för slutliga andelstal är omvänt mot regeln. Dessutom skrivs ERC 41 med texten `INCORRECT DATA`. |
| UTL-U18 | UPPFYLLT | lib/ediel/utilts/quantityPrecision.ts:21–47, :70 | eget prov p1 #12, #13; p2 #72d, #74b; läst kod för pris och belopp |  |
| UTL-U19 | UPPFYLLT | lib/ediel/utiltsEngine.ts:399 applyUtiltsEffectiveDatePolicyToRuntimeResult | eget prov p1 #43, #44 | Kontrollen mätarställning mot energi (E19) tas bort för regelutgåvor efter 25-A-3. |
| UTL-U20 | DELVIS | lib/ediel/utilts/observationOrderGuide.ts:24; lib/ediel/utilts/transactionPersistence.ts:213 | eget prov p1 #42, #45; p4 #7 | Register läses och ordningen kontrolleras per register. I lagringen sparas mätarställningen med kvalificerare, värde och råsegment men utan register, mätarnummer och tidpunkt som egna fält. Räkneverkskoden kontrolleras inte mot kodlistan. |
| UTL-U21 | UPPFYLLT | lib/ediel/utilts/quantityUnitScope.ts:66 | eget prov p1 #19, #20, #50 |  |
| UTL-U22 | DELVIS | lib/ediel/utilts/canonicalObservationScope.ts:49 | eget prov p1 #23–#25; p4 #14 | Ogiltig kod ger undantag, inte APERAK. Ingen automatisk omklassning av temporära värden och ingen avvisning på sämre status (ingen sådan kod finns). |
| UTL-U23 | UPPFYLLT | ingen kontroll | eget prov p1 #29–#31 |  |
| UTL-U24 | DELVIS | lib/ediel/utilts/observationOrderGuide.ts:6 | eget prov p1 #46 (båda ordningarna), #48 (dubblerad ställning: 42 fält 517), #49 (blandade block: 42), #47 | Mätarställning utanför leveransperioden upptäcks inte (#47). |
| UTL-U25 | AVVIKER | ingen kontroll | eget prov p1 #09, #51, #52 | Ingen kontroll av period mot upplösning och avräkningsmetod. Flera dygn kvartsvärden godkänns alltid. |
| UTL-U26 | SAKNAS | — | eget prov p1 #10 | Varken för sent rapporterat eller slut efter registreringstid kontrolleras. |
| UTL-U27 | SAKNAS | — | sökning efter E55 i lib/ediel/ | Avsändarens behörighet som nätägare för anläggningen prövas inte vid mottagning. E16/E18 som svar på vår egen E73: EJ PRÖVAT. |
| UTL-U28 | DELVIS | lib/ediel/rulebook/ackGuidePolicy.ts:35 (kodmängd); lib/ediel/utiltsEngine.ts:414–424 | eget prov p1 #27, #28 (E90/E97/E98 används inte för E66); sökning | E29 och E47 finns inte som kontroll. E62 bara läst. E14 används som reserv. |
| UTL-U46 | EJ PRÖVAT | lib/ediel/flows/utiltsSupplierRequest.ts; app/admin/ediel/actions.part-4.ts:903 | — | Byggaren för E73 finns och nås från administrationsgränssnittet och lib/cis/edielAutomation.ts. Innehållet är inte granskat här. |
| UTL-N40 | UPPFYLLT | — | eget prov p1 #41 (-S), #51 (-T med hel månad kvartsvärden) | Mottagning. Om -S/-T jämförs med upplösningen är inte prövat. |
| UTL-N41 | UPPFYLLT | lib/ediel/utilts/canonicalObservationScope.ts; lib/ediel/utilts/observationOrderGuide.ts | eget prov p1 #53 (NAD-ordning), #46 (ställningar före energi) | DTM-ordningen i transaktionshuvudet är bara läst, inte körd i annan ordning. |
| UTL-N42 | UPPFYLLT | lib/ediel/utilts/observationOrderGuide.ts:24 | eget prov p1 #42, #45 |  |
| UTL-N43 | DELVIS | lib/ediel/utilts/consumptionPreparation.ts:60; lib/ediel/utilts/transactionPersistence.ts:213 | eget prov p1 #45; p4 #7 (en energiobservation, fyra ställningar) | Energin blir en observation. Mätarställningarna lagras i samma serie utan registernyckel (UTL-U20). |
| UTL-N44 | AVVIKER | lib/ediel/utilts/consumptionPreparation.ts:74–78 | eget prov p1 #41 (godkänd i kontrollen); p4 #8 (`observation_interval_unresolved`) | Delmånad med upplösning månad: start + en kalendermånad hamnar efter periodens slut, och lagringsförberedelsen kastar. Ingen kvittens, ingen lagring. |
| UTL-N45 | UPPFYLLT | lib/ediel/utilts/profiles.ts:99 | eget prov p1 #51 (2880 värden godkänns) | Lagringen är inte körd för just detta fall. |
| UTL-N46 | UPPFYLLT | — | eget prov p1 #52 (33 + 63 värden) |  |
| UTL-N47 | UPPFYLLT | — | följer av p1 #01 | Inget särskilt krävs av mottagaren. |
| UTL-N48 | UPPFYLLT | — | eget prov p1 #66 (96 nollor) |  |
| UTL-N49 | GÄLLER INTE | — | — | Avsändarens avrundning. Period som bryts på kvartsgräns tas emot (p1 #52). |
| UTL-N54 | AVVIKER | lib/ediel/utilts/consumptionPreparation.ts:128–129; lib/ediel/utilts/exactDecimal.ts utiltsEnergyQuantityKwh | eget prov p1 #16 (godkänd), #17; p4 #5 (`non_active_energy_consumption`) | Reaktiv energi godkänns i kontrollen men lagringsförberedelsen kastar, så ingen kvittens sänds. Enheten kontrolleras inte för produkten (KWH på reaktiv godkänns). |
| UTL-N55 | UPPFYLLT | — | eget prov p1 #32, #33 |  |
| UTL-N56 | DELVIS | lib/ediel/utilts.ts:296 (första RFF+TN i meddelandet) | läst kod | Referensen tas emot. Någon koppling per transaktion till PRODAT-ärendet har jag inte hittat; inte uttömmande sökt. |
| UTL-N57 | DELVIS | lib/ediel/utiltsEngine.part-1.ts:1113–1190; lib/ediel/utilts/inboundBusinessOutcome.ts:39 | eget prov p2 #70, #71, #72b, #72c | Tolv observationer, DTM+368 och frånvaro av typ av anläggning kontrolleras. Z01 kontrolleras inte. S02 leder aldrig till mätvärde eller fakturaunderlag (forecast_only). |
| UTL-N58 | DELVIS | lib/ediel/utiltsEngine.part-1.ts:1192; lib/ediel/flows/utiltsInboundPolicyProcessor.ts:42 | eget prov p2 #73, #74, #74b | Tas emot; hela kWh kontrolleras. Tecknet kontrolleras inte. Serienyckeln saknar balansansvarig och leverantör (avvikelse 9). |
| UTL-N59 | AVVIKER | lib/ediel/utiltsEngine.part-1.ts:1223–1245 | eget prov p2 #75 | Riktigt E31 (negativt värde) får negativt APERAK. |
| UTL-N60 | AVVIKER | lib/ediel/utiltsEngine.part-1.ts:1223; lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts (används bara för S01) | eget prov p2 #73–#76 | Ingen teckenkontroll per tidsserieprodukt; den enda teckenregeln (E31) är omvänd. |
| UTL-N61 | DELVIS | supabase/schema.sql:36694 (serienyckel); lib/ediel/utilts/transactionPersistence.ts:189–191 | läst kod | Serienyckeln för aggregerade serier är nätområde + period + upplösning + artikelnummer ur LIN. PIA-nycklarna och parterna ingår inte. |
| UTL-N66 | AVVIKER | lib/ediel/utiltsEngine.ts:334–349 (bara registreringstid före sista ställning) | eget prov p1 #47 | Mätarställning daterad före leveransperioden godkänns. |
| UTL-N67 | DELVIS | lib/ediel/utiltsEngine.part-1.ts:1263 | läst kod; p1 #14 | Transaktion utan QTY ger E10 enligt koden, inte E87 (inte kört: sådan transaktion faller troligen redan i anvisningskontrollen). Okänd enhet ger E73, inte APERAK 42. |
| UTL-N68 | SAKNAS | — | sökning | Ingen kontroll av RFF+AES mot räkneverkskodlistan och ingen regel för fiktiva räkneverk. |

### Mätvärden (MV)

| Krav | Status | Kod (fil:rad, funktion) | Bevis | Not |
|---|---|---|---|---|
| MV-01 | SAKNAS | lib/analytics/dataQualityRules.ts:12 (allmän skanner `missing_metering_values`) | sökning i lib/ediel, lib/metering, lib/billing, lib/analytics efter fristlogik (vardagar, tolfte dagen, kl 09) | Ingen bevakning mot kl 09.00 dagen efter mätdygnet hittad. Inte uttömmande sökt. |
| MV-02 | SAKNAS | — | sökning i lib/ediel, lib/metering, lib/billing, lib/analytics efter fristlogik (vardagar, tolfte dagen, kl 09) | Temporära värden (21) lagras med sin kod, men ingen bevakning av tolfte eller trettionde dagen hittad. |
| MV-03 | SAKNAS | — | sökning i lib/ediel, lib/metering, lib/billing, lib/analytics efter fristlogik (vardagar, tolfte dagen, kl 09) | Ingen bevakning av femte vardagen hittad. |
| MV-04 | DELVIS | lib/ediel/utilts/exactDecimal.ts; lib/ediel/utilts/transactionPersistence.ts:213 | eget prov p4 #1 (värdet bevaras som decimalsträng `0.412`), p4 #7 | Energiupplösningen bevaras. Mätarställningar lagras utan register och tidpunkt som egna fält (UTL-U20). |
| MV-05 | UPPFYLLT | lib/ediel/utilts/consumptionPreparation.ts:20; lib/ediel/utilts/consumptionSinks.ts:26 | eget prov p4 #1, #13 | Kvartsvärden tolkas och förbereds för lagring, ett värde per kvart. Förbehåll: avvikelse 1. |
| MV-06 | DELVIS | supabase/schema.sql:36694–36760 persist_series_v2; supabase/schema.sql gridex_consume_utilts_metering_v1 | läst kod, inte kört mot databas | Nya vägen: senare registreringstid ersätter aktuell serie för samma anläggning, period, upplösning och produkt. Äldre vägen (lib/inbound-mail/inboundStatusUpdater.ts:809) ersätter ingenting (F1). |
| MV-07 | UPPFYLLT | supabase/schema.sql:36719–36724 (v_late_older); lib/ediel/utilts/consumptionSinks.ts:20 | läst kod, inte kört mot databas | Äldre transaktion lagras som historik, blir inte aktuell, och får positivt APERAK. |
| MV-08 | UPPFYLLT | ingen jämförelse av kvalitet mellan revisioner | läst kod | Ingen tidsgräns på tolv dagar finns heller. |
| MV-09 | DELVIS | supabase/schema.sql:36636–36660 (låst utfall per transaktion) | läst kod | Se ACK-U36. |
| MV-10 | GÄLLER INTE | — | — | Nätföretagets skyldighet. |
| MV-11 | DELVIS | lib/ediel/utiltsEngine.ts:478–512; supabase/schema.sql:37674, :37792 | läst kod, inte kört mot databas | Dubblett av dokument-id ger huvudavvisning med fält 203 utan RFF+ACW, dubblett av transaktionsnummer 42 fält 505 – men bara om avsändaren finns inlagd för hand (UTL-U11). |
| MV-H01 | UPPFYLLT | ingen rimlighetskontroll för E66 | eget prov p1 #28 |  |
| MV-H02 | DELVIS | lib/ediel/utilts/quantityPrecision.ts; lib/billing/billingGate.ts:359 | eget prov p1 #12, #27; p4 #4, #6 | Tre decimaler och normaltid stämmer. Negativt enskilt värde godkänns och lagras (p4 #6). 21 faktureras inte; 56 hålls också utanför (MV-H15). |
| MV-H03 | UPPFYLLT | supabase/schema.sql:36694–36760 | läst kod | Mottagarsidan: nyare registreringstid ersätter. Aviseringen är nätföretagets sak. |
| MV-H04 | UPPFYLLT | ingen statusjämförelse | läst kod | Förbehåll för serienyckeln i aggregerade serier (avvikelse 9). |
| MV-H05 | UPPFYLLT | lib/ediel/utilts/profiles.ts:99 | eget prov p1 #01, #11 | Räkneverkskod 901 kontrolleras inte. |
| MV-H06 | SAKNAS | — | sökning i lib/ediel, lib/metering, lib/billing, lib/analytics efter fristlogik (vardagar, tolfte dagen, kl 09) | Ingen bevakning av att temporära värden ersätts. |
| MV-H07 | SAKNAS | — | sökning i lib/ediel, lib/metering, lib/billing, lib/analytics efter fristlogik (vardagar, tolfte dagen, kl 09) | Som MV-03. |
| MV-H08 | AVVIKER | lib/ediel/utilts/consumptionPreparation.ts:74–78 | eget prov p4 #8 | Delade leveransperioder vid byte och flytt är delmånader och faller på avvikelse 2. |
| MV-H09 | AVVIKER | lib/ediel/utilts/consumptionPreparation.ts:74–78 | eget prov p4 #8, #10 | Den godkända delperioden faller på avvikelse 2. NULL-delen ger ingen observation och går igenom. |
| MV-H10 | DELVIS | lib/ediel/utilts.ts:296 | läst kod | Se UTL-N56. |
| MV-H11 | DELVIS | lib/ediel/utiltsEngine.part-1.ts:1113–1190 | eget prov p2 #70–#72 | Tolv månader kontrolleras. Negativt värde godkänns (#72). Att S02 bara gäller månadsavräknade prövas inte. |
| MV-H12 | EJ PRÖVAT | — | — | Efterlysning av värden är inte granskad. |
| MV-H13 | EJ PRÖVAT | — | — | Avstämning mot balansansvarigs summa är inte granskad. |
| MV-H14 | EJ PRÖVAT | — | — | Avstämning av andelstal är inte granskad. Aggregerade serier lagras utan affärseffekt (lib/ediel/utilts/inboundBusinessOutcome.ts:52). |
| MV-H15 | AVVIKER | lib/billing/billingGate.ts:358–359; lib/billing/underlayEngine.ts:213–224 | läst kod | Fakturaunderlaget tar bara värden utan kvalitetskod: varje kod, även 56, ger `quality_not_final`. Regeln säger att beräknat värde är debiteringsgrundande. Övriga delar (40 dagar, 8 månader, sex veckor): EJ PRÖVAT. |
| MV-U37 | DELVIS | supabase/schema.sql:36719–36724 | läst kod | Jämförelsen är "äldre än aktuell" → historik; lika registreringstid räknas som ny aktuell version. |
| MV-U38 | AVVIKER | supabase/schema.sql:36719–36743 | läst kod, inte kört mot databas | Omsändning med nytt transaktionsnummer och oförändrad registreringstid avvisas inte, men blir ny aktuell version. |
| MV-U39 | UPPFYLLT | lib/ediel/flows/utiltsDataRequest.part-1.ts:710; supabase/schema.sql:36596 | läst kod | Transaktionerna behandlas i meddelandets ordning. |
| MV-U40 | UPPFYLLT | supabase/schema.sql:36694–36760 | läst kod | Ersättning sker på exakt samma period. Delmånader: avvikelse 2. |
| MV-U41 | DELVIS | lib/ediel/utilts/consumptionPreparation.ts:74–78 | eget prov p1 #50; p4 #8, #10 | NULL-energi i månadsserie tas emot och ger inget mätvärde. Delmånadstransaktioner med värde faller på avvikelse 2. |
| MV-U42 | DELVIS | lib/ediel/utilts/observationOrderGuide.ts | eget prov p1 #42, #47 | Flera ställningar tas emot. Ställning utanför leveransperioden upptäcks inte (UTL-N66). |
| MV-U43 | DELVIS | lib/ediel/utilts/packagingGuide.ts:40; lib/ediel/utilts/consumptionPreparation.ts:74–78 | eget prov p1 #40; p4 #8 | Låg- och högupplöst i samma meddelande avvisas. Delperioderna vid mätarbyte faller på avvikelse 2. |
| MV-U44 | DELVIS | — | eget prov p1 #29–#31, #66; p4 #8 | Nollvärden och referens utan avvisning stämmer. Delperiod mitt i månad: avvikelse 2. |
| MV-U45 | GÄLLER INTE | — | — | Avsändarens beräkning. |
| MV-N17 | SAKNAS | — | sökning i lib/ediel, lib/metering, lib/billing, lib/analytics efter fristlogik (vardagar, tolfte dagen, kl 09) | Ingen bevakning. Se också avvikelse 3 om produktion. |
| MV-N18 | SAKNAS | — | sökning i lib/ediel, lib/metering, lib/billing, lib/analytics efter fristlogik (vardagar, tolfte dagen, kl 09) |  |
| MV-N19 | SAKNAS | — | sökning i lib/ediel, lib/metering, lib/billing, lib/analytics efter fristlogik (vardagar, tolfte dagen, kl 09) |  |
| MV-N20 | UPPFYLLT | lib/ediel/utilts/quantityUnitScope.ts:66 | eget prov p1 #50, #21 | Mottagning av NULL-ställning, NULL-energi med 46 och beräknat värde med 56. |
| MV-N21 | AVVIKER | lib/ediel/utilts/consumptionPreparation.ts:74–78 | eget prov p4 #8 | Normalfallet delperiod inom månad faller på avvikelse 2. |
| MV-N22 | DELVIS | lib/ediel/utiltsEngine.part-1.ts:1160–1185 | eget prov p2 #70, #71 | Tolv månader kontrolleras. Värdena används inte vidare. |
| MV-N23 | DELVIS | lib/ediel/flows/utiltsInboundPolicyProcessor.ts:42 | eget prov p2 #73 | S03 tas emot. Ingen bevakning av den 24:e hittad. |
| MV-N24 | AVVIKER | lib/ediel/utiltsEngine.part-1.ts:1223–1245 | eget prov p2 #75 | Riktiga slutliga andelstal avvisas (avvikelse 4). |
| MV-N25 | DELVIS | supabase/schema.sql:36694–36760 | läst kod | Ingen tidsgräns hindrar sena rättelser, men E31 faller på avvikelse 4. |
| MV-N26 | EJ PRÖVAT | — | — | Nätförlustserier (L919Q) är inte granskade. |
| MV-N34 | UPPFYLLT | lib/billing/billingGate.ts:358–359 | läst kod | Kvalitet 21 når inte fakturaunderlaget. Gäller nya vägen. |
| MV-N50 | DELVIS | supabase/schema.sql:36694–36760 | läst kod; eget prov p1 #50 | Ersättning av NULL med senare värde för samma period finns. Uppdelad period (exempel 1g) faller på avvikelse 2. |
| MV-N51 | AVVIKER | supabase/schema.sql:36699, :36743 (dedupe_key = serie + transaktions-id, `on conflict do nothing`) | läst kod, inte kört mot databas | En rättelse som återanvänder transaktions-id för samma serie skrivs inte: den behandlas som upprepning av den gamla och kvitteras positivt. |
| MV-N52 | UPPFYLLT | lib/ediel/utilts/canonicalObservationScope.ts:42; supabase/schema.sql:36694–36760 | eget prov p4 #4 (kvalitet 21 per observation); läst kod |  |
| MV-N53 | AVVIKER | lib/ediel/utilts/consumptionPreparation.ts:114, :133; lib/ediel/utilts.ts:324; supabase/schema.sql:36694 | eget prov p4 #3 (CAV+E18 ger direction consumption) | Typ av anläggning läses inte. Serienyckeln saknar den, och alla värden lagras som förbrukning. |

## 2. Avvikelser, viktigast först

**1. Godkända transaktioner kvitteras och lagras inte utan handinlagt underlag per meddelande — TROLIGT (läst kod och schema).**
Krav: ACK-16, ACK-17, ACK-U29, MV-05; för ESCO även UTL-09.
Kod: `applyUtiltsIssuerIdentityGuide`, lib/ediel/utiltsEngine.ts:478–512; `gridex_utilts_issuer.read_v1`, supabase/schema.sql:37792; `capture_insert_v1`, :37674; `applyPeriodicReasonGuide`, lib/ediel/utilts/periodicReasonGuide.ts:9.
Faktiskt: regelmotorn får ett avsändarunderlag från databasen. Status blir `qualified` bara om det finns en godkänd avsändarversion, ett transportmandat och en rad i `gridex_utilts_issuer.source_absence_grounds` för just det mottagna meddelandet. Annars sätts varje annars godkänd transaktion till `internal_review` med svarstyp `none`. Ingen kod i `lib/` eller `app/` skriver till de tabellerna; bara testhjälpare i `scripts/` gör det. För E66 till ESCO (`23-DGI-E66-…`) krävs dessutom ett granskat avtalsunderlag per meddelande, annars samma utfall (prov p1 #62, #63).
Förväntat: positivt APERAK inom 30 minuter efter lagring.
Konsekvens: i produktion får nätföretaget CONTRL men ingen applikationskvittens på felfria mätvärden, och värdena når varken kund eller faktura, tills någon lagt in underlag direkt i databasen för varje meddelande. Negativa kvittenser påverkas inte.
Verifierat: läst kod och schema; sökning efter skrivare till tabellerna. Inte kört mot databas.
Rättning: låt avsaknad av dubblettbevis betyda "ingen dubblett känd" för avsändare som är registrerade motparter, och skapa underlaget automatiskt vid mottagning.

**2. Delperiod inom månad (upplösning månad) stoppar hela meddelandet utan kvittens — BEKRÄFTAT (läst och kört).**
Krav: UTL-N44, MV-N21, MV-H08, MV-H09, MV-U41, MV-U43, MV-U44, MV-N50.
Kod: `prepareUtiltsConsumptionContracts`, lib/ediel/utilts/consumptionPreparation.ts:74–78.
Faktiskt: för en transaktion 10 november–1 december med `DTM+354:1:802` räknas observationens slut som start + en kalendermånad = 10 december. Det ligger efter periodens slut, och funktionen kastar `observation_interval_unresolved`. Regelmotorn har då redan godkänt transaktionen (prov p1 #41). Undantaget kommer före lagring och kvittens, och gäller hela meddelandet.
Förväntat: en observation för delperioden, lagring och positivt APERAK.
Konsekvens: varje leverantörsbyte, flytt och mätarbyte mitt i månaden för månadsavräknade anläggningar ger ett meddelande som varken kvitteras eller lagras. Det är normalfallet enligt föreskriften.
Verifierat: prov p4 #8 mot den riktiga funktionen. Att undantaget inte fångas längre upp är läst (utiltsDataRequest.part-2.ts:488), inte kört.
Rättning: använd transaktionens leveransperiod som observationsintervall när det finns exakt en energiobservation.

**3. Produktion lagras som förbrukning — BEKRÄFTAT (läst och kört).**
Krav: MV-N53; datamodellen i 4.4 (typ av anläggning i serienyckeln).
Kod: lib/ediel/utilts/consumptionPreparation.ts:114 och :133; lib/ediel/utilts.ts:324; serienyckeln i supabase/schema.sql:36694.
Faktiskt: `readingType` sätts till råtexten i första CCI-segmentet (`CCI+++E12::260`), aldrig till värdet i `CAV+E17/E18`. Funktionen `toMeteringReadingType` hittar därför aldrig "production", och riktningen blir alltid `consumption`. Serienyckeln innehåller inte heller typ av anläggning.
Förväntat: E18 ger produktion, och produktion och förbrukning på samma anläggnings-id hålls isär.
Konsekvens: inmatningsvärden hamnar som förbrukning i `normalized_metering_values`, som fakturaunderlaget läser. Kommer både E17 och E18 för samma anläggning och dygn ersätter den ena den andra som "rättelse".
Verifierat: prov p4 #3 (`dir: consumption` för `CAV+E18`); nyckeln läst.
Rättning: läs CAV efter `CCI+++E12` per transaktion och lägg riktningen i serienyckeln.

**4. Riktiga slutliga andelstal (E31) får negativt APERAK — BEKRÄFTAT (läst och kört).**
Krav: UTL-U17, UTL-N59, UTL-N60, MV-N24.
Kod: `validateUtiltsFacts`, lib/ediel/utiltsEngine.part-1.ts:1223–1245 (`UTILTS_E31_NEGATIVE_FINAL_PROFILE_SHARE`).
Faktiskt: `QTY+136` med minustecken i E31 ger negativt APERAK, ERC 41, fält 511a, text `INCORRECT DATA -123456`. Positivt värde godkänns. S03 kontrolleras inte alls.
Förväntat: förbrukning och andelstal har minustecken; tecknet kontrolleras per tidsserieprodukt.
Konsekvens: nätföretagets korrekta slutliga andelstal avvisas, och ett felaktigt (positivt) godkänns. ERC 41 med texten för kod 42 är dessutom motsägande.
Verifierat: prov p2 #73–#76.
Rättning: ta bort regeln och inför teckenkontroll ur tidsserieproduktlistan.

**5. Periodkontrollerna saknas — BEKRÄFTAT (läst och kört).**
Krav: UTL-03, UTL-04, UTL-U16, UTL-U25, UTL-U26, UTL-N66, UTL-02.
Kod: bara meddelandedatum prövas (lib/ediel/utilts/headerGuide.ts:207).
Faktiskt och konsekvens, per fall:
- Framtida leveransperiod, framtida registreringstid: godkänns (p1 #05, #06).
- Två dygn kvartsvärden i en transaktion: godkänns, 192 värden förbereds för lagring (p1 #09, p4 #12).
- Slut senare än registreringstid: godkänns (p1 #10).
- Mätarställning daterad utanför perioden: godkänns (p1 #47).
- Slut före start: godkänns i kontrollen, sedan undantag i lagringsförberedelsen, alltså ingen kvittens (p1 #07, p4 #11). Start = slut godkänns i kontrollen (p1 #08); lagringen är inte körd för det fallet.
Förväntat: negativt APERAK 42 (fält 245, 512) respektive UTILTS-ERR E50.
Rättning: lägg till kontrollerna i regelmotorn före lagringsförberedelsen, per transaktion.

**6. Rätten till perioden prövas inte — TROLIGT (läst kod).**
Krav: UTL-08, UTL-U27.
Kod: `addObjectProcessabilityIssues`, lib/ediel/utiltsEngine.part-1.ts:344; `require_current_esco_storage_v1`, supabase/schema.sql:36860.
Faktiskt: för elhandel räcker det att anläggnings-id finns hos bolaget. Leveransens start och slut jämförs inte med perioden; värdena lagras på anläggningens nuvarande kund och kvitteras positivt. Fakturaunderlaget kräver senare en leveransperiod (`supply_period_id`), så felet stannar före fakturan men inte före kund-API och portal. För ESCO nekar databasen lagring utan gällande tillstånd, men med ett undantag i stället för UTILTS-ERR.
Förväntat: UTILTS-ERR E50 när perioden ligger utanför bolagets rätt.
Rättning: jämför perioden med leverans eller tillstånd i regelmotorn och ge E50.

**7. Fyra fall ger undantag i stället för kvittens — BEKRÄFTAT för funktionerna (kört), följden i levande väg läst.**
- Reaktiv energi (`K3`): godkänd i kontrollen, `non_active_energy_consumption` i lagringsförberedelsen (p1 #16, p4 #5). Krav UTL-N54.
- Ogiltig kvalitetskod (t.ex. 99): godkänd i kontrollen, `utilts_quantity_quality_unsupported` i lagringsförberedelsen (p1 #23, p4 #14). Krav UTL-11, UTL-U22. Förväntat negativt APERAK.
- Fel version i UNH: `ediel_guide_resolution_missing` (p1 #38). Krav UTL-U12, ACK-13. Förväntat negativt APERAK med fält 312.
- Samma transaktions-id två gånger i ett meddelande: godkänns av motorn (p1 #61); lagringen kräver unika id och kastar (lib/ediel/utilts/transactionPersistence.ts:100, läst). Krav UTL-U11.
Konsekvens: avsändaren får CONTRL men ingen applikationskvittens inom 30 minuter, och friska transaktioner i samma meddelande blir också utan.
Rättning: gör de tre första till fynd i regelmotorn och lagra reaktiv energi i egen serie.

**8. Rättelser: två fall hanteras fel — TROLIGT (läst SQL).**
Krav: MV-N51, MV-U38, MV-U37.
Kod: `persist_series_v2`, supabase/schema.sql:36694–36760.
Faktiskt: (a) dubblettnyckeln är serie + transaktions-id med `on conflict do nothing`. En rättelse som återanvänder transaktions-id för samma serie (som i exempel 1j och 1l) skrivs därför inte, men kvitteras positivt som upprepning. (b) En omsändning med nytt transaktions-id och oförändrad registreringstid blir ny aktuell version, eftersom bara "äldre än aktuell" ger historik.
Förväntat: ersättning avgörs på serie, period och registreringstid; lika registreringstid ändrar inte aktuell revision.
Konsekvens: (a) rättade värden försvinner tyst. (b) ofarligt så länge värdena är lika, men revisionshistoriken blir missvisande.
Rättning: jämför registreringstid först och låt transaktions-id bara skydda mot ombearbetning av samma källmeddelande.

**9. Aggregerade serier: serienyckeln saknar parter och tidsserieprodukt — TROLIGT (läst kod).**
Krav: UTL-N61, UTL-N58, MV-H04.
Kod: lib/ediel/utilts/transactionPersistence.ts:189–191 (produkt = artikelnummer i LIN); supabase/schema.sql:36694.
Faktiskt: nyckeln är nätområde, period, upplösning och LIN-artikel. `PIA`-koderna och `NAD+DDK`/`NAD+DDQ` ingår inte.
Konsekvens: två S03-transaktioner för samma nätområde och månad men olika balansansvarig eller produkt (L915, L916, M350) blir versioner av samma serie, och den senare gör den förra inaktuell. Inget fakturaunderlag berörs, men lagrade andelstal blir fel.
Rättning: lägg PIA-koderna och parterna i serienyckeln för aggregerade serier.

**10. Beräknade värden (kod 56) spärras från fakturaunderlaget — TROLIGT (läst kod).**
Krav: MV-H15, UTL-11, MV-H02.
Kod: lib/billing/billingGate.ts:358–359.
Faktiskt: varje observation med kvalitetskod ger spärrorsaken `quality_not_final` och kräver "särskilt beslut".
Förväntat: 56 är debiteringsgrundande och ersätts inte; bara 21 och 46 hålls utanför.
Konsekvens: perioder med interpolerade månadsvärden eller enstaka beräknade kvartar blir inte fakturerbara utan handpåläggning.
Rättning: släpp igenom 56 i spärren.

**11. Kund-API och portal visar inte bara aktuell revision — TROLIGT (läst kod).**
Krav: avsnitt 4.5 punkt 4 (inget eget ID); MV-06.
Kod: app/api/v1/customer/metering-values/route.ts:50–58 (ingen filtrering på `revision_status`); lib/customer-portal/db.ts:332 (läser `metering_values` utan `is_current`).
Konsekvens: en kund kan få både ersatta och aktuella värden för samma kvart. Portalen visar dessutom rader från den äldre importvägen (punkt 12). Preliminära värden märks inte särskilt; koden 21 följer med som `quality_status`.
Rättning: filtrera på aktuell revision i båda läsningarna.

**12. Den äldre importvägen lever — BEKRÄFTAT i kod (F1), inte kört.**
Krav: MV-06, UTL-01, UTL-02.
Kod: lib/inbound-mail/inboundStatusUpdater.ts:809–911, anropad från :932 och :1013.
Faktiskt: första QTY i hela meddelandet skrivs som ett mätvärde, tid tolkas som UTC, slut = start, `is_current: true` utan ersättning. Samma meddelande går sedan också genom den nya vägen.
Rättning: ta bort funktionen.

**13. APERAK på UTILTS: `DOC` har fel kodlista — BEKRÄFTAT (kört).**
Krav: ACK-U33, ACK-N62.
Kod: lib/ediel/aperakEngine.ts:309.
Faktiskt: `DOC+E66:SVK:260+<id>`. Förväntat: `DOC+E66::260+<id>`; `SVK` bara för S01–S07.
Konsekvens: varje APERAK på E66 och E31 avviker från anvisningen och kan underkännas hos motparten eller i test.
Verifierat: prov p3 A–C, p5 f.
Rättning: sätt `SVK` bara när dokumenttypen börjar på S0.

**14. UTILTS-ERR: fel orsak och fel antal transaktioner i vissa lägen — BEKRÄFTAT i byggaren (kört).**
Krav: ACK-18, ACK-U32, ACK-N65.
Kod: lib/ediel/ack.ts:608–628, :648–652, :716–745.
Faktiskt: (a) E87 skrivs om till E10 när källraden inte är märkt som matchad (p3 D, D3; med märkning blir det E87, p3 D4). I ett meddelande där en transaktion har okänd anläggning och en annan fel antal värden är raden inte märkt som matchad, så båda får E10. Den delen är läst, inte körd i hela kedjan. (b) Två orsaker för en transaktion ger två ERR-transaktioner (p3 D2). (c) Två anläggnings-id ur testportalen är hårdkodade för S02.
Rättning: ta bort omskrivningen och testgrenen; välj en orsak per transaktion.

**15. Enhet: okänd kod ger UTILTS-ERR, och kontrollen gäller bara aktiv energi — BEKRÄFTAT (kört).**
Krav: UTL-07, UTL-N67, ACK-T30.
Kod: lib/ediel/utilts/quantityPrecision.ts:66–69.
Faktiskt: `XXX` ger E73 (p1 #14); ska vara negativt APERAK 42 fält 264. Reaktiv produkt med `KWH` godkänns (p1 #17).
Rättning: pröva först mot kodlistan (APERAK), sedan mot produkten (E73).

**16. Annan tidzon än `+0100` godtas — BEKRÄFTAT (kört).**
Krav: UTL-U13. Kod: lib/ediel/utilts/headerGuide.ts:185. `+0200` godkänns och värdena förskjuts två timmar (p1 #02, p4 #2). Rättning: avvisa annat än `+0100` från svensk avsändare med fält 206.

**17. En kvittens per transaktion — läst kod.**
Krav: ACK-U30, ACK-T28, ACK-T29. Kod: lib/ediel/flows/utiltsDataRequest.part-1.ts:710–790. Tillåtet i dag, men inte normalfallet, och inte det som planeras bli krav 2027. Rättning: samla per typ och meddelande.

**18. Mindre luckor i anvisningskontrollen — BEKRÄFTAT (kört).**
Skede kontrolleras inte per meddelandetyp (UTL-U14, p1 #65). Anledning kontrolleras inte per typ (UTL-U15, p2 #72c). Negativt värde i S02 godkänns (MV-H11, p2 #72). Saknad roll i huvudet godkänns av UTILTS-motorn (ACK-N63, p5 c; tidigare led inte prövat).

**19. Bevakning av rapporteringsfrister har jag inte hittat — sökning, inte uttömmande.**
Krav: MV-01, MV-02, MV-03, MV-H06, MV-H07, MV-N17–N19. Det finns en allmän datakvalitetsregel för saknade mätvärden (lib/analytics/dataQualityRules.ts:12) men ingen logik för kl 09.00, femte vardagen eller tolfte dagen.

## 3. Tidigare fynd

| Fynd | Krav-ID i detta område | Stämmer det fortfarande? |
|---|---|---|
| F1 äldre importväg | MV-06, UTL-01, UTL-02; avsnitt 4.5 | Ja. Anropen finns kvar (inboundStatusUpdater.ts:932, :1013). Inte kört. |
| F2 flera meddelanden i en överföring | UTL-U1 | Delvis åtgärdat för UTILTS: regelmotorn ger negativt APERAK för varje transaktion (p1 #39). Hopslagningen i `parseEdifactPayload` är inte omprövad. |
| F5 framtida eller bakvänd period | UTL-03, UTL-04, UTL-U16 | Ja (p1 #05–#08), nu körd med samma regelval som produktionsvägen. Preciseringen: bakvänd period ger i levande väg ett undantag och ingen kvittens, inte lagring. |
| F9 ogiltig version | UTL-U12, ACK-13 | Ja (p1 #38). |
| F10 roll i Application Reference mot NAD | UTL-09 | Ja (p5 d). Följd här: ESCO-kontrollen av anledning väljs på Application Reference, så `NAD+DGI` med `23-DDQ-…` går förbi den. |
| N4 två periodkontroller | UTL-04, UTL-U25, UTL-U26 | Ja (p1 #09, #10). |
| F3, F4, F6, F7, F8, F11, F12, N1, N2, N3, N5, N6 | inga | Hör till andra områden; inte omprövade här. |

Två resultat i den tidigare provkörningen (`bevis/utilts-prov.out`) berodde på provdata, inte på koden: kvalitetssegmentet var skrivet `STS+8++46` i stället för `STS+8+46`. Med rätt form godkänns NULL med kod 46 (p1 #19), och ogiltig kod 99 ger det utfall som står under avvikelse 7.

## 4. Summering

| Område | UPPFYLLT | DELVIS | AVVIKER | SAKNAS | GÄLLER INTE | EJ PRÖVAT | Summa |
|---|---|---|---|---|---|---|---|
| ACK | 6 | 14 | 1 | 0 | 1 | 1 | 23 |
| UTL | 18 | 17 | 13 | 3 | 3 | 1 | 55 |
| MV | 12 | 16 | 8 | 8 | 2 | 4 | 50 |
| Alla | 36 | 47 | 22 | 11 | 6 | 6 | 128 |

UPPFYLLT betyder att regeln är uppfylld i den kod som ligger på levande väg. För raderna om positiv kvittens och lagring gäller förbehållet i avvikelse 1.

## 5. Bevis

Egna prov ligger i katalogen `gap/g4/` i sessionens arbetsyta (utanför repot). Alla körs från repots rot med
`NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy SUPABASE_SERVICE_ROLE_KEY=dummy npx vitest run --config <g4>/vitest.config.mts <fil>`.

| Fil | Anropar | Utfall |
|---|---|---|
| p1.test.ts | `resolveCanonicalMessagePolicy` + `runUtiltsRuntimeForMessage`, 68 fall E66 (#01–#68) | p1.out. Fallen #70–#76 i samma fil hade fel i min provdata och är ersatta av p2. Körningen slog i vitests tidsgräns på 5 s efter att alla fall var klara och filen skriven (fall #60 med 1000 transaktioner tar lång tid). |
| p2.test.ts | samma, 13 fall S02, S03, E31 | p2.out, 1 test godkänt |
| p3.test.ts | `buildAperakDraft`, `buildUtiltsErrDraft`, `buildContrlDraft` | p3.out, 1 test godkänt |
| p4.test.ts | `prepareUtiltsConsumptionContracts`, `buildUtiltsTransactionPersistencePayload`, 14 fall | p4.out, 1 test godkänt |
| p5.test.ts | sju kompletterande fall | p5.out, 1 test godkänt; fall g (mottaget UTILTS-ERR) föll på min egen testdata och används inte som bevis |

Proven anropar regelmotorn med samma regelval som produktionsvägen men utan de två databasunderlagen (avsändarunderlag och avtalsunderlag) och utan strukturjämförelsen. Inga befintliga tester i repot är körda; inget av bevisen ovan bygger på tester som strängmatchar källkod.
