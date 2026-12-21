-- Plan 13 row 19v, same bug class and method as 20261219550000/551000/580000:
-- the GDPR art. 17/18 commands below compared staff-entered dates with
-- current_date, the UTC date of a Supabase session, and built their case
-- references from it. Between Stockholm midnight and 01:00 (winter) or 02:00
-- (summer):
--   * a request or controller instruction received on the Stockholm day was
--     refused as a future date (customer_erasure_request_invalid /
--     customer_erasure_instruction_invalid);
--   * a reassessment date of yesterday was accepted and the latest allowed one
--     (Stockholm day + 730) was refused;
--   * the references GDPR-YYYYMMDD-... and GDPR18-YYYYMMDD-... carried
--     yesterday's date.
-- The OPS forms (app/admin/gdpr) offer the Stockholm day as today and as the
-- min/max of these fields.
--
-- Every current_date in these bodies becomes the Stockholm day
-- (now() at time zone 'Europe/Stockholm')::date (same transaction instant as
-- current_date):
--   gridex_customer_restriction_instruction_v1     receivedAt <= day (1)
--   gridex_customer_restriction_reassessment_v1    day <= due <= day + 730 (2)
--   gridex_record_customer_erasure_instruction_v1  receivedAt <= day (1)
--   gridex_register_customer_erasure_case_v1       receivedAt <= day, case reference (2)
--   gridex_apply_customer_processing_restriction_v1 restriction reference (1)
-- None of them is pinned by gridex_ediel_retention.audit19_source_contract_v1
-- or by an audit19 qualify/requalify migration. Their callers
-- (gridex_decide_customer_restriction_lift_v1, the reassessment command) call
-- them by name and get the corrected day.
--
-- Each function is replaced only from its exact current body (sha256 of
-- pg_proc.prosrc, equal to the body in the GEN export), the anchor must occur
-- exactly as often as listed, the resulting body is pinned, and owner,
-- SECURITY DEFINER, search_path, volatility and ACL are compared before and
-- after (CREATE OR REPLACE from pg_get_functiondef). A body changed elsewhere,
-- including this migration's own result, stops the migration. No rows are
-- rewritten; stored references keep their date.
begin;
set local lock_timeout = '3s';

create function pg_temp.gridex_gdpr_stockholm_day_patch_v1(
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
    raise exception 'gdpr_stockholm_day_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'gdpr_stockholm_day_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from p_occurrences[v_index] then
      raise exception 'gdpr_stockholm_day_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'gdpr_stockholm_day_postimage_mismatch:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'gdpr_stockholm_day_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'gdpr_stockholm_day_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_gdpr_stockholm_day_patch_v1(
  'public.gridex_customer_restriction_instruction_v1(jsonb,text)',
  'f00febab35e430101ca654b38d20007ad4b3c616f0eb6dbef8af152cf882ac98',
  '23cd5472505eb7492489bab40632dd6553358d439a8ff22d44cd370d0f7a73c4',
  array[$a$current_date$a$],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[1]
);

select pg_temp.gridex_gdpr_stockholm_day_patch_v1(
  'public.gridex_customer_restriction_reassessment_v1(uuid,jsonb)',
  '61f719647e90c3029feb8db685475efd1483f11736f545f701cef9027ed5c521',
  'fe876672b1e64bf1ae24b80c82e3c9f90f768afa4d131e17a8a2621b3ba489f8',
  array[$a$current_date$a$],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[2]
);

select pg_temp.gridex_gdpr_stockholm_day_patch_v1(
  'public.gridex_record_customer_erasure_instruction_v1(uuid,uuid,uuid,jsonb)',
  '14ff557fd841dda3845f6ccc93f7278b54a65143e45cad66009b35da9902f135',
  '6f69fd176b836414a7d473f7070c00fe132fba21e0b0603cebf636ba8cd3522a',
  array[$a$current_date$a$],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[1]
);

select pg_temp.gridex_gdpr_stockholm_day_patch_v1(
  'public.gridex_register_customer_erasure_case_v1(uuid,uuid,uuid,jsonb)',
  '7d07b2a85f3b01c83eb59f931823bc832e95c69b4be509c34d83ddf9e6fb6184',
  '0b8e73c56544b73459a669a506fc7a932fa9873f8aab8fe2f9c16be4b5faec14',
  array[$a$current_date$a$],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[2]
);

select pg_temp.gridex_gdpr_stockholm_day_patch_v1(
  'public.gridex_apply_customer_processing_restriction_v1(uuid,uuid,uuid,jsonb)',
  'e6dc9f4820187d7dd81cd52b006c48cd8e3e8f706eded3737f6ac4c7ade0cd09',
  'c30f3248e695395ae237e32442a2143e67333e7415172a0b5dec5bc0eeda4c9b',
  array[$a$current_date$a$],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[1]
);

drop function pg_temp.gridex_gdpr_stockholm_day_patch_v1(text, text, text, text[], text[], integer[]);

commit;
