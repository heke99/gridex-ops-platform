All paths below are relative to `<WT>` (origin/main f7d0e58). Nothing was modified.

Rule-source tags: **[TS]** catalogue, **[POL]** policy module, **[SQL]** function or trigger, **[DB]** table, **[LIT]** inline literal.

## 1. Runtime call graphs

**Stage 1 (S1): mail to stored row, all inbound families**
1. `app/api/internal/inbound-mail/cron/route.ts:77` → `runInboundEdielMailEngine` `lib/inbound-mail/edielMailboxPoller.part-3.ts:13`.
2. S/MIME: `part-2.ts:291` → `transport/smime.ts:174` → `security/privateCertificateStore.ts:201` **[DB ediel_certificates]**.
3. Job loop `part-2.ts:1126` (sequential) → `processInboundEmailMessage` `edielInboundProcessor.ts:157`.
4. Parse: `:374` → `edielEmailParser.ts:91` → `parseCanonicalEdifactAst` → `tokenizeEdifact` **[LIT]** segment tags.
5. Tenant resolution, first pass: `:424` → `inboundTenantResolver.ts:136` → `tenant/resolveInboundTenant.ts:442`. Reads **[DB]** communication_routes, ediel_actor_settings, ediel_route_profiles, tenant_actor_identifiers, and **[TS]** receiver roles (`:481-483`).
6. Matchers: `inboundMatcher.ts:59/243` **[DB]**.
7. `createInboundEdielMessage` `inboundStatusUpdater.ts:387`:
   - negative-birth detectors `:415-424` **[LIT]**
   - 12 birth profiles `:535-582` **[TS** `canonicalRulePackRegistry` and prodat field helpers**]**
   - insert `:583` (**[SQL]** immutability triggers).
8. Matched path: `applySafeInboundStatusUpdate` `:1105` → `updateBusinessStatusFromInbound` `:994`. This **writes business state** (switch requests, permissions, `metering_values` `:956`) from `productionInboundDecisionEngine` → `decisionEngine` and `ruleProfileSelector` **[TS legacy]**, plus DTM qualifiers `:932-934` **[LIT]**.

**Stage 2 (S2):** `part-3.ts:174-182` → `processInboundEdielMessage` `flows/inboundProcessing.ts:950`
- a. Syntax check `:1001` **[TS** `core/syntaxValidator` + UNSM grammar**]**.
- b. Technical CONTRL `:1028-1046` → `createAckIfMissing` `:154` → `ack/prepareSourceAckDraft.ts` → `ack.ts:1083 buildAckDraftForSource` → `contrlEngine` → `core/kernel.ts:330` (validates `:450`) → outbox.
- c. Tenant resolution, second pass: `:1097` → `core/tenantResolver.ts:324`. Same core as S1, plus an **[DB ediel_business_references]** fallback `:107-160` for ACK families.
- d. `applyCanonicalRuntimeDecision` `:368` → `core/runtimeDecision.ts:811`:
  - core `:459` → `core/messagePolicy` → `rulebook/canonicalEdielPolicy` **[TS** guideRegistry, prodat26AFieldMatrix, utiltsFieldMatrix, businessSemantics**]**
  - `validateCanonicalPolicyFields` `rulebook/canonicalPolicyFieldValidator.ts:153` **[12 POL]**
  - `resolveCanonicalRulePack` `:1133` **[SQL** `resolve_canonical_ediel_rule_pack_with_witness_v1`**]**.
- e. Trace `:1144` → `orchestrator/edielProcessingPipeline` → `decisionEngine` (a shadow decision) **[DB]** ediel_processing_runs, ediel_decision_traces, SLA timers (`specRegistry` 30 min **[LIT]**).

