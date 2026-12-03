-- API-96: index the support message hourly quota lookup.
--
-- public.gridex_add_customer_support_message_v1 counts a customer's
-- 'support_customer_message' events in the last hour (LIMIT 150) while the
-- customer's quota guard row is locked. The only customer index was
-- (customer_id), so Postgres walked every event of the customer. Measured in an
-- isolated PG17 container with 60 000 synthetic events for one customer, five
-- recent messages, generic and custom plans: 953 -> 4 shared buffers, same count.
-- A shorter quota query also shortens the time the guard row stays locked.
--
-- Tenant scope: company_id and customer_id remain the leading equality keys.
-- No function, RLS or grant changes. Runs inside the migration transaction like
-- the existing index migrations, so CONCURRENTLY is intentionally not used.

create index if not exists customer_case_events_support_message_quota_idx
  on public.customer_case_events (company_id, customer_id, created_at)
  where event_type = 'support_customer_message';
