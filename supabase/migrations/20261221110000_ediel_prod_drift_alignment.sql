-- Align two pre-existing Gridex Ops Dev (production) drifts with the canonical
-- schema. Both are no-ops on a clean replay and on staging.
--
-- 1. Production carries a legacy CHECK on outbound_requests.status that the
--    canonical schema does not have. 20261219000100_ediel_z04l_estimated_watch
--    writes 'waiting_attention' (only in rule mode 'aktiv'). Keep validation and
--    add exactly that value. An unexpected definition stops the migration.
-- 2. activate_customer_supply_v1 runs with search_path=public in production but
--    pg_catalog canonically (identical body, fully qualified references).
DO $drift$
DECLARE def text;
BEGIN
 SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_catalog.pg_constraint c
  WHERE c.conrelid='public.outbound_requests'::regclass AND c.conname='outbound_requests_status_check';
 IF def IS NULL OR position('waiting_attention' IN def)>0 THEN RETURN; END IF;
 IF def IS DISTINCT FROM 'CHECK ((status = ANY (ARRAY[''queued''::text, ''prepared''::text, ''sent''::text, ''acknowledged''::text, ''failed''::text, ''cancelled''::text])))' THEN
  RAISE EXCEPTION 'outbound_requests_status_check_unexpected_definition: %', def;
 END IF;
 ALTER TABLE public.outbound_requests DROP CONSTRAINT outbound_requests_status_check;
 ALTER TABLE public.outbound_requests ADD CONSTRAINT outbound_requests_status_check
  CHECK (status = ANY (ARRAY['queued','prepared','sent','acknowledged','failed','cancelled','waiting_attention']));
END $drift$;

ALTER FUNCTION public.activate_customer_supply_v1(uuid, uuid, uuid, date, uuid, text) SET search_path TO pg_catalog;
