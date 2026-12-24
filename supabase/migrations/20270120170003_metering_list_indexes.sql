-- r4456: NY.42. Order candidates for the existing protected reads. The
-- original lock function still checks each candidate before it counts toward LIMIT.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Company list and billing control. The export also orders tied times by id.
CREATE INDEX metering_values_company_read_at_id_idx
  ON public.metering_values (company_id, read_at DESC, id ASC);

-- A customer's latest readings need not scan every other customer's values.
CREATE INDEX metering_values_customer_read_at_idx
  ON public.metering_values (company_id, customer_id, read_at DESC, id ASC);

-- The barrier prevents the outer sort from driving an ordered scan. Declare
-- the order here for list callers only. Keep the same lock predicate, barrier
-- and invoker rights as metering_values_readable_v1. Aggregates stay there.
CREATE VIEW public.metering_values_list_readable_v1
  WITH (security_barrier=true, security_invoker=true) AS
SELECT m.* FROM public.metering_values m
WHERE gridex_ediel_ack_replay.metering_value_readable_v1(m.company_id,m.id,'metering_values')
ORDER BY m.company_id, m.read_at DESC, m.id ASC;
REVOKE ALL ON public.metering_values_list_readable_v1 FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.metering_values_list_readable_v1 TO service_role;
COMMIT;
