-- QB23 (owner decision 2026-12-20, "Alla kundmejl"): every e-mail to a customer
-- goes only from the company's own verified domain and sender address, never
-- from the platform sender. A customer mail of a company without a verified
-- sender is held, not sent (lib/email/sendCompanyEmail.ts, lib/email/emailOutbox.ts,
-- lib/email/verifiedSenderHold.ts):
--
--   * communication_logs keeps the idempotency key with status 'blocked'
--     (allowed since 20260613090000) and metadata.blocked_reason
--     'verified_sender_required';
--   * tenant_email_outbox keeps the rendered mail with status
--     'blocked_tenant_state' (allowed since 20260802015000), blocked_reason
--     'verified_sender_required' and no from address. Past the 14-day release
--     cut-off the reason becomes 'verified_sender_required_expired' and the
--     mail is listed for staff instead of being sent automatically.
--
-- This migration adds only what the hold needs to stay exact and cheap:
--
--   1. one open operator task per company "Verifiera avsändardomänen –
--      kundmejl stoppas" (task_type email_verified_sender_required), enforced
--      by a partial unique index over the open statuses of
--      lib/operations/types.ts (open, in_progress, blocked);
--   2. one post task per held legal or critical mail (task_type
--      email_held_legal_post_required), unique per company and
--      metadata->>'heldMailKey';
--   3. partial indexes for the held rows: per company (release oldest first,
--      the banner count) and the bounded cross-company scan of the worker;
--   4. a comment on company_email_settings.fallback_allowed: the column is kept
--      (no destructive change) and now governs internal and staff mail only.
--
-- No row is changed, no constraint is relaxed, no grant or policy is touched.
-- Both task types are new, so the unique indexes cannot meet duplicates.
-- Forward-only.
begin;
set local lock_timeout = '3s';

create unique index if not exists customer_operation_tasks_verified_sender_open_uidx
  on public.customer_operation_tasks (company_id)
  where task_type = 'email_verified_sender_required'
    and status in ('open', 'in_progress', 'blocked');

create unique index if not exists customer_operation_tasks_held_legal_mail_post_uidx
  on public.customer_operation_tasks (company_id, (metadata->>'heldMailKey'))
  where task_type = 'email_held_legal_post_required';

create index if not exists tenant_email_outbox_verified_sender_held_company_idx
  on public.tenant_email_outbox (company_id, created_at)
  where status = 'blocked_tenant_state'
    and blocked_reason in ('verified_sender_required', 'verified_sender_required_expired');

create index if not exists tenant_email_outbox_verified_sender_held_scan_idx
  on public.tenant_email_outbox (created_at)
  where status = 'blocked_tenant_state'
    and blocked_reason = 'verified_sender_required';

comment on column public.company_email_settings.fallback_allowed is
  'Owner decision 2026-12-20: governs internal and staff mail only (for example the sender test mail and the company''s own admin copy). Customer mail is never sent from the platform sender; without a verified sender it is held until the domain is verified.';

commit;
