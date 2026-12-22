# Radering och anonymisering (GDPR art. 17) i OPS

Ägarbeslut 2026-12-02: ett behörighetsstyrt ärendeflöde i OPS som (1) registrerar
en raderingsbegäran för en kund i rätt bolag, (2) visar vilka uppgifter som
berörs per datakategori och (3) verkställer ett dokumenterat beslut. Flödet
skickar inga externa meddelanden och startar inga bakgrundsjobb.

## Roller och personuppgiftsansvar

Varje ärende anger Gridex roll för kunden:

| Roll | Betydelse | Krav före beslut |
| --- | --- | --- |
| `controller` (personuppgiftsansvarig) | Gridex beslutar själv om behandlingen. | Handläggarens motivering och rättslig grund. |
| `processor` (personuppgiftsbiträde) | Elbolaget (tenant) är personuppgiftsansvarigt. Gridex får bara behandla enligt elbolagets instruktion. | En registrerad **instruktion** från elbolaget (referens, mottagen datum, instruerad åtgärd `erase` eller `reject`). Beslutet måste följa instruktionen: `erase` → `execute`, `reject` → `reject`. |

Instruktionen sparas på ärendet och i revisionsloggen. En ny instruktion före
beslut ersätter den tidigare; revisionsloggen behåller historiken.

## Behörighet

Ny behörighet `customers.erasure.execute` ("Radera/anonymisera kunduppgifter
(GDPR)"). Den ges endast till handläggarroller (`operations_manager`,
`operations_agent`) och administratörer (`super_admin`, `company_admin`,
`admin`), samma rolltak som `customers.move_out.register`.
`gridex_staff_role_profile_v1` omdefinieras identiskt med
`lib/admin/accessModel.ts`. Alla sidor och server actions kräver behörigheten,
och varje SQL-kommando kontrollerar den igen med
`gridex_actor_has_company_permission(aktör, bolag, 'customers.erasure.execute')`.

## Tenant-isolering

- Alla kommandon tar `p_company_id` och slår upp kund och ärende med
  `company_id = p_company_id`. Fel bolag ger `customer_not_found_for_tenant`
  respektive `customer_erasure_case_not_found` (ingen läcka om att raden finns).
- Nya tabeller har RLS påslaget utan policyer för `anon`/`authenticated` och
  inga tabellgrants till dem; endast `service_role` via SECURITY DEFINER-kommandon.
- Server actions löser bolaget från vald bolagskontext (`assertUserCanOperateCompany`)
  och skickar aldrig ett klientstyrt bolags-id vidare utan den kontrollen.

## Fyraögonsprincip (ägarbeslut 2026-12-02, migration `20261203020030`)

Radering och oåterkallelig anonymisering kräver två personer. Det är en intern
kontroll i Gridex OPS; när Gridex är personuppgiftsbiträde gäller dessutom
elbolagets dokumenterade instruktion som tidigare.

1. **Förslag** (`gridex_propose_customer_erasure_v1`): förste handläggaren
   utreder och föreslår exakt omfattning. Databasen räknar fram planen och
   *omfattningen*: per raderbar kategori id:n på de rader som ändras eller tas
   bort, vilka kategorier som bevaras och (som biträde) instruktionens
   referens. Omfattningen hashas (sha256 av kanonisk jsonb) till en *planhash*.
2. **Godkännande** (`gridex_approve_customer_erasure_v1`): en annan person med
   `customers.erasure.execute` i samma bolag granskar omfattning och bevarande
   och godkänner exakt den planhash som visades. Självgodkännande stoppas av
   kommandot (`customer_erasure_self_approval_forbidden`) och av tabellens
   constraint `customer_erasure_cases_no_self_approval`. Granskaren kan också
   lämna tillbaka förslaget (`gridex_return_customer_erasure_proposal_v1`).