**PRODAT:** `:1294-1395`
- Effects: `applySupplyMarketSource` / `applyPermissionMarketSource` **[SQL]** `ediel_apply_supply_source_v1`.
- Responses: `createCommittedDomainAcks` or `createAutomaticPositiveAcks` `:525` (`core/ackPolicy.ts:263` **[TS** `canonicalAckEngine`**]**) → `aperakEngine.renderAperakEdiel`.

**UTILTS:** `:1397`
- `flows/utiltsDataRequest.ts` → `utiltsInboundPolicyProcessor.ts:233` → `runUtiltsRuntimeForMessage` `utiltsEngine.ts:1224`. This wraps the older runtime `part-1.ts:1634` **[TS** utilts25A4, utiltsFieldMatrix; **LIT]**.
- Persistence **[SQL]** `gridex_persist_utilts_consumption_v1` → APERAK/UTILTS_ERR.
- Test-centre ACK overrides (`testing/utiltsAckOverrides` via `applyCertifiedUtiltsAckPolicy`) run in the production path at `:127`.
- Then `applyInboundBusinessStateMachine` `:1405`.

**APERAK:**
- S1: `findCompanyIdFromMatchedOutbound` `inboundTenantResolver.ts:74` (8 queries) → `inboundAckTransportGuard` `:497` → `canonicalInboundAckStatusUpdater.ts:552`. This uses **[TS** `ack/inboundAckOutcome.ts:67`**]**, **[SQL]** `gridex_apply_{positive,negative}_ack_to_latest_send_v1`, and direct table updates `:469-489`.
- S2: technical CONTRL, then tenant with reference fallback, then `validateCanonicalAckGuide` (`rulebook/ackGuidePolicy`) and `readSourceBoundAckRulePackEvidence` `runtimeDecision.ts:1091`, then `flows/inboundAckProcessing.ts:443` **[SQL]** `gridex_read_inbound_ack_source_v1`, `gridex_apply_inbound_ack_source_v1`.
- UTILTS_ERR also gets a positive APERAK (`:226`).

**CONTRL:** same as APERAK, but no outgoing CONTRL (`:1026`). In S1, negativity is detected with a regex at `inboundStatusUpdater.ts:151` **[LIT]**.

**Outbound PRODAT Z03:**
1. `flows/prodatSwitch.ts:282` → `intent/switchRenderGateway.ts:13` (intent check `:16`).
2. `prodat/compatAdapter.ts:918` → `:579`:
   - context check `:593`
   - version `:659` → `core/versionRegistry` → `rulebook/versionSelector.ts:101` → guideRegistry **[TS]**
   - render `:685` → `prodat/engine.ts:127` (`builders/z03.ts`, `validateCanonicalPolicyFields` `:146`).
3. `flows/shared.ts:239` → `core/kernel.ts:594` (policy and validator `:706` → `:275`) → `kernelLegacy.ts:237 createEdielMessage` **[SQL wire-namespace trigger]**.
4. RPCs `ediel_bind_switch_original_v1` (`:50`) and `gridex_enqueue_normal_supplier_switch_v1` (`:56`).
5. Outbox cron → `outbox/sendOutboxItem.ts:113` (route contract `:258`) → `transport/index.part-2.ts:342`:
   - `validateEdielMessageRowWithRulebook` `:403`
   - `assertRegistryRulebookAllowsSend` `:420`
   - **[SQL]** `ediel_reserve_wire_reference_namespace_v1` `:448`
   - S/MIME `:686`.

**Outbound UTILTS E73:**
1. `lib/cis/edielAutomation.ts:54` → `orchestrator.ts:620` → `flows/utiltsSupplierRequest.ts:201`:
   - claim RPC `:239`, capability `:249`, route `:281`, intent `:332`.
2. `lib/ediel/utilts.ts:519` (version `:539`) → `renderUtiltsSegments` `:399`. Every segment, product `8716867000030` and the unit list are **[LIT]** (`:429-455`), not taken from `rulebook/utiltsTimeSeriesProductCatalogue.ts`.
3. `finalizeOutboundDraft` `:430` → the same kernel, outbox and send chain as Z03.

