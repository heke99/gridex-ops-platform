-- A01: ends_at is a civil date in one schema and a timestamptz in the other.
-- For date, AT TIME ZONE returns an instant. Its final ::date must resolve in
-- Stockholm too, in both the 60–90 day predicate and the returned ends_on.
-- For timestamptz the existing explicit Stockholm conversion remains unchanged.
-- Scope the zone to this RPC only, preserving its definition, ACL and search_path.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER FUNCTION public.gridex_list_due_contract_end_notices_v1(date, integer)
  SET TimeZone TO 'Europe/Stockholm';

COMMIT;
