-- TERM01.05: a supply/contract/price basis refusal (23514
-- billing_underlay_supply_contract_price_basis_required) for one contract in
-- gridex_store_billing_underlay_batch rolled back the whole company batch and
-- the run failed with no way to tell which contract to isolate.
--
-- The refusal now names its company and contract in DETAIL, exactly like the
-- existing PT409 billing_price_timeline_changed scope, so the underlay engine
-- can mark only that contract for review and re-send the remaining commands as
-- a new atomic batch. SQLSTATE, message, checks, config, owner and ACL are
-- unchanged; only the one RAISE statement gains DETAIL.
--
-- Fail closed: the body must be the exact current main/production body
-- (prosrc sha256 24da325a...) with exactly one occurrence of the statement, or
-- the already-forwarded body (re-apply is a no-op). Anything else aborts.
DO $term0105$
DECLARE
  v_fn constant regprocedure := 'public.gridex_store_billing_underlay(uuid,jsonb,jsonb,uuid)'::regprocedure;
  v_pre constant text := '24da325a8f33097bba221deece88be7d42bd3ad0d6343eca44f7f66beeab6240';
  v_old constant text := $old$ THEN RAISE EXCEPTION 'billing_underlay_supply_contract_price_basis_required' USING ERRCODE='23514'; END IF;$old$;
  v_new constant text := $new$ THEN RAISE EXCEPTION 'billing_underlay_supply_contract_price_basis_required' USING ERRCODE='23514',
  DETAIL=jsonb_build_object('companyId',p_company_id,'contractId',p_underlay->>'contract_id','reason','supply_contract_price_basis')::text; END IF;$new$;
  v_src text;
  v_sha text;
  v_def text;
  v_post text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_catalog.pg_proc p WHERE p.oid = v_fn;
  v_sha := encode(sha256(convert_to(v_src, 'UTF8')), 'hex');
  v_post := encode(sha256(convert_to(replace(v_src, v_old, v_new), 'UTF8')), 'hex');
  IF strpos(v_src, v_new) > 0 AND strpos(v_src, v_old) = 0 THEN
    RAISE NOTICE 'term0105: gridex_store_billing_underlay already scoped (%)', v_sha;
    RETURN;
  END IF;
  IF v_sha IS DISTINCT FROM v_pre
     OR (length(v_src) - length(replace(v_src, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'term0105_store_billing_underlay_precondition_failed: %', v_sha USING ERRCODE = '55000';
  END IF;
  v_def := pg_catalog.pg_get_functiondef(v_fn);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'term0105_store_billing_underlay_definition_failed' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
  SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') INTO v_sha FROM pg_catalog.pg_proc p WHERE p.oid = v_fn;
  IF v_sha IS DISTINCT FROM v_post THEN
    RAISE EXCEPTION 'term0105_store_billing_underlay_postcondition_failed: %', v_sha USING ERRCODE = '55000';
  END IF;
END
$term0105$;
