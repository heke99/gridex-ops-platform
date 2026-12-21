-- Follow-up to 20261219550000 (same bug class as 20261219540000): the first
-- day written for a contract's price receipt and for a one-off contract's
-- offer was current_date, the UTC date in a Supabase session. Between 00:00
-- and 01:00 (winter) or 02:00 (summer) Stockholm time it was the day before
-- the Stockholm day, so a contract created, edited, sent for signing or
-- imported then got a price receipt (contract_price_snapshots.valid_from) and a
-- one-off offer (gridex_prepare_manual_contract_binding) valid from the
-- previous day, and the signed-agreement import compared an existing receipt
-- with that UTC date. customer_contracts.starts_at and ends_at are date
-- columns, so their own ::date casts were already the Stockholm day and are
-- not changed.
--
-- Every current_date in these five functions becomes the Stockholm day
-- (now() at time zone 'Europe/Stockholm')::date; nothing else changes:
--   gridex_prepare_manual_contract_binding        2 (one-off offer opens today)
--   gridex_create_internal_customer_contract_v1   1 (receipt first day)
--   gridex_edit_unsigned_customer_contract_v1     2 (one-off offer, receipt)
--   gridex_prepare_signature_before_record_retention_v1  2 (one-off offer, receipt)
--   gridex_finalize_admin_imported_signed_agreement_v1   4 (one-off offer,
--     receipt check, receipt)
-- The one-off offer and the receipt keep one calendar with the offer window of
-- 20261219550000, which must run first (a one-off offer valid from the
-- Stockholm day is sellable on that day only after it).
--
-- Bodies: production (supabase/schema.sql) for the first four and the result
-- of 20261219530000 for the signing core. Each function is replaced only from
-- its exact current body (sha256 of pg_proc.prosrc), each anchor must occur
-- exactly as often as listed, the resulting body is pinned, and signature,
-- owner, SECURITY DEFINER, search_path, volatility and ACL are compared
-- before and after (CREATE OR REPLACE from pg_get_functiondef). A body changed
-- elsewhere, including this migration's own result, stops the migration.
-- Existing receipts and offers are not rewritten.
begin;
set local lock_timeout = '3s';

create function pg_temp.gridex_stockholm_day_patch_v1(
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
    raise exception 'contract_stockholm_day_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'contract_stockholm_day_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from p_occurrences[v_index] then
      raise exception 'contract_stockholm_day_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'contract_stockholm_day_postimage_mismatch:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'contract_stockholm_day_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'contract_stockholm_day_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_stockholm_day_patch_v1(
  'public.gridex_prepare_manual_contract_binding(uuid,jsonb,jsonb,uuid)',
  'dbf492dbb0887519d2683a2442aca9b5c51dfcaf74899fb6ea26a398176b745a',
  '4230df5fceb87a23a62f17deb36c6590b8dba110ad305d29a706ed5bea230b10',
  array['current_date'],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[2]
);

select pg_temp.gridex_stockholm_day_patch_v1(
  'public.gridex_create_internal_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,uuid)',
  'f02e5a0ca869a7b6a7f266e1e1c9bf72faee72a55ce9f8c76386d064f75c5e14',
  'b8839da97506af0f9ab868f2796a4bab1c5b07ca0d944c14816f538127f72833',
  array['current_date'],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[1]
);

select pg_temp.gridex_stockholm_day_patch_v1(
  'public.gridex_edit_unsigned_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,boolean)',
  '620b0782421618ea046f3f01261eea01f3006ca51b2793ed884aa9cc93bed6f3',
  '3a0c9690a1ed51da09e3e6a01fb17b1d0d8cf25efd1cc1f9127fa1d7c1f53367',
  array['current_date'],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[2]
);

select pg_temp.gridex_stockholm_day_patch_v1(
  'public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)',
  '68dfe5763f759a6eed25411e768e24376e9e92f07f0813425ceb42535d33865c',
  '5624552508fb464db46395e57f0efcb8e13c0de6338297ea6cb563c69afedac3',
  array['current_date'],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[2]
);

select pg_temp.gridex_stockholm_day_patch_v1(
  'public.gridex_finalize_admin_imported_signed_agreement_v1()',
  'f9d650c03e77ecba814a712921e200a92f3ef8e22d49fce44e184958de740401',
  '13c9db38a7bb40ccede19f9a3052d581c9470d9353f72ae142253896a149bf78',
  array['current_date'],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[4]
);

drop function pg_temp.gridex_stockholm_day_patch_v1(text, text, text, text[], text[], integer[]);

commit;
