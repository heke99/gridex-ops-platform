The inbound mail pipeline is safe for PRODAT and UTILTS behind the ombud. APERAK and plain CONTRL for represented suppliers break, and so does any message family left unspecified below. In the mail path their tenant comes from the UNB receiver 21660, which belongs only to Gridex EL AB. I traced this through the code at f7d0e58 and did not run anything. Paths are relative to `<WT>`.

## 1. Mailbox polling
- **How many mailboxes:** rows in `ediel_mailboxes`. The cron rejects `company_id` (`app/api/internal/inbound-mail/cron/route.ts:52`) and polls only "platform_shared" mailboxes (`route.ts:81`, `lib/inbound-mail/edielMailboxPoller.part-3.ts:52`). In practice that is one shared mailbox per environment, which has `company_id = NULL` (`edielMailboxPoller.part-1.ts:227-234, 940-975`). If no row exists, one is created from `GRIDEX_SHARED_EDIEL_{ENV}_*` env vars (`part-1.ts:281-436`). Per-company mailboxes are polled only by admin actions that pass `companyId` or `mailboxId`.
- **Addresses:** `storeMailboxFetchMessage` takes From and To from the headers or the IMAP envelope (`part-2.ts:271-287`) and writes them to `inbound_email_messages.from_address` / `to_address` (`part-2.ts:75-76`). They are never used for tenant resolution.
- **company_id at storage** = the company of the S/MIME key that decrypted the mail; otherwise NULL for the shared mailbox (`part-2.ts:302-306`).
- **Correct:** a shared mailbox with NULL company leaves the decision to EDIFACT.
- **Breaks:** if the decrypting certificate row (or `EDIEL_SMIME_CERT_COMPANY_ID`) carries a company, every mail is pre-attributed to that company. That value is passed on as `mailboxCompanyId` (`edielInboundProcessor.ts:426`). Every other supplier's message then becomes "ambiguous" (`resolveInboundTenant.ts:370-387, 499-501`). Separately, `attributeInboundEmailToTenant` throws `inbound_email_tenant_attribution_conflict` when it tries to re-attribute (`edielInboundProcessor.ts:108-125`).

## 2. S/MIME decryption
- `unpackInboundSmimeIfNeeded` → `loadInboundPrivateCertificates` (`lib/ediel/transport/smime.ts:231`, `lib/ediel/security/privateCertificateStore.ts:201-265`).
- **Where keys live:** `ediel_certificates` rows with usage `inbound_private` or `sender_signing`. The P12 and password are `env:` secret references, so the material sits in Vercel env, not the database. There is an env fallback, `EDIEL_{ENV}_SMIME_P12_BASE64` / `_PASSWORD`, with optional `EDIEL_SMIME_CERT_COMPANY_ID` / `_OWNER_EDIEL_ID` (`privateCertificateStore.ts:167-199`).
- **Whose key:** for the shared mailbox no company filter is applied, so every certificate in the environment is tried (`limit(50)`, no ordering) and the first that decrypts wins (`smime.ts:180-208`).
- The admin UI registers env-reference certificates with `company_id: null`, `ombudEdielId` defaulting to "21660", and model `tenant_ediel_id_via_div3rsa_ombud` (`app/admin/ediel/certificates/actions.ts:581, 720`). That is an ombud-level key, which is correct.
- **Breaks:** the outcome depends on configuration (see section 1). A certificate row tied to a company silently pre-attributes all mail to that company.

## 3. Interchange parsing
- **Tokenizing UNA/UNB/UNH:** `lib/ediel/core/edifactTokenizer.ts:68, 156` (`tokenizeEdifact`) and `parseCanonicalEdifactAst`, which splits per UNH (`canonicalEdifactAst.ts:219-279`).
- The mail envelope comes from `parseEdifactPayload` (`lib/inbound-mail/edielEmailParser.ts:91-266`). UNB 0004/0010 sub-addresses go to `sender*` / `receiver*`; 0020 goes to `interchangeReference`.
- **Several UNH:** they are not split into separate messages. The UNH/BGM fields are last-wins, while `lineGroups` come from `messages[0]` (`edielEmailParser.ts:133-155, 228`). One `ediel_messages` row is created per interchange.
  - Validation only warns (`multi_message_interchange`, `edifactValidation.ts:212`).
  - ACK origination requires exactly one UNH (`originalAckPartyIdentities.ts:31`, `ack/sourceCorrelation.ts:49`), so these are effectively held.
  - Several EDIFACT originals in one mail are held as `multiple_edifact_originals` (`edielInboundProcessor.ts:266-283, 369-373`).
- **Dedupe:**
  - Mail level: mailbox + Message-ID or raw sha256. Sender + 0020 is used only if `company_id` was already known when the mail was stored (`part-1.ts:1095-1197`).
  - Message level: `findInboundDuplicateByCanonicalIdentity` is scoped by `company_id` + UNB receiver + application reference, then sender + 0020 (`lib/ediel/core/dedupe.ts:61-121`).
  - Database: unique index `ux_ediel_inbound_interchange(company_id, direction, sender, receiver, 0020)` (`supabase/migrations/02_db1_…sql`).
  - Because `company_id` is part of every message-level key, two suppliers behind 21660 never collide. This is correct.

