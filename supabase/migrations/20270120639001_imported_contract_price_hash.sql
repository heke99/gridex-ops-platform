BEGIN;
SET LOCAL lock_timeout='5s';

-- Bind only future imports, in the same statement as the receipt pointer.
-- Keep the existing function identity, grants, actor gate and import checks.
DO $migration$
DECLARE
  target oid:=to_regprocedure('public.gridex_finalize_admin_imported_signed_agreement_v1()');
  definition text;
  bind_at CONSTANT text:=$a$  v_snapshot := v_price.snapshot_json;
  update public.customer_contracts
  set contract_price_snapshot_id = v_snapshot_id,$a$;
  check_at CONSTANT text:=$a$  if v_contract.contract_price_snapshot_id is distinct from v_price.id$a$;
  event_at CONSTANT text:=$a$  v_event := public.gridex_record_customer_contract_event_v1($a$;
  anchor text;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid=target) IS DISTINCT FROM 'faa2967e0d9463e78c413e351af66991' THEN
    RAISE EXCEPTION 'imported_contract_price_hash_predecessor_required' USING ERRCODE='55000';
  END IF;
  definition:=pg_catalog.pg_get_functiondef(target);
  FOREACH anchor IN ARRAY ARRAY[bind_at,check_at,event_at] LOOP
    IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN
      RAISE EXCEPTION 'imported_contract_price_hash_anchor_required' USING ERRCODE='55000';
    END IF;
  END LOOP;
  definition:=replace(definition,bind_at,$guard$  if v_price.snapshot_json is null
     or v_price.snapshot_hash is distinct from encode(extensions.digest(convert_to(v_price.snapshot_json::text,'UTF8'),'sha256'),'hex')
     or (v_contract.snapshot_hash is not null and v_contract.snapshot_hash is distinct from v_price.snapshot_hash) then
    raise exception using errcode='23514',message='admin_signed_contract_import_price_hash_conflict';
  end if;
$guard$||bind_at||$set$
      snapshot_hash = v_price.snapshot_hash,$set$);
  definition:=replace(definition,check_at,check_at||$verify$
     or v_contract.snapshot_hash is distinct from v_price.snapshot_hash$verify$);
  definition:=replace(definition,event_at,$signed$  if v_contract.contract_price_snapshot_id is distinct from v_price.id
     or v_contract.price_snapshot is distinct from v_price.snapshot_json
     or v_contract.snapshot_hash is distinct from v_price.snapshot_hash
     or v_contract.signature_snapshot->>'pricing_snapshot_sha256' is distinct from v_price.snapshot_hash then
    raise exception using errcode='23514',message='admin_signed_contract_import_receipt_changed_after_normalization';
  end if;

$signed$||event_at);
  EXECUTE definition;
END $migration$;

COMMIT;
