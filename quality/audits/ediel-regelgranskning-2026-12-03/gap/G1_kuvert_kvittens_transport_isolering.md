# Gap-analys G1: GOV, ID, TR, ENV, ACK (CONTRL och allmän kvittenslogik) samt bolagsisolering (4.6)

Granskad kod: `main` vid `4c48aab`. Koden under `lib/`, `app/` och `supabase/` är oförändrad sedan `bf0689f` (commits däremellan rör bara granskningsmappen), så körda prov i RAPPORT.md gäller samma kod.
Inga ändringar i repot. Inga nätanrop. Bara syntetiska data.

## Metod och förbehåll

- **Levande väg in:** cron `/api/internal/inbound-mail/cron?environment=production` (var 5:e minut, `vercel.json`) → `runInboundEdielMailEngine` (`lib/inbound-mail/edielMailboxPoller.part-3.ts:13`) → `processInboundEmailMessage` (`lib/inbound-mail/edielInboundProcessor.ts:100`) → `processInboundEdielMessage` (`lib/ediel/flows/inboundProcessing.ts:933`), som skapar CONTRL/APERAK via `createAckIfMissing` (rad 153) och lägger dem i `ediel_outbox`.
- **Levande väg ut:** cron `/api/ediel/outbox/process` (var 5:e minut) → `drainEdielOutbox` → `claim_ediel_outbox_items` → `sendEdielMessageViaSmtp` (`lib/ediel/transport/index.part-2.ts`) → `sendEdielEmail` (`lib/email/sendEdielEmail.ts`).
- **Egna prov** (alla körda med `./run.sh <fil>` = `vitest run --config ./vitest.config.mts <fil>` i den egna katalogen, dummy-miljövariabler för Supabase):
  - `p1.test.ts` → `p1.out`: syntaxkontroll (`validateEdifactSyntax`), CONTRL-bygge (`buildContrlDraft`), utgående kuvert (`EdifactEnvelopeCodec.encode`). 60 utfallsrader.
  - `p2.test.ts` → `p2.out`: bolagsbindning (`resolveTenantForInboundEdiel`) för tre syntetiska bolag (A elhandel 22222, B energitjänst 33333, C elhandel 44444, ombud 99999). **Databasen är ersatt av en minnesbaserad attrapp** för `supabaseService`; koden som körs är den riktiga, men frågornas beteende i Postgres (RLS, index) är inte prövat. 33 fall.
  - `p3.test.ts` → `p3.out`: rollnamn i regelkatalogen, ämnesrad, MIME-huvuden, klassning av inkommande CONTRL, tidsplan för kvittensfrist.
- **Befintliga beteendetester körda:** `npx vitest run __tests__/ediel-inbound-ack-transport-guard.test.ts __tests__/ediel-contrl-original-envelope.test.ts __tests__/ediel-ack-01-contrl.test.ts __tests__/ediel-inbound-ack-timers.test.ts` → 4 filer, 27 tester gröna. `ediel-ack-01-contrl.test.ts` läser dessutom källfiler (`readFileSync`, 2 ställen); de delarna är strängmatchning och inget beteendebevis.
- **Inte körbart:** allt som ligger i databasfunktioner och triggrar (teknisk kvittensadress, dubblettklassning, RLS, köplock). Sådana slutsatser bygger på läst SQL i `supabase/schema.sql` och är märkta TROLIGT.
- BEKRÄFTAT = läst kod och kört prov. TROLIGT = läst kod. "p1", "p2", "p3" i tabellerna hänvisar till utfallsfilerna ovan.

---

## 1. Statustabell

### Styrning (GOV)

| Krav | Status | Kod (fil:rad, funktion) | Bevis | Not |
|---|---|---|---|---|
| GOV-01 | UPPFYLLT | hela in- och utvägen ovan | läst kod | All marknadskommunikation går som EDIFACT över Ediel-SMTP. Formaten per typ prövas av andra delgranskningar. |
| GOV-02 | DELVIS | `lib/ediel/rulebook/guideRegistry.ts:278` `resolveEdielGuideAcceptance`; `lib/ediel/rulebook/versionSelector.ts:101` `selectRulebookVersion` | läst kod; RAPPORT prov E | Katalogen bär utgåvor med giltig-från/till. PRODAT är låst mot rev 3 med filhash (F8). Vid sändning sparas vald utgåva (`admissionDecision`, `index.part-2.ts`); att varje **mottaget** meddelande sparar utgåvan är inte prövat. |
| GOV-03 | DELVIS | `lib/ediel/calendar/marketCalendar.ts:18` `getMarketCalendarDay`; `lib/ediel/core/edifactEnvelopeCodec.ts:135` | läst kod; p1 (ENV-04) | Vardag avgörs av tabellen `ediel_market_calendar_entries`; saknas rad (eller vid läsfel) räknas varje måndag–fredag som vardag, alltså även helgdagar och midsommar-, jul- och nyårsafton. Normaltid för mätvärden: se RAPPORT U1 (verifierat) och F1 (äldre vägen fel). |
| GOV-04 | DELVIS | `inboundProcessing.ts:1008–1042`; `lib/ediel/sla/createAckTimers.ts:25` | läst kod; p3 (frist 30 min) | Kvittens skapas automatiskt, men uteblir i flera lägen: se avvikelse A1, A3, A4, A6, A7. Hämtning och sändning går i 5-minuterssteg. |
| GOV-05 | DELVIS | `lib/inbound-mail/inboundOverdueMonitor.ts:69` `createInboundOverdueTasks` | läst kod | Uppgift "Ediel-kvittens saknas" skapas 30 min efter sändning. Ingen bevakning av tre vardagar och ingen registrering av att mottagaren kontaktats. Bevakningen ser bara status `sent/prepared/queued`; efter positivt CONTRL faller ärendet ur denna kontroll. En separat förväntansbevakning finns (`lib/ediel/technicalExpectations.ts`, `operations/businessExpectationSweep.ts`) men är inte körd. |
| GOV-06 | UPPFYLLT | tabellen `ediel_messages` (tid, parter, `interchange_reference`, typ, `contrl_status`/`aperak_status`); `lib/ediel/retention/*` | läst kod | Ingen automatisk rensning hittad; gallring kräver uttryckligt beslut. Att gallringsfunktionerna i databasen vägrar före 30 dagar är inte prövat. |
| GOV-07 | EJ PRÖVAT | — | — | Klockan är plattformens (Vercel/Supabase). Ingen kontroll eller larm i koden. |
| GOV-08 | DELVIS | `guideRegistry.ts:268–300` (övergångsfönster 14 dagar) | läst kod; RAPPORT prov E | Fönstret finns för UTILTS. PRODAT 27.A (E2SE7A) finns inte i koden (N6). Syntaxnivån godkänner både E2SE5A och E2SE7A i dag (p1 "GOV-08"); avvisning ska då ske i policynivån, vilket inte är prövat här. |
| GOV-09 | EJ PRÖVAT | `versionSelector.ts:101` | läst kod | Utgående väljer utgåva efter sändningsdag. Omsändning av en redan byggd fil över ett versionsskifte är inte prövad; sändspärren `ediel_send_original_rule_pack_mismatch` (`index.part-2.ts`) talar för att filen stoppas, inte byggs om. |
| GOV-10 | DELVIS | `guideRegistry.ts`; `lib/ediel/core/edifactReferenceConstraints.ts` | läst kod | Utgåvor ligger som konstanter i koden med hashvillkor mot källfiler. En ny revision kräver kodändring och driftsättning; rev 4 av PRODAT är inte införd (F8). |
| GOV-11 | GÄLLER INTE | — | — | Avtalsfråga för bolaget. |
| GOV-12 | GÄLLER INTE | — | — | Uppgifter på Edielportalen; inte systemets ansvar. |
| GOV-13 | GÄLLER INTE | `lib/ediel/actorTesting*.ts`, `productionReadiness*.ts` finns | — | Krav på genomförda tester, inte på kod. Spärrarna före produktion är inte prövade här. |
| GOV-14 | EJ PRÖVAT | — | — | Ordningen kancellering/original är inte spårad i denna genomgång. |
| GOV-15 | UPPFYLLT | som GOV-06; `ediel_message_events`, transportkopior (`lib/ediel/transport/rawMimeArchive.ts`) | läst kod | Fälten i kravet finns. Konvertering loggas som händelser. |
| GOV-16 | SAKNAS | — | sökning efter "2026:1282" i `lib/ediel`: ingen träff | Ingen struktur för två lagrumsnumreringar med giltighetstid hittad. |
| GOV-17 | EJ PRÖVAT | `lib/ediel/retention/recordClasses.catalog.ts` m.fl. | — | Bevarandeklasser finns; sjuårsregeln och formatkravet är inte prövade. |
| GOV-H01 | DELVIS | `lib/ediel/tenant/tenantEdielIdentity.ts:147` `resolveIdentity` | läst kod | Identiteten läses med giltighetstid vid uppslag. Att en fil som byggts före ett id-byte får nytt id vid sändning är inte prövat. |
| GOV-H02 | GÄLLER INTE | — | — | Anmälan på Edielportalen. |
| GOV-H03 | DELVIS | `assertProdatFreeTextSendBoundary` (`index.part-2.ts`) | läst kod | Fritextspärr finns. "Kontakta mottagaren på annat sätt" är en handläggarrutin utan stöd i koden. |
| GOV-H04 | DELVIS | `lib/ediel/rulebook/utiltsMarketSemantics.ts:50–52` (`bilateralRequired: true` för E72, E73, E74, S06) | läst kod | Regeln finns i katalogen; att sändning verkligen stoppas utan överenskommelse är inte kört. |
| GOV-U9 | GÄLLER INTE | — | — | Information om publiceringstakt. |
| GOV-N1 | EJ PRÖVAT | som GOV-17 | — | — |
| GOV-N2 | DELVIS | som GOV-05 | läst kod | Samma rutin för alla typer; se GOV-05. |
| GOV-N3 | GÄLLER INTE | — | — | Riktar sig till nätföretag. |
| GOV-N69 | GÄLLER INTE | — | — | Utanför rollerna. |

