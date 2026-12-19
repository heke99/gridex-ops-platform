# Granskning: Ediel-parsning, fullmakter, AI-inläsning, juridiska dokument och signering

Datum: 2026-12-16. Granskat på commit `37952513` (branch `claude/tender-sagan-ew7glv`, identisk med main vid start).
Endast läsgranskning: ingen kod ändrad, inget committat. Tester har inte körts eftersom `node_modules` saknas i miljön.

Säkerhet anges per fynd:
- **Verifierad** – jag har själv läst koden och bekräftat fyndet.
- **Bekräftad (agent)** – en granskningsagent har bekräftat fyndet i koden, men jag har inte läst om det själv.
- **Trolig** – kodvägen finns, men felet kräver ett visst sammanträffande för att uppstå.

---

## 1. Signering av avtal och fullmakt – IP, hash, namn, personnummer, telefon

### Vad systemet faktiskt sparar vid online-signering

Underlaget kommer från `gridex_finalize_customer_contract_signature_v2` i `supabase/migrations/20261028091248_allow_contract_signature_before_supply_start.sql`, som är den senaste definitionen, samt från `lib/customer-contracts/onlineSigning.ts` och `app/sign/contract/[token]/actions.ts`.

| Uppgift | Avtal | Fullmakt (online) | Kommentar |
|---|---|---|---|
| IP-adress (rå) | **Nej**, bara HMAC (`signed_ip_hash`) | Ja (`accepted_ip`, `evidence_payload.ip_address`) | Vid signering av bara avtalet, utan fullmakt, går IP-adressen inte att få fram i efterhand. |
| Hash | Ja: `signature_snapshot_sha256`, `acceptance_sha256`, `document_sha256` (PDF), pris- och juridikhashar | Ja: `document_hash`, `evidence_sha256`, arkiv-sha256 | Bra och genomgående. |
| Namn | Ja, men från kundregistret | Ja, men från kundregistret | Signeraren anger eller verifierar inget namn. |
| Personnummer | **Nej**, finns inte i `customer_identity_snapshot` | Ja, men kopieras från `customers.personal_number` | Personnumret visas aldrig på signeringssidan, så kunden kan inte se ett felaktigt nummer. |
| Telefon | **Nej** | **Nej** | Telefonnummer fångas inte någonstans i signeringen. Bara User-Agent (enhet och webbläsare) sparas. |
| Användaragent | Ja | Ja | |
| E-legitimation (BankID) | **Nej** | **Nej** | Metoden heter `secure_link_click`. |

### S1 – HÖG – Ingen identitetsverifiering vid signering (Verifierad)

Signeraren identifieras inte, varken i online-flödet eller i avtalslänken.
- Online-flödet är "säker engångslänk + knapp": `signing_method='secure_link_click'`, rad 311/339/359 i migreringen. Den som har länken i mejlet kan signera i kundens namn.
- Avtalslänken accepterar bara `method:'email_approval'` och `identityAssurance:'self_declared'` (`lib/customer-contracts/avtalslank/evidence.ts:42-47`).
- PDF:en för fullmakten har fälten `bankidVerified`/`bankidReference` (`lib/email/fullmaktPdf.ts:124-126`). De läses från `evidence_payload.verified_signature` (`lib/email/poaMailEvidence.ts:14-17`), men **ingen kod i repot skriver `verified_signature`**. BankID-verifiering kan alltså aldrig bli sann, och PDF:en skriver ärligt "inte verifierad".
- Namn och personnummer i fullmakten sätts från kundraden (migreringen rad 213-214). Om personnumret i kundregistret är fel, till exempel från en felinmatad ansökan, hamnar det felaktiga numret som "undertecknare" i fullmakten. Fullmakten skickas sedan som underlag i Z03/Z01.
- Affärsmässig och juridisk konsekvens: underskriften är en enkel elektronisk underskrift med svagt bevisvärde om kunden bestrider avtalet eller fullmakten. Kravet "personnummer och telefon som man signerade via" uppfylls inte.
- Åtgärd: inför BankID eller annan e-legitimation, till exempel via en broker, och skriv resultatet till `verified_signature` från en serverkallelse. Spara då verifierat namn, personnummer och, om leverantören ger det, enhets- eller telefonuppgift. Visa personnumret, maskerat, på signeringssidan.

