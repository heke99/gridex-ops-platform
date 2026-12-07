**Ediel production readiness review: Gridex OPS (main f7d0e58)**

All paths are under ``. Items already in FELREGISTER are only cross-referenced by ID.

**Verdict:** No. Even with every rule defect fixed, production PRODAT/UTILTS sending cannot be opened through the app, and a new supplier behind 21660 cannot be onboarded without direct SQL. Several required gates have no app path at all.

## 1. Production gates

| Gate | What opens it | Who can open it | Scope |
|---|---|---|---|
| `canonical_tenant_operation_decision('ediel.production.send')` (`supabase/migrations/20260902094500_…sql:100-186`) | Four conditions: `companies.status='active'`; `company_capabilities.ediel_production` enabled and ready; `ediel_production_state.state='live'`; evidence TGT, AGT, SHADOW_PRODUCTION, LIVE_TENANT_INTEGRITY and RESTORE_REPLAY. LIMITED_PILOT is added as soon as any production outbound message has status `sent` (`20260815003554_…sql:7-58`; `lib/ediel/certificationEvidence.ts:53-69`) | Superadmin UI: evidence attestation (`app/admin/platform/go-live/actions.ts:60-121`) and one-click approval (`approval-actions.ts:28-112`) | Per company. It also gates acks: every claim is checked (`lib/ediel/outbox/claimOutboxItems.ts:95-107`) |
| Production readiness, dry run and first-live-send | One-click approval. It needs a saved outbound production message and current scoped evidence (`lib/ediel/productionReadiness.part-3.ts:24-32`). It also blocks on any failed message or open unresolved item (`part-2.ts:956-980`) | Superadmin UI | Per company |
| **Scoped capability** (enforced in SQL at transport prepare/enter, `20260930145115_…sql:52`; `20260930161907_…sql:162-183`) | Six inputs, all needed: (a) a verified `platform_release_receipts` row whose SHA matches `VERCEL_GIT_COMMIT_SHA`; (b) `tenant_message_capabilities` rows; (c) the tenant identity tables; (d) certification evidence whose `metadata.edielScopedReadiness.tests[].candidateSha` equals the release SHA; (e) a call to `ediel_record_scoped_capability_evidence_v1`; (f) `platform_runtime_readiness.is_ready` | **service_role SQL only.** Nothing writes (a), anywhere in the repo or CI. Nothing writes (b) (only one read, at `lib/ediel/flows/utiltsSupplierRequest.ts:173`). (c) was backfilled once in `20260827193000`. The UI never writes the metadata in (d) (`actions.ts:86-100`). `recordScopedEdielProductionEvidence` has no caller (`lib/ediel/scopedCapabilityReadiness.ts:93`) | Per company × role × family × code × subtype. The dependency hash includes the release SHA, the route profile and certificate ids (`20260930161907:150`), so **every deploy and every route or certificate change invalidates it** |
| `platformGoLive.ts` | Advisory only: read-only summaries (`lib/ediel/platformGoLive.ts:449-681`). It turns read errors into empty results (`:127-151`) | – | Per company |
| Route readiness | Route profiles in the admin routes UI. `actor_readiness_status` per receiver (`lib/ediel/outbox/readinessGuard.ts:31-55`) comes from a daily cron | App | Company × receiver |
| **Certificate trust authority** | One authority version per (company, environment, receiver). It is immutable, the CRLs are embedded in it, and validity windows must not overlap (`20260930163734_…sql:9-30,82-85`). It is required for every encrypted send, including AGT against 91100 (`lib/ediel/security/outboundRecipientCertificate.ts:464-466`) | **DB role only:** `gridex_ediel_certificate_authority_owner` is NOLOGIN with no members (`:5,67-75`; `lib/ediel/security/certificateTrust.ts:77-78`) | Tenant × counterparty × environment |
| Transport exceptions | NOLOGIN `gridex_ediel_transport_exception_owner` (`20261001000609_…sql:4,242-245`) | DB role only (known: G2-TLS-KLARTEXT) | Per message |
| Negative test fixtures | NOLOGIN `gridex_ediel_fixture_authority_owner` (`20260930171839_…sql:5`), enforced at send (`lib/ediel/transport/index.part-2.ts:419-420`) | DB role only | Company × run × step |
| `futureCapabilityPolicy` | Cannot be opened; needs a code change (`lib/ediel/core/futureCapabilityPolicy.ts:16-22`) | Code change (known: V2-ED-DGI) | Global |
| Automation actor | `EDIEL_AUTOMATION_ACTOR_USER_ID` must be an active, accepted member with `communication.send` in **each** tenant. A global admin is not enough (`20260930145115:44-48`). Readiness does not check this | Membership UI | Per company |
| Ombud relation | A `tenant_counterparty_relations` row with type `ediel_transport_agent`. Without it, the UNB sender is the supplier's own ID, not 21660 (`lib/ediel/tenant/tenantEdielIdentity.ts:161-174`) | **No writer anywhere** | Per company |

