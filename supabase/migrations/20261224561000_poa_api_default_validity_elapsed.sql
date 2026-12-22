-- The default fullmakt period that has already ended is refused through the
-- website, partner and customer-portal sync APIs, like a chosen one (owner
-- decision 2026-12-19, applied by the coordinator to the default period).
-- Forward only; replaces no applied migration and leaves 20261219560000 as it is.
--
-- Without a validity choice a fullmakt is valid from the Stockholm acceptance
-- day for 12 months, through the day before the same date
-- (gridex_poa_validity_resolve_v1 without a choice; the API side uses
-- defaultPowerOfAttorneyLastValidDay). When that last day, or a last day sent
-- with the row, is before (now() at time zone 'Europe/Stockholm')::date the
-- period has already ended and the row is refused (poa_validity_elapsed, 23514):
--   * gridex_poa_api_validity_v1: new website_api and partner_api rows without
--     a choice (the trigger is BEFORE INSERT);
--   * gridex_poa_portal_sync_validity_v1: new sync rows without a choice
--     (insert only; 20261219560000 already refused an ended valid_to there).
-- Rows with a choice keep the 20261219560000 check. Existing rows, updates
-- and other writers are not judged; no trigger is disabled. Each function is
-- replaced only when its body is exactly the one 20261219560000 left
-- (sha256 of prosrc), and its new body is checked after the replacement.
begin;
set local lock_timeout = '3s';