**Verdict.** The rules have a TS core, but each message reaches it through 3–6 adapter layers. Inbound runs about 4 syntax passes and 2 tenant resolutions. Outbound runs about 4 validation passes. Business effects have two owners (S1 and S2).

## 2. Duplicate implementations

| Concern | Authoritative | Duplicate / legacy / dead |
|---|---|---|
| **Parse** | `core/edifactTokenizer.ts:156` plus `core/canonicalMessage.ts:386` | Other TS parsers: `canonicalEdifactAst`, `edifactSegments.parseEdifactMessageFacts` (28 call sites), `edielEmailParser`, `rulebook/messageParser` and `messageFormatParser`, `prodat/parser` (12 files), `prodat/parseProdat` → `core/edifactParser` (reached only through `decisionEngine`), `compatAdapter.parseInboundProdat`, `utilts.ts:256`, `utiltsEngine.parseUtiltsRuntimeFacts`, `utilts/parseUtilts`, `transport/index.part-1.ts:129/873/946`. **SQL:** 5 tokenizers (`gridex_utilts_binding.wire_tokens_v1`, `gridex_received_sources.wire_tokens_bounded_v1`, `closure_wire_tokens_v1/v2`, `gridex_prodat_object_batch.raw_segments_v1`). `tokenizeEdifact` has 238 call sites in 143 files and no memoization. **One Z04 is tokenized about 25–35 times:** about 8 in S1 (AST, legal receiver ×2 at `resolveInboundTenant.ts:120-123`, birth profiles up to 6 × parse+tokenize), and 15 or more in S2 (`validateEdifactSyntax` at `inboundProcessing.ts:1001`, `:375`, `runtimeDecision.ts:821`, `:461`, and again on core reruns `:864`/`:956`; plus canonical parses, the tenant snapshot, the ACK draft and the trace). |
| **Field validation** | `prodat/prodat26AFieldMatrix.ts:38` and `rulebook/utiltsFieldMatrix.ts:46`, run through `canonicalPolicyFieldValidator` | `rulebook/fieldMatrix.ts:417 STATIC_FIELD_RULES` is a coarse PRODAT/UTILTS/ACK copy used by `validatorLegacy` and `fieldRuleRegistry`. Its code lists `:279-280` include S06/S08, while `utilts25A4.ts:35` excludes them and `ackGuidePolicy.ts:36` excludes S08 (drift). `fieldRuleRegistry.ts:104` makes an RPC only to take a snapshot. `evaluateFieldMatrix.ts` is dead. The S1 shadow (`productionInboundDecisionEngine` + `ruleProfileSelector`) is a separate path. The PRODAT code list is duplicated in 4 places and the UTILTS list in 5. DB rule tables (ediel_code_lists, error_rules, version_rules, ack_matrix_rules) are not authoritative. |
| **ACK build** | `prepareSourceAckDraft` → `ack.ts:1083` (renderers `contrlEngine`, `aperakEngine`, `ack.ts:675`) → `kernel.createCanonicalAckMessage`. The response plan comes from `runtimeDecision` together with `core/ackPolicy` | Orchestrated separately in `inboundProcessing:154/525`, `utiltsDataRequest.part-1` (createUtiltsRuntimeAcks), `durableE66TechnicalRejection`, `draftDurableE66Aperak`, and `receivedProdatStructuralAcks` (which calls the builder directly). **Dead:** `ack/build{Aperak,Contrl,UtiltsErr}.ts`; `orchestrator.ts` `createAckForSourceMessage`, `createAutomaticAcksForInboundMessage`, `createNegativeApplicationAck`, `createUtiltsErrAck`, `createAckDraftAndPersist`; `orchestrator/autoAckOrchestrator.ts` (the only user of `decisionEngine.ensureExpectedAckSent`); `rulebook/ackRules.ts`, `aperakRulebook.ts`, `contrlRulebook.ts`; `ack/ackRulePackRegistry.ts`. **Shadow:** `decisionEngine.decideProdatAperak/decideUtiltsResponse`. |
| **Inbound ACK effect** | S2 `inboundAckProcessing` (atomic RPC) | S1 `canonicalInboundAckStatusUpdater` applies the outcome a second time. The CONTRL/APERAK branches `inboundStatusUpdater.ts:1168-1246` are unreachable, because the only caller routes those families elsewhere (`edielInboundProcessor.ts:496`). |
| **Tenant** | `tenant/resolveInboundTenant.ts:442` | Adapters: S1 `inboundTenantResolver` (with its own outbound lookup) and S2 `core/tenantResolver` (with business references). **Dead:** `transport/tenantResolver.ts` (both exports), `resolveInboundTenantByMessageId`, `findCanonicalTenantCandidatesByLegalEdielId`. Evidence from actor settings and route profiles never decides the result (`:462-469`). |
| **Deadlines** | Business: `rulebook/deadlinePolicy.ts:76`. ACK: `specRegistry.ts:49` (30 min) | Literals: `inboundOverdueMonitor.ts:41-43` (30 min, 24 h, 24 h, passed to SQL); `lib/routes/routeReadiness.ts:83`. **[DB]** `ediel_market_calendar_entries` (`calendar/marketCalendar.ts:18`) and `ediel_business_deadline_rules` (referenced only by tests). **Dead:** `calendar/businessDayRules.ts`, `operations/ackSlaMonitor.ts`. |
| **Version** | `rulebook/versionSelector.ts:101` → `guideRegistry.ts:235` | Wrappers: `core/versionRegistry.ts:107-247` (legacy RPCs `ediel_resolve_message_rule` and `ediel_resolve_inbound_message_rules`), `config.ts:295-332`, `kernelLegacy.ts:90/101`, `rulebook.ts:165`, `prodat/registry.ts:18` (hard-codes profile `[0]`), and `validator.ts:298/325` (calls the selector twice). |
| **Matchers** | — | Three implementations: `inbound-mail/inboundMatcher`, `lib/ediel/matching.ts`, and `lib/ediel/matching/` (used only by the trace). |
| **E73/E66 outbound** | `utiltsSupplierRequest.ts:201` | `utiltsDataRequest.part-2.ts:41-210` (E73) and `:211-368` (E66) are full copies with no importers. There are 3 E66 entry points in total. |