**New finding: the LIMITED_PILOT trap.** After a tenant's first `sent` production message (probably an automatic CONTRL), every later send for that tenant, acks included, becomes `blocked_tenant_state` until someone records LIMITED_PILOT evidence. Those blocked items are never requeued (see section 2).

## 2. Cron and background work (`vercel.json`)

| Job | Schedule | Notes |
|---|---|---|
| Inbound poll, production only | Every 5 min at :00 | Also runs job processing, auto-ack creation, the overdue monitor (`lib/inbound-mail/edielMailboxPoller.part-3.ts:105`) and E66 |
| Outbox drain, both environments | Every 5 min at :01 | 45 s admission budget, up to 40 × 25 items (`lib/ediel/outbox/drainEdielOutbox.ts:6-7`) |
| Customer operations | Every 5 min at :01 | Ack SLA, Z01 SLA, business-expectation sweep, deadlines, switch activations, run serially (`app/api/internal/customer-operations/cron/route.ts:135-175`) |
| Actor readiness and certificate refresh | Daily 02:25 | Limit 50 grid owners, and only those already flagged `missing_or_invalid_certificate` |
| Health check | Daily 02:35 | Masterdata and route checks only; writes logs (`lib/ops/health.ts:42-58`) |
| Billing | Every 6 h | E73 requests are operator-triggered only (`app/admin/customers/[id]/document-actions.part-1.ts`) |

**Missing jobs:** test-mailbox polling, CRL fetch (known), trust-authority/own-certificate/CRL expiry checks, and any heartbeat.

**Retry and backoff:**
- Claims only pick `prepared` and `queued` items (`20261123204000_…sql:105`). SMTP 4xx is requeued with backoff (`20261202080010`).
- `blocked`, `blocked_tenant_state`, `failed` and `delivery_uncertain` are terminal. Only two things requeue: release of a send lock (`20260903161000:3-31`) and lifting a GDPR restriction.

**Overlap and idempotency:**
- The outbox uses SKIP LOCKED with a 10-minute lease.
- Mailbox DB lease: 30 min. Inbound job lock: 15 min.
- The customer-operations cron has no global lock.
- The inbound, outbox and customer-operations routes have no `maxDuration`, and the inbound engine has no time budget.
- If a run is killed, the mailbox lease stays held for 30 minutes. In that window nothing is polled, so the 30-minute CONTRL deadline breaks.

**Cadence:** poll at :00/5 and drain at :01/5 give CONTRL latency of about 1–10 minutes. The 3-minute target cannot be met by design (A-KVITTENSKLOCKOR only covers measuring it).

**Failure handling:** a failed run returns 500/503. Vercel does not retry and nothing raises an alert. A missing mailbox configuration returns `ok:true` (`app/api/internal/inbound-mail/cron/route.ts:82`; `part-3:264`).

## 3. Operations

