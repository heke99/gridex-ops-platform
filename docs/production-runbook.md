# Gridex Ops Platform — Production Runbook

Verified against the codebase 2026-07-03 (production readiness audit).

## 1. Deployment

- Hosting: Vercel (Next.js 16, `npm run build` = `next build --webpack`).
- Database: Supabase Postgres (service role server-side only; RLS on tenant tables).
- Deploy steps: merge to `main` → Vercel production deploy → run
  `docs/staging-smoke-test-checklist.md` steps marked "post-deploy" →
  watch dashboards for 30 minutes.
- Migrations: apply via Supabase in **timestamp order** after the base trilogy;
  see §2. Always apply on staging first and read every `NOTICE`.

## 2. Migration ordering (important)

`supabase/migrations` contains 13 non-timestamped legacy foundation files. On a
fresh database apply in this order **before** the timestamped set:

1. `01_db1_schema_repair_core_helpers_and_canonical_tables.sql`
2. `02_db1_operations_ediel_billing_dedupe_and_storage.sql`
3. `03_db1_backfill_functions_rls_reports_and_finish.sql`
4. `ediel_rules.sql`
5. `Batch 1+2.sql`, `batch 3.sql`, `batch 4+5+6.sql`
6. (db2/db2b files only as part of the controlled reconciliation procedure)

Then all `YYYYMMDDHHMMSS_*.sql` in order. `npm run db:migrations:check` verifies
no duplicate versions. The production database already has all of these; do not
rename the legacy files.

## 3. Cron matrix (vercel.json)

The table lists the committed UTC cron schedules. [vercel.json](../vercel.json)

