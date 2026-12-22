-- FK-07 / N18: the information the law requires on the invoice (contact, energy sources, reference to the company's
-- public page, and so on) is frozen when the invoice is approved, so every channel prints the same text and a later
-- change in the company's settings never alters an approved invoice.
--
-- public.gridex_approve_invoice_export_item_v1 accepted exactly seven snapshot sections. It now also accepts the
-- optional section legal_information, in the fixed form written by lib/billing/invoiceLegalInformation.ts. Approvals
-- without the section are still accepted and replayed as before. The comparison with the locked rows, permissions,
-- company scope, amounts and idempotency are untouched.
--
-- Base: the body of 20261222863000. The function is replaced only from exactly that body, the anchor must occur
-- exactly once, the result is pinned, and signature, owner, SECURITY DEFINER, search_path, volatility and ACL are
-- compared before and after.
begin;
set local lock_timeout = '3s';

create function pg_temp.gridex_invoice_legal_patch_v1(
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
    raise exception 'invoice_legal_information_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'invoice_legal_information_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from p_occurrences[v_index] then
      raise exception 'invoice_legal_information_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'invoice_legal_information_postimage_mismatch:%:%', p_signature, encode(sha256(convert_to(v_new, 'UTF8')), 'hex') using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'invoice_legal_information_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'invoice_legal_information_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_invoice_legal_patch_v1(
  'public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)',
  '80ce26527c9da802e734a6c0bd4cff035a63740dcae5807c46aaee9494b46e83',
  '183175193f110b07ae743e0cfea08d58b6e2b6dcf63ac52bdc93e10a0343f216',
  array[$r$FROM jsonb_object_keys(v_snapshot) k)
        IS DISTINCT FROM ARRAY['contract','customer','distribution','metering_point','payment_terms','schema','site']::text[]$r$],
  array[$r$FROM jsonb_object_keys(v_snapshot) k WHERE k<>'legal_information')
        IS DISTINCT FROM ARRAY['contract','customer','distribution','metering_point','payment_terms','schema','site']::text[]
     OR (v_snapshot ? 'legal_information' AND coalesce(
          v_snapshot#>>'{legal_information,schema}'='gridex_invoice_legal_information_v1'
          AND v_snapshot#>>'{legal_information,page_url}' ~ '^https?://[^[:space:]]+/fakturainformation/[a-z0-9-]+$'
          AND jsonb_typeof(v_snapshot#>'{legal_information,lines}')='array'
          AND jsonb_typeof(v_snapshot#>'{legal_information,lines,0,text}')='string'
          AND length(v_snapshot->>'legal_information')<=20000,false) IS NOT TRUE)$r$],
  array[1]
);

drop function pg_temp.gridex_invoice_legal_patch_v1(text, text, text, text[], text[], integer[]);

commit;