3. **Verkställande** (`gridex_execute_customer_erasure_v1`): endast
   förslagsställaren verkställer (`customer_erasure_executor_must_be_proposer`,
   constraint `customer_erasure_cases_four_eyes_execution`). Omfattningen räknas
   om; avviker planhashen från den godkända (t.ex. ny bilaga, ny legal hold)
   vägrar kommandot med `customer_erasure_scope_changed` och det krävs ny
   bedömning, nytt förslag och nytt godkännande.
4. `gridex_decide_customer_erasure_v1` används bara för avslag (inga data
   ändras). `execute` ger `customer_erasure_four_eyes_required`.
5. `gridex_anonymize_customer_v1` kan inte längre anropas direkt av
   `service_role`; anonymisering sker bara via godkänt ärende eller
   återapplicering av en verkställd radering.
6. Återapplicering av en *importerad* loggpost görs av en annan person än den
   som importerade loggen (`customer_erasure_reapply_requires_second_person`),
   så en egenhändigt skapad loggfil inte kan radera med en person.
7. Revisionsraderna `customer_erasure.proposed`, `.approved` och `.executed`
   anger förslagsställare, godkännare, verkställare och planhash, aldrig
   raderade värden.

Övergång: ärenden som var `decided` (beslut av en handläggare, ej verkställda)
återgår till `assessed` med revisionsraden `customer_erasure.decision_withdrawn`.
Redan verkställda ärenden markeras `four_eyes_required = false`; flaggan kan
inte sättas på nya ärenden eller ändras (trigger).

## Tillstånd

```
assessed ──(instruktion)──▶ assessed
assessed ──propose──▶ proposed ──approve (annan person)──▶ approved ──execute (förslagsställaren)──▶ executing ──(kvitton)──▶ completed
   │                     └──return──▶ assessed                                     └──(inga lagringsobjekt)──▶ completed
   ├──decide(reject)──▶ rejected
   └──cancel──▶ cancelled          (reassess/cancel möjligt i assessed, proposed, approved)
```

- `assessed`: ärendet är registrerat och har en inventering (ögonblicksbild).
  Ny bedömning drar tillbaka förslag och godkännande.
- Högst ett öppet ärende (`assessed`, `proposed`, `approved`, `executing`) per kund.

## Datakategorier och regler

Planen räknas fram av databasen (`gridex_customer_erasure_plan_v1`) från
befintliga lagrings- och gallringskontroller. Handläggaren kan inte välja att
radera en kategori som regeln behåller.

Grindar (återanvända från `gridex_anonymize_customer_v1`):

- **legal hold** (`customers.legal_hold`) → allt behålls.
- **pågående relation**: kundstatus utanför `archived/moved/inactive/terminated`,
  pågående leveransperiod eller obetalda fakturor (`draft/issued/sent/overdue/failed`)
  → allt behålls.
- **lagringstid** (`gridex_customer_retention_until_v1`, bokföringslagen 7 kap.
  2 §: till utgången av sjunde året efter sista affärshändelsen) styr när
  identitetsuppgifterna får anonymiseras.

