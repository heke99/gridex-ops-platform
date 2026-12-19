# Samlad åtgärdsplan: fullmakter, Ediel-trafik, mejltolkning, signering och juridiska utskick

Läge 2026-12-19. Main: `44702388cd`. Planen sammanfattar granskningarna 2026-12-16 (två rundor), åtgärdsplan v1 (vågor) och v2 (seriell kedja) samt allt som har gjorts sedan dess. Den är skriven för att flera agenter (Claude och Codex) ska kunna dela upp resten av arbetet utan krockar.

Fynd-ID (F1, V1, E1, J1 och så vidare) syftar på granskningsrapporterna. Steg-nummer (0–19) syftar på den seriella kedjan i v2. PR-nummer gäller `heke99/gridex-ops-platform`.

---

## 1. Läget just nu

**PR #1546** (`claude/tender-sagan-ew7glv`) samlar steg 1a, 2, 4, 8, 9, 10, 12 och 13. **Den mergades 2026-12-19 på `0bd13e3b06`** (merge-commit `056040508d`).

- Klar för granskning (inte utkast). Senaste pushade version: `0bd13e3b06`.
- CI på `0bd13e3b06`: 56 gröna, 20 överhoppade, 1 neutral, 1 röd.
  - Den röda är `targeted-regressions`. Den fallerar också på main och orsakas av masterplan-taggar i tre testfiler som andra agenter äger (`customer-legal-flow-wiring.test.ts`, `portal-withdrawal-owner-only.test.ts`, `terms-change-action-messages.test.ts`, tagg av typen `F005 (huvudplan H32)`). Den rättas inte i #1546. Flera öppna Ediel-PR:er rör kontrollen, bland annat #1526.
- Två oberoende slutgranskare har **godkänt `0bd13e3b06`**, utan blockerande fynd.
- **Lokalt, inte pushat:** commit `28ec453876` rättar slutgranskarnas två anmärkningar (se 2.10). Om den pushas behövs en ny CI-runda och nytt godkännande från två granskare på den lilla ändringen. **Beslut från ägaren väntar.**
- Merge sker via den befintliga seriella leveransägaren, inte av mig.

**Beroende PR:er, alla fortfarande öppna och omergade:** #1491, #1481, #1468, #1469, #1499, #1537, #1536, #1526, #1529, #1483.

---

## 2. Gjort

Alla ändringar nedan finns i PR #1546. Varje nytt test anropar koden och har kontrollerats att falla utan rättningen.

### 2.1 Steg 0: baslinje (klar)
- `npm ci`, typkontroll, vitest och SQL-sviterna kördes på main före första ändringen.
- Produktionsprojektet saknade kunddata vid kontrollen. Efterhanteringen i avsnitt 6 är därför troligen liten, men det måste kontrolleras igen innan den körs.

### 2.2 Steg 1a: aktivering återaktiverar aldrig en avslutad fullmakt (F1, del 1)
- `lib/operations/db.part-1.ts`
  - `setCustomerAuthorizationDocumentAsActive` stoppas innan något skrivs när den kopplade fullmakten är avslutad (revoked, replaced, expired, rejected eller passerad giltighet).
  - `restorePowerOfAttorneyIfRevoked` återställer inte längre. Exporten finns kvar.
  - `revokeLinkedPowerOfAttorney` sätts bara när det andra dokumentets fullmakt är en annan.
- Test: `__tests__/poa-terminal-state-activation.test.ts`.

### 2.3 Steg 2: sparande och "Verifiera" återaktiverar inte
- `savePowerOfAttorney` i `db.part-1.ts`:
  - Läser först den lagrade raden med filter på bolag och kund.
  - En avslutad fullmakt kan bara sparas i sin egen avslutade status, till exempel en anteckning på en återkallad.
  - Signeringsbevisen (undertecknare, signerad tid, acceptans och scope) skrivs aldrig över.
  - Giltighetsperioden kan bara krympa, aldrig utökas.
