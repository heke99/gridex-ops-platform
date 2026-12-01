-- API-90, API-119, API-129, API-135, API-165, API-166: targeted read indexes.
--
-- Each index matches one measured query shape whose existing plan scanned and
-- discarded most rows. Measurements are from an isolated Postgres 17 container
-- with 60 000 synthetic rows per table cloned from the schema snapshot
-- (EXPLAIN ANALYZE, shared buffers touched, same result rows before/after):
--
--   API-90  portal retention check: max(created_at) of a customer's tombstones
--           seq scan 741 -> index-only 4 blocks.
--   API-119 Staff support case list, first page ordered by created_at,id
--           1 790 -> 6 blocks.
--   API-129 stale webhook delivery / fan-out lock recovery updates
--           860 -> 2 and 994 -> 3 blocks.
--   API-135 platform admin "latest 30 API requests" without tenant prefilter
--           858 -> 3 blocks (also serves the time-based retention sweep).
--   API-165 Customer API metering values filtered by facility
--           1 579 -> 54 blocks (index-only once the visibility map is set).
--   API-166 portal monthly consumption v1 (customer set + month range)
--           391 -> 9 blocks; v2 join per customer/metering point 100 -> 6.
--
-- Tenant scope is unchanged: every tenant read keeps company_id as the leading
-- equality key. API-135's index serves a platform-admin-only, service-role read.
-- No RLS, grant or function body changes.
--
-- Style: like the existing index migrations this runs inside the migration
-- transaction, so CONCURRENTLY is intentionally not used.

-- record_tombstones is owned by gridex_ediel_retention_owner. The migration role
-- has SET (not INHERIT) on that role, as in production, so the index is created
-- as the owner and the migration role is restored inside the same transaction.
do $$
declare migration_role text := current_user;
begin
  if not exists (
    select from pg_class t join pg_namespace n on n.oid = t.relnamespace join pg_roles o on o.oid = t.relowner
    where n.nspname = 'gridex_ediel_retention' and t.relname = 'record_tombstones'
      and o.rolname = 'gridex_ediel_retention_owner' and not o.rolcanlogin
      and pg_has_role(migration_role, o.oid, 'SET')
  ) then
    raise exception 'record_tombstones_retention_owner_required' using errcode = '42501';
  end if;
  set local role gridex_ediel_retention_owner;
  create index if not exists record_tombstones_company_customer_created_idx
    on gridex_ediel_retention.record_tombstones (company_id, customer_id, created_at desc);
  execute format('set local role %I', migration_role);
end
$$;

create index if not exists customer_cases_support_page_idx
  on public.customer_cases (company_id, created_at desc, id desc)
  where (metadata ->> 'support_case') = 'true' and case_type = 'other';

create index if not exists webhook_deliveries_processing_locked_idx
  on public.webhook_deliveries (locked_at)
  where status = 'processing';

create index if not exists event_outbox_webhook_fanout_processing_locked_idx
  on public.event_outbox (locked_at)
  where status = 'processing'
    and destination_type = 'webhook'
    and destination_key = 'webhook_fanout_v1';

create index if not exists integration_api_requests_created_idx
  on public.integration_api_requests (created_at desc);

create index if not exists normalized_metering_values_portal_facility_keyset_idx
  on public.normalized_metering_values (company_id, customer_id, facility_id, period_start desc, id desc)
  where revision_status = 'current';

create index if not exists metering_values_portal_consumption_idx
  on public.metering_values (company_id, customer_id, metering_point_id, period_start)
  include (period_end, value_kwh)
  where is_current
    and revision_status = 'current'
    and direction = 'consumption'
    and value_kwh is not null;