| Kategori | Källor | Regel | Åtgärd |
| --- | --- | --- | --- |
| `identity_master` | `customers` (namn, person-/orgnr, adress, fri metadata), `customer_addresses`, `customer_payment_method_changes` och `customer_payment_method_syncs` (maskerad medgivandereferens, fritext och öppet val; tas bort av en utlösare när `anonymized_at` sätts, betalsätt och datum behålls) | Behålls under lagringstiden (fakturor måste kunna knytas till köparen). | Efter lagringstiden: `gridex_anonymize_customer_v1`. Annars `retain` med `retain_until`. |
| `contact_channels` | `customers.email/invoice_email/phone`, `customer_contacts` | Ingen lagringsplikt när relationen är avslutad. | Rensas. |
| `portal_access` | `customer_portal_accounts`, `customer_portal_identities` | Som ovan. | E-post, identitetsunderlag och metadata rensas, konton/identiteter inaktiveras. |
| `internal_notes` | `customer_internal_notes` | Som ovan. | Text och metadata ersätts. |
| `support_attachments` | `customer_case_attachments` + lagringsobjekt i `support-case-attachments` | Som ovan. | Raden tas bort, objektet köas för borttagning. |
| `supporting_documents` | `customer_documents` utan avtals-/fullmakts-/fakturakoppling | Som ovan. | Raden tas bort, objektet köas för borttagning. |
| `projections` | `customer_readiness_snapshots` (härledd, återskapbar) | Som ovan. Kundsökningen läser `customers` direkt och har inget separat index. | Raderna tas bort. |
| `accounting_records` | `customer_invoices`, fakturarader/-dokument, sparade fakturakopior (`gridex_invoice_copies.copies`), godkända uppskattningar (`gridex_consumption_estimates`) och manuella fakturaraders fritext (`gridex_invoice_groups.manual_invoice_lines`; en rad som aldrig fakturerades gallras efter 36 månader). De tre gallras av `gridex_purge_invoice_evidence_v1` när tiden gått ut och när `anonymized_at` sätts; `customer_billing_profile_revisions` | Bokföringslagen: verifikationer 7 år. | `retain`. Belopp, nummer och fakturor ändras aldrig. |
| `legal_documents` | `customer_contracts`, fullmakter/avtal i `customer_documents` | Avtals- och fullmaktsbevis (Ediel record-retention styr gallring). | `retain`. |
| `market_and_supply` | `customer_supply_periods`, `customer_sites` | Marknadsprocesser/Ediel-bevis, egen gallring. | `retain`. |
| `case_history` | `customer_cases` | Ärendebevis (t.ex. ångerrätt). | `retain`. |
| `audit_trail` | `audit_logs` för kunden | Revisionsspår. | `retain`. |

Planens åtgärder: `anonymize`, `erase`, `retain`, `none` (inget att göra),
`done` (redan anonymiserad). Ett beslut `execute` kräver minst en `anonymize`
eller `erase`; annars avslås ärendet med motivering.

## Rättning av `gridex_anonymize_customer_v1`

Funktionen anropades aldrig och lämnade kvar personuppgifter. Framåtmigrationen
`20261203020000` rättar den så att den också rensar

- `customer_portal_identities.email`, `verified_identifier_hash`, `metadata`
  och sätter `status = 'disabled'` (ägarens fynd);
- `customer_internal_notes.note` och `metadata` (tidigare bara `body`);
- `metadata` på `customer_contacts`, `customer_addresses`, `customer_portal_accounts`;
- `customers.metadata`, `archive_reason`, `lifecycle_status_reason`.

Grindar, signatur, grants och revisionsrad är oförändrade.
`customers.metadata` töms i samma UPDATE, så den befintliga partnerhändelsen
(`private.gridex_partner_customer_event_v2`) inte triggas av anonymiseringen.

## Lagringsobjekt

SQL kan inte ta bort objekt i Supabase Storage på ett säkert sätt (radering i
`storage.objects` lämnar filen kvar). Därför:

1. `execute` tar bort bilage-/dokumentraden och skriver ett väntande objekt i
   `customer_erasure_storage_objects` (bucket, sökväg, sha256 av sökvägen).
2. Server action anropar `storage.from(bucket).remove([path])` direkt i samma
   begäran (ingen bakgrundskö).
3. Utfallet kvitteras med `gridex_confirm_customer_erasure_storage_v1`
   (`removed`/`missing`/`failed`). Vid `removed`/`missing` töms sökvägen; endast
   hashen sparas. När inga objekt väntar blir ärendet `completed`.
4. Misslyckade objekt kan försökas igen från ärendesidan.

## Skydd mot återställda säkerhetskopior