### S2 – MEDEL – IP-bevis för avtalet utan fullmakt (Verifierad)

- Vid signering av bara avtalet lagras endast `HMAC(IP)`. Hemligheten faller tillbaka på service role-nyckeln om `SIGNATURE_EVIDENCE_SECRET` saknas (`onlineSigning.ts:148-155`), och variabeln finns inte dokumenterad i någon env-checklista. Om nyckeln roteras kan gamla hashar inte längre verifieras.
- I fullmakten är `accepted_ip_hash` en vanlig SHA-256 av IP-adressen, vilket är trivialt reversibelt. Hashen tillför inget eftersom den råa IP-adressen sparas bredvid.
- IP-adressen tas från första värdet i `x-forwarded-for` (`actions.ts:7-19`). På Vercel skrivs headern över av plattformen, så det fungerar så länge ingen annan proxy ligger framför. Jag har inte kunnat verifiera driftsättningen.
- Åtgärd: sätt `SIGNATURE_EVIDENCE_SECRET` och lägg till den i env-kontrollen. Överväg att spara rå IP-adress även för avtalet, med samma gallringsregler som för fullmakten.

### S3 – Bra som det är (Verifierad)

- Signeringen sker i en transaktion med radlås, där länkens utgång, återkallelse och engångsanvändning kontrolleras.
- Pris-, juridik- och publikationskedjan måste vara låst och publicerad.
- Fullmaktstexten hashas med exakt producentformat.
- Ångerfristen sätts bara för privatkunder.
- Bekräftelse och fullmakts-PDF skickas först efter `signed_at`, och PDF:en arkiveras och hash-binds.
- Avsändare och mall fryses vid utskick, och bolaget tas från avtalets `company_id`.

---

## 2. Fullmakter vid utskick (Ediel Z03/Z01)

### F1 – HÖG – En återkallad fullmakt kan återaktiveras och användas för Z03 (Verifierad)

- `restorePowerOfAttorneyIfRevoked` (`lib/operations/db.part-1.ts:342-381`) sätter `status='signed'` om `signed_at` finns.
- Funktionen anropas när ett dokument sätts som "aktivt standarddokument" (`db.part-1.ts:1024-1028`, från `app/admin/customers/[id]/document-actions.part-2.ts`).
- Triggern `gridex_power_of_attorney_revocation_stamp_v1` nollar `revoked_at` när status lämnar `revoked` (`20261211000100_data_attribution_poa_company_point.sql:199-203`).
- Ingen trigger stoppar övergången. Skyddet för online-fullmakter tillåter uttryckligen ändring av `status` och `revoked_at`.
- Z03-grinden läser bara `status='signed' AND revoked_at IS NULL`.
- Scenario: kunden återkallar fullmakten. En handläggare sätter sedan det gamla dokumentet som aktivt. Fullmakten blir `signed`, och nästa leverantörsbyte skickas utan giltig fullmakt.
- Åtgärd: gör `revoked` till ett slutläge i databasen, så att återkallelse kräver en ny signerad fullmakt, och ta bort återställningen.

### F2 – MEDEL/HÖG – Fullmakten kontrolleras inte igen vid själva sändningen (Bekräftad (agent))

- Grinden körs när meddelandet köas (`gridex_enqueue_normal_supplier_switch_v1`), men varken `sendOutboxItem.ts` eller transportens `mutate_v1` kontrollerar fullmakten igen.
- Fullmaktsraden låses inte.
- Ett köat, throttlat eller återförsökt Z03 kan skickas efter att fullmakten återkallats.
- Åtgärd: anropa fullmaktsgrinden med `FOR SHARE` vid 'enter' för meddelandekoder som kräver fullmakt.