- **Control tower:** counters only (`app/admin/ediel/control-tower/page.tsx:314-321`). It does not show poll freshness, cron health, blocked items by reason, evidence or pilot state, or certificate/CRL/authority expiry.
- **Unresolved items:** the page is list-only (`app/admin/ediel/unresolved/page.tsx:21-88`). `ediel_unresolved_items` is only resolved automatically (`lib/ediel/core/tenantResolver.ts:202`). **There is no "assign tenant" action.** Inbound manual review only sets a status (`app/admin/inbound-mail/actions.ts:330-371`), and "reprocess" reruns the same resolver.
- **Quarantine:** the `ediel_inbound_quarantine` table has no app reader or writer. MIME/DSN quarantine is just `manual_review` (`lib/inbound-mail/edielInboundProcessor.ts:212-226`).
- **Resend after negative CONTRL:** PRODAT only. The operator pastes corrected raw EDIFACT of at most 256 KiB (`app/admin/ediel/prodat-recovery/actions.ts:44-47`). UTILTS and acks have no path.
- **Outbox:** "send single" works only on prepared/queued items (`supabase/schema.sql:59257+15`). Ediel `delivery_uncertain` items are view-only.
- **Alarms:** administrator alarms are a page the operator must open, per company (`lib/ediel/transport/exception/administratorAlarms.ts:43-63`). The repo has no email, Slack or pager channel.

**Actions missing for daily operation:**
- assign an inbound message or unresolved item to a tenant;
- requeue blocked or failed outbox items;
- resolve Ediel `delivery_uncertain`;
- correct UTILTS;
- close unresolved items;
- push alerts;
- publish a trust authority, a scoped capability or an ombud relation.

The last one matters because readiness blocks on open unresolved items and failed messages (`productionReadiness.part-2.ts:956-980`), yet operators cannot clear the former.

## 3b. Certificates

- **Receiver certificates:** fetched from Expisoft over plain LDAP on port 389 (`lib/ediel/security/expisoftCertificateDirectory.ts:45-58,426`). Refresh is reactive (only already-flagged grid owners). A renewed counterparty certificate still needs a new trust-authority version from the DB role.
- **CRL:** besides A-CRL-HAMTNING, the CRLs live inside the immutable authority row. Svk's CRL is valid 24 h, so a new authority version would be needed per tenant × counterparty at least daily. Nothing monitors CRL `nextUpdate`.
- **Own key:** read as a P12 from environment variables; several keys are loaded side by side, so overlap during rotation works (`lib/ediel/security/privateCertificateStore.ts:167-199,227-233`). But rotation means an env change plus a redeploy, and a redeploy invalidates all scoped evidence. Nothing monitors own-certificate expiry.
- **OpenSSL dependency:** the trust check shells out to the `openssl` CLI with no fallback (`lib/ediel/security/certificateTrust.ts:69-71`; `previousCrl.ts:41`). Encryption does fall back to node-forge (`lib/ediel/transport/index.part-1.ts:361-376`). If the Vercel runtime has no `openssl` binary, every encrypted send is held. I did not verify this, and no health probe checks it.

## 4. Test and verification paths

- **TGT/AGT gating is per company, role and family** (`lib/ediel/testing/environmentGate.ts:39-60`). Blockers when run for a supplier behind the ombud:
  - the test mailbox is never polled by cron, only by the manual button (`app/admin/inbound-mail/actions.ts:80-96`);
  - AGT requires the UNB sender to be the tenant's own actor ID and has no transport-agent awareness (`lib/ediel/testing/agtRuntime.ts:299-317`), so it cannot test the 21660 envelope used in production;
  - test-environment encrypted sends need a trust authority, and negative fixtures need the NOLOGIN fixture role.
  - Known: A-TESTFLAGGA-KORR, G-PROVREGISTER.
- **Native CI:**
  - Runs only on PRs matching path filters, and mostly behind owner labels ("HOLD"). Nothing runs on push or on a schedule (`.github/workflows/ediel-recovery-native.yml:3-13`; `ediel-z01-supplier-native.yml:18-24`).
  - Fixtures are single-tenant. They swap 21660 for a fixture sender and create at most one transport relation (`scripts/ediel-source-owner-native.test.ts:178,536`).
  - No test has two tenants behind one ombud.

## 5. Data and retention