`customer_erasure_ledger` är en append-only-logg (endast id, ärendereferens,
kategorier, tidpunkt, aktör – inga personuppgifter). Den skyddar på tre sätt:

1. **Skrivvägar/importer**: triggers på `customers`, `customer_contacts`,
   `customer_portal_accounts` och `customer_portal_identities` vägrar
   (`customer_erasure_reactivation_blocked`) att skriva tillbaka personuppgifter
   eller återaktivera portalåtkomst för en kund vars kategori finns i loggen.
   En importerad/återställd kundrad kan därmed inte uppdateras eller användas
   av kommandon förrän raderingen återapplicerats.
2. **Läsare**: `gridex_customer_erasure_reactivation_scan_v1` listar kunder i
   loggen vars nuvarande data bryter mot raderingen (t.ex. efter tabellåterställning
   där triggers inte körs). GDPR-sidan visar dem som larm, och
   `gridex_reapply_customer_erasure_v1` återapplicerar de loggade kategorierna.
3. **Full återställning (PITR)**: loggen följer med databasen. Därför kan loggen
   exporteras (`gridex_customer_erasure_ledger_export_v1`, JSON utan
   personuppgifter) och importeras idempotent efter återställning
   (`gridex_customer_erasure_ledger_import_v1`). Körordning i
   `docs/backup-restore-checklist.md`: exportera loggen före återställning,
   importera den efteråt och kör sedan skanningen innan driften öppnas.
   Återapplicering tar också bort återställda bilage-/dokumentrader och deras
   lagringsobjekt igen. En återställning av enbart Storage kan inte upptäckas
   (sökvägen sparas bara som hash) och ska undvikas för de berörda buckets.

## Revisionslogg

Varje steg skriver en rad i `audit_logs` (`entity_type = 'customer_erasure_case'`):
`customer_erasure.registered`, `.reassessed`, `.instruction_recorded`,
`.proposed`, `.approved`, `.proposal_returned`, `.decision_withdrawn`, `.rejected`, `.cancelled`, `.executed`, `.storage_confirmed`,
`.completed`, `.reapplied`, `.ledger_imported`. Metadata innehåller bara id,
kategorier, antal och referenser – aldrig de raderade värdena.

## Begränsning av behandling (art. 18, migration `20261203020040`/`-050`/`-060`/`-065`/`-070`)

Ägarbeslut 2026-12-02: begränsning är en egen instruktionstyp i samma
GDPR-flöde (`/admin/gdpr`) med egen behörighet.

### Behörighet (migration `20261203020060`/`-065`)

- `customers.restriction.execute` ("Begränsa behandling av kunduppgifter (GDPR
  art. 18)") tillämpar, omprövar, dokumenterar undantag för och häver en
  begränsning i rätt bolag. `customers.erasure.execute` gäller bara radering.
- Rollerna får behörigheten uttryckligen: `operations_manager`,
  `operations_agent`, `customer_service_manager` (den registrerades begäran når ofta
  kundtjänst) och administratörerna `super_admin`, `company_admin`, `admin`.
  `role_permissions` och `gridex_staff_role_profile_v1` är identiska med
  `lib/admin/accessModel.ts` och `lib/rbac/catalog.ts`.
- Varje SQL-kommando kontrollerar behörigheten igen
  (`gridex_customer_restriction_assert_actor_v1`, 42501
  `customer_restriction_permission_required`); ansvarig för omprövning måste ha
  den. Server actions för begränsning kräver den, raderingens actions kräver
  `customers.erasure.execute`. GDPR-sidan visar varje del bara med rätt
  behörighet; menyn "GDPR-rättigheter" syns med någon av dem.