## 3. Dead and legacy code

- **42 files with zero importers (about 1,150 lines).** Examples: `transport/{tenantResolver,mailPoller,outboundQueue,dedupe,encryption,routeResolver,smtpSender}.ts`, `prodat/z04…z18.ts`, `utilts/{e31,s02,s03,utiltsAperak,utiltsBusinessRules}.ts`, `platformRules.ts`, `statusUi.ts`, `rulebook/index.ts`, `repair/canonicalRepairSuite.ts`, `verification/rulePackVerification.ts`, `xml/esett/{renderer,acknowledgement}.ts`, `flows/{prodatMixedObjects,vhHistoryRequest,prodatLifeEvent}.ts`, `core/segmentCounter.ts`.
- **Transitively dead:** modules reachable only through the dead `rulebook/index.ts` (`ackRules`, `aperakRulebook`, `contrlRulebook`, `evaluateFieldMatrix`, `dedupe`, `messageBuilder`); `orchestrator/{autoAckOrchestrator,inboundOrchestrator}.ts`; `core/canonicalizeEdifact.ts`; `prodat/validateProdat.ts`.
- **25 files used only by tests (about 1,830 lines):** `messageSemantics.ts`, `profiles/messageProfileCatalog.ts`, `utilts/{canonicalMessageEngine,engine,validateUtilts,e66}.ts`, `prodat/{profiles,prodatAperak}.ts`, `transport/inboundProcessor.ts`. Two more are used only by scripts: `prodat/buildProdat.ts`, `services/periodicReason.ts`.
- **`*Legacy*` files are live base layers, not dead:** `core/kernelLegacy.ts` (412 lines), `rulebook/validatorLegacy.ts` (340), `flows/inboundBusinessStateMachineLegacy.ts`, `outbox/legacyOutboundBridge.ts`. The name is misleading.
- **About 30 tables appear only in migrations** (not in any TS outside generated types): ediel_engine_runs, test_suites, test_steps, permission_cases, ai_list_runs, ai_list_discrepancies, message_correlations, it_system_profiles, unlinked_test_messages, high_risk_approvals, message_splits, test_run_snapshots, process_links, match_candidates, unresolved_messages, rule_sources, rule_compile_results, certification_test_runs, certification_golden_results, ai_list_imports, masterdata_reconciliation_items, error_code_mappings, code_list_values, timeseries_products, product_codes, business_process_rules, inbound_quarantine, rule_pack_backfill_issues, platform_inbound_quarantine, contact_segment_profile. Also the non-authoritative rule tables code_lists, error_rules, version_rules, ack_matrix_rules, message_build_rules (all `ediel_`-prefixed). Some may be read by SQL functions; check `pg_depend` before dropping.