## 4. Tenant resolution

**Resolvers and call sites**

| Resolver | File | Called from |
|---|---|---|
| A. `resolveTenantForInboundEdiel` (mail path) | `lib/inbound-mail/inboundTenantResolver.ts:136-165` | `edielInboundProcessor.ts:424`, `lib/ediel/testing/testCenterRawEdifactImport.ts:168` |
| B. `resolveInboundTenantForMessage` (canonical, per `ediel_messages` row) | `lib/ediel/core/tenantResolver.ts:324-454` | `lib/ediel/flows/inboundProcessing.ts:1097`, via `lib/ediel/transport/tenantResolver.ts:32` and `resolveInboundTenantByMessageId` |
| Shared core `resolveInboundTenantFromIdentifiers` | `lib/ediel/tenant/resolveInboundTenant.ts:442-508` | A, B, `lib/ediel/ack/retainedProdatDocumentHold.ts:58`, test fixtures under `scripts/helpers/*` |
| Deprecated, no callers: `resolveTenantFromEdifact` | `lib/ediel/transport/tenantResolver.ts:50` | — |

**How the shared core decides.** Route profiles, actor settings and communication routes are collected as evidence but are only diagnostics (`resolveInboundTenant.ts:462-468`). The decision comes from `tenant_actor_identifiers.identifier_value = marketActorEdielId` plus `resolveCanonicalTenantEdielIdentityWithEvidence`. That check requires `legalEdielId == marketActor`, `transportEdielId == UNB receiver`, and a matching role (`:470-497`). The transport id comes from a `tenant_counterparty_relations` row of type `ediel_transport_agent` pointing to a platform actor (`tenantEdielIdentity.ts:86-194`).
- If `existingCompanyId` or `mailboxCompanyId` is not among the verified companies, the result is **ambiguous** (`:499-503`).
- No verified company gives **unresolved**.

**How the legal receiver is chosen** (`inboundLegalReceiverEdielId`, `:120-125`):
- UNH PRODAT → exactly one NAD+DO. UNH UTILTS (including UTILTS-ERR) → exactly one NAD+MR. Otherwise null, and the message is held.
- **All other families (APERAK, CONTRL) → UNB receiver 0010.**

**Per family**
- **PRODAT / UTILTS / UTILTS-ERR:** NAD+DO or NAD+MR picks X, and UNB 21660 must equal X's transport identity. The same verification runs in both A and B. Correct.
- **APERAK, mail path (A):** the market actor becomes 21660. Only Gridex EL AB (legal 21660, no agent relation, so transport 21660) can verify.
  - A also searches `ediel_messages` globally for the original reference, requiring a mirrored UNB (`inboundTenantResolver.ts:74-116`). That yields X as `existingCompanyId`.
  - Original found → X is not verified → **ambiguous**.
  - Original not found → **resolved to Gridex EL AB (wrong tenant)**.
  - The APERAK's own NAD+DO/MR (X) is never used, although `sourceCorrelation.legalMirror` already reads it (`sourceCorrelation.ts:188-199`).
- **CONTRL, mail path (A):** same as APERAK. There is no NAD, so only the reference lookup can identify X. I assume the role check is empty for CONTRL (`canonicalBusinessSemanticsProjection` for CONTRL probably has no receiver roles); I did not confirm this.
- **ACK families in B:** shared routing is ignored. Only `evidenceFromOriginalReferences` decides (`tenantResolver.ts:107-163, 346-414`):
  - global lookup in `ediel_business_references`;
  - `qualifyInboundAckSourceCandidates`, which checks reversed UNB, UCI/ACW/IDE references and legal NAD mirroring (`sourceCorrelation.ts:162-219`);
  - `requireEdielInboundLegalContext` for the original;
  - source UNB sender == transport id, and NAD FR/MS == legal id.
  - This is correct for the ombud case. The two resolvers are therefore inconsistent: B gets X right, A returns ambiguous or Gridex EL AB.

## 5. Validation, decision and acks
- Order: tenant B → `applyCanonicalRuntimeDecision` → `resolveCanonicalRuntimeDecisionWithRegistry` (`inboundProcessing.ts:367-420, 1120-1125`; `lib/ediel/core/runtimeDecision.ts:453`).
- Source-owner sessions call `assertInboundTransportMatchesTenantIdentity` and check `legalEdielId == NAD receiver` (`lib/ediel/sources/receivedSourceOwnerSession.ts:32-34`). This is ombud-aware.
- `lib/ediel/decisionEngine.ts` (`decideProdatAperak`, `decideUtiltsResponse`) is used by the orchestrator, the production decision engine and `prodatAperak`.
- An unresolved tenant explicitly produces **no CONTRL** (`tenantResolver.ts:440`, `inboundProcessing.ts:1102-1117`).
- **Ack envelope:** the UNB is the exact reverse of the original (`lib/ediel/ack.ts:806-813, 863-884`). So **sender = original 0010 = 21660 (the ombud)** and receiver = the original sender. Legal NAD parties come from the original's own NAD header (`originalAckPartyIdentities.ts:23-60`; `ack.ts:377-387, 704`):
  - APERAK: NAD+FR = X, NAD+DO = grid owner.
  - UTILTS-ERR: NAD+MS = X, NAD+MR = grid owner.
  - CONTRL carries only UCI with the original sender and receiver (`contrlEngine.ts:61-77`).
  - The ack row's `company_id` = the source's company (`ack.ts:880`). This is correct for the ombud.

