-- Plan 13 row 18v, same bug class as 20261219550000/20261219551000:
-- gridex_portal_relationship_state_v1 (20261207110000) decides whether a
-- customer relationship has ceased, which drives the ceased-portal-access
-- closure (90-day grace, notice, close) and the retention classification.
-- customer_contracts.ends_at is a date column holding the contract's last day,
-- inclusive (lib/metering/contractMeteringResolution, the dashboard's
-- ends_at >= current_date). The function compared it with now(), so in a UTC
-- session the date became UTC midnight and a contract counted as ended, and
-- not open, from 01:00 (winter) or 02:00 (summer) Stockholm time on its own
-- last day. Supply periods and move-out dates used current_date, the UTC date,
-- so a supply period whose last day was yesterday was still open until
-- 01:00/02:00 Stockholm time.
--
-- The calendar comparisons now use the Stockholm day
-- (now() at time zone 'Europe/Stockholm')::date:
--   contract_open        ends_at >= Stockholm day  (was ends_at > now())
--   contract_ended       ends_at <  Stockholm day  (was ends_at <= now())
--   relationship_end_at  a contract's ends_at counts once ends_at < Stockholm
--                        day (was ends_at <= now()); the anchor VALUE stays
--                        ends_at::timestamptz exactly as before, so notices
--                        and closures already recorded for an anchor
--                        (customer_portal_access_closure_notices.grace_anchor_at)
--                        keep matching it
--   current_date (4)     customer_ended move-out, supply_open, supply_ended,
--                        supply anchor
-- ended_at (timestamptz) comparisons with now() are unchanged.
--
-- The function is replaced only from its exact current body (sha256 of
-- pg_proc.prosrc), each anchor must occur exactly as often as listed, the
-- resulting body is pinned, and owner, SECURITY DEFINER, search_path,
-- volatility and ACL are compared before and after (CREATE OR REPLACE from
-- pg_get_functiondef). A body changed elsewhere, including this migration's
-- own result, stops the migration. No rows are rewritten.
begin;
set local lock_timeout = '3s';

create function pg_temp.gridex_portal_relationship_day_patch_v1(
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
    raise exception 'portal_relationship_stockholm_day_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'portal_relationship_stockholm_day_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from p_occurrences[v_index] then
      raise exception 'portal_relationship_stockholm_day_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'portal_relationship_stockholm_day_postimage_mismatch:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'portal_relationship_stockholm_day_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'portal_relationship_stockholm_day_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_portal_relationship_day_patch_v1(
  'public.gridex_portal_relationship_state_v1(uuid)',
  '9b9d13580d5e868d8a69876db236937c4595fb5d7bd4f820c85a934927e25d4f',
  'ca247bd0ae20c51095282e6c2726d3f84191671c1bdf374520a3578c0afd3d20',
  array[
    $a$AND (k.ends_at IS NULL OR k.ends_at > now())$a$,
    $a$OR k.ended_at <= now() OR k.ends_at <= now()))$a$,
    $a$CROSS JOIN LATERAL (VALUES (k.ended_at), (k.ends_at)) e(at)$a$,
    $a$AND k.customer_id = c.id AND e.at <= now())$a$,
    $a$current_date$a$
  ],
  array[
    $r$AND (k.ends_at IS NULL OR k.ends_at >= (now() at time zone 'Europe/Stockholm')::date)$r$,
    $r$OR k.ended_at <= now() OR k.ends_at < (now() at time zone 'Europe/Stockholm')::date))$r$,
    $r$CROSS JOIN LATERAL (VALUES (k.ended_at, k.ended_at <= now()), (k.ends_at::timestamptz, k.ends_at < (now() at time zone 'Europe/Stockholm')::date)) e(at, ended)$r$,
    $r$AND k.customer_id = c.id AND e.ended)$r$,
    $r$(now() at time zone 'Europe/Stockholm')::date$r$
  ],
  array[1, 1, 1, 1, 4]
);

drop function pg_temp.gridex_portal_relationship_day_patch_v1(text, text, text, text[], text[], integer[]);

commit;