### F3 – MEDEL – Z01 kontrolleras bara i TypeScript och med lösare regler än Z03 (Bekräftad (agent))

- Kontrollen finns i `lib/onboarding/infoRequestAuthorization.ts:46-108`. Den godtar status `accepted`/`active`, kontrollerar inte `accepted_at <= nu` och saknar regeln att den senaste fullmakten styr.
- Om `signed_scope_snapshot` är tom faller den tillbaka på det redigerbara `scope_summary`. Det finns ingen grind i databasen.
- Åtgärd: lägg en SQL-grind för Z01 med samma predikat som Z03.

### F4 – MEDEL – Kundkortet kan använda en annan anläggnings fullmakt (Bekräftad (agent))

- `lib/operations/powerOfAttorneyWorkflow.ts:94` faller tillbaka på `rows[0]`, alltså en annan anläggnings fullmakt.
- Blockeraren "Saknar signerad fullmakt" stängs då felaktigt. Själva utskicket stoppas ändå senare av `infoRequestAuthorization.ts`.
- Åtgärd: kräv exakt matchning på anläggningen.

### Lägre

- **F5:** en tom `signed_scope_snapshot` räcker för Z03 om `scope='supplier_switch'`.
- **F6:** RFF+ANJ, alltså fullmaktsreferensen som skickas till nätägaren, kan peka på en annan fullmakt än den grinden godkände.
- **F7:** RFF+ANJ, Z05 och Z09 escapar inte `:` och `?` (`profileRenderer.ts:321-330`). Syntaxen förstörs inte, men datat kan ändras.
- **F8:** läkningen utan dokument kan märka om fel rad i `authorization_scopes`, så att återkallelsen missar den.
- **F9:** samma Ediel-id kan sättas på två bolag via admin-RPC:n.
- **F10:** SMTP From faller tillbaka på plattformens gemensamma adress (accepterad risk enligt beslut 2026-12-08).
- **F11:** PRODAT skickas i klartext över TLS om mottagarcertifikat saknas (accepterad risk).

### Bra som det är

- Z03-grinden är noggrann. Den kräver samma bolag, kund, kontrakt och exakt anläggning eller mätpunkt, giltighet i Stockholmsdagar och att den senaste fullmakten styr. Den är SECURITY DEFINER och bara tillgänglig för service_role.
- Avsändaridentiteten (UNB och NAD+FR) binds till bolagets juridiska Ediel-id, utan tyst reserv till testmiljön.
- Escaping, UNT-räkning och unika kontrollreferenser är korrekta.

---

## 3. Ediel-parsning (inkommande)

### E1 – HÖG – Brevsteget sätter affärsstatus före syntax- och dubblettkontroll (Verifierad)

- `edielInboundProcessor.ts:533-535` kör tjänstekontrollerna, inklusive kontroll av återanvänd UNB-referens. Resultatet sparas bara på tolkningsraden (rad 611).
- På rad 723 körs `applySafeInboundStatusUpdate` oberoende av om kontrollerna avvisar meddelandet.
- `inboundStatusUpdater.ts:925-931` sätter `outbound_requests.status='confirmed'` (Z04) eller `business_response_received`. UTILTS_ERR ger `functional_rejected` på rad 894-908.
- Den kanoniska kedjan säger att ett duplicerat interchange inte ska ge någon affärseffekt.
- Scenario: en Z04 med fel UNT-antal eller dubblerad UNB/0020 ger negativ CONTRL, men vår begäran står ändå som "confirmed".
- Åtgärd: kräv godkänt kuvert och inga aktiva avvisningar innan statusen ändras, eller flytta statusändringen till den kanoniska S2 som redan görs för E66.

### E2 – MEDEL – PostgREST-`.or()` byggs av rå avsändardata (Verifierad)