### Identitet och bolag (ID)

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| ID-01 | UPPFYLLT | `tenantEdielIdentity.ts:147–160` (exakt ett juridiskt id per bolag och miljö; roller i egen tabell) | p2 R1 | Två bolag med samma id ger ingen bindning (hålls). |
| ID-02 | DELVIS | `lib/ediel/core/applicationReferenceResolver.ts`; `lib/ediel/tenant/resolveInboundTenant.ts:481` | p2 B9, R2, B15; RAPPORT P7, F10 | Egen sändning: rätt för Z03 (tidigare prov). Mottagning: Application Reference används inte alls vid bindning eller rollval. Z04 med `23-DGI-PRODAT` och Z14 med `23-DDQ-PRODAT` binds utan anmärkning; E66 med `NAD+DGI` binds till ett bolag som bara är elhandelsföretag. |
| ID-03 | DELVIS | `resolveInboundTenant.ts:120, 478–494`; trigger `gridex_ediel_technical_ack.capture_source` (`supabase/schema.sql:18529`) | p2 O1–O8 | PRODAT och UTILTS via ombud binds rätt (O1, O2, O8) och förbi-ombud hålls (O3). CONTRL och APERAK via ombud binds aldrig (O5–O7), och CONTRL sänds inte när ombudet har fler än ett bolag: avvikelse A3. |
| ID-04 | DELVIS | `supabase/schema.sql` tabelldefinitioner | läst schema | Bolag finns på alla granskade tabeller. Miljö saknas som kolumn i `metering_permissions`, `metering_points`, `metering_values`, `normalized_metering_values`, `outbound_requests`, `supplier_switch_requests`, `grid_owner_data_requests`, `ediel_sla_timers`, `customer_operation_tasks`. Roll ingår inte i någon nyckel. Avvikelse A8. |
| ID-05 | AVVIKER | `edielInboundProcessor.ts:289–318`; `inboundProcessing.ts:1056–1100` | läst kod; p2 B2–B4, B6, B10 | Obunden fil hålls korrekt utan effekt, och CONTRL sänds om UNB-mottagaren är entydig. Negativt APERAK för PRODAT sänds inte; händelsetexten säger uttryckligen att inget protokollsvar skapas. Avvikelse A5. |
| ID-06 | UPPFYLLT | `edifactEnvelopeCodec.ts:147` | p1 "ID-06 ut test" / "ut prod" | `++1` bara i test; utelämnas i produktion. Kvittenser kopierar originalets flagga (`ack.ts:870`). |
| ID-07 | AVVIKER | `edielInboundProcessor.ts:263–266` (miljö = postlådans); `schema.sql:18538`; `lib/ediel/core/productionGuards.ts:160–167` | läst kod; p2 B11 | Ingen särregel för avsändare 91100 vid mottagning. Avvikelse A4. |
| ID-08 | GÄLLER INTE | — | — | Förutsättning hos nätföretaget. |
| ID-U4 | EJ PRÖVAT | `lib/ediel/core/originalAckPartyIdentities.ts`; `ack.ts:360–410` | läst kod | UNB och NAD hålls isär i kvittensbygget (UNB vänds från originalets UNB, NAD tas från originalets juridiska parter). APERAK-bygget på UTILTS är inte kört här. |
| ID-U5 | DELVIS | `ack.ts:812–820` (`applicationReference = originalApplication[0]`) | p1 (CONTRL bär originalets värde); läst kod för APERAK/ERR | UTILTS-Request (koden för det begärda meddelandet) inte prövad. |
| ID-U6 | DELVIS | `ack.ts:427` `sourceSg2SubordinateNadSegment` | läst kod | Rollen i ERR tas ur mottaget meddelande, med reserv från Application Reference om NAD saknas. Inte kört. |
| ID-U7 | EJ PRÖVAT | `lib/ediel/rulebook/utiltsApplicationReference.ts:31, 41` (DEC finns bland tillåtna värden) | läst kod | Valet DGI/DEC vid mottagning är inte spårat. |