- `app/admin/customers/[id]/document-actions.part-2.ts` ("Verifiera"): ersatta och utgångna fullmakter stoppas före verifierings-RPC:n.
- Tester: `poa-terminal-state-activation.test.ts` och `poa-verification-action.test.ts`.
- Avvikelse från planen: rättningen gjordes i serverlagret i stället för att formuläret bara skickar ändrade fält (`actions.part-1.ts` och `poaVerificationReview.ts` behövde inte ändras).

### 2.4 Steg 4: fullmaktsbegäran för webbansökan (V1, delvis)
- Ny `lib/website/poaCompletionRequest.ts`. `customerApplicationRepair.ts` använder den.
- Mejlet `contract.power_of_attorney_required` kräver en signeringslänk som inte finns ännu (ägarbeslut B1), så det kunde aldrig skickas. Det hålls nu inne, i stället för att ansökan hamnar i en evig felloop.
- Det publika läget är oförändrat (`needs_customer_information`, `next_step: request_power_of_attorney_completion`). Interna markörer (`operator_action: collect_power_of_attorney_manually`) syns bara i workflow-metadata och läcker inte till status-API:t eller webhooken.
- Regressionsskriptet `scripts/gridex-website-api-power-of-attorney-regression.cjs` läser nu även den nya modulen.
- Tester: `website-poa-completion-request.test.ts` och `website-application-lifecycle-reference.test.ts`.

### 2.5 Steg 8: publik intake kopplar aldrig till en befintlig kund
- `lib/external-contracts/intake.ts` skickar alltid `matching_policy: create_only` och `existing_customer_id: null`. En identitetsträff blir ett granskningsärende och inget skrivs till den befintliga kunden.
- Ogiltigt personnummer, organisationsnummer eller anläggnings-ID ger en anmärkning (issue).
- Tester:
  - `public-intake-never-links.test.ts` testar TS-delen.
  - `public-intake-create-only-sql.test.ts` kör den riktiga onboarding-SQL:en i PGlite. Det visar fyra saker:
    - en träff ger ett öppet granskningsärende;
    - den befintliga kunden lämnas orörd;
    - ett nytt försök lägger inte till något;
    - en träff i ett annat bolag räknas inte.

### 2.6 Steg 9: bekräftelse utan startdatum (V2)
- Ny `lib/email/contractStartDate.ts`. Saknas startdatum skrivs "meddelas när leveransen är bekräftad" i stället för att renderingen fallerar.
- `lib/customer-contracts/onlineSigning.ts`:
  - Ångerrättsinformationen köas även när bekräftelsen misslyckas, med stabila idempotensnycklar.
  - `last_error` anger alla mejl som misslyckades.
- `lib/website/customerApplicationCommunication.ts` använder samma hjälpfunktion.
- Test: `signed-contract-receipt-continuation.test.ts`.

### 2.7 Steg 10: matchningsfilter (E2)
- `lib/inbound-mail/inboundMatcher.ts` och `lib/ediel/matching/meteringPointMatcher.ts` citerar alla värden i `or()` via `postgrestEq` och `postgrestEqAny`. Det stänger filterinjektion.
- Delad testhjälp: `__tests__/fixtures/postgrest-or.ts`.

### 2.8 Steg 12: AI- och dokumentextraktion (del av A1/A3)
- `lib/customers/documentAiExtraction.ts`:
  - Kunden måste ha UUID-form och tillhöra bolaget. Den läses via `tenantSelect`, så ratchet ligger kvar på baslinjen 2336.
  - Fel kontrollsiffra ger en varning (`identity_check_digit_invalid` och `facility_id_invalid`) och låg konfidens.
- Test: `document-ai-extraction-tenant.test.ts`.

### 2.9 Steg 13: identitetsmodul (del av 4.1)
- Ny `lib/identity/swedish.ts` med `normalizeGsrn`, `isValidGsrn`, `isValidSwedishFacilityId` (18 siffror, prefix 735999, GS1 mod 10) och de befintliga validerarna för personnummer och organisationsnummer.
- Test: `identity-swedish.test.ts`.

