-- Plan 2026-12-19 section 13 rows 15v/16v (same bug class in the database):
-- gridex_materialize_poa_scopes (20260902100045) gave the relational
-- power_of_attorney_scopes of a signed website fullmakt the first day
-- coalesce(accepted_at, signed_at, valid_from, now())::date. A timestamptz cast
-- to date uses the session time zone (UTC), so an acceptance at 23:30 UTC got
-- the day before the Stockholm acceptance day, and a chosen later start
-- (validity choice, 20261219420000) was ignored because accepted_at came first.
--
-- This forward migration replaces only that function. The first day is now the
-- fullmakt's own valid_from (the chosen start, or the Stockholm acceptance day
-- that every writer stores), and only a row without one falls back to the
-- Europe/Stockholm calendar day of the acceptance. The last day is unchanged
-- (valid_to, else valid_until), so the relational scope carries the same period
-- as the fullmakt and its authorization_scopes row (which copy valid_from and
-- valid_to). The end day of a scope that is switched off is the Stockholm day,
-- not the UTC date. Everything else is unchanged. The trigger
-- powers_of_attorney_materialize_scopes_tg is not changed.
--
-- The function is compared with its current body (sha256 of pg_proc.prosrc);
-- if it was changed elsewhere the migration stops instead of overwriting it.
--
-- Existing rows: no backfill. Production holds no fullmakter; a later update of
-- the fullmakt's status, dates or scopes re-materializes its scopes.
begin;
set local lock_timeout = '3s';

do $check$
declare
  v_hash text;
begin
  select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') into strict v_hash
    from pg_proc p where p.oid = 'public.gridex_materialize_poa_scopes()'::regprocedure;
  -- 32838e68: the body of 20260902100045. 733d7f57: the same statements as
  -- deployed in production, stored without the comment and with other line breaks.
  if v_hash is null or v_hash not in (
    '32838e688b1e7edc28e0c6916792f0d5f7a125c9e59080db8b63e98dba89766d',
    '733d7f57de4bbf23adf4d42200055232e9bbfd7911c61c1e1e0ab9615788636c'
  ) then
    raise exception 'poa_scope_materialization_preimage_changed' using errcode = '55000';
  end if;
end $check$;

create or replace function public.gridex_materialize_poa_scopes()
returns trigger
language plpgsql
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_scope text;
  v_valid_from date;
  v_valid_to date;
begin
  if lower(coalesce(new.status, '')) <> 'signed' then
    update public.power_of_attorney_scopes s
       set status = coalesce(nullif(lower(new.status), ''), 'inactive'),
           is_active = false,
           valid_to = coalesce(s.valid_to, (now() at time zone 'Europe/Stockholm')::date),
           updated_at = now()
     where s.company_id = new.company_id
       and s.power_of_attorney_id = new.id
       and coalesce(s.is_active, true) = true;
    return new;
  end if;

  if lower(coalesce(new.source, '')) <> 'website_api'
     or jsonb_typeof(new.signed_scope_snapshot) <> 'array'
     or coalesce(jsonb_array_length(new.signed_scope_snapshot), 0) = 0 then
    return new;
  end if;

  -- The fullmakt's own first day; without one the Stockholm acceptance day.
  v_valid_from := coalesce(new.valid_from,
    (coalesce(new.accepted_at, new.signed_at, now()) at time zone 'Europe/Stockholm')::date);
  v_valid_to := coalesce(new.valid_to::date, new.valid_until);

  for v_scope in
    select distinct nullif(btrim(value), '')
      from jsonb_array_elements_text(new.signed_scope_snapshot) as scopes(value)
     where nullif(btrim(value), '') is not null
  loop
    insert into public.power_of_attorney_scopes(
      company_id,
      power_of_attorney_id,
      customer_id,
      site_id,
      metering_point_id,
      customer_contract_id,
      scope_type,
      status,
      is_active,
      valid_from,
      valid_to,
      metadata,
      created_at,
      updated_at
    ) values (
      new.company_id,
      new.id,
      new.customer_id,
      coalesce(new.customer_site_id, new.site_id),
      new.metering_point_id,
      coalesce(new.customer_contract_id, new.contract_id),
      v_scope,
      'active',
      true,
      v_valid_from,
      v_valid_to,
      jsonb_build_object(
        'source', 'powers_of_attorney.signed_scope_snapshot',
        'power_of_attorney_source', new.source,
        'materialization_version', 'signed_scope_v1'
      ),
      now(),
      now()
    )
    on conflict (company_id, power_of_attorney_id, scope_type)
    do update set
      customer_id = excluded.customer_id,
      site_id = excluded.site_id,
      metering_point_id = excluded.metering_point_id,
      customer_contract_id = excluded.customer_contract_id,
      status = 'active',
      is_active = true,
      valid_from = excluded.valid_from,
      valid_to = excluded.valid_to,
      metadata = coalesce(public.power_of_attorney_scopes.metadata, '{}'::jsonb) || excluded.metadata,
      updated_at = now();
  end loop;

  -- If an immutable signed snapshot is ever narrowed by a corrective migration,
  -- stale relational scopes must not remain externally usable.
  update public.power_of_attorney_scopes s
     set status = 'inactive',
         is_active = false,
         valid_to = coalesce(s.valid_to, (now() at time zone 'Europe/Stockholm')::date),
         updated_at = now()
   where s.company_id = new.company_id
     and s.power_of_attorney_id = new.id
     and coalesce(s.is_active, true) = true
     and not exists (
       select 1
         from jsonb_array_elements_text(new.signed_scope_snapshot) x(value)
        where nullif(btrim(x.value), '') = s.scope_type
     );

  return new;
end;
$$;

comment on function public.gridex_materialize_poa_scopes() is
  'Materializes the signed scopes of a signed website fullmakt into power_of_attorney_scopes with the fullmakt''s own period: valid_from (else the Europe/Stockholm acceptance day) through valid_to/valid_until (20260902100045, Stockholm day 20261219540000).';

commit;