### Transport (TR)

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| TR-01 | UPPFYLLT | `lib/ediel/transport/index.part-1.ts:245` `buildSinglePartEdielBase64Mime` | p3 "TR-01" | En del, `application/EDIFACT`, base64, ISO 8859-1-byte. Lägena `ediel-multipart-validation-base64` och `nodemailer-attachment` finns som uttryckliga val för felsökning. |
| TR-02 | UPPFYLLT | `lib/email/sendEdielEmail.ts:55–60`; `lib/inbound-mail/imapTls.ts` | läst kod | `requireTLS`, lägst TLS 1.2, certifikatkontroll på; IMAP kräver TLS eller STARTTLS. |
| TR-03 | AVVIKER | `index.part-1.ts:590, 672–678`; `index.part-2.ts:489–490, 517–518` | läst kod | I produktion kräver koden S/MIME för **alla** familjer, även CONTRL, APERAK, UTILTS och UTILTS-ERR. Avvikelse A6. Alla obligatoriska mottagarcertifikat används (`verifyRequiredRecipientCertificateSet`, `index.part-1.ts:393`). |
| TR-04 | DELVIS | `index.part-2.ts:372–379, 489–495` | läst kod | Klartext är bara möjlig efter ett uttryckligt, förhandsgodkänt undantag. Utan undantag stoppas sändningen; ingen automatisk klartextsändning och inget larm sett. |
| TR-05 | DELVIS | `lib/ediel/transport/smime.ts:148` | läst kod | Alla egna certifikat prövas i tur och ordning. Att nyaste nyckeln kommer först är inte belagt. |
| TR-06 | UPPFYLLT | `index.part-1.ts:184` `extractEdielSubjectFromPayload` | p3 "TR-06" | `PRODAT UNB+…'` resp. `CONTRL UNB+…'`. |
| TR-07 | DELVIS | cron var 5:e minut; `claim_ediel_outbox_items` (`schema.sql:45700`) | läst kod | Sändning sker i 5-minutersomgångar ur en gemensam kö, sorterad på prioritet och ålder; kvittenser har samma prioritet (100) som övrigt. |
| TR-08 | DELVIS | `lib/ediel/core/messageBuilder/payloadPreflight.ts:76–81` | läst kod | Varning över 10 MB; UTILTS spärras över 1 MB eller 999 transaktioner. Ingen automatisk uppdelning sedd. |
| TR-09 | DELVIS | `lib/ediel/mailReadiness.ts:32–38` | läst kod | SPF ingår i beredskapskontrollen av DNS; faktisk DNS är inte kontrollerad. |
| TR-10 | EJ PRÖVAT | `index.part-2.ts:502` (`from = edielMail.from`, ett värde för hela plattformen) | läst kod | Registreringen görs på Edielportalen. Koden har en enda avsändaradress för alla bolag och familjer. |
| TR-11 | DELVIS | `ack.ts:296–310, 808–813`; `index.part-2.ts:502`; `gridex_ediel_technical_ack.select_configured_reply_route_v2` | p1 (UNB vänds rätt); läst kod | Kvittensens aktör är rätt. SMTP-avsändaren är plattformens gemensamma adress, inte nödvändigtvis den adress originalet sändes till. Mottagaradressen tas från originalmailets avsändare (`fallbackAckReceiverEmail`), inte genom uppslag på Ediel-id och Application Reference. |
| TR-12 | GÄLLER INTE | — | — | Anmälningsrutin. Mottagning på två adresser samma dag är en konfigurationsfråga, inte prövad. |
| TR-13 | GÄLLER INTE | — | — | Beställningsrutin. Koden binder certifikat till SMTP-adressen (`outboundRecipientCertificate.ts`, `checkEmail`). |
| TR-14 | UPPFYLLT | `index.part-1.ts:229, 316, 384–397` | p3 "TR-14"; läst kod | Endast kuvertering, 3DES (`des-EDE3-CBC`), inre del utan `Mime-Version`, yttre `application/pkcs7-mime; smime-type=enveloped-data; name=smime.p7m`. Själva krypteringen är inte körd. |
| TR-15 | DELVIS | `lib/ediel/security/expisoftCertificateDirectory.ts:45–77, 429–440` | läst kod | LDAP mot `sodir01.expisoft.se:389`, sökning på `mail`, attribut `userCertificate`. Regeln högst en sökning per timme och marginaltiden två veckor är inte belagda. |
| TR-16 | DELVIS | `lib/ediel/security/certificateTrust.ts:27–77` | läst kod | Kedja och spärrlista kontrolleras med `openssl verify -crl_check_all` mot spärrlistor som ligger i ett skyddat register. Ingen automatisk hämtning av spärrlistor sedd; katalogkoden anger `crlStatus: 'not_checked'` (`expisoftCertificateDirectory.ts:504–518`). |
| TR-17 | DELVIS | `certificateTrust.ts:70` (`-purpose smimeencrypt`) | läst kod | Flera CA stöds genom registret. Uttrycklig kontroll av `keyUsage` och okända kritiska tillägg är inte sedd utöver vad openssl gör. |
| TR-18 | DELVIS | `lib/ediel/security/importP12Certificate.ts`; `lib/ediel/certificates/actorCertificateRefresh.ts:100` | läst kod | PKCS#12 importeras; "går snart ut" flaggas 45 dagar före. Spärrutin är organisatorisk. |
| TR-19 | DELVIS | som TR-04 | läst kod | Koden följer "får, i undantagsfall" och kräver godkännande; TLS krävs då (`index.part-2.ts:492–493`). |
| TR-20 | DELVIS | `lib/inbound-mail/mimeCharset.ts`; `lib/ediel/core/edifactEncoding.ts` | RAPPORT fall 8; p3 "TR-20" | ISO 8859-1 avkodas rätt; egen sändning vägrar tecken utanför 8859-1. Avkodning utan `Mime-Version` och inledande styrtecken är inte prövat. |
| TR-21 | DELVIS | `edielInboundProcessor.ts:131–157`; `app/api/ediel/messages/[messageId]/delivery-reports/route.ts` | läst kod | Leveransrapporter känns igen, tolkas och läggs för granskning, och kan visas. Ingen handläggaruppgift skapas för rapporten; misslyckad sändning syns som köstatus. |
| TR-22 | UPPFYLLT | som TR-02 | läst kod | Gäller den egna SMTP- och IMAP-förbindelsen. Skyddsnivå hos mellanhänder kan inte prövas i kod. |
| TR-23 | DELVIS | `schema.sql:18576` (`octet_length(p_raw)>8388608` → ingen teknisk kvittensadress) | läst SQL | En fil över 8 MiB får ingen CONTRL och inget APERAK; den hålls. TROLIGT. |
| TR-25 | DELVIS | `certificateTrust.ts:36–40` | läst kod | Saknas aktuell spärrlista stoppas sändningen. Föregående lista används bara efter ett uttryckligt undantag, inte automatiskt med larm som kravet anger. |
| TR-26 | EJ PRÖVAT | `lib/ediel/transport/smime.ts:222` (hänvisar till `EDIEL_PRODUCTION_SMIME_P12_BASE64` och `…_P12_PASSWORD`) | läst kod | Certifikat och lösenord ligger som två miljövariabler i samma hemlighetslager; om det uppfyller "aldrig tillsammans" är en bedömningsfråga. Mottagna PRODAT lagras dekrypterade. |

