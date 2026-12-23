-- Same bug class as 20261219540000 (fullmakt scopes), now in the contract
-- catalog: Supabase sessions run in UTC, so current_date is the UTC date and a
-- date cast to timestamptz is UTC midnight. Between 00:00 and 01:00 (winter) or
-- 02:00 (summer) Stockholm time both are one day behind the Stockholm calendar
-- day that offers are sold on (the website and the app decide availability on
-- the Stockholm day, lib/website/publicContracts.part-2.ts stockholmDate()).
--
-- 1. gridex_enforce_contract_availability_and_capacity (trigger
--    customer_contracts_contract_availability, body from 20261010230000):
--    an offer whose first day is today in Stockholm was refused with
--    contract_offer_not_available during that first hour, and an offer whose
--    last day was yesterday in Stockholm was still accepted. The offer window
--    is now compared with the Stockholm day.
-- 2. gridex_sync_internal_offer_to_canonical (production body, after the
--    text repairs of 20260730130000): publishing an offer during that hour on
--    its first day stored the internal assignment and channel as paused
--    (v_sellable compared with the UTC date), and the internal channel window
--    opened at UTC midnight of the first day and closed at UTC midnight after
--    the last day, so the trigger above still refused internal sales with
--    contract_channel_not_available until 01:00/02:00. Sellability now uses
--    the Stockholm day and the channel window runs from Stockholm midnight of
--    the first day to Stockholm midnight after the last day.
--
-- Not changed here: the end day written for superseded assignments
-- (coalesce(ta.valid_to,current_date)) is also written by
-- gridex_archive_contract_product and gridex_publish_contract_channel, whose
-- bodies are pinned by the Ediel retention source contract
-- gridex_ediel_retention.audit19_source_contract_v1; it stays as is in all
-- writers until that pin can move. Website/API/partner channel and publication
-- windows (gridex_sync_public_offer_to_canonical, gridex_publish_contract_channel,
-- gridex_ensure_internal_contract_publication) are reported separately.
-- Existing channel rows are not backfilled; the next sync of an offer rewrites
-- its internal channel window.
--
-- Each function is replaced only from its exact current body (sha256 of
-- pg_proc.prosrc) and only the listed text changes (each anchor must occur
-- exactly as often as listed). Signature, owner, SECURITY DEFINER,
-- search_path, volatility and ACL are unchanged (CREATE OR REPLACE from
-- pg_get_functiondef, compared before and after). The resulting body is
-- pinned too. A body changed elsewhere, including this migration's own result,
-- stops the migration instead of being overwritten.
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
  'public.gridex_enforce_contract_availability_and_capacity()',
  'be93e3c3a1d4cd9c32488abc3dcaf1fd81692f400cc5923c8c54b3bf58be2c6a',
  '4536cae77d267eed156a455ea52c5a7ca86862a000a61f923773de43671e98db',
  array['current_date'],
  array[$r$(now() at time zone 'Europe/Stockholm')::date$r$],
  array[2]
);

select pg_temp.gridex_stockholm_day_patch_v1(
  'public.gridex_sync_internal_offer_to_canonical(uuid)',
  'a14bafb58ec5e487b6b7c24cb10217ccd669ead807b3d91ae29e06c2a139886d',
  '1a2a5930ab2015ca25ccca19da4943292111a93cd0ed70fe07c06130ab0a3565',
  array[
$a$    and (o.valid_from is null or o.valid_from<=current_date)
    and (o.valid_to is null or o.valid_to>=current_date);$a$,
$a$    o.valid_from::timestamptz,
    case when o.valid_to is null then null else (o.valid_to + 1)::timestamptz end,$a$
  ],
  array[
$r$    and (o.valid_from is null or o.valid_from<=(now() at time zone 'Europe/Stockholm')::date)
    and (o.valid_to is null or o.valid_to>=(now() at time zone 'Europe/Stockholm')::date);$r$,
$r$    o.valid_from::timestamp at time zone 'Europe/Stockholm',
    case when o.valid_to is null then null else (o.valid_to + 1)::timestamp at time zone 'Europe/Stockholm' end,$r$
  ],
  array[1, 1]
);

drop function pg_temp.gridex_stockholm_day_patch_v1(text, text, text, text[], text[], integer[]);

commit;