| Path | Cron (UTC) | Lock / idempotency | Notes |
| --- | --- | --- | --- |
| `/api/internal/inbound-mail/cron?environment=production` | `0-58/2 * * * *` | mailbox lease 120 s with heartbeat; job claim RPC `claim_inbound_processing_jobs` (SKIP LOCKED), released after 6 min | batch 10 mailboxes / 200 msgs |
| `/api/internal/inbound-mail/cron?environment=test` | `3-58/5 * * * *` | same lease and job claim as production | environment gate: a test original is only stored and acknowledged, never a business effect |
| `/api/ediel/outbox/process` | `1-59/2 * * * *` | claim RPC / CAS `prepared→sending`; `lock_key` upsert; stale `sending` → `delivery_uncertain` (10 min) | batch 25, 4 lanes (`EDIEL_OUTBOX_LANES`), 100 s admission |
| `/api/internal/email/outbox/process` | `2-57/5 * * * *` | `queued→processing` + `lock_token`; stale 15 min → `delivery_uncertain` | retry ≤5, auth mails 1 |
| `/api/internal/manual-email/outbox/process` | `* * * * *` | `queued→sending` claim; stale 15 min → `delivery_uncertain` (hardening 2026-07-03) | retry ≤5, every minute |
| `/api/internal/manual-inbound/cron?environment=production` | `* * * * *` | mailbox lock + poll-interval throttle (2026-07-03) | GX-FIR replies only, every minute |
| `/api/cron/pricing/spot-prices` | `15 * * * *` | upsert by (area, date) | hourly at minute 15 |
| `/api/cron/pricing/spot-settlement` | `35 3 * * *` | month and price-area transaction lock | per-area result in `settlements` and `failed_areas` |
| `/api/cron/ediel/actor-readiness?mode=full` | `25 2 * * *` | full readiness sweep |  |
| `/api/cron/ediel/actor-readiness?mode=gates` | `17 * * * *` | hourly gate readiness per company and environment; writes `ediel_company_gate_readiness` and the self-test for the current capability fingerprint |  |
| `/api/cron/ediel/drift-alarms?environment=production` | `6-56/10 * * * *` | one open alarm per (company, environment, kind, key) in `ediel_drift_alarms`; also purges operational logs inside the bounds in `ediel_retention_bounds` | production only: test originals have no business effects to alarm on |
| `/api/cron/ediel/ack-deadlines` | `* * * * *` | status compare-and-set per timer; one notice per (company, message, missing receipt) by unique index | every minute: the critical level is five minutes before the deadline, so a five-minute sweep could notify at the deadline itself. The customer-operations cron still runs the same sweep. HTTP 503 when `GRIDEX_AUTOMATION_USER_ID` is not valid |
| `/api/cron/ediel/alarm-mail` | `* * * * *` | transaction lock; one receipt per alarm (`ops_alarm_mails`), written with the outbox row | internal alarm e-mail through `tenant_email_outbox` (type `ops.alarm`). Critical alarms and alarms due within ten minutes are sent at once; the others are gathered to at most one mail per company and recipient every five minutes. HTTP 503 when the platform sender is missing or the queue cannot be read |
| `/api/cron/ediel/crl-refresh` | `* * * * *` | one saved list per source and content; a list is fetched once per address and run | CRL snapshot refresh (allowlisted CDP hosts via `EDIEL_CRL_ALLOWED_HOSTS`). A list is fetched every minute from three minutes before its nextUpdate until 15 minutes after it, then every tenth minute. A source without a saved list is tried every minute. The lists of the approved issuers (EDIEL CA v2 and v3) are also fetched once a day when they last longer; a failed early fetch is repeated hourly and the saved list stays in use. The migration `20261228200000` must be applied before this code: without it every source is fetched every minute. Failure keeps the previous CRL and writes an alarm row at the first failure and at most once per hour |
| `/api/cron/ediel/crl-source-proposals` | `37 4 * * *` | daily system proposals of CRL sources from the CDPs of active stored certificates (host allowlist `EDIEL_CRL_ALLOWED_HOSTS`, authenticated with `CRON_SECRET`); an authorized person approves or rejects each proposal before it is published |  |
| `/api/cron/ediel/recipient-checks` | `4-59/5 * * * *` | one open row in `gridex_certificate_trust.recipient_checks` (unique index, released after ten minutes) | checks the grid owners of the current registry publication one at a time, at most eight per run, as the superadmin who approved a current issuer. Does nothing without an approved issuer or when that person is no longer an active superadmin. A held grid owner is tried again once a day. The directory limit of one search per address and hour is unchanged |
| `/api/cron/ediel/recipient-certificate-refresh` | `49 3 * * *` | proactive lookup of receiver encryption certificates expiring within 30 days |  |
| `/api/internal/webhooks/dispatch` | `0-55/5 * * * *` | `webhook_deliveries` status transitions, unique idempotency_key | max 8 attempts |
| `/api/internal/customer-operations/cron` | `1-56/5 * * * *` | job claim locks; guarded status transitions | also resumes stuck intents |
| `/api/internal/system/health` | `35 2 * * *` | read-only checks | returns a JSON health result |
| `/api/internal/platform/grid-areas/import/cron` | `2-52/10 * * * *` | import cursor |  |
| `/api/cron/billing/monthly` | `20 */6 * * *` | pricing run locks + immutability triggers | every six hours at minute 20 |
| `/api/cron/billing/invoice-export-retry` | `8-53/15 * * * *` | guarded retry statuses, `invoice_export_attempts` audit | never retries `configuration_error` |
| `/api/cron/billing/invoice-file-reconciliation` | `4-54/10 * * * *` | period lock reconciliation of stored invoice files | HTTP 503 unless `outcome: completed` |
| `/api/cron/billing/invoice-dispatch-period` | `7-57/10 * * * *` | invoice dispatch period locks | HTTP 503 on `failed` or `deferred` |
| `/api/cron/analytics/daily` | `45 3 * * *` |  |  |
| `/api/cron/analytics/monthly` | `50 4 1 * *` |  |  |
| `/api/cron/forecast/run` | `5 4 * * 1` |  |  |
| `/api/cron/metering/deadline` | `0 7,8 * * *` | Recheck missing series at 09 Stockholm. The other UTC invocation skips. | Check failed companies and retry during the local 09 hour. No outbound requests. |
| `/api/cron/data-quality/scan` | `25 3 * * *` |  |  |
| `/api/cron/reconciliation/daily` | `10 5 * * *` |  |  |
| `/api/cron/reconciliation/end-to-end` | `30 5 * * *` |  |  |
| `/api/cron/gdpr/customer-data-purge` | `40 1 * * *` | automation lock `gdpr:customer-data-purge:daily`; per-company advisory lock in DB; file claim/lease, `deleted` only after verified removal | per company: purge then file job; kill switch `CUSTOMER_DATA_PURGE_ENABLED=1`, `CUSTOMER_DATA_PURGE_DRY_RUN=1`, actor `CUSTOMER_DATA_PURGE_ACTOR_USER_ID` = `7e5e0000-0000-4000-8000-00000000d0a1` (dedicated non-login system account, migration `20261207500000_customer_data_purge_system_actor.sql`). Response: 200 when every company is `complete` (no pending/failed/deleting file rows per `gridex_customer_data_purge_file_outstanding_v1`); 207 with `incomplete_count`/`failed_count` otherwise, also in dry-run while files are queued. `failed` with exhausted (attempts ≥ 4) or lease-less `deleting` rows needs an operator; it repeats daily until resolved |
| `/api/cron/gdpr/ai-retention` | `45 1 * * *` | `gridex_ai_retention_v1` locks due imports per company with `FOR UPDATE SKIP LOCKED` | Preview by default. Purges only eligible AI list data when `AI_RETENTION_ENABLED=true` and `dry_run` is absent. Check the failed and held counts. |
| `/api/cron/gdpr/portal-retention` | `50 1 * * *` | automation lock `gdpr:portal-retention:daily`; per-company advisory locks in DB; notice idempotent per customer and grace anchor | per company: (b)/(c) purge, closure notices, then close ceased portal access (90 days after final invoice, 14 days after a sent notice); kill switch `PORTAL_RETENTION_ENABLED=1`, `PORTAL_RETENTION_DRY_RUN=1`, actor `PORTAL_RETENTION_ACTOR_USER_ID` = the system account `7e5e0000-0000-4000-8000-00000000d0a1` (#1298), with an active membership in every company; without an actor every company fails with `portal_retention_actor_not_configured` and nothing is deleted, sent or closed. Only that account gets the narrow exception in `gridex_ediel_retention.record_target_guard_v1`: rows in `customer_portal_api_access_logs` / `customer_portal_events` older than 12 months and unused, revoked/expired signature links older than 2 months, not under legal hold or processing restriction, are deleted and counted per table in the `portal_retention.purged` audit row. Any other actor gets `native_class_retention_required` for those tables; used/signed links are never deleted |
| `/api/cron/maintenance/test-customer-wipe-storage` | `20 3 * * *` | automation lock `maintenance:test-customer-wipe-storage`; claim/confirm in DB, idempotent | removes storage files queued by migration 20261207700000_wipe_flagged_test_customers; no-op when the queue is empty |
| `/api/internal/tenant-provisioning/cron` | `7-57/10 * * * *` |  |  |

Auth: all cron routes validate `Authorization: Bearer <CRON_SECRET>` (Vercel
injects it) or per-route secrets (`EDIEL_INBOUND_CRON_SECRET`,
`EMAIL_OUTBOX_CRON_SECRET`, `MANUAL_INBOUND_CRON_SECRET`, …) with
`timingSafeEqual`. **Accepted risk M8:** one shared `CRON_SECRET` unlocks all
jobs — set per-route secrets post-launch to reduce blast radius.

The system health endpoint returns HTTP 200 for a complete v5 result with no
blocking checks. A valid v5 warning remains HTTP 200 with `status: warning`.
An invalid or incomplete result returns HTTP 503 with `schema_ready: false`.
During rollout, if v5 is absent, the endpoint can return still-available v4 or
v3 diagnostics. Those results identify the selected `check_version`, set
`fallback: true` and use HTTP 503. A failed check inside an installed version
is reported against that version.
Each run writes one structured runtime log line with `event: "ops_health_run"`
(`checked_at`, `http_status`, `status`, `check_version`, `fallback`, counts and
the blocking/warning check keys, never check details). Read the daily 02:35 UTC
run in the deployment's Cron Jobs view and its runtime logs filtered on
`ops_health_run`. `/admin/system-health` performs its own live reads and is not a
record of the scheduled run.
The source RPC includes `workflow:missing_atomic_commit_marker` when the
provisioning-step relation exists in that schema.

## 4. Kill switches / pause controls (all server-side)

| Scope | Mechanism | Effect |
| --- | --- | --- |
| Whole tenant | `companies.status = 'paused' / 'suspended'` (`lib/tenant/governance.ts`) | `requireCompanyOperationalForWrites` blocks new operational writes; history readable |
| Website application intake | tenant pause above, or revoke/disable the website API key (`integration_api_clients.status`) | intake rejected with 401/403 |
| Customer email dispatch (tenant) | `company_email_settings.is_active=false` or `sender_mode='disabled'`; per-event `email_event_rules.enabled=false` | `getEffectiveSender` throws / event cancelled; queued rows preserved |
| Resend sending (platform) | remove/rotate `RESEND_API_KEY` (env) | provider throws safe error; outbox rows stay queued and retry later |
| Ediel outbound sending | `pauseProductionSendingAction` → `ediel_send_locks` + `ediel_production_status='paused'` | outbox claims blocked; queued messages preserved; inbound still received |
| Ediel first-send | `production_send_lock_enabled` on `ediel_actor_settings` | blocks first production send until approved |
| IMAP/inbound polling | set mailbox `is_active=false` (`ediel_mailboxes` / `manual_communication_mailboxes`) | poller skips mailbox; mail stays on server |
| Manual inbound parsing | deactivate manual mailbox (above) or pause tenant | replies stay unseen in mailbox |
| Automatic customer operation processing | tenant pause; jobs go `needs_review` on repeated failure | no double-processing |
| Metering ingestion | Ediel pause (inbound business handling stops at review for paused tenants) | raw messages preserved |
| Invoice generation/export | billing cron secrets + `invoice_export_items` status guards; sent-invoice protection triggers | `configuration_error` never auto-retries |
| Legal mail | `block_legal_mail_when_unverified` | blocks legal/critical templates on unverified domain |
| Manual mail from Ediel address | `isEdielReservedSender` block (`MANUAL_EMAIL_ALLOW_EDIEL_SENDER` emergency override) | prevents transport mailbox misuse |

Disabling dispatch never deletes queued rows — outbox tables retain them for
resume. Disabled/paused states are visible on `/admin/system-health`, the
go-live page and company cards.

## 5. Logs and dashboards to watch (first 24h)

- Vercel: function errors / 5xx rate, cron execution logs
- Supabase: database CPU, connections, RLS errors in logs
- `/admin/system-health` — reconciliation checks ("Avstämningar (produktion)")
- `/admin/messages` + `/admin/ediel` — outbound blocked/failed counts, ACK SLA
- `tenant_email_outbox` / `manual_email_outbox` — `failed`, `delivery_uncertain`
- `ediel_inbound_poll_runs` — polling liveness (stale > 15 min = incident)
- `inbound_processing_jobs` — `failed` count
- `website_customer_applications` — `failed` / `partial` statuses
- `invoice_export_items` — `failed_retryable` backlog, `needs_review`

## 6. Known failure modes

See `docs/incident-response-runbook.md` for per-incident procedures. Summary:

- Duplicate submits → idempotency unique keys return stored responses (no 500)
- Worker crash mid-send → `delivery_uncertain` (email) / claim reclaim (Ediel)
- IMAP flag reset → re-fetch storm, deduped (see polling runbook)
- Provider outage (Resend/SMTP/IMAP) → outbox retries with backoff; monitor backlog
- Migration NOTICE about skipped unique index → pre-existing duplicates, clean
  up then create index manually (embedded queries in NOTICE)

## 7. Reprocessing rules (post-restore / post-incident)

- Never blind-resend `delivery_uncertain` email rows — check the provider by
  idempotency key first.
- Never reprocess inbound mail by clearing `\Seen` without understanding the
  dedupe consequences (safe for storage, costly for processing).
- After a database restore: run `supabase/sql/checks/production_consistency_checks.sql`,
  reconcile `ediel_outbox` rows in `sending` (they will resolve to
  `delivery_uncertain`), verify `invoice_export_items` against the provider
  before re-running export retries, and DO NOT re-run billing for locked months
  (immutability triggers will refuse; use the audited unlock RPC only after review).
- Ediel: verify the last sent interchange references against counterparty ACKs
  before releasing new outbound.