- **Innehåll** (`customer_processing_restrictions`): vilka uppgifter
  (samma kategorinycklar som raderingsplanen), vilka behandlingar
  (`communications`, `customer_export`, `partner_export`, `invoice_export`,
  `ediel_outbound`, `background_jobs`), skäl enligt art. 18.1 (`accuracy_contested`,
  `unlawful_processing`, `legal_claims_of_subject`, `objection_pending`) med
  motivering, gäller från, ansvarig för omprövning och omprövningsdatum.
  Som personuppgiftsbiträde krävs elbolagets instruktion (`instructedAction`
  `restrict`, vid hävning `lift_restriction`).
- **Tillämpning**: en behörig handläggare tillämpar direkt
  (`gridex_apply_customer_processing_restriction_v1`), utan fyra ögon.
  Uppgifterna får fortsatt lagras.
- **Påminnelse**: omprövningsdatumet skapar en öppen uppgift i arbetskön
  (`customer_operation_tasks`, `task_type = gdpr_restriction_reassessment`,
  `due_at`, `assigned_to` = ansvarig). Ny omprövning
  (`gridex_reassess_customer_processing_restriction_v1`) flyttar uppgiften;
  hävning avslutar den. Inga externa meddelanden.
- **Undantag (art. 18.2)**: för en enskild behandling kan samtycke, rättsliga
  anspråk, skydd av annans rättigheter eller viktigt allmänintresse
  dokumenteras (grund, dokumentation, underlagsreferens). Undantag kan återkallas.
- **Hävning (art. 18.3)**: (1) dokumenterat beslut med grund
  (`gridex_decide_customer_restriction_lift_v1`, `liftGround`:
  `accuracy_verified`, `processing_lawful`, `legal_claims_concluded`,
  `objection_rejected`, `subject_withdrew_request`, `controller_instruction`),
  (2) registrerad underrättelse
  av den registrerade (`gridex_record_customer_restriction_lift_notice_v1`,
  tidpunkt mellan beslut och nu, kanal), (3) hävning
  (`gridex_lift_customer_processing_restriction_v1`). Begränsningen gäller fullt
  ut till steg 3; constraint `customer_processing_restrictions_state` kräver
  underrättelse före hävningstidpunkten.
- **Revision**: `customer_restriction.applied`, `.reassessed`,
  `.exception_recorded`, `.exception_revoked`, `.lift_decided`,
  `.subject_notified`, `.lifted` (id, koder, datum; ingen fritext). Vem och på
  vilken grund: `.applied` har aktören (`applied_by`), skälskoden och artikeln
  (`legal_basis`, t.ex. "GDPR art. 18.1 a"); `.lift_decided` har beslutsfattaren
  och grunden (`lift_ground`); `.lifted` har den som hävde (`lifted_by`),
  beslutsfattaren, grunden, den som tillämpade, skälskod, artikel,
  underrättelsetidpunkt och kanal.

### Kontrollfunktion och var den gäller

`gridex_customer_processing_restricted_v1(bolag, kund, behandling[, kategorier])`
svarar sant när en begränsning i bolaget omfattar behandlingen (och kategorierna),
har börjat gälla och inget aktivt undantag finns för behandlingen. Okänd
behandling ger fel (fail closed). Varianter: batch
`gridex_customers_processing_restricted_v1` och
`gridex_assert_customer_processing_allowed_v1` (42501 `customer_processing_restricted`).

| Ingång | Behandling | Var |
| --- | --- | --- |
| Ny kund-e-post (`tenant_email_outbox`) | `communications` | trigger vid insert |
| Köad kund-e-post vid utskick | `communications` | `lib/email/emailOutbox.ts` (`sendTenantEmailOutboxRow`): raden blockeras (`blocked_tenant_state`, `customer_processing_restricted`) före leverantören |
| E-post till nätägare om kunden (`manual_email_outbox` via `grid_owner_information_requests.customer_id`) | `communications` | trigger vid insert |
| Partnerexport (`partner_exports`) | `partner_export` | trigger vid insert |
| Fakturaexport | `invoice_export` | se "Fakturaexport under begränsning" nedan: fakturan hålls (`restricted_review`), batchen fortsätter |
| Ediel utkö (`ediel_outbox` via `ediel_messages.customer_id`) | `ediel_outbound` | trigger vid insert |
| Kundautomationens jobb (`customer_operation_jobs`) | `background_jobs` | trigger vid insert, och `lib/customer-operations/automation.part-3.ts` före varje affärssteg (jobbet går till `needs_review`, ingen följdhändelse) |
| Analysrapportens CSV-export (`/admin/analytics/export`) | `customer_export` | kundrader för begränsade kunder utelämnas |