### Kuvert och syntax (ENV)

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| ENV-01 | UPPFYLLT | `lib/ediel/core/una.ts`; `edifactEnvelopeCodec.ts:232` | p1 (UNA först i alla byggda filer); RAPPORT fall 5, 6 | — |
| ENV-02 | DELVIS | `edifactEnvelopeCodec.ts:139`; `index.part-2.ts:381–386` | p1 "ENV-02" | Egen sändning alltid `UNOC:3`, kontrolleras före sändning. Mottagen PRODAT med `UNOB:2` eller `UNOA:1` godkänns utan anmärkning. |
| ENV-03 | DELVIS | `lib/ediel/core/referenceRegistry.ts:92` (14 hextecken, slumpade); `payloadPreflight.ts:689`; RPC `ediel_reserve_wire_reference_namespace_v1` | p1 "ENV-03" | Egen referens är 14 tecken och reserveras per bolag. Kodaren själv släpper igenom 15 tecken; spärren ligger i förkontrollen. Mottagen fil med 15 tecken i UNB 0020 godkänns av syntaxkontrollen. |
| ENV-04 | UPPFYLLT | `edifactEnvelopeCodec.ts:108–124, 136` | p1 (10:30Z i juli → `260701:1230`; 23:30Z 3 dec → `261204:0030`) | Svensk lokal tid. |
| ENV-05 | DELVIS | `payloadPreflight.ts:85, 695–722` | p1 "ENV-05" | Mottagning: gemener godkänns. Egen sändning: förkontrollen stoppar å/ä/ö och blanktecken i identitetsfält som är minst fyra tecken; gemener stoppas inte, och kodaren själv stoppar ingenting av detta. |
| ENV-06 | DELVIS | `lib/ediel/core/edifactValidation.ts:46`; `lib/ediel/core/unsmGrammar.ts:153` | p1 "ENV-06", "ENV-19", "ENV-17" | Kontrolleras: obligatoriska segment och element, längd, representation, antal element och komponenter, UNT/UNZ-räknare, referenser. Kontrolleras inte: UNB-segmentets egna format (syntaxidentifierare, längd på 0020, kvalificerare `99` godkänns). |
| ENV-07 | AVVIKER | `syntaxValidator.ts:69` | p1: BEL i BGM-id och TAB i RFF ger `ok:true` | F4 kvarstår. Avvikelse A9. |
| ENV-08 | AVVIKER | samma | p1: `RFF+LI:TXA ` ger `ok:true` | F4 kvarstår. |
| ENV-09 | AVVIKER | `unsmGrammar.ts:101–106` (`validNumeric` godtar inledande nollor) | p1: `UNT+09`, `LIN+01`, `UNZ+01` ger `ok:true`; `000DOC` i alfanumeriskt fält ger `ok:true` (rätt) | F4 kvarstår för numeriska fält. |
| ENV-10 | AVVIKER | `lib/ediel/core/dedupe.ts:61`; `lib/ediel/inbound/receptions.ts`; `edielInboundProcessor.ts:405–430` | läst kod | En upprepad UNB-referens klassas som dubblett och hålls; för PRODAT förbereds APERAK 40/103. Negativt CONTRL sänds inte. Dubblettsökningen kräver dessutom samma Application Reference. Avvikelse A10. |
| ENV-11 | AVVIKER | `edifactValidation.ts:139` | p1 "ENV-11"; RAPPORT fall 1 | Bara varning; F2 kvarstår. Fler än en juridisk mottagare ger ingen bindning (`resolveInboundTenant.ts:112–116`), filen hålls. |
| ENV-12 | DELVIS | `edifactEnvelopeCodec.ts:227–228` (`prodatInterchangeBatchIssues`) | p1 "ENV-12 ut": `PRODAT_BATCH_FUNCTION_MIXED` | Egen sändning stoppar blandade funktioner. Mottagning: flera meddelanden plattas ihop (F2); blandade funktioner avvisas inte i syntaxsteget. |
| ENV-13 | UPPFYLLT | `unsmGrammar.ts` | p1: FTX i PRODAT-huvud och extra NAD-komponenter ger `ok:true` | — |
| ENV-14 | DELVIS | `edifactEnvelopeCodec.ts:126–133`; `ack.ts:258–278` | p1 "ENV-14" | Subadress byggs rätt och tas bara med i kvittens på PRODAT. Versaler och å/ä/ö i subadress kontrolleras inte (`schö` byggs utan fel i kodaren; förkontrollen prövar bara första delen av UNB-elementet). Längd 14 kontrolleras i förkontrollen. |
| ENV-15 | UPPFYLLT | `ack.ts:808–813`; `contrlEngine.ts:61` | p1: original `91100:ZZ:PRODAT → 88888:ZZ:SCH` ger `UNB+…+88888:ZZ:SCH+91100:ZZ:PRODAT…`, `UCI+ICHS+91100:ZZ:PRODAT+88888:ZZ:SCH+1`; `__tests__/ediel-contrl-original-envelope.test.ts` | — |
| ENV-16 | DELVIS | `ack.ts:877–879`; `edifactEnvelopeCodec.ts:126` | p1 "ENV-16" | Kvalificerare `14` och `ZZZ` bevaras i kvittens. Okänd kvalificerare i mottagen fil avvisas inte. |
| ENV-17 | UPPFYLLT | `unsmGrammar.ts:91–97` | p1: 34 tecken + `?:` godkänns; 36 tecken avvisas | — |
| ENV-18 | UPPFYLLT | `unsmGrammar.ts:179–182` | p1: segment `XYZ` ger `UNSM_MESSAGE_STRUCTURE_INVALID` | — |
| ENV-19 | UPPFYLLT | `unsmGrammar.ts:108–118` | p1: för många element resp. komponenter i DTM avvisas | Dubblettkontroll: se ENV-10. |
| ENV-20 | UPPFYLLT | `contrlEngine.ts:59` | p1: referens på 20 tecken ger `UCI+ABCDEFGHIJKLMN+…` | — |
| ENV-21 | DELVIS | `payloadPreflight.ts:85` | p1 "ENV-21" | Å/Ä/Ö stoppas i egna identitetsfält (se ENV-05). NBSP behandlas inte som blanktecken; avslutande blanktecken avvisas över huvud taget inte (ENV-08). |
| ENV-22 | UPPFYLLT | `lib/inbound-mail/edielEmailParser.ts`; `lib/ediel/ack/inboundAckOutcome.ts` | p1 "ENV-22"; p3 "ACK-03" | CONTRL med `UNOB:2` tolkas och klassas. |
| ENV-23 | EJ PRÖVAT | — | p1: `2400` i DTM passerar syntaxsteget | Regeln hör till innehållskontrollen per meddelandetyp, som andra delgranskningar prövar. Egen sändning med `0000` är inte kontrollerad här. |
| ENV-24 | DELVIS | `inboundTenantResolver.ts:136`; `resolveInboundTenant.ts:442` | p2 | Ordningen UNB-mottagare → juridisk mottagare i NAD → meddelandetyp följs. Application Reference används inte för att skilja leverantörsbyte från tillståndshantering; rollen härleds ur meddelandekoden. |
| ENV-U8 | UPPFYLLT | `unsmGrammar.ts`; `syntaxValidator.ts:88–91` | p1: saknat M-element → fel i syntaxsteget; saknat BGM/1004 → inget syntaxfel | Hela UN/EDIFACT-katalogen för PRODAT, UTILTS och APERAK ligger i `unsmGrammar.generated.json`. Se ACK-T22 om BGM/1004. |