## 4. Efficiency hotspots

| Hotspot | Evidence | Impact |
|---|---|---|
| Wire-namespace trigger | `20260930171116_ediel_wire_reference_namespace.sql:93-96`. On every outbound `ediel_messages` insert (ACKs included), and again through the RPC at send, it scans all outbound rows in the environment, computes sha256 and SQL-tokenizes uncovered legacy rows. `reserve()` was never redefined. | **High** |
| Cross-tenant ACK lookups | `inboundTenantResolver.ts:94-108` runs 8 sequential queries on reference columns without `company_id`. Every reference index found leads with `company_id`. | **High** |
| `ediel_business_references` | `core/tenantResolver.ts:118-125` loops over references by `(reference_type, reference_value)` with `count: exact`. All indexes lead with `company_id` (migrations, `:194-204`). The 2 s timeout makes the lookup silently return nothing. | **High** |
| Tenant resolution twice, N+1 | Done in S1 and S2. Each pass reads 2 × up to 1000 env-wide rows that are used only as diagnostics, then 5 queries per candidate (`tenantEdielIdentity.ts:36-105`). | Medium |
| Repeated parse and runtime | About 30 tokenizations per Z04. The runtime core runs up to 3×. The UTILTS runtime runs 4–5× per message (`messagePolicy.ts:189`, `runtimeDecision.ts:277`, `decisionEngine.ts:385`, `utiltsInboundPolicyProcessor.ts:123` or `utiltsDataRequest.part-2.ts:459/541`). | Medium (higher for large E66) |
| S/MIME `limit(50)` | `privateCertificateStore.ts:216` decodes every PKCS#12 (with password derivation) per message before matching the recipient, with no cache and silent truncation at 50. Decryption also repeats at `edielInboundProcessor.ts:139` and `retainedSmimeRecovery.ts:114`. | Medium |
| Cron work | The inbound cron does IMAP, up to 50 jobs in sequence, S2, overdue checks and customer-operation jobs in one request with no `maxDuration`. `processCustomerOperationJobs` also runs in `customer-operations/cron` (18 sequential steps). | Medium |
| Diagnostic writes | The pipeline trace writes runs, traces and timers; many events per message; matcher attempt inserts. | Low |

## 5. Complexity

