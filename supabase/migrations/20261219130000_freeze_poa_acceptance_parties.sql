-- Freeze the parties, facility and validity of a power of attorney at the
-- moment of acceptance (contract review 2026-12-17, AVT-061/AVT-062).
--
-- A first PDF may be rendered later. It must show the legal fullmakt holder,
-- a separate executing workspace, the customer, the facility and the approved
-- validity as they were when the customer approved, never today's registry.
--
-- The record lives in evidence_payload.acceptance_parties so the table shape,
-- generated types and the online-signature snapshot comparison stay unchanged.
-- It is written only by this trigger: on an insert that carries an acceptance,
-- or on the first transition to accepted. It is immutable afterwards and is
-- never backfilled for captures made before this migration: the application
-- marks those as not frozen instead of filling them from today's profile.
begin;
set local lock_timeout = '3s';

create function public.gridex_poa_acceptance_parties_v1(p_poa public.powers_of_attorney)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_company public.companies%rowtype;
  v_owner public.companies%rowtype;
  v_customer public.customers%rowtype;
  v_site public.customer_sites%rowtype;
  v_meter public.metering_points%rowtype;
  v_site_id uuid := coalesce(p_poa.customer_site_id, p_poa.site_id);
begin
  -- Every lookup is bound to the row's own tenant and customer.
  select * into v_company from public.companies where id = p_poa.company_id;
  if v_company.legal_company_id is not null then
    -- A workspace performs the work; its legal company holds the authority.
    select * into v_owner from public.companies
      where id = v_company.legal_company_id and legal_company_id is null
        and normalized_org_number = v_company.normalized_org_number;
  else
    v_owner := v_company;
  end if;
  select * into v_customer from public.customers
    where id = p_poa.customer_id and company_id = p_poa.company_id;
  if v_site_id is not null then
    select * into v_site from public.customer_sites
      where id = v_site_id and company_id = p_poa.company_id and customer_id = p_poa.customer_id;
  end if;
  if p_poa.metering_point_id is not null then
    select * into v_meter from public.metering_points
      where id = p_poa.metering_point_id and company_id = p_poa.company_id;
  end if;
  return jsonb_build_object(
    'schema', 'gridex_poa_acceptance_parties_v1',
    'captured_by', 'database_trigger',
    'captured_at', clock_timestamp(),
    'accepted_at', coalesce(p_poa.accepted_at, p_poa.signed_at),
    'holder', jsonb_build_object(
      'company_id', v_owner.id,
      'name', coalesce(nullif(btrim(v_owner.legal_name), ''), nullif(btrim(v_owner.name), '')),
      'organization_number', coalesce(nullif(btrim(v_owner.org_number), ''), nullif(btrim(v_owner.organization_number), ''))),
    'executor', case when v_company.legal_company_id is null then null else jsonb_build_object(
      'company_id', v_company.id,
      'name', nullif(btrim(v_company.name), ''),
      'organization_number', coalesce(nullif(btrim(v_company.org_number), ''), nullif(btrim(v_company.organization_number), ''))) end,
    'customer', jsonb_build_object(
      'customer_id', p_poa.customer_id,
      'found', v_customer.id is not null,
      'name', coalesce(nullif(btrim(v_customer.company_name), ''), nullif(btrim(v_customer.full_name), ''),
        nullif(btrim(concat_ws(' ', v_customer.first_name, v_customer.last_name)), ''), nullif(btrim(v_customer.name), '')),
      'identity', coalesce(nullif(btrim(v_customer.org_number), ''), nullif(btrim(v_customer.organization_number), ''),
        nullif(btrim(v_customer.personal_number), ''))),
    'facility', jsonb_build_object(
      'site_id', v_site_id,
      'found', v_site.id is not null,
      'facility_id', nullif(btrim(v_site.facility_id), ''),
      'street', nullif(btrim(v_site.street), ''),
      'postal_code', nullif(btrim(v_site.postal_code), ''),
      'city', nullif(btrim(v_site.city), '')),
    'metering_point', jsonb_build_object(
      'id', p_poa.metering_point_id,
      'found', v_meter.id is not null,
      'metering_point_id', coalesce(nullif(btrim(v_meter.metering_point_id), ''), nullif(btrim(v_meter.meter_point_id), ''),
        nullif(btrim(v_meter.ediel_metering_point_id), '')),
      'site_facility_id', nullif(btrim(v_meter.site_facility_id), '')),
    'validity', jsonb_build_object(
      'valid_from', p_poa.valid_from,
      'valid_to', p_poa.valid_to,
      'valid_until', p_poa.valid_until));
end $$;
revoke all on function public.gridex_poa_acceptance_parties_v1(public.powers_of_attorney) from public, anon, authenticated;

create function public.gridex_freeze_poa_acceptance_parties_v1() returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_payload jsonb := case when jsonb_typeof(new.evidence_payload) = 'object' then new.evidence_payload else '{}'::jsonb end;
begin
  if tg_op = 'UPDATE' and jsonb_typeof(old.evidence_payload) = 'object' and old.evidence_payload ? 'acceptance_parties' then
    -- Frozen once: a later write can neither replace nor drop it.
    new.evidence_payload := v_payload || jsonb_build_object('acceptance_parties', old.evidence_payload->'acceptance_parties');
  elsif coalesce(new.accepted_at, new.signed_at) is not null
    and (tg_op = 'INSERT' or coalesce(old.accepted_at, old.signed_at) is null) then
    new.evidence_payload := v_payload || jsonb_build_object('acceptance_parties', public.gridex_poa_acceptance_parties_v1(new));
  elsif v_payload ? 'acceptance_parties' then
    -- Only this trigger writes the freeze. A caller-supplied value is never kept,
    -- and an earlier acceptance is never backfilled from today's registry.
    new.evidence_payload := v_payload - 'acceptance_parties';
  end if;
  return new;
end $$;
revoke all on function public.gridex_freeze_poa_acceptance_parties_v1() from public, anon, authenticated;

-- Named to run after the other BEFORE triggers, so expires_at/validity
-- normalisation and the website snapshot are already applied.
create trigger powers_of_attorney_zz_freeze_acceptance_parties_tg
  before insert or update on public.powers_of_attorney
  for each row execute function public.gridex_freeze_poa_acceptance_parties_v1();

commit;