### Kvittenser (ACK), tilldelade rader

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| ACK-01 | DELVIS | `inboundProcessing.ts:1008–1042`; `ack.ts:228–256`; trigger `capture_source` | p1 "ACK-22"; läst kod | CONTRL skapas för alla familjer utom CONTRL, även för APERAK och UTILTS-ERR, och oavsett om det begärts (tolkningen "alltid" i fråga Q23). Egen sändning begär CONTRL enligt regelkatalogen (`ackPolicy.ts:229`); kodaren tillåter tekniskt `false` (p1 sista raden). CONTRL uteblir i lägena A1, A3, A4, A7. "Normalt inom 3 minuter" nås inte med 5 + 5 minuters körintervall. |
| ACK-02 | UPPFYLLT | `ack.ts:757–905`; `contrlEngine.ts:61` | p1: `UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+ICH1+11111:ZZ+22222:ZZ+1'`, kod 4 vid fel, UNB utan 0031, Application Reference som originalet; negativt CONTRL byggs även när filen inte kan tokeniseras eller saknar UNZ; `__tests__/ediel-contrl-original-envelope.test.ts` | — |
| ACK-03 | DELVIS | `lib/inbound-mail/canonicalInboundAckStatusUpdater.ts:300–314`; `inboundOverdueMonitor.ts:69` | p3 (kod 4 → negativ, kod 7 → ogiltig, saknad kod → ogiltig); läst kod | Negativt CONTRL ger brådskande uppgift och stoppar ärendet. Utebliven kvittens ger uppgift efter 30 min, men bara när inkommande-cron körs och bara för status `sent/prepared/queued`. Larmet är en uppgift i kön; ingen avisering sedd. |
| ACK-04 | DELVIS | `inboundProcessing.ts:1100–1250`; `ackPolicy.ts:239–262` | läst kod | APERAK skapas automatiskt för bundna meddelanden. För obundna PRODAT skapas inget (ID-05). Regeln om Z01/Z02 och APERAK-innehållet prövas av annan delgranskning. |
| ACK-05 | DELVIS | index `ux_ediel_ack_related` (`schema.sql:152482`); `createAckIfMissing` (`inboundProcessing.ts:153–207`) | läst kod | Sänt: en kvittens per källa, familj och transaktionsreferens; befintlig återanvänds. Indexet har inte utfallet i nyckeln, så motsatt utfall kan inte läggas till. Mottaget: ett sent negativt svar skriver över ett tidigare positivt (avvikelse A11). Inte kört mot databas. |
| ACK-20 | DELVIS | `createAckIfMissing`; `createOutboxItem` (`lib/ediel/outbox/createOutboxItem.ts`, `queueOnlyIfInserted`); `ux_ediel_ack_related` | läst kod; `__tests__/ediel-technical-contrl-single-claim.test.ts` inte kört | Kvittensraden sparas före köläggning och återanvänds vid ombearbetning. Beteendet under samtidighet kräver databasprov. |
| ACK-21 | UPPFYLLT | `canonicalInboundAckStatusUpdater.ts:300–314` | läst kod | Negativt APERAK ger brådskande uppgift `ediel_negative_aperak`; positivt hanteras utan handpåläggning. Kräver att kvittensen kunnat bindas och matchas; annars blir det uppgiften "saknar säker korrelation". |
| ACK-22 | UPPFYLLT | `ack.ts:241–255`; `contrlEngine.ts:51`; `schema.sql:18597–18600` | p1: CONTRL på CONTRL kastar fel (även när lagrad familj är fel); APERAK på APERAK kastar fel; CONTRL på APERAK byggs | — |
| ACK-23 | DELVIS | `createAckTimers.ts:25–40` | p3 (frist = ankomst + 30 min) | Fristen räknas från egen ankomsttid, inte från avsändarens sändningstid. Timern leder till en händelse på meddelandet (`checkAckDeadlines.ts:103–111`), ingen uppgift. |
| ACK-H01 | DELVIS | som ACK-03, GOV-05 | läst kod | Negativt APERAK → uppgift. Saknat APERAK efter positivt CONTRL fångas inte av 30-minutersbevakningen (status är då `syntax_accepted`); förväntansbevakningen är inte körd. Tre vardagar: ingen kod. |
| ACK-H02 | DELVIS | som ACK-01, ACK-03, ACK-21 | läst kod; p1 | CONTRL på APERAK och på UTILTS-ERR: ja. Larm vid negativt CONTRL och negativt APERAK: uppgift. Larm vid mottaget UTILTS-ERR är inte spårat här. |
| ACK-H03 | DELVIS | hela vägen in | läst kod | Automatisk, med de luckor som anges under ACK-01. |
| ACK-T21 | UPPFYLLT | som ACK-22 | p1 | — |
| ACK-T22 | DELVIS | `syntaxValidator.ts:88–91` | p1: fel segmentantal i UNT → negativt CONTRL även utan begäran; saknat BGM/1004 → **positivt** CONTRL | Koden behandlar BGM/1004 som nationellt R-fält (negativt APERAK), testfallet väntar negativt CONTRL. Vid den rättade omsändningen utan begäran sänder koden både positivt CONTRL och APERAK; testfallet nämner bara APERAK (fråga Q23). |

### Bolagsisolering (4.6)