- Gäller `inboundMatcher.ts:110-116` med flera ställen, samt `matching/meteringPointMatcher.ts:43-53`, där escapingen saknar citattecken och därför inte gör någon nytta.
- Bolagsfiltret hålls, så det läcker inte mellan bolag.
- En referens med `,` eller `(` ger tolkningsfel och omförsök tills jobbet står som failed, utan kvittens.
- Ett skapat värde kan bredda matchningen inom bolaget.
- Åtgärd: använd `postgrestEq`/`postgrestEqAny` från `matching/postgrestFilter.ts`.

### E3 – MEDEL – Korrelation på avsändarens egna referenser (Trolig)

- `inboundMatcher.ts:72-77` jämför motpartens UNB-, UNH- och BGM-referenser mot våra kolumner.
- Frågan har `.limit(5)` utan count, så fler träffar kan felaktigt räknas som `matched`.

### Lägre

- **E4:** fel från `update()` ignoreras i statusuppdateringen, och ERR-ACK markerar de fem senaste utgående meddelandena i stället för det korrelerade.
- **E5:** trunkerad EDIFACT med ett avslutande `?` utan UNZ kraschar och försöks om tills den står som failed, utan att någon negativ CONTRL skickas.
- **E6:** dubblettkontrollen returnerar "ingen dubblett" vid databasfel, så den felar öppet.
- **E7:** `customer_id` och `metering_point_id` på inkommande meddelanden korskontrolleras inte mot varandra.
- **E8:** lika poäng i affärsmatchningen ger "första kandidaten". Det påverkar bara diagnostik i dag.
- **E9:** om DTM+735 saknas tolkas tiden lokalt utan zon och kan hamna 1–2 timmar fel (spekulativt).
- **E10:** uppdelning per UNH hårdkodar `UNH+`, så andra separatorer felar stängt.
- **E11:** den äldre parsern är slarvig, men den som gäller är strikt.

### Bra som det är

- Tokeniseringen hanterar release-tecken och tomma element korrekt.
- Kuvertkontrollen är strikt, inklusive UNA.
- Bolaget avgörs bara via verifierad juridisk identitet (NAD+DO/MR mot transport-id). UNB-mottagaren väljer aldrig bolag.
- Alla matchningsfrågor har `company_id`-filter.
- GSRN-kontrollsiffran och Luhn är korrekt implementerade i Ediel-kärnan.

---

## 4. AI-läsning av inkommande post och dokument → rätt kund

### A1 – MEDEL/HÖG – OCR körs innan tenant är känd, och OCR-text kan välja kund (Verifierad delvis, Trolig)

- I `manualInboundIngestion.ts:513-537` transkriberas bilagor av AI (OpenAI) med tom kontext, före korrelationen.
- I `manualInboundRouting.ts:271-278` blir OCR-texten identifierarkällor. Personnummer söks i alla tenants (rad 348-352).
- `personalNumberShape` kontrollerar bara datum, ingen kontrollsiffra (rad 101-111).
- Kommentaren "Neither OCR/AI identifiers … are accepted as tenant/customer authority" (rad 258-259) stämmer inte helt med koden.
- Skydd som finns: DKIM-verifierad och registrerad avsändare, krav på ett trovärdigt öppet ärende för anläggningen, och stopp om brevlådans tenant inte stämmer.
- Scenario: OCR läser fel på en siffra i personnumret i en inskannad fullmakt. Det felaktiga numret råkar höra till en annan kund som har ett öppet ärende hos samma nätägare. Mejlet matchas då och AI-värden skrivs automatiskt på fel kund, utan att en människa tittat.
- Åtgärd: lägg till Luhn-kontroll. Tvinga `needs_review` när kunden valts enbart från `pdf_ocr`/`image_ocr`. Kräv en oberoende andra identifierare.

### A2 – MEDEL – Personuppgifter till AI-leverantören (Bekräftad (agent))