- **Ediel raw files and acks:** deleted only through a signed, per-message decision and review (`20261001000700_…sql:1-3`). Nothing deletes automatically, so the 30-day minimum in T §7.7.1 holds by default. However, the purge path enforces no time floor and there is no maximum (GDPR storage limitation). IMAP mail is never deleted or moved.
- **GDPR purge** (`20261208300000`): its candidates cover customer, billing and metering tables only, so there is no conflict with the Ediel exchange log. Two points: the migration is dated tomorrow (2026-12-08), and its strict role preflight (`:39-56`) aborts if role memberships differ.
- **Engine version:** pinned to `20260713100000-…` in a bootstrap file, not a migration (`supabase/bootstrap/20260815_current_ediel_engine_schema_version_prerequisite.sql:1-8`), and duplicated in TS (`lib/ediel/certificationEvidence.ts:5`). Rule fixes will not force re-certification. Bumping the version voids every tenant's evidence at once, and must be done in both places.

## 6. Runtime

- **Required environment variables:** `EDIEL_AUTOMATION_ACTOR_USER_ID`; `CRON_SECRET`/`EDIEL_*_CRON_SECRET`; `EDIEL_SMTP_*`; `EDIEL_EMAIL_PROVIDER=strato` (Resend is refused, `lib/ediel/mailReadiness.ts:132-141`); IMAP settings; P12 and password; `VERCEL_GIT_COMMIT_SHA` (missing → every scoped send is held, `scopedCapabilityReadiness.ts:21-25`); `GRIDEX_EDIEL_DURABLE_E66=1` for chunked E66 processing.
- **SMTP/IMAP:** Strato at 465 with no throttling. Strato's sending and quota limits are not verified.
- **Size limits:** MIME over 25 MiB or 256 parts goes to quarantine (`lib/inbound-mail/mimeStructure.ts:92`). Validation evidence is capped at 8 MiB for UTILTS and 256 KiB for PRODAT (`lib/ediel/core/receivedSourceValidationEvidence.ts:33`).
- **Deploys:** main does not auto-deploy (`vercel.json:5`).

## Ranked blockers

**Must fix before go-live**
1. **Scoped capability gate:** nothing writes the release receipt, capability rows or scoped evidence, and the gate is bound to the release SHA, so every deploy, including the rule fixes, stops PRODAT/UTILTS for all tenants.
2. **Ombud onboarding:** the ombud relation and tenant identity tables have no app path, so each new supplier needs SQL.
3. **Certificate trust authority:** NOLOGIN publisher, per tenant × counterparty, immutable with embedded CRLs. It blocks all encrypted PRODAT, in production and in AGT.
4. **LIMITED_PILOT trap and blocked acks:** sends stop after the first sent message, a tenant that is not live gets no acks, and blocked items are never requeued.
5. **Automation actor membership:** not checked per tenant; a missing membership fails every send with 42501.
6. **No alerting:** nothing reports cron failures, poll staleness, or certificate, CRL or authority expiry.
7. **AGT/TGT behind the ombud cannot run as production will:** no test-mailbox cron, no 21660 envelope in AGT, negative fixtures DB-only.
8. **`openssl` CLI on Vercel:** must be confirmed, since the trust check has no fallback.

**Should fix**
1. No `maxDuration` or time budget on the Ediel crons; a killed run holds the mailbox lease for 30 minutes.
2. Missing operator actions: assign tenant, requeue, resolve unresolved items, Ediel delivery-uncertain, UTILTS correction.
3. Readiness blocks on failed or unresolved items that operators cannot close.
4. Cron cadence makes the 3-minute CONTRL target impossible.
5. IMAP is never cleaned up and SMTP is not throttled.
6. Native CI does not run on main and has no multi-tenant ombud tests.
7. Retention has no floor and no maximum.
8. The engine version is pinned and lives only in a bootstrap file.
9. Receiver-certificate refresh is only reactive.
10. `platformGoLive` hides read errors.

**Not verified:**
- the Vercel plan and whether Fluid compute is on;
- whether the runtime has the `openssl` binary;
- Strato's sending limits;
- that ack messages end in status `sent`, which is what trips LIMITED_PILOT.