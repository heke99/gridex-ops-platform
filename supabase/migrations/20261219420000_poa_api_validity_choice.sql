-- Fullmakt validity chosen through the website and partner APIs (owner
-- decision 2026-12-19). Forward only; replaces no applied migration.
--
-- The website application API and the partner API may send an optional
-- validity choice with a fullmakt (the same form staff use:
-- gridex_poa_validity_choice_v1, 20261219260000). Without a choice nothing
-- changes: the default rule (20261219180000/20261219310000) gives the
-- acceptance day and 12 months, ending the day before the same date.
--
-- gridex_poa_api_validity_v1 (BEFORE INSERT on powers_of_attorney, named so it
-- runs before powers_of_attorney_sync_default_validity_tg):
--   * applies only to rows with source website_api or partner_api;
--   * the choice is evidence_payload.validity_choice, or for partner_api the
--     transaction-local setting gridex.poa_api_validity that
--     gridex_create_partner_contract_with_poa_validity_v1 sets (the partner
--     contract function builds the fullmakt row itself);
--   * the choice must be in its frozen form and its start may not be before
--     the Stockholm day the customer accepted (poa_validity_invalid /
--     _start_in_past ...): the customer approved that period then, so a later
--     repair of the same application gives the same answer;
--   * valid_from/valid_to are resolved from the Stockholm acceptance day with
--     gridex_poa_validity_resolve_v1; a passed last day is refused
--     (poa_validity_elapsed). A row without an end gets the resolved dates and
--     expires_at; a row that already carries dates must carry exactly the
--     resolved ones (poa_validity_mismatch);
--   * the frozen choice is recorded in evidence_payload.validity_choice.
-- Updates are not touched: a stored fullmakt never changes its period here.
begin;
set local lock_timeout = '3s';

create function public.gridex_poa_api_validity_v1()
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
  'Website/partner API fullmakt: applies or verifies the validity choice (evidence_payload.validity_choice or gridex.poa_api_validity) against gridex_poa_validity_resolve_v1 from the Stockholm acceptance day (20261219420000).';
revoke all on function public.gridex_poa_api_validity_v1() from public, anon, authenticated;

create trigger powers_of_attorney_api_validity_choice_tg
  before insert on public.powers_of_attorney
  for each row execute function public.gridex_poa_api_validity_v1();

-- The partner contract registration with a validity choice for its fullmakt.
-- The choice is brought to its frozen form here, checked against the
-- acceptance day and applied
-- by the trigger above to the fullmakt the registration creates, and the
-- resulting first and last day are returned with the fullmakt reference.
create function public.gridex_create_partner_contract_with_poa_validity_v1(
  p_company_id uuid, p_api_client_id uuid, p_payload jsonb, p_poa_validity jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_choice jsonb;
  v_result jsonb;
  v_reference text;
  v_poa record;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'partner_api_service_role_required';
  end if;
  if p_poa_validity is null or jsonb_typeof(p_poa_validity) = 'null' then
    return public.gridex_create_partner_contract_v1(p_company_id, p_api_client_id, p_payload);
  end if;
  v_choice := public.gridex_poa_validity_choice_v1(p_poa_validity, null);
  perform set_config('gridex.poa_api_validity', v_choice::text, true);
  v_result := public.gridex_create_partner_contract_v1(p_company_id, p_api_client_id, p_payload);
  perform set_config('gridex.poa_api_validity', '', true);
  v_reference := v_result #>> '{power_of_attorney,power_of_attorney_reference}';
  if v_reference is null then
    return v_result;
  end if;
  select p.valid_from, coalesce(p.valid_to, p.valid_until) as valid_until, p.evidence_payload->'validity_choice' as choice
    into v_poa
    from public.powers_of_attorney p
   where p.company_id = p_company_id and p.power_of_attorney_reference = v_reference;
  if not found or v_poa.choice is distinct from v_choice then
    raise exception using errcode = '55000', message = 'partner_api_poa_validity_readback_mismatch';
  end if;
  return jsonb_set(v_result, '{power_of_attorney}', (v_result->'power_of_attorney') || jsonb_build_object(
    'valid_from', to_char(v_poa.valid_from, 'YYYY-MM-DD'), 'valid_until', to_char(v_poa.valid_until, 'YYYY-MM-DD')));
end
$$;

comment on function public.gridex_create_partner_contract_with_poa_validity_v1(uuid, uuid, jsonb, jsonb) is
  'gridex_create_partner_contract_v1 with a validity choice for the fullmakt it creates; returns its valid_from/valid_until (20261219420000).';
revoke all on function public.gridex_create_partner_contract_with_poa_validity_v1(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_create_partner_contract_with_poa_validity_v1(uuid, uuid, jsonb, jsonb) to service_role;

commit;
