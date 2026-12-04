-- Drift P6 (owner decision 2026-12-03): production carries the original
-- unconditional trigger received_sources_no_update_delete -> reject_mutation()
-- from 20260922095911 next to its renamed successor no_evidence_update_delete
-- -> gridex_ediel_retention.source_guard_v1() (20261001000699/00700). The
-- legacy trigger rejects every UPDATE/DELETE, including the qualified
-- tombstoned source-byte purge that the retention guard admits.
--
-- Guarded forward drop:
-- - the retention guard and the TRUNCATE guard must be installed exactly
--   as expected, otherwise abort (no protection is ever removed without the
--   successor guard in place);
-- - the legacy trigger is dropped only when it exists with exactly
--   reject_mutation() as BEFORE ROW UPDATE OR DELETE; any other shape aborts;
-- - where the legacy trigger is absent (replay, staging) this is a no-op.
-- Neither guard function, nor any other trigger, grant or policy, is changed.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $p6$
DECLARE
  rel regclass := to_regclass('gridex_received_sources.sources');
  legacy record;
BEGIN
  IF rel IS NULL THEN
    RAISE EXCEPTION 'received_sources_table_required';
  END IF;
  IF NOT EXISTS (
    SELECT FROM pg_trigger t
    WHERE t.tgrelid = rel AND t.tgname = 'no_evidence_update_delete' AND NOT t.tgisinternal
      AND t.tgfoid = 'gridex_ediel_retention.source_guard_v1()'::regprocedure::oid
      AND t.tgtype = 27 AND t.tgenabled = 'O'
  ) THEN
    RAISE EXCEPTION 'received_sources_retention_guard_required';
  END IF;
  IF NOT EXISTS (
    SELECT FROM pg_trigger t
    WHERE t.tgrelid = rel AND t.tgname = 'received_sources_no_truncate' AND NOT t.tgisinternal
      AND t.tgfoid = 'gridex_received_sources.reject_mutation()'::regprocedure::oid
      AND t.tgtype = 34 AND t.tgenabled = 'O'
  ) THEN
    RAISE EXCEPTION 'received_sources_truncate_guard_required';
  END IF;

  SELECT t.oid, t.tgfoid, t.tgtype INTO legacy
  FROM pg_trigger t
  WHERE t.tgrelid = rel AND t.tgname = 'received_sources_no_update_delete' AND NOT t.tgisinternal;
  IF legacy.oid IS NULL THEN
    RETURN;
  END IF;
  IF legacy.tgfoid IS DISTINCT FROM 'gridex_received_sources.reject_mutation()'::regprocedure::oid
     OR legacy.tgtype IS DISTINCT FROM 27::smallint THEN
    RAISE EXCEPTION 'received_sources_legacy_trigger_unexpected_shape';
  END IF;
  DROP TRIGGER received_sources_no_update_delete ON gridex_received_sources.sources;
END
$p6$;
COMMIT;