## 6. Business effects
- `company_id` always comes from the result of resolver A (`tenant.companyId`), later confirmed or blocked by B.
- Tables written: `ediel_messages` (`company_id` and `resolved_company_id`, `inboundStatusUpdater.ts:460, 474`), `ediel_message_events`, `inbound_email_messages`, `inbound_email_attachments`, `inbound_processing_jobs`, `inbound_ediel_parse_results`, `outbound_requests`, `supplier_switch_requests`, `grid_owner_data_requests`, `metering_permissions`, `metering_values` (`inboundStatusUpdater.ts:741-1290`).
- ACK effects go through the RPCs `gridex_apply_{positive,negative}_ack_to_latest_send_v1` with `p_company_id` (`canonicalInboundAckStatusUpdater.ts:332-356`).
- The matchers filter on `company_id` (`inboundMatcher.ts:87, 122, 139, 189, 255, 292`).

## 7. Quarantine and manual review
- **PRODAT / UTILTS:** `createUnresolvedInboundEdielMessage` calls `admitUnattributedTechnicalSource`, which creates protected technical custody with no business authority (`lib/ediel/inbound/receptions.ts:50`; migration `20261005043923`). It also writes `ediel_unresolved_items` and an event (`inboundStatusUpdater.ts:655-739`). The mail is set to `manual_review` and a task goes to `ediel_manual_review_items` (`edielInboundProcessor.ts:449-477`; `inboundTaskFactory.ts:41`).
- **APERAK / CONTRL in A:** the function returns null for those families (`inboundStatusUpdater.ts:677`). No `ediel_messages` row and no `ediel_unresolved_items` row are created; only the mail status and a task.
- **Path B:** `ediel_unresolved_items` with `tenant_not_found` or `tenant_ambiguous`, and `processing_status = routing_unresolved`. An existing `company_id` is not cleared (`tenantResolver.ts:222-322`).
- The control tower reads `ediel_unresolved_items`. I found no assign-tenant action in app code. `platform_inbound_quarantine` is only touched in SQL.
- The old backfill `20260902096000_attribute_quarantined_inbound_by_receiver_ediel_id.sql` attributed held mail **by UNB receiver** through `ediel_actor_settings`. That sent 21660 traffic, including ACKs, to Gridex EL AB.

## Cases
- **(a) Same metering point or customer at two suppliers:** the tenant is chosen from the legal receiver, not from the metering point. Matching, dedupe and effects are scoped by `company_id`. Correct.
  - Risk: A's global reference search (`inboundTenantResolver.ts:93-115`) returns no `companyId` when X and Y share a reference. The ACK then falls back to the Gridex EL AB route described in section 4.
- **(b) APERAK or CONTRL whose original was sent for supplier X:**
  - B would resolve X correctly. A gives ambiguous (manual review, no ACK row, the effect on X's outbound is lost) or Gridex EL AB (wrong tenant).
  - In the Gridex EL AB case, the ACK row is created under Gridex EL AB. B then fails with `ack_source_company_mismatch` → `tenant_not_found`, but the row and the diagnostic `ediel_unresolved_items.company_id` stay in Gridex EL AB's tenant.
  - UTILTS-ERR is not affected because it uses NAD+MR.
- **(c) NAD+MR/DO = X, UNB = 21660:**
  - PRODAT with DO and UTILTS with MR resolve to X in both A and B, provided the `ediel_transport_agent` relation points to a platform actor with EdielId 21660 and X has the role. Correct.
  - NAD+MR in a PRODAT (wrong qualifier), or two different DO/MR in a multi-UNH interchange → null → held.
- **(d) Unknown Ediel-id:**
  - Unknown NAD id → 0 candidates → unresolved → technical custody plus manual review, and no CONTRL.
  - Unknown UNB receiver with a known NAD fails the transport check → unresolved.
  - APERAK or CONTRL to an unknown UNB id → unresolved, with no `ediel_messages` row.

## Fix direction
1. In A, apply B's rule for CONTRL, APERAK and UTILTS-ERR: only a qualified original reference decides.
2. For APERAK, also use its NAD+DO or NAD+MR as the legal receiver in `inboundLegalReceiverEdielId`.
3. Never let a UNB receiver equal to an ombud transport id select a tenant.
4. Make `mailboxCompanyId` from S/MIME matching non-binding for platform-shared mailboxes.