- Hela PDF:en eller bilden, med personnummer och signaturer, skickas till OpenAI före tenantupplösning (`manualMailDocumentReading.ts:312-317`).
- Det finns en enda global `OPENAI_API_KEY` och flagga, utan val per tenant (`manualMailAiReader.ts:54-56`).
- Maskeringen missar personnummer med mellanslag.
- Juridiskt: kontrollera personuppgiftsbiträdesavtal och region hos leverantören.

### A3 – MEDEL – Anläggnings-ID (GSRN) från manuella svar skrivs utan kontrollsiffra (Bekräftad (agent))

- Gäller `customer-operations/manualFacilityResponseParser.ts:55-58`, `manualMailInterpretation.ts:151-153` och `manualInboundRouting.ts:157`.
- Ediel-kärnan har en korrekt GSRN-validering som inte återanvänds här.

### A4 – LÅG – Dokumentextraktionen i "AI-parser" är regex och tillämpas aldrig (Verifierad)

- `lib/customers/documentAiExtraction.ts` är regex (`gridex_regex_staging`), inte AI. Den validerar varken Luhn eller GSRN.
- Inget i koden använder statusen `approved_for_apply`. Inläsningen till kund finns alltså inte i det här flödet.
- `customer_id` tas från formuläret utan kontroll mot bolaget, och det finns ingen sammansatt främmande nyckel.

### Bra som det är

- AI-textläsningen av brödtexten körs först efter att tenant, kund och ärende matchats.
- Svarsschemat saknar fält för identitet och åtgärder, och anropet görs med `tools: []` och `store:false`.
- Varje värde måste vara ett exakt citat ur ett serverägt stycke, vilket ger ett bra skydd mot prompt-injektion.
- Flera kandidater blir `ambiguous`, och det finns ingen matchning på namn.

---

## 5. Juridiska dokument och bolagsrätt utskick

### J1 – HÖG – Avisering om avtalsslut skickas aldrig men registreras som skickad (Verifierad)

- `lib/customer-legal/contractEndNotices.ts:29-35` skickar bara `customer_name` och `contract_end_date`.
- Mallen `contract.end_information` kräver även `company_name` och `support_email` (`eventVariableContracts.ts:199-202`, `emailTemplates.ts:109-114`).
- Renderingen kastar då ett fel, och `sendCompanyEmail` returnerar `ok:false`.
- Returvärdet kontrolleras aldrig. Raden räknas som skickad och `contract_end_notice` registreras, vilket utesluter avtalet för alltid.
- Konsekvens: kravet i SFS 2026:1281 12 kap. 11 § uppfylls inte, men loggen säger att det gör det.
- Åtgärd: skicka med bolagets namn och supportadress, kräv `ok===true` och registrera händelsen först efter lyckad köning.

### J2 – HÖG – Ånger i kundportalen leder inte till någon åtgärd (Verifierad)

- `lib/customer-legal/portalWithdrawal.ts:27-37` skriver bara en rad `withdrawal_request`, och ingen kod läser den.
- Inget ärende skapas, och ett pågående leverantörsbyte stoppas inte.
- Inget kvitto skickas på varaktigt medium.
- Ett andra försök samma dag visar fel för kunden på grund av ett unikt index.
- Åtgärd: skapa ett ångerärende i det befintliga flödet i samma transaktion och skicka kvittot per e-post.

### J3 – MEDEL – Ångerfristen visas olika i PDF, portal och e-post (Bekräftad (agent))

- Databasen sätter fristen till signering + 14 dagar.
- E-posten flyttar fram till nästa vardag enligt lag 1930:173.
- PDF:en (`agreementPdf.ts:217`) och portalkvittot gör det inte.
- Scenario: dag 14 är en lördag. En ånger på måndagen bedöms då som för sen.

### J4 – MEDEL – `companyEmailContext` blandar låst ögonblicksbild och aktuella bolagsdata (Bekräftad (agent))

