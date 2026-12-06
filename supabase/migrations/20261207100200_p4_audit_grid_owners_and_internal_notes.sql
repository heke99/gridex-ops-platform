-- P4 steg 3 (ägarbeslut 2026-12-05): kritisk-rad-audit på de två masterdatatabeller som bara den äldre
-- log_masterdata_change() (masterdata_audit_log) täckte: grid_owners och customer_internal_notes.
-- Compare-or-create: saknas triggern skapas den; finns den krävs exakt definition och tgenabled='O'.
-- Den äldre triggern trg_*_audit lämnas orörd (avstängning först efter ≥30 dagar utan missar i produktionen,
-- se scripts/sql/p4-legacy-coverage-check.sql). Bokföringsfiltret för UPDATE finns i funktionen (20261207100100).
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $p4_masterdata_triggers$
DECLARE
  v_table text;
  v_expected text;
  v_trigger pg_trigger%ROWTYPE;
BEGIN
  PERFORM set_config('search_path', 'public, pg_catalog', true);
  IF to_regprocedure('public.gridex_audit_critical_row_change()') IS NULL
     OR (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_proc
          WHERE oid = 'public.gridex_audit_critical_row_change()'::regprocedure) IS DISTINCT FROM 'e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0'
     OR to_regclass('public.grid_owners') IS NULL OR to_regclass('public.customer_internal_notes') IS NULL THEN
    RAISE EXCEPTION 'p4_masterdata_triggers_prerequisites_missing';
  END IF;
  FOREACH v_table IN ARRAY ARRAY['grid_owners', 'customer_internal_notes'] LOOP
    v_expected := format('CREATE TRIGGER gridex_audit_%1$s AFTER INSERT OR DELETE OR UPDATE ON public.%1$s FOR EACH ROW EXECUTE FUNCTION gridex_audit_critical_row_change()', v_table);
    SELECT * INTO v_trigger FROM pg_trigger
     WHERE tgrelid = to_regclass('public.' || v_table) AND tgname = 'gridex_audit_' || v_table;
    IF NOT FOUND THEN
      EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR DELETE OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.gridex_audit_critical_row_change()',
                     'gridex_audit_' || v_table, v_table);
    ELSIF pg_get_triggerdef(v_trigger.oid) IS DISTINCT FROM v_expected OR v_trigger.tgenabled <> 'O' THEN
      RAISE EXCEPTION 'p4_masterdata_triggers_mismatch: %', v_table;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_trigger g
                    WHERE g.tgrelid = to_regclass('public.' || v_table) AND g.tgname = 'gridex_audit_' || v_table
                      AND g.tgenabled = 'O' AND pg_get_triggerdef(g.oid) = v_expected) THEN
      RAISE EXCEPTION 'p4_masterdata_triggers_missing: %', v_table;
    END IF;
  END LOOP;
END
$p4_masterdata_triggers$;
