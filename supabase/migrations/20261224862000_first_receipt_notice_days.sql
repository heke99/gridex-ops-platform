-- QB25 R9/R10 follow-up: the price receipt of a contract carries its notice period, but the two
-- commands that build the FIRST receipt of a contract without one (a one-off or intake
-- contract) only wrote notice_months:
-- - public.gridex_prepare_signature_before_record_retention_v1 (sent for online signing), and
-- - public.gridex_finalize_admin_imported_signed_agreement_v1 (signed agreement imported).
-- A contract with its notice period in days therefore got a receipt, and a signing page and
-- signed document built from it, without any notice period at all. A date was never computed
-- from the receipt: the end date comes from customer_contracts.
--
-- Both receipts now carry notice_days next to notice_months, straight from the contract. The
-- unit the contract does not use is null and is removed by the existing jsonb_strip_nulls, so
-- a receipt of a contract in months is byte for byte what it was. Nothing is converted and
-- stored receipts are not rewritten. Permissions, company scope, idempotency, pricing and
-- evidence are untouched.
--
-- Base: the bodies of 20261224551000. A function is replaced only from exactly that body
-- (sha256 of pg_proc.prosrc), the anchor must occur exactly once, the result is pinned, and
-- signature, owner, SECURITY DEFINER, search_path, volatility and ACL are compared before and
-- after. Requires customer_contracts.notice_days (20261224620000).
begin;
set local lock_timeout = '3s';

create function pg_temp.gridex_notice_receipt_patch_v1(
  p_signature text,
  p_preimage text,
  p_postimage text,
  p_anchors text[],
  p_replacements text[],
  p_occurrences integer[]
) returns void
language plpgsql
as $patch$
declare
  v_oid oid := to_regprocedure(p_signature);
  v_body text;
  v_new text;
  v_definition text;
  v_before jsonb;
  v_after jsonb;
  v_index integer;
  v_found integer;
begin
  if v_oid is null then
    raise exception 'contract_notice_receipt_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'contract_notice_receipt_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from p_occurrences[v_index] then
      raise exception 'contract_notice_receipt_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'contract_notice_receipt_postimage_mismatch:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'contract_notice_receipt_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'contract_notice_receipt_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_notice_receipt_patch_v1(
  'public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)',
  '45b4554d18046c50ecaba2309bdba88736aa779df1086f7da0e55dafc5d5c5a0',
  '7b296c6f3ef1db9e2c509d8c76675bf3da4e49dabbe6817d4a1dc8321ab3d59e',
  array[$r$      'notice_months',v_contract.notice_months,
      'starts_at',$r$],
  array[$r$      'notice_months',v_contract.notice_months,
      'notice_days',v_contract.notice_days,
      'starts_at',$r$],
  array[1]
);

select pg_temp.gridex_notice_receipt_patch_v1(
  'public.gridex_finalize_admin_imported_signed_agreement_v1()',
  '13c9db38a7bb40ccede19f9a3052d581c9470d9353f72ae142253896a149bf78',
  '14091f97ba90eb1e084b7fbf4feb71544b15fddcdf3fa9aa1b68f1dea9a854e4',
  array[$r$      'notice_months', v_contract.notice_months,
      'starts_at',$r$],
  array[$r$      'notice_months', v_contract.notice_months,
      'notice_days', v_contract.notice_days,
      'starts_at',$r$],
  array[1]
);

drop function pg_temp.gridex_notice_receipt_patch_v1(text, text, text, text[], text[], integer[]);

commit;