En misslyckad kontroll i applikationen kastar: e-posten och jobbet försöks igen
senare och exporten ger 503, aldrig behandling på okänt svar.

### Fakturaexport under begränsning (ägarbeslut 2026-12-02, migration `20261203020070`)

En begränsning som omfattar `invoice_export` håller tillbaka berörda fakturor;
resten av batchen fortsätter (tidigare avbröt triggern hela batchen).

- **Status**: `invoice_export_items.status = 'restricted_review'` ("Spärrad –
  för granskning"). Alla befintliga avsändare, filbyggare och förhandsurval
  väljer `pending` (eller `failed`/`failed_retryable` vid omförsök), så en
  spärrad faktura läggs aldrig i en fil, skickas aldrig och markeras aldrig som
  skickad. Status kan bara lämnas efter släpp (trigger,
  `invoice_export_restricted_review_held`).
- **Spärr** (`invoice_export_restriction_holds`): faktura eller odelbar
  samlingsfaktura, steg (`draft` när fakturan skapas, `build` när exporten
  byggs, `transfer` omedelbart före överlämning), stoppad fil, släpp med grund
  (`restriction_lifted` eller `exception_documented`). En samlingsfaktura hålls
  hel om någon av dess kunder (utkastets ägare, kunddokumentet eller en
  källanläggnings kund) är begränsad. Redan skickade fakturor eller fakturor med
  leverantörsidentitet ändras aldrig.
- **Kontroll när exporten byggs**: `gridex_hold_restricted_invoice_exports_v1`
  (`lib/billing/invoiceFileExport.ts` `createInvoiceFile`): begränsade fakturor
  och samlingsfakturor spärras före raderna och filen; filen byggs av resten,
  kvittot och batchresultatet visar antal spärrade. Nordfinnummer ges bara till
  exporterade fakturor. En ny faktura för en begränsad kund skapas spärrad
  (exportcentrets batch fortsätter). Bakstopp: koppling till en fil, en
  samlingsfaktura i en blandad fil och samlingsfakturans egen fil
  (`gridex_invoice_groups.neutral_files`) vägras för begränsade uppgifter.
- **Kontroll omedelbart före överlämning**:
  - Fakturafil (nedladdningen i `/admin/billing/invoice-files/[id]` är
    överlämningen): `gridex_begin_invoice_file_transfer_v1` registrerar
    överlämningen när filen är fri. Innehåller en ej överlämnad fil nu en
    begränsad faktura stoppas filen (`invoice_export_file_stops`; filraden är
    oförändrad), de begränsade fakturorna spärras och de tillåtna släpps; en ny
    fil med ny identitet byggs med bara dem (`lib/billing/invoiceFileRestriction.ts`,
    en avsikt per stoppad fil, `gridex_record_invoice_file_rebuild_v1`).
    Användaren leds till den nya filen. En fil som redan lämnats över byggs
    aldrig om (inget skickas om); den lämnas inte ut igen (409).
  - Capway (`sendApprovedItem`): kontrollen görs omedelbart före
    leverantörsanropet; en begränsad faktura blir `restricted_review`, körningen
    fortsätter och resultatet räknar `restrictedReview` separat.
  - Samlingsfakturans egen fil: hålls hel vid nedladdning (409).
  - Exportcentrets fil (byggs och lämnas ut i samma begäran): begränsade rader
    och hela samlingsfakturor (`consolidated_invoice_group_key`) med sådana
    rader utelämnas; motsvarande fakturor spärras; svaret anger exporterade och
    spärrade rader.
- **Släpp**: när begränsningen hävts eller ett art. 18.2-undantag för
  `invoice_export` dokumenterats släpper en användare med
  `billing_underlay.export` fakturan i Fakturering ("Spärrad – för granskning",
  `gridex_release_restricted_invoice_exports_v1`). Fakturan blir `pending` med
  sitt godkännande och exporteras separat i en ny fil eller ett nytt utskick.
- **Fail closed**: kan kontrollen inte göras skapas ingen fil och inget skickas.
- **Revision**: `invoice_export.restriction_held`, `.restriction_released`,
  `invoice_export_file.stopped`, `.rebuilt`, `.transfer_refused` (id, antal,
  koder).

**Inte kopplade (överlämning krävs):**

- Ediel-utkö för meddelanden köade *före* begränsningen
  (`lib/ediel/outbox/claimOutboxItems.ts`/`sendOutboxItem.ts`, Ediel-masterplanens kod).
- Nätägar-e-post köad före begränsningen (`lib/email/manualEmailOutbox.ts`, utskicksloopen).
- Partnerexport- och webhookutskick av redan köade poster (`lib/integrations/webhooks.ts`,
  aktiv ändring i annan gren) och domänhändelser (`event_outbox`, saknar kund-id).
- Exportcentrets partner-API (`sendBillingExportRunToPartnerApi`) går via
  `partner_exports` och omfattas av `partner_export` (triggern avbryter
  köningen för hela körningen); det är inte `invoice_export` och berördes inte
  av ägarbeslutet om fakturaexport.
- Portföljexporterna (`/admin/analytics/portfolio/export`, `/admin/whitelabel/portfolio/export`)
  är aggregerade per månad utan kundrader och berörs inte.
- `billing_automation_jobs` är bolagsjobb utan kund; kundraderna stoppas vid
  `invoice_export_items`/`partner_exports`.

## Öppna frågor (ägare/jurist)

- Fakturadokument och `customer_billing_profile_revisions` efter utgången
  lagringstid ägs av faktureringen (finance-grenen) och anonymiseras inte här.
- `customer_cases`/ärendemeddelanden och skickad kommunikation behålls som bevis;
  gallring efter lagringstid behöver eget beslut.
- Bokföringsplikt som skäl att ändå exportera en faktura måste dokumenteras per
  kund som art. 18.2-undantag för `invoice_export` (art. 18.2 saknar uttryckligt
  undantag för rättslig förpliktelse).
- Nedladdningen av en fakturafil räknas som överlämning eftersom det inte finns
  något separat överlämningskvitto. Äldre filer (`legacy_unverified`) räknas
  som överlämnade och byggs aldrig om.
- Rollvalet för `customers.restriction.execute` (inklusive
  `customer_service_manager`) bör bekräftas av ägaren.
- Kontaktrensning för en partner-API-kund ändrar `email/phone` och kan via den
  befintliga triggern ge en `customer.updated`-domänhändelse utan personuppgifter.
- Portalanvändarens inloggning i `auth.users` (e-post) tas inte bort; kontot
  och identiteten inaktiveras. Borttagning av auth-användaren kräver eget beslut
  (användaren kan vara kopplad till fler kunder).
- Återapplicering anropar `gridex_anonymize_customer_v1` med dess grindar; om en
  återställd rad har aktiv status vägrar den och kräver manuell utredning.
- audit19-källkontraktet (`gridex_ediel_retention.audit19_source_contract_v1`)
  pinnar hashen för `gridex_anonymize_customer_v1` och listar inte nya
  audit_logs-skrivare. Kvalificering ägs av DB-05-producenten.

## Ägarbeslut 2026-12-02
- customer_service_manager behåller customers.restriction.execute (ägaren: "ja").