### 2.10 Slutgranskningens anmärkningar (lokalt i `28ec453876`, inte pushat)
- **Kapplöpning vid sparande.** Om en återkallelse sparades mellan läsning och sparande blev fullmakten gällande igen, och triggern nollställde `revoked_at`. Felet fanns redan på main. Uppdateringen gäller nu bara raden som den lästes (samma `status` och `revoked_at`). Annars ger den ett tydligt fel och skriver inget.
- **Verifiera:** en återkallad fullmakt stoppas före RPC:n. Det gäller även en som väntar på verifiering men har en återkallelsetid. Den missvisande kommentaren är rättad.
- Verifiering: 50 testfiler och 1017 tester godkända. Lint, typkontroll, ratchet (2336) och storleksbudgeten är gröna.

### 2.11 Samordning som är gjord
- CLAIM-kvitton finns i #840 (kommentarerna 7836553289, 7837536716 och 7844731209).
- Kommentarer på #1546 förklarar att det röda felet kommer från main.
- Codex-filerna `manualReplyAssessment.ts` och `manual-mail-automatic-ingestion.test.ts` (#1483) har inte rörts.

---

## 3. Inte gjort i det som påbörjats (kända luckor)

| # | Lucka | Varför | Föreslagen hantering |
|---|---|---|---|
| L1 | **Steg 1b:** databastriggern nollställer fortfarande `revoked_at` när status lämnar `revoked`, och bevisfälten är inte oföränderliga i databasen. Det är grundorsaken till F1. | Kräver migrering, som väntar på Codex #1499 och #1537. | Framåtriktad migrering: en trigger som vägrar statusbyte ut ur `revoked`, `replaced`, `expired` och `rejected` samt låser bevisfälten. Stänger alla vägar på en gång. |
| L2 | **Integrationssynken** (`lib/customer-portal/tenantSync.ts`) kan skriva över en återkallad fullmakt till `signed` när samma referens skickas igen. | Filen är reserverad för #1529. | Separat uppgift (förslag skapat). Samma regel som `savePowerOfAttorney`. L1 stänger den också. |
| L3 | **Granskningsärenden** (`customer_match_review_cases`) från publik intake kan inte lösas i appen. `resolveCustomerMatchReviewCase` saknar anropare. | Eget gränssnitt, utanför #1546. | Separat uppgift (förslag skapat): kö och beslut för handläggare. |
| L4 | **Fullmaktsbegäran (V1):** ingen kö eller uppgift för handläggaren läser `collect_power_of_attorney_manually`. Efter manuell insamling måste jobbet köas om för hand, eftersom omköningen bara plockar upp `power_of_attorney_pending_verification`. | Väntar på beslut B1 (signeringslänk). | Antingen B1, eller en handläggaruppgift och omköning för `power_of_attorney_not_externally_sendable` och `power_of_attorney_missing`. |
| L5 | **Steg 10, E3:** korrelation bara på egna referenser och krav på unik träff. | Ediel-ägarens område. | Lämnas till Ediel-ägaren (Codex). |
| L6 | **Steg 12:** fält som bara kommer från OCR går inte till granskning (5.5). AI per bolag (B5). | Ej påbörjat. | Ingår i våg 5. |
| L7 | **Steg 13:** bara GSRN är nytt. `+`, sekel, samordningsnummer och organisationsnummer med 16-prefix är inte samlade. Gamla validerare är inte omskrivna till tunna wrappers. | Rör delade filer. | Ingår i våg 4 (4.1). |
| L8 | **Signering:** om bekräftelseanropet kastar fel i stället för att returnera `ok:false` skjuts ångerinformationen upp till nästa försök. | Mindre. | Fånga felet runt bekräftelsen så att ångerinformationen alltid köas först. |
| L9 | Små anmärkningar från slutgranskningen. | Ej blockerande. | Ta med när filerna ändå rörs. |

Anmärkningarna i L9:
- `meteringPointMatcher.ts` saknar eget test som faller utan citeringen.
- PGlite-testet anropar kärnan, inte wrappern `canonical_onboard_customer_graph`.
- Texten "meddelas när leveransen är bekräftad" blir otymplig i mallar som säger "startar leveransen {{start_date}}".
- En anteckning på en fullmakt med status `replaced` kräver statusbyte till en annan avslutad status, så etiketten `replaced` går förlorad. Fullmakten förblir avslutad.

---

## 4. Kvar att göra: hela planen

Ordningen: det som ger störst skada först, och det som är fritt från andras arbete först. "Ägare" anger var arbetet hör hemma i dag.

### 4.1 Fullmaktsspärrar och Ediel-utskick (våg 1, högst prioritet)

| Steg | Innehåll | Filer | Beroende | Ägare |
|---|---|---|---|---|
| 1b | Slutlägen för fullmakt i databasen (L1). | ny migrering | #1499, #1537 | Claude (denna kedja) |
| 3 | Gemensam fullmaktsgrind i SQL (`gridex_assert_message_power_of_attorney_v1`). Z03 skrivs om att använda den, med oförändrat beteende. | ny migrering | 1b | Claude |
| 5 | Z01 för anläggningsuppslag kräver fullmakt. Grind i TS-utskicket och vid sändning i `mutate_v1`. Utan matchning går det till granskning, aldrig `rows[0]`. | `facilityLookupEdifactDispatch.ts`, `gridOwnerRequests.ts`, ny migrering | 3, 4 (L4) | Claude |
| 6 | Spärrar vid sändning. H-grenen kör beredskapskontrollen. Köade meddelanden markeras `superseded` vid ånger, återkallelse eller livscykelbeslut. | bara ny migrering | 5, #1536 | Claude |
| 7 | J2, ånger i portalen: skapar ett ångerärende som utlöser steg 6, och ett kvitto per e-post. | `portalWithdrawal.ts` | 6, #1526, #1499, #1536 | Claude |
| J1 | Avisering om avtalsslut registreras som skickad fast den inte skickats. | `contractEndNotices.ts`, `records.ts` | – | **Codex #1529**. Kontrollera att #1529 även täcker mallvariablerna `company_name` och `support_email`. Det är inte verifierat. |
| 15 | Go-live-grinden. | `productionReadiness.part-1/2.ts` | #1481 | Codex #1481, eller Claude efter handoff |

### 4.2 Korrekt inkommande Ediel (våg 2)

| Steg | Innehåll | Beroende | Ägare |
|---|---|---|---|
| 14 / E1 | Affärseffekten (status på `outbound_requests`) först efter godkänd kuvertkontroll i S2. Vitlista för utgångslägen och terminala `*_rejected`. Ingen status vid omprocessning av dubbletter. UTILTS_ERR stannar i `manual_review`. | #1491 | Codex, eller Claude efter #1491 |
| 11 | Flera UNH i samma överföring: barnradsmodell, dubblettkontroll och APERAK per UNH. | ny migrering, `parsedInterchange.ts` | Claude eller Codex (fri fil, kräver migrering) |
| 2.3 | Äkthet: verifiera S/MIME-signatur, först observerande och sedan skärpt. Miljö mot 0035. Bytes före teckenkodning. Regelversionens datum i Stockholmstid. | B2 | Codex (transport) |
| 2.4 rest | Lintregel mot mallsträngar i `.or()`. Unik träff och fysiskt LOC+172. Dubblettkontroll som felar stängt (E6). Trunkerad EDIFACT ger negativ syntax (E5). | – | Ediel-ägaren |

### 4.3 Korrekt utgående Ediel (våg 3, steg 19)

| PR | Innehåll | Ägare |
|---|---|---|
| 3.1 | Sändfönster kontrolleras i SQL vid bind och vid `enter` för Z03 (L/LK/H), Z03C och Z08. | Codex via handoff |
| 3.2 | Z13-spärren på 21 dagar räknar köade meddelanden och serialiseras. | Codex |
| 3.3 | "Köa om" kör affärsgrindarna igen och kräver bekräftelse för `delivery_uncertain`. | Codex |
| 3.4 | Uttrycklig miljö utan `?? 'test'`. Ingen reserv till nätägarens kod. Datum i Stockholmstid. Escaping av ANJ, Z05 och Z09 (F8). | Codex |
| 3.5 | SMTP-avsändare per bolag i produktion (F10). | Codex, efter B4 |

### 4.4 Identiteter och datakvalitet (våg 4)

| PR | Innehåll | Beroende |
|---|---|---|
| 4.1 | `lib/identity/swedish.ts` blir enda källan (L7). | – |
| 4.2 | Matchning på `legal_identity_key` i TS och i onboarding-RPC:n. Ett begripligt besked vid unikhetskrock. Read-only-rapport över ogiltiga nycklar först. | 4.1 |
| 4.3 / 16 | Partner-API använder validering och kanonisk onboarding. Scope tas från transaktionstyp. | #1468, #1469 (Claude API-planen) |
| 4.4 | GSRN valideras vid all inmatning och före PRODAT. Omfattar även steg 17 (manuella svar), som rör delade testdata och kräver samordning med Codex. | 4.1 |
| 4.5 | Unikt index på `(company_id, external_customer_id)` efter dubblettsökning. Exakt matchning i CSV och leverantör. Escapad `ilike`. | ny migrering |

### 4.5 Tolkning av mejlsvar (våg 5, steg 17)

| PR | Innehåll |
|---|---|
| 5.1 | Ett ogiltigt eller avvikande nätområde går till granskning (TS och multi-site-SQL). |
| 5.2 | Årsförbrukning med tvetydig avgränsare går till granskning. Etiketterna förankras. |
| 5.3 | Automatisk tillämpning kräver svarsbindning (signerad In-Reply-To eller brevlåda). Maxålder för DKIM utan `x=`. |
| 5.4 | Ordgränser i regex för kompletteringsbegäran. Auto-svar med ärendereferens går till granskning. |
| 5.5 | Fält som bara kommer från OCR och personnummer utan kontrollsiffra går till granskning. OCR först efter fastställd tenant. AI per bolag (B5). |
| 5.6 | Storleksgräns vid IMAP och PDF-tolkning i en separat process med minnesgräns. |

Filerna `manualFacility*.ts` och `manualInboundRouting.ts` har äldre reservationer. Fråga i #840 först. `manualReplyAssessment.ts` ägs av Codex (#1483).

### 4.6 Fullmaktens livscykel, signeringsbevis och juridik (våg 6)

**6A, livscykel:**
- Standardslutdatum 12 månader i alla kanaler (B3).
- RPC för återkallelse, för handläggare och för kunden i portalen. Ånger och avtalsslut återkallar automatiskt och utlöser steg 6.
- Manuell uppladdning blir `pending_verification`. Sammanslagning av kunder kräver lika identitet.
- Partner-scope och `signed_scope_snapshot` (N2). Tom snapshot godkänns inte för Z03 (F5).
- PDF renderas bara från frysta data (J4, N8). Ingen IP-adress i utskick till elhandlare.
- Avsändarbrevlåda och signatur per bolag (N9).

**6B, signeringsbevis (steg 18 och BankID):**
- Kort sikt:
  - `SIGNATURE_EVIDENCE_SECRET` blir obligatorisk;
  - rå IP sparas även för avtalet;
  - personnummer läggs till i avtalets identitetssnapshot;
  - maskerat personnummer visas på signeringssidan, med "Stämmer inte".
- Lång sikt: BankID via broker med server-callback och jämförelse mot kunden (B6).

**6C, juridiska dokument:**
- Samma ångerfrist med helgförskjutning överallt (J3).
- Identitetsfält bara från låst snapshot (J4).
- Villkorsändring från plattformen (J5).
- Juridisk post kräver verifierad avsändare per bolag (J6).
- Skrivare för `estate_case` och `social_services_notice`.
- `final_invoice_watch` ska inte stängas vid `cancelled`.

---

## 5. Ägarbeslut som behövs

| Beslut | Fråga | Påverkar |
|---|---|---|
| **Nu** | Pusha `28ec453876` (ny CI-runda och nytt godkännande av två granskare), eller merga godkända `0bd13e3b06` och ta rättningen i nästa steg. | #1546 |
| B1 | Separat fullmaktssignering med länk för kunder vars avtal redan är signerat, eller manuell insamling tills vidare. | L4, steg 4 och 5 |
| B2 | Krav på S/MIME-signatur från motparter, tidplan och undantag. | 2.3, steg 19 |
| B3 | Befintliga fullmakter utan slutdatum: 12 månader från acceptans eller en övergångsperiod. | 6A |
| B4 | SMTP-avsändare per bolag i produktion. | 3.5 |
| B5 | AI och OCR per bolag, personuppgiftsbiträdesavtal och region. | 5.5 |
| B6 | BankID: leverantör, kostnad och om det ska vara obligatoriskt. | 6B |
| B7 | Hantering av redan skadade fall. | avsnitt 6 |

---

## 6. Efterhantering av data (efter respektive steg, med ägargodkännande)

Ingen av punkterna är körd. Först torrkörning med rapport, sedan staging, sist produktion. Kontrollera först om produktion fortfarande saknar kunddata.

| Efter | Åtgärd |
|---|---|
| 1b | Lista fullmakter som återaktiverats efter återkallelse. Återställ till `revoked` med audit och kontrollera vilka meddelanden som skickats under tiden. |
| 3, 5, 6 | Lista Z01 och Z03 som skickats utan giltig fullmakt eller efter ånger. Ta fram underlag för juridisk bedömning och eventuell annullering (Z03C). |
| 8 | Granska kundkort som fått kontakter eller adresser via publik intake med `link_selected`. |
| 9 och J1 | Kör om bekräftelser som fastnat i `failed` på grund av `start_date`. Kör om aviseringar om avtalsslut som registrerats men inte skickats. |
| 4 | Släpp fastnade webbansökningar. |
| 15 | Kör om go-live-kontrollen för bolag som redan är live. |

---

## 7. Förslag på uppdelning mellan agenterna

En skrivare per fil och en producent per källa. Varje spår är en kedja av små PR:er, inte parallella grenar inom spåret.

| Spår | Innehåll | Startar när |
|---|---|---|
| **A. Fullmaktsspärrar (Claude, denna kedja)** | 1b → 3 → 5 → 6 → 7, plus L4 och L8 | #1499 och #1537 är mergade (#1536 krävs för steg 6) |
| **B. Granskning och intake (Claude)** | L3, kö och beslut för granskningsärenden, därefter 4.2 och 4.5 | direkt (filerna är lediga, kontrollera reservationer) |
| **C. Identitet och GSRN (Claude)** | 4.1 → 4.4, inklusive steg 17 efter samordning med Codex | direkt för 4.1. 4.4 och 17 efter besked i #840 |
| **D. Partner-API (Claude API-planen)** | 4.3 och 16 | #1468 och #1469 är mergade |
| **E. Mejltolkning (Claude, med samordning)** | våg 5 | besked i #840 om reservationerna för `manualFacility*` |
| **F. Signering och juridik (Claude)** | 6B kort sikt (steg 18), 6C | B6 för BankID. Övrigt direkt efter reservationskontroll av `onlineSigning.ts` |
| **G. Ediel inkommande och utgående (Codex)** | E1 (14), 11, 2.3, 2.4 rest, E3, våg 3 (19), go-live (15), J1 (#1529), L2 | Codex egen ordning. Codex har prioritet i CI-kön |

Regler för alla spår:
1. Läs färsk main, #840 och #766 och öppna PR:er före varje steg. Reservera exakta filer med `.agents/tools/masterplan-claim.py` och posta CLAIM i #840.
2. Skriv inte i filer som är aktivt ägda av någon annan. Begär en avgränsad handoff.
3. Bara framåtriktade migreringar, med tidsstämpel efter senaste main och efter #1499 och #1537. Genererade typer och manifest uppdateras bara via den befintliga GEN-tjänsten.
4. Test först. Varje effekt ska ha ett beteendetest som anropar koden.
5. Ratchet för service-role (2336) och `ediel:masterplan-v2:test-coverage -- --check` får inte försämras.
6. För att spara CI: arbeta lokalt, kör de berörda CI-stegen lokalt och pusha en gång per PR. Utkast-PR:er triggar ändå cirka 40 körningar per push.
7. Två oberoende slutgranskare per PR. Den som skrev ändringen granskar inte sin egen version. Merge sker via leveransägaren.
8. Efter merge: kvitto i #840, en rad i `.agent-memory/handover.md` och släppta reservationer.
