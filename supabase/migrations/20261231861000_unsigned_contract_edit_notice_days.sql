-- R10: the customer card shows the notice period in days, but the unsigned-edit command
-- (gridex_edit_unsigned_customer_contract_v1) neither allowed nor wrote notice_days, so a
-- contract bound to an offer kept its months while staff were told that the edit was saved.
--
-- The command now accepts notice_days (whole days 0-3650) with the same rules as
-- notice_months: a new acknowledged proposal, contracts.create and pricing.write, revoked
-- signing links. A contract has one notice period in one unit, so stating days clears the
-- months and stating months clears the days; both at once is refused. The new price receipt
-- carries both keys, so an old unit never stays in it. Nothing else changes: permissions,
-- company scope, idempotency and audit are untouched, and stored contracts are not rewritten.
--
-- Base: the body of 20261231551000. The function is replaced only from exactly that body
-- (sha256 of pg_proc.prosrc), each anchor must occur exactly as often as listed, the result is
-- pinned, and signature, owner, SECURITY DEFINER, search_path, volatility and ACL are
-- compared before and after. Requires customer_contracts.notice_days (20261231620000).
begin;
set local lock_timeout = '3s';

create function pg_temp.gridex_notice_days_patch_v1(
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
    raise exception 'contract_notice_days_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'contract_notice_days_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from p_occurrences[v_index] then
      raise exception 'contract_notice_days_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'contract_notice_days_postimage_mismatch:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'contract_notice_days_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'contract_notice_days_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_notice_days_patch_v1(
  'public.gridex_edit_unsigned_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,boolean)',
  '3a0c9690a1ed51da09e3e6a01fb17b1d0d8cf25efd1cc1f9127fa1d7c1f53367',
  '4c4445a5b0f9e434d6fe47262fe3d3af3ed3501dadfb57597dac77a19f5e0bcd',
  array[
    $r$'binding_months','notice_months','auto_renew_term_months'];$r$,
    $r$if key like '%\_months' escape '\' and value$r$,
    $r$  n:=jsonb_populate_record(c,p_patch);
$r$,
    $r$notice_months=n.notice_months,starts_at=n.starts_at$r$,
    $r$('notice_months','noticeMonths'),$r$
  ],
  array[
    $r$'binding_months','notice_months','notice_days','auto_renew_term_months'];$r$,
    $r$if (key like '%\_months' escape '\' or key='notice_days') and value$r$,
    $r$  n:=jsonb_populate_record(c,p_patch);
  -- One notice period in one unit (customer_contracts_notice_one_unit_check): stating one
  -- unit replaces the other. Both at once is refused, never resolved silently.
  if p_patch->'notice_days'<>'null'::jsonb and p_patch->'notice_months'<>'null'::jsonb then
    raise exception using errcode='22023',message='unsigned_contract_edit_notice_units_conflict';
  end if;
  if p_patch->'notice_days'<>'null'::jsonb then n.notice_months:=null;
  elsif p_patch->'notice_months'<>'null'::jsonb then n.notice_days:=null;end if;
  if n.notice_days is not null and n.notice_days not between 0 and 3650 then
    raise exception using errcode='22023',message='unsigned_contract_edit_notice_days_invalid';
  end if;
$r$,
    $r$notice_months=n.notice_months,notice_days=n.notice_days,starts_at=n.starts_at$r$,
    $r$('notice_months','noticeMonths'),('notice_days','noticeDays'),$r$
  ],
  array[2, 1, 1, 2, 1]
);

drop function pg_temp.gridex_notice_days_patch_v1(text, text, text, text[], text[], integer[]);

commit;