- `lib/website/customerApplicationCommunication.ts:213-249`: om ett fält saknas i den låsta ögonblicksbilden tas juridiskt namn, organisationsnummer, adress eller telefon från aktuella data.
- Funktionen returnerar ändå den lagrade hashen, så PDF:en kan innehålla data som inte matchar den hash den anges ha.
- Samma problem finns i fullmakts-PDF:en (`lib/customers/poaDocuments.ts:264-286`): ombudets namn, organisationsnummer och anläggningsadress läses aktuellt. Om bolaget byter juridiskt namn visar en omrenderad fullmakt ett ombud som kunden aldrig godkände.

### J5 – MEDEL – Villkorsändring är en självdeklaration (Bekräftad (agent))

- `notice_sent_on` kan bakdateras.
- Inget meddelande genereras eller skickas.
- Skälet sparas inte.

### Lägre

- **J6:** juridisk post kan gå via plattformens reservavsändare. Ångerbekräftelsen begär inte `legalOrCritical`. En domän som är verifierad för ett bolag i det delade Resend-kontot kan bli "verifierad" för ett annat (kräver plattformsadmin).
- **J7:** webbflödet köar ångerinformation även för företagskunder, vilket ger en misslyckad juridisk logg.
- **J8:** `legalFooter` och logotyp skrivs inte ut i avtals-PDF:en. Land blir tomt på snapshot-dokument.
- **J9:** paketet till nätägaren filtrerar inte juridiska godkännanden på avtal.
- **J10:** slug-uppslaget kan träffa flera bolag (ger 404, inte fel innehåll).

### Bra som det är: "skickas det korrekt baserat på bolaget?"

Ja, i grunden.
- Avsändare, mall, juridisk profil, arkivsökvägar och cache är bundna till bolagets `company_id`.
- Jag hittade ingen läcka mellan tenants.
- Avsändaren fryses vid köning, och Reply-To är alltid bolagets egen adress.

Undantagen är J4 (fältvis blandning med aktuella data), J6 (reservavsändare) och F10 (Ediel SMTP From).

---

## Prioriterad åtgärdslista (förslag på små PR)

1. **F1:** gör `revoked` till ett slutläge för fullmakter och ta bort `restorePowerOfAttorneyIfRevoked`.
2. **J1:** skicka med variablerna och kontrollera `ok` i avtalsslutsaviseringen. Sök upp och skicka om missade aviseringar.
3. **J2:** koppla portalånger till ett ångerärende och skicka kvitto per e-post.
4. **E1:** spärra affärsstatus vid avvisande kuvert- eller dubblettkontroll.
5. **F2 och F3:** kontrollera fullmakten igen vid sändning och lägg en SQL-grind för Z01.
6. **S1:** beslut och implementation av e-legitimation (BankID) för avtal och fullmakt, med verifierat personnummer.
7. **A1 och A3:** Luhn- och GSRN-kontroll i manuell inläsning, och granskning när kunden valts enbart via OCR.
8. **J3 och J4:** enhetlig ångerfrist, och identitet enbart från låst ögonblicksbild i PDF:er och fullmakter.
9. **E2 och E3:** säkra `.or()`-filter och strikt korrelation.
10. Resterande låga punkter.

## Verifieringsmatris

| Kontroll | Resultat |
|---|---|
| Kodläsning, fyra parallella granskningsagenter samt egen läsning | Genomförd |
| Egen verifiering av alla fynd klassade HÖG (S1, F1, J1, J2, E1) samt E2 och A1 | Genomförd, bekräftade |
| vitest-tester | **Ej körda**, `node_modules` saknas |
| Databas, RLS och data i drift | **Ej kontrollerat**, ingen anslutning användes |
| Driftsättning (proxy framför Vercel, `SIGNATURE_EVIDENCE_SECRET`, personuppgiftsbiträdesavtal hos AI-leverantör) | **Ej kontrollerat** |