- **`lib/ediel`:** 774 files, 128,889 lines (tests sit in `__tests__`, 881 Ediel test files).
- **Root files:** 88 files, 28,893 lines.
- **Largest subfolders (files/lines):** testing 66/23,410; core 75/11,600; rulebook 64/11,394; prodat 111/10,523; flows 37/9,146; utilts 50/5,219; transport 31/5,087; intent 30/3,933; sources 29/2,405; operations 13/2,040; security 7/1,820; production 43/1,793; ack 23/1,719; outbox 14/1,633.
- **`lib/inbound-mail`:** 73 files, 15,324 lines.
- **SQL:** 1,712 migrations and about 1,047 distinct Ediel SQL functions, some redefined up to 30 times.

Where a central registry would remove the most code:
- **Physical-rejection rules:** 9 `prodat/received*` modules (1,296 lines) plus 4 copy-paste blocks in `runtimeDecision.ts:959-1081` and the duplicated lists at `inboundProcessing.ts:400-404` and `:1131-1136`.
- **Birth profiles:** 12 `*BirthProfile.ts` files.
- **PRODAT field policies:** 12 `prodat*Policy.ts` files plus about 90 `prodat/*` field helpers. A registry keyed by field number would replace them.
- **ACK orchestration and code lists.**

## 6. Top 15 simplifications

1. **Parse once.** Build a memoized `ParsedInterchange` (tokens, AST, canonical form, syntax result) keyed by payload hash, and pass it from S1 into S2. Owner: `core/edifactTokenizer` and `canonicalMessage`. Risk: low–medium, because several provenance checks use WeakMap object identity.
2. **One owner for business effects.** Remove the S1 effects (`updateBusinessStatusFromInbound`, `importUtiltsMeteringValue`, the Z14 updater) and `productionInboundDecisionEngine`. Owner: S2 domain appliers. Risk: medium–high (behaviour change).
3. **One inbound ACK applier.** Keep `inboundAckProcessing`; remove the S1 outcome writes. Risk: medium.
4. **Resolve the tenant once, in S1.** Persist the result; S2 reads it. Drop the diagnostic routing queries and batch identity reads. Owner: `tenant/resolveInboundTenant`. Risk: medium.
5. **Fix the wire-namespace trigger.** Backfill coverage once, then delete the legacy scan loop. Owner: SQL migration. Risk: low–medium.
6. **Make reference lookups indexed.** Add an index on `ediel_business_references(reference_type, reference_value)` and replace the 8-query outbound scan with that single lookup. Risk: low.
7. **Delete dead code and tables.** Remove the 42 zero-importer files, the transitive dead modules, the dead `orchestrator.ts` exports, the `part-2` E73/E66 copies, the unreachable branches in `inboundStatusUpdater`, and the unused tables. Risk: low.
8. **One field-matrix source.** Derive `STATIC_FIELD_RULES` from the 26A and 25A matrices and keep one code-list registry, which also fixes the S06/S08 drift. Owner: rulebook registry. Risk: medium.
9. **Table-driven physical-rejection registry.** Replace the 4 cloned blocks and 6 modules with one table and one loop. Owner: `runtimeDecision`. Risk: medium.
10. **Birth-profile registry keyed by family and code.** Replaces `inboundStatusUpdater.ts:535-582`. Risk: low–medium.
11. **Run the UTILTS runtime once and pass the result.** Move the test-centre ACK overrides out of the production path. Owner: `utiltsEngine`. Risk: medium.
12. **Remove the `decisionEngine` shadow and the pipeline trace**, or derive the trace from the canonical decision. This also removes `parseProdat`, `edifactParser` and `prodatBusinessRules`. Risk: low–medium (check dashboards that read ediel_decision_traces).
13. **Versions and deadlines in the registry.** Use `selectRulebookVersion` only and remove the wrappers. Move the 30 min / 24 h literals into `deadlinePolicy`. Risk: low.
14. **Validate outbound once and seal it.** Validate at render, store a witness, and check only the hash at send. Move the UTILTS render literals into the catalogue. Risk: medium.
15. **S/MIME.** Cache decoded profiles, match the recipient serial before decoding, remove the 50-row cap, and decrypt once per mail. Risk: low–medium (security code).