| Krav | Status | Kod | Bevis | Not |
|---|---|---|---|---|
| 4.6 Bindning steg 1 (miljö) | AVVIKER | `edielInboundProcessor.ts:263–266`; `schema.sql:18538` | p2 B11; läst kod | Miljön tas från postlådan. Testflaggan jämförs med miljön bara i databastriggern för teknisk kvittens: vid skillnad uteblir CONTRL, men bindning och behandling fortsätter. Ingen regel för 91100. Se A4. |
| 4.6 Bindning steg 2 (juridisk mottagare) | UPPFYLLT | `resolveInboundTenant.ts:104–125, 472–494` | p2 B1, B2, B6, B10, B12, B13, B19, B20 | NAD DO/MR krävs för PRODAT/UTILTS och ska vara ett bolags id i miljön. För APERAK används UNB-mottagaren, inte NAD (B20) och inte originalets parter. |
| 4.6 Bindning steg 3 (teknisk mottagare) | UPPFYLLT | `resolveInboundTenant.ts:489` | p2 B2, O1–O4 | UNB ska vara bolagets id eller dess registrerade ombud; annars hålls filen. |
| 4.6 Bindning steg 4 (roll) | AVVIKER | `resolveInboundTenant.ts:481–490`; `utiltsMarketSemantics.ts:34, 49` | p2 B3, B4, B5 (rätt), B9, R2, B15 (fel godkänns), B16, B18 (rätt bolag hålls); p3 rollnamn | Rollen prövas mot meddelandekoden, inte mot Application Reference eller `NAD+<roll>`. För UTILTS jämförs olika rollnamn. Avvikelse A1 och A2. |
| 4.6 Bindning steg 5 (avsändare) | SAKNAS | — | p2 B8 (okänd avsändare 77777 binds) | Avsändaren prövas inte vid bindning. |
| 4.6 Utfall: obunden fil | DELVIS | `edielInboundProcessor.ts:289–318`; RLS nedan | p2; läst kod | Hålls utan bolag och utan effekt. Postlådan avgör aldrig ensam (B7: postlåda hos B, fil till A → hålls). Negativt APERAK för PRODAT saknas (ID-05). |
| 4.6 Lagring | DELVIS | `schema.sql` | läst schema | Bolag på alla granskade tabeller. Miljö saknas på nio av dem (ID-04). Sammansatta främmande nycklar med bolag finns för t.ex. `normalized_metering_values` och tillståndsägare men inte genomgående. |
| 4.6 Databasåtkomst (RLS) | UPPFYLLT (statiskt) | `schema.sql:195360` m.fl. (`tenant_lifecycle_select_guard`, RESTRICTIVE) | läst schema; inte kört | RLS är påslaget på alla femton granskade tabeller. Den tillåtande policyn `gridex_perf_authenticated_select_v1 … USING (true)` på `ediel_messages`, `ediel_message_events`, `metering_values` och `normalized_metering_values` begränsas av den restriktiva bolagspolicyn. Rader utan bolag syns bara för plattformsadministratör. `inbound_email_messages` saknar tillåtande policy och nås bara av tjänsterollen. Tjänstekoden använder till stor del `supabaseService` direkt med `.eq('company_id', …)`, inte ett lager som kräver bolag och miljö. |
| 4.6 Sökning | DELVIS | `lib/inbound-mail/inboundMatcher.ts:93, 110, 159, 219, 256`; `inboundTenantResolver.ts:74–118` | p2 K1, K2; läst kod | Matchningsfrågorna filtrerar på bolag, inte på miljö. En fråga söker utskick på referens över alla bolag (`findCompanyIdFromMatchedOutbound`); träffen kan bara leda till att filen hålls, aldrig till bindning (K1). F11 (`.or()` med oskyddade referenser) kvarstår. |
| 4.6 Köer | DELVIS | `claim_ediel_outbox_items` (`schema.sql:45700`); `lib/ediel/outbox/claimOutboxItems.ts:50–84` | läst kod | Varje köpost bär bolag och miljö, och varje post prövas mot bolagets aktivering. Kön är gemensam: en arbetare plockar alla bolags poster i ålder- och prioritetsordning, utan iteration per bolag och utan förtur för kvittenser. Cron-rutten vägrar medskickat bolag. |
| 4.6 Kvittenser | UPPFYLLT | `inboundMatcher.ts`; `lib/inbound-mail/inboundAckTransportGuard.ts:51` | `__tests__/ediel-inbound-ack-transport-guard.test.ts` (körd, grön, anropar koden); läst kod | Matchning inom bolaget; parter ska vara omvända inklusive subadress; miljöskillnad ger avslag. Med ombud når kvittensen aldrig hit (A3). |
| 4.6 API | DELVIS | `lib/admin/apiGuards.ts:74–90`; t.ex. `app/api/ediel/messages/[messageId]/transport-copy/route.ts` | läst kod | Bolag tas från sessionens behörighetskontroll. Undantag: systemrutter med hemlighet, där `app/api/ediel/outbox/process-company/route.ts:60` tar bolag ur anropet. Alla rutter är inte lästa på nytt; se RAPPORT S1. |
| 4.6 Unika index | DELVIS | `schema.sql:152476–152590` | läst schema | Bolag finns i nycklarna för meddelanden, kvittenser, tillstånd, anläggningar och mätvärden. Miljö saknas i nästan alla (F7 gäller även `ux_ediel_ack_related`, `ux_ediel_outbound_source`, tillstånds- och mätvärdesindexen). `ediel_outbox_lock_key_uidx` är globalt men nyckeln börjar med bolag och miljö (`createOutboxItem.ts:26–37`). |
| 4.6 Samma UNB-referens till två bolag | UPPFYLLT (statiskt) | `ux_ediel_inbound_interchange` (bolag i nyckeln); `dedupe.ts:61–100` | läst kod | Dubblettsökningen görs per mottagande bolag. |
| 4.6 Bolag med två roller | DELVIS | `tenantEdielIdentity.ts:160` | p2 R1, R2 | Ett id, två roller fungerar. Application Reference väljer inte roll (R2). |
| 4.6 Delad kommunikationsväg / ombud | AVVIKER | se ID-03 | p2 O5–O7; läst SQL | A3. |
| 4.6 Sena svar: negativt CONTRL efter positivt | AVVIKER | `canonicalInboundAckStatusUpdater.ts:199–214, 232–246` | läst kod | A11. |

---

## 2. Avvikelser, viktigast först

### A1. Mätvärden till ett renodlat energitjänsteföretag binds aldrig — BEKRÄFTAT (prov med databasattrapp)
- **Krav:** 4.6 steg 4; ID-02; GOV-04; ACK-04.
- **Kod:** `resolveInboundTenantFromIdentifiers`, `lib/ediel/tenant/resolveInboundTenant.ts:481–490`; rollistan i `lib/ediel/rulebook/utiltsMarketSemantics.ts:34, 49`.
- **Faktiskt:** bolagets roller översätts till `supplier` och `esco` (rad 484) innan de jämförs med meddelandetypens tillåtna mottagarroller. PRODAT-profilerna använder `esco`, men UTILTS-profilerna använder `energy_service_company`. Jämförelsen kan därför aldrig lyckas för ett bolag som bara har rollen energitjänsteföretag. p3 visar listan för E66: `["supplier","grid_owner",…,"energy_service_company",…]`. p2 B18: E66 med `23-DGI-E66-T`, `NAD+MR+33333`, `NAD+DGI` till bolag B ger `unassigned`. Samma fil till ett elhandelsföretag binds (B14).
- **Förväntat:** E66 binds till energitjänsteföretaget och kvitteras.
- **Konsekvens:** varje UTILTS till ett bolag som enbart är energitjänsteföretag hålls för manuell hantering. Inget APERAK sänds och inga mätvärden lagras. Samma lista används för UTILTS-ERR. Ett bolag med båda rollerna binds på rollen `supplier`, oavsett vilken roll filen avser.
- **Rättning:** använd samma rollnamn i båda leden (översätt inte, eller översätt UTILTS-profilernas namn på samma sätt).

### A2. Rollen i filen prövas inte mot bolagets roll — BEKRÄFTAT
- **Krav:** 4.6 steg 4; ID-02; ENV-24; tidigare F10.
- **Kod:** samma funktion, rad 481–490.
- **Faktiskt:** rollen härleds ur meddelandekoden. Application Reference och `NAD+<roll>` läses inte. p2 B15: E66 med `NAD+DGI` binds till bolag A som bara är elhandelsföretag. B9: Z04 med `23-DGI-PRODAT` binds. R2: Z14 med `23-DDQ-PRODAT` binds.
- **Förväntat:** bindning bara när rollen i UNB (och i UTILTS även NAD) är en roll bolaget har och de två är lika.
- **Konsekvens:** mätvärden avsedda för energitjänsterollen kan hamna hos ett bolag som saknar den rollen, och för ett bolag med två roller går leverans och tillstånd inte att hålla isär vid mottagning.
- **Rättning:** läs rolldelen ur Application Reference, kräv att den finns bland bolagets roller och i UTILTS att den är lika med `NAD+<roll>`; håll filen annars.

