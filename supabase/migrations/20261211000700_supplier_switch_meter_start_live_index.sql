-- LIFE-04: a rejected, failed or cancelled supplier switch must not block a new
-- switch for the same metering point and start date.
--
-- ux_switch_company_meter_start_contract (db1 dedupe) covered every status. The
-- application writes the agreement as metadata.contract_id, so the
-- customer_contract_id part of the key is always '' and the key is effectively
-- (company, metering point, start date). After a negative grid-owner answer or
-- a withdrawal the open-switch lookup no longer finds the old row and creates a
-- new one; a move-in or a fixed requested date then fails with 23505.
--
-- The replacement keeps the same key with company_id first (F-8) and still
-- forbids two live or completed switches for one metering point and start date.
-- Only closed, unsuccessful requests are left outside it. The predicate is
-- narrower, so rows that satisfied the old index satisfy the new one. Both
-- statements run in the migration's transaction; lock_timeout makes the build
-- fail fast instead of queueing behind live writers. Donor 44ecb4023.

SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX IF NOT EXISTS ux_switch_company_meter_start_contract_live
  ON public.supplier_switch_requests USING btree (
    company_id, metering_point_id, requested_start_date,
    COALESCE((metadata ->> 'customer_contract_id'::text), ''::text)
  )
  WHERE metering_point_id IS NOT NULL
    AND requested_start_date IS NOT NULL
    AND status <> ALL (ARRAY['rejected'::text, 'failed'::text, 'cancelled'::text, 'cancelled_before_start'::text]);

DROP INDEX IF EXISTS public.ux_switch_company_meter_start_contract;
