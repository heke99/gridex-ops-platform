-- OPS-1811C-11 variant: the invoice test center approval
-- (gridex_approve_invoice_test_item_v1) approved a first test invoice without
-- the correction-journal gate that ordinary first approval runs since
-- 20261124022800. A test invoice prepared before a journalled metering
-- correction (or an E66 mixed correction hold) could therefore be approved and
-- sent to the provider's TEST environment from a stale source. This patch adds
-- the same gate to the first-approval branch only; an approval stored earlier
-- is still returned unchanged as the immutable original.
-- Exact-predecessor guard: the patch applies only to the captured body and
-- verifies the installed body and unchanged function metadata afterwards.
DO $migration$
DECLARE p record; next_body text;
  old_0 constant text := $old_0$  v_audit_id := gen_random_uuid();
  v_now := clock_timestamp();$old_0$;
  new_0 constant text := $new_0$  -- OPS-1811C-11: same correction gate as ordinary first approval.
  PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company_id,ARRAY[v_item.billing_underlay_id]);

  v_audit_id := gen_random_uuid();
  v_now := clock_timestamp();$new_0$;
BEGIN
  SELECT oid,prosrc,pg_get_functiondef(oid) AS definition,to_jsonb(proc)-'prosrc' AS metadata,proowner,prosecdef
  INTO STRICT p FROM pg_proc proc WHERE oid=to_regprocedure('public.gridex_approve_invoice_test_item_v1(uuid,uuid,jsonb)');
  IF p.proowner IS DISTINCT FROM current_user::regrole OR p.prosecdef IS DISTINCT FROM TRUE
    OR encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') <> '5c33027935432a7060bd3e638b01a08268dcb5bac634ab08a56b03a2d1c94950'
    OR (SELECT count(*) FROM regexp_matches(p.prosrc,'v_audit_id := gen_random_uuid\(\);','g')) <> 1
  THEN RAISE EXCEPTION 'invoice_test_approval_correction_predecessor_required' USING ERRCODE='55000'; END IF;
  next_body:=replace(p.prosrc,old_0,new_0);
  EXECUTE replace(p.definition,p.prosrc,next_body);
  IF (SELECT to_jsonb(proc)-'prosrc' FROM pg_proc proc WHERE oid=p.oid) IS DISTINCT FROM p.metadata
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=p.oid) <> 'a74c5529a6f934a821a16133b576da769b725867bd3f1b6323bf6d73910656d1'
  THEN RAISE EXCEPTION 'invoice_test_approval_correction_install_failed' USING ERRCODE='55000'; END IF;
END
$migration$;