### A3. Ombud: kvittenser binds aldrig, och CONTRL uteblir när ombudet har flera bolag — BEKRÄFTAT (bindning), TROLIGT (CONTRL)
- **Krav:** ID-03; 4.6 "Ombud" och "Delad kommunikationsväg"; GOV-04; ACK-01.
- **Kod:** `inboundLegalReceiverEdielId`, `resolveInboundTenant.ts:120–125` och jämförelsen rad 489; trigger `gridex_ediel_technical_ack.capture_source`, `supabase/schema.sql:18529–18563` (rad 18549).
- **Faktiskt:** (a) För CONTRL och APERAK sätts juridisk mottagare lika med UNB-mottagaren. Ett bolag med ombud har per definition olika juridiskt och tekniskt id, så jämförelsen `legalEdielId = NAD` och `transportEdielId = UNB` kan inte gå ihop. p2 O5, O6, O7: `unassigned`. (b) Den tekniska kvittensadressen kräver att UNB-mottagaren hör till exakt ett bolag (`cardinality(cs) IS DISTINCT FROM 1`). Ett ombud med två bolag ger status `held`, och då returnerar `ediel_read_technical_source_endpoint_v2` inget; `inboundProcessing.ts:1010–1012` hoppar över CONTRL.
- **Förväntat:** kvittenser binds via originalets parter; CONTRL sänds från ombudets id oavsett hur många bolag det företräder.
- **Konsekvens:** med ett gemensamt ombud får avsändarna inget CONTRL på något meddelande, och bolagens egna utskick blir aldrig kvitterade i systemet (alla CONTRL/APERAK går till manuell kö).
- **Verifierat:** (a) kört i p2; (b) läst SQL, inte kört.
- **Rättning:** bind kvittenser genom matchat utskick med omvända parter, och låt teknisk kvittens utgå från transportidentiteten utan krav på ett enda bolag.

### A4. Testflagga och miljö: ingen särregel för 91100, och CONTRL uteblir när flaggan inte stämmer — TROLIGT
- **Krav:** ID-07; 4.6 steg 1; tidigare F6.
- **Kod:** miljö från postlådan, `edielInboundProcessor.ts:263–266`; `schema.sql:18538` (`env->>'environment' IS DISTINCT FROM NEW.environment`); `evaluateEdielProductionSendLock`, `lib/ediel/core/productionGuards.ts:149–167`.
- **Faktiskt:** (a) Bindningen bryr sig inte om flaggan (p2 B11: testflaggad fil i produktionsmiljö binds till A). (b) Triggern jämför flaggan med radens miljö; vid skillnad skapas ingen teknisk kvittensadress, alltså inget CONTRL, men behandlingen i `processInboundEdielMessage` fortsätter till bindning och regelbeslut. (c) En fil från 91100 utan flagga på produktionsadressen behandlas som produktion. Kvittensen får miljö `production` och stoppas sedan av sändspärren `ediel_portal_party_in_production`. (d) Om testsystemet aldrig sänder flaggan (TEST-20) gäller (b) också i testmiljön: filer från 91100 till testpostlådan skulle sakna flagga, tolkas som produktion av triggern och bli utan CONTRL. Det sista beror på att TEST-20 stämmer och är inte prövat.
- **Förväntat:** 91100 ger testkontext oavsett flagga och adress, full kvittens inom 30 minuter, aldrig effekt i produktion; övrig trafik med fel flagga hålls.
- **Konsekvens:** aktörstest mot produktionsadressen kan inte kvitteras; trafik med avvikande flagga behandlas vidare utan CONTRL.
- **Rättning:** fastställ miljön i ett eget steg före bindning (adress, flagga, avsändare 91100) och håll filen vid motsägelse; låt kvittens på testtrafik gå i testkontext.

### A5. Obunden PRODAT får inget negativt APERAK — TROLIGT
- **Krav:** ID-05 (och ACK-30).
- **Kod:** `edielInboundProcessor.ts:289–318`; `inboundProcessing.ts:1056–1100` (`ackDecision: "no_negative_contrl_for_routing_unresolved"`).
- **Faktiskt:** filen lagras utan bolag, en uppgift skapas, CONTRL sänds om UNB-mottagaren är entydig. Inget APERAK skapas.
- **Förväntat:** negativt APERAK (applikationsfel) inom 30 minuter från den identitet filen var adresserad till.
- **Konsekvens:** nätföretaget får ingen applikationskvittens och måste själv upptäcka felet.
- **Rättning:** bygg negativt APERAK från originalets adressering när bolag eller roll inte kan fastställas för PRODAT.

### A6. Kvittenser och UTILTS krypteras i produktion — TROLIGT
- **Krav:** TR-03.
- **Kod:** `assertRouteTransportSecurity`, `lib/ediel/transport/index.part-1.ts:672–678` ("Ediel i produktion kräver required_encrypted/S/MIME för alla meddelandefamiljer"); `index.part-2.ts:489–490, 517–518`.
- **Faktiskt:** i produktion måste varje meddelande, även CONTRL, APERAK, UTILTS och UTILTS-ERR, gå som S/MIME. Saknas certifikat eller är vägen inte satt till kryptering kastas fel och meddelandet sänds inte.
- **Förväntat:** PRODAT krypteras; kvittenser krypteras inte.
- **Konsekvens:** kvittenser sänds i en form mottagaren inte väntar sig, eller fastnar när mottagaren saknar certifikat, så att 30-minutersfristen bryts.
- **Rättning:** begränsa krypteringskravet till PRODAT och sänd kvittenser i klartext över TLS.

### A7. En post som inte hinner behandlas i samma körning får ingen kvittens — TROLIGT
- **Krav:** GOV-04; ACK-01; ACK-04.
- **Kod:** `runInboundEdielMailEngine`, `lib/inbound-mail/edielMailboxPoller.part-3.ts:92–131`; `edielMailboxPoller.part-2.ts:442–444` (mailet märks läst direkt efter lagring).
- **Faktiskt:** kvittenssteget (`processInboundEdielMessage`) körs bara för meddelanden som hör till mail som hämtades i just den körningen (`allInboundEmailMessageIds`, rad 96). Jobb som behandlas senare — omförsök efter fel, eller jobb utöver gränsen 50 per körning när upp till 25 mail per postlåda hämtas — ger en meddelanderad som ingen schemalagd körning skickar vidare till kvittenssteget. Mailet är redan märkt läst och hämtas inte igen.
- **Förväntat:** varje mottagen överföring når kvittenssteget oavsett när jobbet lyckas.
- **Konsekvens:** utebliven CONTRL och APERAK efter tillfälliga fel eller vid hög last, utan larm annat än SLA-timern.
- **Verifierat:** läst kod; ingen annan schemalagd anropare av `processInboundEdielMessage` hittad (sökning i `app/api` och `lib`).
- **Rättning:** låt kvittenssteget utgå från obehandlade inkommande meddelanden i databasen i stället för från körningens hämtlista.

### A8. Miljö saknas i tabeller och nycklar för tillstånd, anläggningar och mätvärden — BEKRÄFTAT i schema
- **Krav:** ID-04; 4.6 "Lagring" och "Samma … i bolag A och B"; ID-07; tidigare F7.
- **Kod:** `supabase/schema.sql`: tabellerna i ID-04; indexen `ux_metering_permissions_company_permission_id` (152554), `ux_metering_points_company_metering_point_id` (152572), `ux_normalized_metering_values_dedupe` (152584), `ux_ediel_inbound_interchange` (152524), `ux_ediel_ack_related` (152482).
- **Faktiskt:** test och produktion delar rader och unika nycklar inom ett bolag.
- **Förväntat:** varje post bärs av (bolag, miljö, roll).
- **Konsekvens:** testtrafik som behandlas kan skriva tillstånd och mätvärden i samma tabeller som produktion; samma referens i test och produktion krockar (F7).
- **Rättning:** lägg miljö i tabellerna och i de unika nycklarna genom framåtmigrationer.

