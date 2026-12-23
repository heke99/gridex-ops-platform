-- Plan 13 row 18v (search for the rest of the class), same bug class as
-- 20261219540000/550000/551000: the website application commit
-- gridex_commit_customer_application_provisioning accepts the application's
-- fullmakt only while it is valid today, and compared
-- powers_of_attorney.valid_from/valid_to (Stockholm calendar days, see
-- 20261219540000) with current_date, the UTC date in a Supabase session.
-- Between 00:00 and 01:00 (winter) or 02:00 (summer) Stockholm time an
-- application whose fullmakt was valid from today was refused with
-- power_of_attorney_not_active, and a fullmakt whose last day was yesterday
-- was still accepted.
--
-- Both current_date become the Stockholm day
-- (now() at time zone 'Europe/Stockholm')::date; nothing else changes.
-- Body: production (supabase/schema.sql). The function is replaced only from
-- its exact current body (sha256 of pg_proc.prosrc), the anchor must occur
-- exactly twice, the resulting body is pinned, and owner, SECURITY DEFINER,
-- search_path, volatility and ACL are compared before and after (CREATE OR
-- REPLACE from pg_get_functiondef). A body changed elsewhere, including this
-- migration's own result, stops the migration. No rows are rewritten.
begin;
set local lock_timeout = '3s';

create function pg_temp.gridex_provisioning_day_patch_v1(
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
    raise exception 'application_provisioning_stockholm_day_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'application_provisioning_stockholm_day_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from p_occurrences[v_index] then
      raise exception 'application_provisioning_stockholm_day_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'application_provisioning_stockholm_day_postimage_mismatch:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'application_provisioning_stockholm_day_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'application_provisioning_stockholm_day_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_provisioning_day_patch_v1(
  'public.gridex_commit_customer_application_provisioning(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb)',
  'df80dbde1c87988fb2c74060d65c1ecdbb2908d23445132f1e1db70e1f046ffc',
  'e9bb0433beaafc224957c1b2195990baf5cd9633b9c188711c09ac8a272d05a7',
  array['current_date'],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[2]
);

drop function pg_temp.gridex_provisioning_day_patch_v1(text, text, text, text[], text[], integer[]);

commit;
