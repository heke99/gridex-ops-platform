-- QB25 R9/R10 follow-up: the invoice file states the contract's notice period. A contract with the
-- period in days left the field empty, since only notice_months was read. The file is built from
-- the columns frozen when the invoice is approved, so the approval must freeze notice_days too.
--
-- public.gridex_approve_invoice_export_item_v1 compares the application's snapshot with the
-- locked rows. Its contract column list gets notice_days, the same as INVOICE_SNAPSHOT_COLUMNS in
-- lib/billing/invoiceApprovalSnapshot.ts. The lists must be equal, so this migration and that
-- code are deployed together (as 20261224281000); in between, an approval is refused with
-- invoice_approval_context_changed and nothing is written. Earlier approvals are replayed with
-- what they stored. Amounts, permissions, company scope and idempotency are untouched.
--
-- Base: the body of 20261224281000. The function is replaced only from exactly that body
-- (sha256 of pg_proc.prosrc), the anchor must occur exactly once, the result is pinned, and
-- signature, owner, SECURITY DEFINER, search_path, volatility and ACL are compared before and
-- after. Requires customer_contracts.notice_days (20261224620000).
begin;
set local lock_timeout = '3s';

create function pg_temp.gridex_invoice_notice_patch_v1(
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
    raise exception 'invoice_notice_days_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'invoice_notice_days_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from p_occurrences[v_index] then
      raise exception 'invoice_notice_days_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'invoice_notice_days_postimage_mismatch:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'invoice_notice_days_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'invoice_notice_days_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_invoice_notice_patch_v1(
  'public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)',
  '11c9e0fd09f11792f4f125fa45c2ac9f9910d60a928cb304320fb238b3631ef7',
  '80ce26527c9da802e734a6c0bd4cff035a63740dcae5807c46aaee9494b46e83',
  array[$r$'notice_months','auto_renew_enabled'$r$],
  array[$r$'notice_months','notice_days','auto_renew_enabled'$r$],
  array[1]
);

drop function pg_temp.gridex_invoice_notice_patch_v1(text, text, text, text[], text[], integer[]);

commit;