### A9. Tre syntaxfel ger positivt CONTRL — BEKRÄFTAT
- **Krav:** ENV-07, ENV-08, ENV-09.
- **Kod:** `validateEdifactSyntax`, `lib/ediel/core/syntaxValidator.ts:69`; `fieldIssues`, `lib/ediel/core/unsmGrammar.ts:101–106`.
- **Faktiskt:** styrtecken (BEL, TAB), avslutande blanktecken och inledande nollor i numeriska fält (`UNT+09`, `LIN+01`, `UNZ+01`) ger `ok:true` (p1).
- **Rättning:** lägg de tre kontrollerna i syntaxsteget (F4).

### A10. Upprepad UNB-referens ger inte negativt CONTRL — TROLIGT
- **Krav:** ENV-10.
- **Kod:** `findInboundDuplicateByCanonicalIdentity`, `lib/ediel/core/dedupe.ts:61–100`; `edielInboundProcessor.ts:405–430`.
- **Faktiskt:** dubbletten hålls; för PRODAT förbereds APERAK 40/103, för övriga skapas en uppgift. Sökningen kräver samma Application Reference; med annan Application Reference och samma referens slår i stället det unika indexet till och jobbet faller (`ediel_inbound_original_persistence_required`).
- **Förväntat:** den senare överföringen avvisas med negativt CONTRL.
- **Rättning:** avgör dubblett på (bolag, miljö, avsändare, referens) och svara med CONTRL kod 4.

### A11. Sent negativt svar skriver över ett godkänt ärende — TROLIGT
- **Krav:** 4.6 "Sena och felordnade svar"; ACK-05 (mottagen sida).
- **Kod:** `updateOutboundAck`, `lib/inbound-mail/canonicalInboundAckStatusUpdater.ts:199–246`.
- **Faktiskt:** skyddet mot att backa ett bekräftat ärende gäller bara positiva kvittenser (rad 214). En negativ kvittens sätter alltid utskicket till `syntax_rejected`/`application_rejected` och leverantörsbytet till `rejected`, även om ärendet redan är positivt kvitterat eller bekräftat med Z04.
- **Förväntat:** ett negativt svar på en redan positivt kvitterad överföring registreras som dubblettsvar utan att ändra status.
- **Rättning:** låt negativ kvittens ändra status bara när ingen tidigare kvittens på samma nivå finns; lägg övriga för handläggning.

### A12. Flera meddelanden i en överföring — BEKRÄFTAT sedan tidigare
- **Krav:** ENV-11, ENV-12. F2 och F3 kvarstår oförändrade (p1 visar bara varning i syntaxsteget).

### Mindre avvikelser
- **Avsändaren prövas inte vid bindning** (4.6 steg 5; p2 B8). BEKRÄFTAT.
- **Vardagskalendern faller tillbaka på måndag–fredag** när tabellen saknar rad (GOV-03). TROLIGT.
- **Kvittensfristen räknas från egen ankomst**, inte från avsändarens sändning (ACK-23). BEKRÄFTAT (p3).
- **Mottagen PRODAT med `UNOB:2`, UNB-referens över 14 tecken eller okänd kvalificerare godkänns** (ENV-02, ENV-03, ENV-06, ENV-16). BEKRÄFTAT (p1).
- **Saknat BGM/1004 ger positivt CONTRL** (ACK-T22). BEKRÄFTAT (p1); koden har valt det medvetet (kommentar i `syntaxValidator.ts:88–91`).

---

## 3. Tidigare fynd mot krav-ID

| Fynd | Krav-ID i detta område | Stämmer fortfarande? |
|---|---|---|
| F1 (äldre mätvärdesimport) | GOV-03 (normaltid) | Inte omprövat här; koden är oförändrad. Hör till MV/UTL. |
| F2 (flera meddelanden plattas ihop) | ENV-11, ENV-12 | Ja. p1: bara varning. |
| F3 (två bilagor i ett mail) | TR-01 (mottagning), GOV-04 | Ja, koden på `edielInboundProcessor.ts:217–228` är oförändrad. Inte kört om. |
| F4 (tre syntaxfel godkänns) | ENV-07, ENV-08, ENV-09 | Ja, omkört i p1. Tillägg: gäller även TAB och `LIN+01`, `UNZ+01`. |
| F5, F9, N4 (UTILTS period och version) | GOV-08 (versionsdelen) | Inte omprövat. |
| F6 (testflagga mot miljö) | ID-07, 4.6 steg 1 | Delvis fel i sak: jämförelsen finns också i databastriggern för teknisk kvittens (`schema.sql:18538`), men den leder bara till utebliven CONTRL, inte till att filen hålls. Se A4. |
| F7 (miljö saknas i dubblettindex) | ID-04, 4.6 unika index, ENV-10 | Ja, och gäller fler index (A8). |
| F8 (låst mot PRODAT rev 3) | GOV-02, GOV-10 | Ja. |
| F10 (rollkod jämförs inte) | ID-02, ENV-24, 4.6 steg 4 | Ja, och vidgat: Application Reference används inte alls vid bindning (A2), och rollnamnen för UTILTS stämmer inte överens (A1). |
| F11 (`.or()` med oskyddade referenser) | 4.6 Sökning | Ja (`inboundMatcher.ts:94, 124, 257`); bolagsfiltret ligger utanför uttrycket. |
| F12 (isoleringsskripten strängmatchar) | 4.6 | Inte omkört. p2 ger nu körda bindningsfall för tre bolag, men med databasattrapp. |
| N1 (äldre Z14-hantering) | — | Utanför området. |
| N2, N3, N5 | ENV-05 (N3: tecken utanför 8859-1) | N3: p3 visar att sändvägens MIME-bygge vägrar `ł` (`edifact_character_not_iso8859_1`); ingen konvertering finns. |
| N6 (27.A saknas) | GOV-08, GOV-16 | Ja. |
| T1–T6 i regelmatrisen | 4.6 | T1, T2 nu körda (p2): bindningen håller för PRODAT, med avvikelserna A1–A3. T3 styrkt av befintligt beteendetest. T4, T5 fortfarande bara statiskt. |

---

## 4. Summering

Antal rader per status (119 rader: 26 GOV, 12 ID, 25 TR, 25 ENV, 14 ACK, 17 om 4.6):

| Status | GOV | ID | TR | ENV | ACK | 4.6 | Summa |
|---|---|---|---|---|---|---|---|
| UPPFYLLT | 3 | 2 | 5 | 10 | 4 | 5 | 29 |
| DELVIS | 10 | 5 | 15 | 9 | 10 | 7 | 56 |
| AVVIKER | 0 | 2 | 1 | 5 | 0 | 4 | 12 |
| SAKNAS | 1 | 0 | 0 | 0 | 0 | 1 | 2 |
| GÄLLER INTE | 7 | 1 | 2 | 0 | 0 | 0 | 10 |
| EJ PRÖVAT | 5 | 2 | 2 | 1 | 0 | 0 | 10 |

Av de fem "UPPFYLLT" under 4.6 är två enbart statiskt belagda (RLS, dubblett per bolag).

**Inte prövat och varför:** allt beteende i databasfunktioner (teknisk kvittensadress, dubblettklassning, köplock, RLS) kräver Postgres 17; certifikatkedja, spärrlistor och faktisk kryptering kräver riktiga certifikat; klockavvikelse, DNS/SPF och rutinerna mot Edielportalen ligger utanför koden.