do $poa_default_elapsed_guard$
begin
  if (select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') from pg_proc where oid = 'public.gridex_poa_api_validity_v1()'::regprocedure)
       is distinct from '0c6dd9872cdd2c1c753c12e612872e1a8554d94bdf3efa7e86b3c5d069599864' then
    raise exception using errcode = '42501', message = 'poa_api_validity_exact_predecessor_required';
  end if;
  if (select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') from pg_proc where oid = 'public.gridex_poa_portal_sync_validity_v1()'::regprocedure)
       is distinct from '4cee29728359a8abd5eeaced1e0f0ebf566c7f6fdd6055eb762ff03e4b3d99a7' then
    raise exception using errcode = '42501', message = 'poa_portal_sync_validity_exact_predecessor_required';
  end if;
end
$poa_default_elapsed_guard$;

create or replace function public.gridex_poa_api_validity_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_source text := lower(btrim(coalesce(new.source, '')));
  v_payload jsonb := case when jsonb_typeof(new.evidence_payload) = 'object' then new.evidence_payload else '{}'::jsonb end;
  v_pending text;
  v_choice jsonb;
  v_signed_on date;
  v_resolved jsonb;
  v_from date;
  v_to date;
  v_default_to date;
begin
  if v_source not in ('website_api', 'partner_api') then
    return new;
  end if;
  if jsonb_typeof(v_payload->'validity_choice') = 'object' then
    v_choice := v_payload->'validity_choice';
  elsif v_payload ? 'validity_choice' and jsonb_typeof(v_payload->'validity_choice') <> 'null' then
    raise exception using errcode = '22023', message = 'poa_validity_invalid';
  elsif v_source = 'partner_api' then
    v_pending := nullif(current_setting('gridex.poa_api_validity', true), '');
    if v_pending is not null then
      v_choice := v_pending::jsonb;
    end if;
  end if;
  if v_choice is null then
    -- Without a choice: the last day sent with the row, else the default
    -- period from the Stockholm acceptance day (acceptance day and 12 months,
    -- gridex_poa_validity_resolve_v1 without a choice). A period that has
    -- already ended is refused (20261219561000).
    v_default_to := coalesce(new.valid_to, new.valid_until, (public.gridex_poa_validity_resolve_v1(null,
      (coalesce(new.accepted_at, new.signed_at, clock_timestamp()) at time zone 'Europe/Stockholm')::date)->>'valid_to')::date);
    if public.gridex_poa_validity_ended_v1(v_default_to, now()) then
      raise exception using errcode = '23514', message = 'poa_validity_elapsed';
    end if;
    return new;
  end if;

  v_signed_on := (coalesce(new.accepted_at, new.signed_at, clock_timestamp()) at time zone 'Europe/Stockholm')::date;
  -- Only the frozen form is stored, and a chosen start is never before the acceptance day.
  if public.gridex_poa_validity_choice_v1(v_choice, v_signed_on) is distinct from v_choice then
    raise exception using errcode = '22023', message = 'poa_validity_invalid';
  end if;
  -- Raises poa_validity_elapsed (23514) when the chosen last day has passed.
  v_resolved := public.gridex_poa_validity_resolve_v1(v_choice, v_signed_on);
  v_from := (v_resolved->>'valid_from')::date;
  v_to := (v_resolved->>'valid_to')::date;
  -- A period whose last day is before today in Stockholm has ended (20261219560000).
  if public.gridex_poa_validity_ended_v1(v_to, now()) then
    raise exception using errcode = '23514', message = 'poa_validity_elapsed';
  end if;

  if new.valid_to is null and new.valid_until is null then
    new.valid_from := v_from;
    new.valid_to := v_to;
    new.valid_until := v_to;
    new.expires_at := public.gridex_poa_validity_end_v1(v_to, v_to);
  elsif new.valid_from is distinct from v_from
     or coalesce(new.valid_to, new.valid_until) is distinct from v_to
     or (new.valid_until is not null and new.valid_until is distinct from v_to) then
    raise exception using errcode = '22023', message = 'poa_validity_mismatch';
  end if;
  new.evidence_payload := v_payload || jsonb_build_object('validity_choice', v_choice);
  return new;
end
$$;

comment on function public.gridex_poa_api_validity_v1() is
  'Website/partner API fullmakt: applies or verifies the validity choice (evidence_payload.validity_choice or gridex.poa_api_validity) against gridex_poa_validity_resolve_v1 from the Stockholm acceptance day (20261219420000); a last day before today in Stockholm is refused, chosen (20261219560000) or default (20261219561000).';
revoke all on function public.gridex_poa_api_validity_v1() from public, anon, authenticated;

create or replace function public.gridex_poa_portal_sync_validity_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_payload jsonb := case when jsonb_typeof(new.evidence_payload) = 'object' then new.evidence_payload else '{}'::jsonb end;
  v_old_choice jsonb;
  v_choice jsonb;
  v_signed_on date;
  v_resolved jsonb;
  v_from date;
  v_to date;
  v_default_to date;
begin
  if lower(btrim(coalesce(new.source, ''))) in ('website_api', 'partner_api')
     or lower(btrim(coalesce(v_payload->>'source', ''))) <> 'customer_portal_api' then
    return new;
  end if;
  if not (v_payload ? 'validity_choice')
     or jsonb_typeof(v_payload->'validity_choice') = 'null' then
    -- A new sync row without a choice: its older valid_to (20261219560000),
    -- else the default period from the Stockholm acceptance day (acceptance
    -- day and 12 months; 20261219561000). A last day before today in
    -- Stockholm has ended. Insert only.
    if tg_op = 'INSERT' then
      v_default_to := coalesce(new.valid_to, new.valid_until, (public.gridex_poa_validity_resolve_v1(null,
        (coalesce(new.accepted_at, new.signed_at, clock_timestamp()) at time zone 'Europe/Stockholm')::date)->>'valid_to')::date);
      if public.gridex_poa_validity_ended_v1(v_default_to, now()) then
        raise exception using errcode = '23514', message = 'poa_validity_elapsed';
      end if;
    end if;
    return new;
  end if;
  if jsonb_typeof(v_payload->'validity_choice') <> 'object' then
    raise exception using errcode = '22023', message = 'poa_validity_invalid';
  end if;
  v_choice := v_payload->'validity_choice';
  if tg_op = 'UPDATE' then
    v_old_choice := case when jsonb_typeof(old.evidence_payload) = 'object' then old.evidence_payload->'validity_choice' end;
    if v_old_choice is not distinct from v_choice and old.accepted_at is not distinct from new.accepted_at then
      return new;
    end if;
  end if;

  v_signed_on := (coalesce(new.accepted_at, new.signed_at, clock_timestamp()) at time zone 'Europe/Stockholm')::date;
  -- Only the frozen form is stored, and a chosen start is never before the acceptance day.
  if public.gridex_poa_validity_choice_v1(v_choice, v_signed_on) is distinct from v_choice then
    raise exception using errcode = '22023', message = 'poa_validity_invalid';
  end if;
  -- Raises poa_validity_elapsed (23514) when the chosen last day has passed.
  v_resolved := public.gridex_poa_validity_resolve_v1(v_choice, v_signed_on);
  v_from := (v_resolved->>'valid_from')::date;
  v_to := (v_resolved->>'valid_to')::date;
  -- A period whose last day is before today in Stockholm has ended (20261219560000).
  if public.gridex_poa_validity_ended_v1(v_to, now()) then
    raise exception using errcode = '23514', message = 'poa_validity_elapsed';
  end if;

  if new.valid_to is null and new.valid_until is null then
    new.valid_from := v_from;
    new.valid_to := v_to;
    new.valid_until := v_to;
    new.expires_at := public.gridex_poa_validity_end_v1(v_to, v_to);
  elsif new.valid_from is distinct from v_from
     or coalesce(new.valid_to, new.valid_until) is distinct from v_to
     or (new.valid_until is not null and new.valid_until is distinct from v_to) then
    raise exception using errcode = '22023', message = 'poa_validity_mismatch';
  end if;
  return new;
end
$$;

comment on function public.gridex_poa_portal_sync_validity_v1() is
  'Customer-portal sync fullmakt (evidence_payload.source customer_portal_api): applies or verifies evidence_payload.validity_choice against gridex_poa_validity_resolve_v1 from the Stockholm acceptance day (20261219510000); a last day before today in Stockholm is refused, chosen (20261219560000), sent as valid_to on a new row (20261219560000) or default on a new row (20261219561000).';
revoke all on function public.gridex_poa_portal_sync_validity_v1() from public, anon, authenticated;

do $poa_default_elapsed_result$
begin
  if (select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') from pg_proc where oid = 'public.gridex_poa_api_validity_v1()'::regprocedure)
       is distinct from '9ac2a6f2fca0586276311e582150be823d469465f653ed27050c51998bf93b4b'
     or (select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') from pg_proc where oid = 'public.gridex_poa_portal_sync_validity_v1()'::regprocedure)
       is distinct from '0adc14bbccba88485f2535ebd86f66ef65f99ad92d55fa9f430ae61e3cce2236' then
    raise exception using errcode = '42501', message = 'poa_default_validity_elapsed_unexpected_result';
  end if;
end
$poa_default_elapsed_result$;

commit;
