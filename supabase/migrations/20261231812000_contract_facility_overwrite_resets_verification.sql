-- Owner decision 2026-12-20 (follow-up to 20261219811000): a confirmed overwrite of a
-- grid-owner verified value resets the verification, so the grid owner confirms the new
-- value, unless the grid owner has already confirmed exactly that value for this site.
--
-- Replaces public.gridex_register_contract_facility_values_v1 again (811000 body, same
-- signature, same grants) and adds one read-only helper. Forward only: no table, column,
-- constraint, policy or existing row changes.
--
-- When it applies: a confirmed overwrite (811000 confirm flow) replaces a stored value that
-- was grid-owner verified with a different value:
--   * a site facility_id, grid_area_code or price_area_code while the site is verified
--     (facility_data_status 'verified' or facility_data_verified_at set);
--   * the same values, or meter_point_id, on a verified metering point
--     (verification_status 'verified' or facility_data_verified_at set).
-- Values on a signed but unverified contract, and empty values that are filled, change no
-- verification.
--
-- "Already confirmed" (gridex_contract_facility_value_grid_owner_confirmed_v1): the entered
-- value equals a value the grid owner returned for the same company and site in
--   1. a completed grid_owner_information_requests row (gridex_complete_facility_response,
--      manual reply and the Z02 bridge write it; facility_verification_status 'needs_review'
--      does not count): facility_id, metering_point_id, grid_area_code, price_area;
--   2. a customer_site_resolution row with resolution_status 'facility_verified'
--      (result_snapshot.facility.facilityId / meteringPointId, grid_area_code, price_area);
--   3. customer_info_requests.verified_payload.z02 (atomic market-verified Z02 apply).
-- Facility ids compare through gridex_normalize_facility_id; a meter_point_id also matches a
-- confirmed facility id (811000 derives it from the facility id, the Swedish GSRN). The
-- metering point belongs to the contract's site (checked by 811000), so site-bound records
-- cover it.
--
-- Matching value: verification stays; audited "kept verified: matches grid owner confirmation".
-- Otherwise, for the entity whose verified value changed:
--   * site: facility_data_status 'unverified' (the value the address-change reset uses),
--     facility_data_verified_at null, metadata.facility_verification_reset;
--   * metering point: verification_status 'pending_verification' (address-change reset),
--     facility_data_status 'unverified', facility_data_verified_at null,
--     metadata.facility_verification_reset;
--   * one open follow-up per site in facility_data_quality_issues (existing operator issue
--     kind needs_grid_owner_followup, source contract_send), reused while open;
--   * audited "verification reset, awaiting grid owner confirmation" (audit metadata
--     verification / verification_note; previous_status/new_status of the site).
-- The result carries `verification` so the application asks the grid owner (facility lookup,
-- only with a valid fullmakt; lib/customer-contracts/contractFacilityReverification.ts).
--
-- Unchanged from 811000: company/customer/contract/site/metering point binding,
-- contracts.write in the company, the confirm flow, refusals, idempotency (same values again
-- change nothing and write no audit row), one open conflict row per contract.

begin;

create or replace function public.gridex_contract_facility_value_grid_owner_confirmed_v1(
  p_company_id uuid,
  p_site_id uuid,
  p_field text,
  p_value text
) returns boolean
language plpgsql
stable
set search_path to 'public', 'pg_temp'
as $$
declare
  v_entered text;
begin
  if p_company_id is null or p_site_id is null then
    return false;
  end if;
  v_entered := case
    when p_field in ('facility_id', 'meter_point_id') then public.gridex_normalize_facility_id(p_value)
    when p_field in ('grid_area_code', 'price_area_code') then nullif(upper(regexp_replace(coalesce(p_value, ''), '\s+', '', 'g')), '')
  end;
  if v_entered is null then
    return false;
  end if;

  return exists (
    select 1
      from (
        select r.facility_id, r.metering_point_id, r.grid_area_code, r.price_area
          from public.grid_owner_information_requests r
         where r.company_id = p_company_id and r.customer_site_id = p_site_id
           and r.status = 'completed'
           and coalesce(r.facility_verification_status, 'verified') <> 'needs_review'
        union all
        select x.result_snapshot #>> '{facility,facilityId}', x.result_snapshot #>> '{facility,meteringPointId}',
               x.grid_area_code, x.price_area
          from public.customer_site_resolution x
         where x.company_id = p_company_id and x.customer_site_id = p_site_id
           and x.resolution_status = 'facility_verified'
        union all
        select c.verified_payload #>> '{z02,facility_id}', c.verified_payload #>> '{z02,metering_point_id}',
               c.verified_payload #>> '{z02,grid_area_code}', c.verified_payload #>> '{z02,price_area_code}'
          from public.customer_info_requests c
         where c.company_id = p_company_id and c.site_id = p_site_id
           and jsonb_typeof(c.verified_payload -> 'z02') = 'object'
      ) k(facility_id, metering_point_id, grid_area_code, price_area)
     where case p_field
       when 'facility_id' then public.gridex_normalize_facility_id(k.facility_id) = v_entered
       when 'meter_point_id' then public.gridex_normalize_facility_id(k.metering_point_id) = v_entered
                                 or public.gridex_normalize_facility_id(k.facility_id) = v_entered
       when 'grid_area_code' then upper(regexp_replace(coalesce(k.grid_area_code, ''), '\s+', '', 'g')) = v_entered
       when 'price_area_code' then upper(btrim(coalesce(k.price_area, ''))) = v_entered
       else false
     end
  );
end;
$$;

comment on function public.gridex_contract_facility_value_grid_owner_confirmed_v1(uuid, uuid, text, text) is
  'Owner decision 2026-12-20 (812000): true when the value equals one the grid owner already confirmed for this company and site (completed grid_owner_information_requests, facility_verified customer_site_resolution, Z02 verified_payload of customer_info_requests).';

revoke all on function public.gridex_contract_facility_value_grid_owner_confirmed_v1(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.gridex_contract_facility_value_grid_owner_confirmed_v1(uuid, uuid, text, text)
  to service_role;

create or replace function public.gridex_register_contract_facility_values_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_contract_id uuid,
  p_actor_user_id uuid,
  p_values jsonb,
  p_confirm_issue_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_contract record;
  v_site public.customer_sites%rowtype;
  v_point public.metering_points%rowtype;
  v_has_point boolean := false;
  v_site_verified boolean;
  v_point_verified boolean := false;
  v_signed boolean;
  v_issue public.facility_data_quality_issues%rowtype;
  v_has_issue boolean := false;
  v_issue_id uuid;
  v_field text;
  v_point_field text;
  v_incoming text;
  v_stored text;
  v_point_stored text;
  v_same boolean;
  v_point_conflict boolean;
  v_needs_confirm boolean;
  v_confirmed boolean;
  v_protections jsonb;
  v_reason text;
  v_fac_state text;            -- facility_id outcome: written, same, conflict, refused (null: not sent)
  v_fac_value text;            -- the accepted or conflicting facility id
  v_gsrn text;
  v_mp_stored text;
  v_site_set jsonb := '{}'::jsonb;
  v_point_set jsonb := '{}'::jsonb;
  v_meter_point_set text;
  v_changed jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_refused jsonb := '[]'::jsonb;
  v_reasons jsonb := '[]'::jsonb;
  v_conflict_recorded boolean := false;
  v_now timestamptz := now();
  -- Owner decision 2026-12-20 (812000): verified values overwritten with a different value.
  v_site_reset jsonb := '[]'::jsonb;   -- site fields whose verified value was replaced, not grid-owner confirmed
  v_site_kept jsonb := '[]'::jsonb;    -- site fields replaced with a value the grid owner already confirmed
  v_point_reset jsonb := '[]'::jsonb;
  v_point_kept jsonb := '[]'::jsonb;
  v_mp_check text;                     -- meter_point_id outcome before the write: reset or kept
  v_site_outcome text;
  v_point_outcome text;
  v_followup_id uuid;
  v_verification jsonb;
  v_verification_note text;
begin
  if p_company_id is null or p_customer_id is null or p_contract_id is null
     or p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception using errcode = '22023', message = 'contract_facility_scope_required';
  end if;
  if not coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'contracts.write'), false) then
    raise exception using errcode = '42501', message = 'contract_facility_permission_denied';
  end if;

  select c.id, c.status, c.signed_at, coalesce(c.customer_site_id, c.site_id) as site_id, c.metering_point_id
    into v_contract
    from public.customer_contracts c
   where c.id = p_contract_id and c.company_id = p_company_id and c.customer_id = p_customer_id
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'contract_facility_contract_not_found';
  end if;
  if v_contract.site_id is null then
    return jsonb_build_object('ok', false, 'code', 'contract_site_required');
  end if;

  select * into v_site
    from public.customer_sites s
   where s.id = v_contract.site_id and s.company_id = p_company_id and s.customer_id = p_customer_id
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'contract_facility_site_not_found';
  end if;

  if v_contract.metering_point_id is not null then
    select * into v_point
      from public.metering_points m
     where m.id = v_contract.metering_point_id and m.company_id = p_company_id
     for update;
    if not found or coalesce(v_point.customer_site_id, v_point.site_id) is distinct from v_site.id then
      raise exception using errcode = 'P0002', message = 'contract_facility_metering_point_not_found';
    end if;
    v_has_point := true;
    v_point_verified := v_point.verification_status = 'verified' or v_point.facility_data_verified_at is not null;
  end if;

  v_site_verified := v_site.facility_data_status = 'verified' or v_site.facility_data_verified_at is not null;
  v_signed := v_contract.signed_at is not null
    or v_contract.status not in ('draft', 'pending_signature', 'signature_failed');

  if p_confirm_issue_id is not null then
    select * into v_issue
      from public.facility_data_quality_issues q
     where q.id = p_confirm_issue_id and q.company_id = p_company_id and q.customer_id = p_customer_id
       and q.customer_site_id = v_site.id and q.issue_type = 'contract_send_value_conflict'
       and q.status = 'open' and q.metadata ->> 'contract_id' = p_contract_id::text
     for update;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'confirmation_not_found');
    end if;
    v_has_issue := true;
  end if;

  foreach v_field in array array['facility_id', 'grid_area_code', 'price_area_code'] loop
    v_incoming := nullif(btrim(coalesce(p_values ->> v_field, '')), '');
    continue when v_incoming is null;
    if v_field <> 'facility_id' then
      v_incoming := upper(regexp_replace(v_incoming, '\s+', '', 'g'));
    end if;
    v_point_field := case v_field when 'facility_id' then 'site_facility_id' else v_field end;
    v_stored := nullif(btrim(coalesce(to_jsonb(v_site) ->> v_field, '')), '');
    v_point_stored := case when v_has_point
      then nullif(btrim(coalesce(to_jsonb(v_point) ->> v_point_field, '')), '') end;

    if (v_field = 'price_area_code' and v_incoming not in ('SE1', 'SE2', 'SE3', 'SE4'))
       or (v_field = 'grid_area_code' and v_incoming !~ '^[A-Z0-9]{3,8}$')
       or (v_field = 'facility_id' and public.gridex_normalize_facility_id(v_incoming) is null) then
      v_refused := v_refused || jsonb_build_object('field', v_field, 'entered', v_incoming, 'reason', 'invalid_value');
      if v_field = 'facility_id' then v_fac_state := 'refused'; end if;
      continue;
    end if;

    v_same := case when v_field = 'facility_id'
      then public.gridex_normalize_facility_id(v_stored) is not distinct from public.gridex_normalize_facility_id(v_incoming)
      else v_stored is not distinct from v_incoming end;

    -- A facility id belongs to one site of the company (never overwritten, even confirmed).
    if v_field = 'facility_id' and not v_same and exists (
      select 1 from public.customer_sites o
       where o.company_id = p_company_id and o.id <> v_site.id
         and o.normalized_facility_id = public.gridex_normalize_facility_id(v_incoming)
    ) then
      v_refused := v_refused || jsonb_build_object('field', v_field, 'stored', v_stored, 'entered', v_incoming,
        'reason', 'facility_id_used_by_other_site');
      v_fac_state := 'refused';
      continue;
    end if;

    if v_same then
      -- The site already has it; only an empty metering point value is completed.
      if v_has_point and v_point_stored is null and v_stored is not null and not v_point_verified then
        v_point_set := v_point_set || jsonb_build_object(v_point_field, v_stored);
        v_changed := v_changed || jsonb_build_object('field', v_field, 'target', 'metering_point', 'from', null, 'to', v_stored);
      end if;
      if v_field = 'facility_id' then v_fac_state := 'same'; v_fac_value := v_stored; end if;
      continue;
    end if;

    -- A verified metering point value that differs is protected like a verified site value.
    v_point_conflict := v_has_point and v_point_stored is not null and v_point_verified and (
      case when v_field = 'facility_id'
        then public.gridex_normalize_facility_id(v_point_stored) is distinct from public.gridex_normalize_facility_id(v_incoming)
        else v_point_stored is distinct from v_incoming end);
    v_needs_confirm := v_stored is not null or v_point_conflict;
    v_protections := '[]'::jsonb;
    v_confirmed := false;

    if v_needs_confirm then
      if (v_stored is not null and v_site_verified) or v_point_conflict then
        v_protections := v_protections || to_jsonb('grid_owner_verified'::text);
      end if;
      if v_signed then
        v_protections := v_protections || to_jsonb('contract_signed'::text);
      end if;
      -- The confirmation must name exactly what is stored now, the same entered value and
      -- the same protections (rows from 810000 carry neither point_stored nor protections).
      v_confirmed := v_has_issue and exists (
        select 1 from jsonb_array_elements(coalesce(v_issue.metadata -> 'conflicts', '[]'::jsonb)) e
         where e ->> 'field' = v_field
           and (e ->> 'stored') is not distinct from v_stored
           and e ->> 'entered' = v_incoming
           and (e ->> 'point_stored') is not distinct from (case when v_point_conflict then v_point_stored end)
           and coalesce(e -> 'protections', '[]'::jsonb) = v_protections
      );
      if not v_confirmed then
        v_conflicts := v_conflicts || (jsonb_build_object('field', v_field, 'stored', v_stored, 'entered', v_incoming,
          'protections', v_protections)
          || case when v_point_conflict then jsonb_build_object('point_stored', v_point_stored) else '{}'::jsonb end);
        if v_field = 'facility_id' then v_fac_state := 'conflict'; v_fac_value := v_incoming; end if;
        continue;
      end if;
    end if;

    v_reason := nullif(concat_ws('; ',
      case when v_protections ? 'grid_owner_verified' then 'confirmed overwrite of verified value' end,
      case when v_protections ? 'contract_signed' then 'after signing' end), '');
    if v_reason is not null and not (v_reasons ? v_reason) then
      v_reasons := v_reasons || to_jsonb(v_reason);
    end if;

    -- A grid-owner verified site value replaced with a different value: verification stays
    -- only when the grid owner already confirmed the new value for this site.
    if v_confirmed and v_stored is not null and v_site_verified then
      if public.gridex_contract_facility_value_grid_owner_confirmed_v1(p_company_id, v_site.id, v_field, v_incoming) then
        v_site_kept := v_site_kept || to_jsonb(v_field);
      else
        v_site_reset := v_site_reset || to_jsonb(v_field);
      end if;
    end if;

    v_site_set := v_site_set || jsonb_build_object(v_field, v_incoming);
    v_changed := v_changed || (jsonb_build_object('field', v_field, 'target', 'site', 'from', v_stored, 'to', v_incoming,
      'confirmed', v_needs_confirm)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason, 'protections', v_protections) else '{}'::jsonb end);
    if v_has_point and v_point_stored is distinct from v_incoming
       and (not v_point_verified or v_confirmed) then
      if v_point_verified and v_point_stored is not null then
        if public.gridex_contract_facility_value_grid_owner_confirmed_v1(p_company_id, v_site.id, v_field, v_incoming) then
          v_point_kept := v_point_kept || to_jsonb(v_field);
        else
          v_point_reset := v_point_reset || to_jsonb(v_field);
        end if;
      end if;
      v_point_set := v_point_set || jsonb_build_object(v_point_field, v_incoming);
      v_changed := v_changed || (jsonb_build_object('field', v_field, 'target', 'metering_point', 'from', v_point_stored, 'to', v_incoming)
        || case when v_reason is not null then jsonb_build_object('reason', v_reason, 'confirmed', true) else '{}'::jsonb end);
    end if;
    if v_field = 'facility_id' then v_fac_state := 'written'; v_fac_value := v_incoming; end if;
  end loop;

  -- Decision 2: the facility id is the metering point's mätpunkts-ID.
  if v_has_point and v_fac_state in ('written', 'same', 'conflict') then
    v_mp_stored := nullif(btrim(coalesce(v_point.meter_point_id, '')), '');
    if not public.gridex_is_valid_swedish_facility_id_v1(v_fac_value) then
      if v_mp_stored is null and v_fac_state <> 'conflict' then
        v_refused := v_refused || jsonb_build_object('field', 'meter_point_id', 'stored', null, 'entered', v_fac_value,
          'reason', 'not_swedish_facility_id');
      end if;
    else
      v_gsrn := regexp_replace(v_fac_value, '[\s-]', '', 'g');
      if regexp_replace(coalesce(v_mp_stored, ''), '[\s-]', '', 'g') = v_gsrn then
        null; -- already the same
      elsif exists (
        select 1 from public.metering_points o
         where o.company_id = p_company_id and o.id <> v_point.id
           and (o.meter_point_id = v_gsrn or regexp_replace(coalesce(o.meter_point_id, ''), '[\s-]', '', 'g') = v_gsrn)
      ) then
        v_refused := v_refused || jsonb_build_object('field', 'meter_point_id', 'stored', v_mp_stored, 'entered', v_gsrn,
          'reason', 'meter_point_id_used_by_other_point');
      elsif v_mp_stored is null then
        if v_fac_state <> 'conflict' then
          v_meter_point_set := v_gsrn;
        end if;
      else
        v_protections := '[]'::jsonb;
        if v_point_verified then v_protections := v_protections || to_jsonb('grid_owner_verified'::text); end if;
        if v_signed then v_protections := v_protections || to_jsonb('contract_signed'::text); end if;
        v_confirmed := v_fac_state <> 'conflict' and v_has_issue and exists (
          select 1 from jsonb_array_elements(coalesce(v_issue.metadata -> 'conflicts', '[]'::jsonb)) e
           where e ->> 'field' = 'meter_point_id' and e ->> 'stored' = v_mp_stored and e ->> 'entered' = v_gsrn
             and coalesce(e -> 'protections', '[]'::jsonb) = v_protections
        );
        if v_confirmed then
          v_meter_point_set := v_gsrn;
          if v_point_verified then
            v_mp_check := case when public.gridex_contract_facility_value_grid_owner_confirmed_v1(
              p_company_id, v_site.id, 'meter_point_id', v_gsrn) then 'kept' else 'reset' end;
          end if;
          v_reason := nullif(concat_ws('; ',
            case when v_protections ? 'grid_owner_verified' then 'confirmed overwrite of verified value' end,
            case when v_protections ? 'contract_signed' then 'after signing' end), '');
          if v_reason is not null and not (v_reasons ? v_reason) then
            v_reasons := v_reasons || to_jsonb(v_reason);
          end if;
        else
          v_conflicts := v_conflicts || jsonb_build_object('field', 'meter_point_id', 'stored', v_mp_stored,
            'entered', v_gsrn, 'protections', v_protections);
        end if;
      end if;
    end if;
  end if;

  if v_site_set <> '{}'::jsonb then
    update public.customer_sites s
       set facility_id = case when v_site_set ? 'facility_id' then v_site_set ->> 'facility_id' else s.facility_id end,
           grid_area_code = case when v_site_set ? 'grid_area_code' then v_site_set ->> 'grid_area_code' else s.grid_area_code end,
           price_area_code = case when v_site_set ? 'price_area_code' then v_site_set ->> 'price_area_code' else s.price_area_code end,
           metadata = coalesce(s.metadata, '{}'::jsonb) || jsonb_build_object('contract_send_facility', jsonb_build_object(
             'contract_id', p_contract_id, 'fields', (select jsonb_agg(k) from jsonb_object_keys(v_site_set) k),
             'source', 'contract_send_staff_entered', 'actor_user_id', p_actor_user_id, 'recorded_at', v_now,
             'overwrite_reasons', v_reasons)),
           updated_at = v_now,
           updated_by = p_actor_user_id
     where s.id = v_site.id and s.company_id = p_company_id and s.customer_id = p_customer_id;
  end if;

  if v_point_set <> '{}'::jsonb then
    update public.metering_points m
       set site_facility_id = case when v_point_set ? 'site_facility_id' then v_point_set ->> 'site_facility_id' else m.site_facility_id end,
           grid_area_code = case when v_point_set ? 'grid_area_code' then v_point_set ->> 'grid_area_code' else m.grid_area_code end,
           price_area_code = case when v_point_set ? 'price_area_code' then v_point_set ->> 'price_area_code' else m.price_area_code end,
           updated_at = v_now,
           updated_by = p_actor_user_id
     where m.id = v_point.id and m.company_id = p_company_id;
  end if;

  if v_meter_point_set is not null then
    begin
      update public.metering_points m
         set meter_point_id = v_meter_point_set, updated_at = v_now, updated_by = p_actor_user_id
       where m.id = v_point.id and m.company_id = p_company_id;
      v_changed := v_changed || (jsonb_build_object('field', 'meter_point_id', 'target', 'metering_point',
        'from', v_mp_stored, 'to', v_meter_point_set, 'confirmed', v_mp_stored is not null)
        || case when v_mp_stored is not null and v_reason is not null and v_confirmed
             then jsonb_build_object('reason', v_reason) else '{}'::jsonb end);
      if v_mp_check = 'kept' then
        v_point_kept := v_point_kept || to_jsonb('meter_point_id'::text);
      elsif v_mp_check = 'reset' then
        v_point_reset := v_point_reset || to_jsonb('meter_point_id'::text);
      end if;
    exception when unique_violation then
      -- Another metering point of the company took the id meanwhile.
      v_refused := v_refused || jsonb_build_object('field', 'meter_point_id', 'stored', v_mp_stored,
        'entered', v_meter_point_set, 'reason', 'meter_point_id_used_by_other_point');
      v_meter_point_set := null;
    end;
  end if;

  -- Owner decision 2026-12-20 (812000): an overwritten verified value that the grid owner has
  -- not confirmed resets the verification (the values the existing code uses for unverified
  -- data: site facility_data_status 'unverified', metering point verification_status
  -- 'pending_verification', verified-at cleared) and opens one follow-up for the grid owner.
  v_site_outcome := case when jsonb_array_length(v_site_reset) > 0 then 'reset'
                         when jsonb_array_length(v_site_kept) > 0 then 'kept' end;
  v_point_outcome := case when jsonb_array_length(v_point_reset) > 0 then 'reset'
                          when jsonb_array_length(v_point_kept) > 0 then 'kept' end;
  v_verification_note := case
    when 'reset' in (v_site_outcome, v_point_outcome) then 'verification reset, awaiting grid owner confirmation'
    when 'kept' in (v_site_outcome, v_point_outcome) then 'kept verified: matches grid owner confirmation' end;

  if v_site_outcome = 'reset' then
    update public.customer_sites s
       set facility_data_status = 'unverified',
           facility_data_verified_at = null,
           metadata = coalesce(s.metadata, '{}'::jsonb) || jsonb_build_object('facility_verification_reset', jsonb_build_object(
             'contract_id', p_contract_id, 'fields', v_site_reset, 'previous_status', v_site.facility_data_status,
             'previous_verified_at', v_site.facility_data_verified_at, 'actor_user_id', p_actor_user_id, 'reset_at', v_now,
             'reason', 'verification reset, awaiting grid owner confirmation')),
           updated_at = v_now,
           updated_by = p_actor_user_id
     where s.id = v_site.id and s.company_id = p_company_id and s.customer_id = p_customer_id;
  end if;

  if v_point_outcome = 'reset' then
    update public.metering_points m
       set verification_status = 'pending_verification',
           facility_data_status = 'unverified',
           facility_data_verified_at = null,
           metadata = coalesce(m.metadata, '{}'::jsonb) || jsonb_build_object('facility_verification_reset', jsonb_build_object(
             'contract_id', p_contract_id, 'fields', v_point_reset, 'previous_status', v_point.verification_status,
             'previous_verified_at', v_point.facility_data_verified_at, 'actor_user_id', p_actor_user_id, 'reset_at', v_now,
             'reason', 'verification reset, awaiting grid owner confirmation')),
           updated_at = v_now,
           updated_by = p_actor_user_id
     where m.id = v_point.id and m.company_id = p_company_id;
  end if;

  if 'reset' in (v_site_outcome, v_point_outcome) then
    -- One open follow-up per site (the site row is locked above, so this cannot race):
    -- the existing operator issue kind needs_grid_owner_followup. The application then asks
    -- the grid owner through the facility lookup when a valid fullmakt exists and links it.
    select q.id into v_followup_id
      from public.facility_data_quality_issues q
     where q.company_id = p_company_id and q.customer_site_id = v_site.id
       and q.issue_type = 'needs_grid_owner_followup' and q.source = 'contract_send'
       and q.status in ('open', 'waiting_grid_owner')
     order by q.created_at desc
     limit 1
     for update;
    if found then
      update public.facility_data_quality_issues q
         set facility_id = coalesce(v_site_set ->> 'facility_id', v_site.facility_id),
             grid_area_code = coalesce(v_site_set ->> 'grid_area_code', v_site.grid_area_code),
             price_area = coalesce(v_site_set ->> 'price_area_code', v_site.price_area_code),
             metering_point_id = coalesce(q.metering_point_id, case when v_has_point then v_point.id end),
             metadata = coalesce(q.metadata, '{}'::jsonb) || jsonb_build_object(
               'contract_id', p_contract_id,
               -- Fields of an earlier overwrite still wait for the grid owner: they are kept.
               'site_fields', (select coalesce(jsonb_agg(distinct f), '[]'::jsonb) from jsonb_array_elements(
                 case when jsonb_typeof(q.metadata -> 'site_fields') = 'array' then q.metadata -> 'site_fields' else '[]'::jsonb end || v_site_reset) f),
               'metering_point_fields', (select coalesce(jsonb_agg(distinct f), '[]'::jsonb) from jsonb_array_elements(
                 case when jsonb_typeof(q.metadata -> 'metering_point_fields') = 'array' then q.metadata -> 'metering_point_fields' else '[]'::jsonb end || v_point_reset) f),
               'updated_at', v_now, 'updated_by', p_actor_user_id)
       where q.id = v_followup_id and q.company_id = p_company_id;
    else
      insert into public.facility_data_quality_issues (
        company_id, customer_id, customer_site_id, metering_point_id, grid_owner_id, issue_type, status, severity,
        facility_id, grid_area_code, price_area, source, source_actor_id, source_error_code, recommended_action,
        retry_allowed, next_readiness_required, metadata)
      values (
        p_company_id, p_customer_id, v_site.id, case when v_has_point then v_point.id end,
        nullif(to_jsonb(v_site) ->> 'grid_owner_id', '')::uuid,
        'needs_grid_owner_followup', 'open', 'warning',
        coalesce(v_site_set ->> 'facility_id', v_site.facility_id),
        coalesce(v_site_set ->> 'grid_area_code', v_site.grid_area_code),
        coalesce(v_site_set ->> 'price_area_code', v_site.price_area_code),
        'contract_send', p_actor_user_id, 'verification_reset_after_overwrite',
        'Be nätägaren bekräfta de nya anläggningsuppgifterna. Verifieringen återställdes när ett verifierat värde skrevs över.',
        true, true,
        jsonb_build_object('reason', 'verification reset, awaiting grid owner confirmation', 'contract_id', p_contract_id,
          'site_fields', v_site_reset, 'metering_point_fields', v_point_reset, 'created_at', v_now))
      returning id into v_followup_id;
    end if;
  end if;

  v_verification := case when v_verification_note is not null then jsonb_build_object(
    'site', v_site_outcome, 'metering_point', v_point_outcome,
    'site_fields_reset', v_site_reset, 'site_fields_kept', v_site_kept,
    'metering_point_fields_reset', v_point_reset, 'metering_point_fields_kept', v_point_kept,
    'note', v_verification_note, 'followup_issue_id', v_followup_id) end;

  -- One open conflict row per contract: reused, updated to the current conflicts, and
  -- resolved once nothing is left to confirm.
  if not v_has_issue then
    select * into v_issue
      from public.facility_data_quality_issues q
     where q.company_id = p_company_id and q.customer_id = p_customer_id and q.customer_site_id = v_site.id
       and q.issue_type = 'contract_send_value_conflict' and q.status = 'open'
       and q.metadata ->> 'contract_id' = p_contract_id::text
     order by q.created_at desc
     limit 1
     for update;
    v_has_issue := found;
  end if;

  if jsonb_array_length(v_conflicts) > 0 then
    if v_has_issue then
      if v_issue.metadata -> 'conflicts' is distinct from v_conflicts then
        update public.facility_data_quality_issues
           set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('conflicts', v_conflicts, 'updated_at', v_now)
         where id = v_issue.id and company_id = p_company_id;
        v_conflict_recorded := true;
      end if;
      v_issue_id := v_issue.id;
    else
      insert into public.facility_data_quality_issues (
        company_id, customer_id, customer_site_id, metering_point_id, issue_type, status, severity,
        facility_id, grid_area_code, price_area, source, source_actor_id, recommended_action,
        retry_allowed, next_readiness_required, metadata)
      values (
        p_company_id, p_customer_id, v_site.id, case when v_has_point then v_point.id end,
        'contract_send_value_conflict', 'open', 'warning',
        v_site.facility_id, v_site.grid_area_code, v_site.price_area_code, 'contract_send', p_actor_user_id,
        'Bekräfta eller avvisa de anläggningsuppgifter som angavs när avtalet skickades.',
        false, false,
        jsonb_build_object('contract_id', p_contract_id, 'conflicts', v_conflicts, 'created_at', v_now))
      returning id into v_issue_id;
      v_conflict_recorded := true;
    end if;
  elsif v_has_issue then
    update public.facility_data_quality_issues
       set status = 'resolved', resolved_at = v_now, resolved_by = p_actor_user_id,
           metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
             'resolution', case when jsonb_array_length(v_changed) = 0 and jsonb_array_length(v_refused) > 0 then 'refused'
                                when p_confirm_issue_id is not null then 'confirmed' else 'no_conflict_left' end,
             'refused', v_refused, 'overwrite_reasons', v_reasons, 'resolved_at', v_now)
     where id = v_issue.id and company_id = p_company_id;
  end if;

  if jsonb_array_length(v_changed) > 0 or v_conflict_recorded then
    insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
    values (p_company_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
      case when p_actor_user_id is null then 'contract_send_facility' end,
      'customer_site', v_site.id::text,
      case when jsonb_array_length(v_changed) > 0 then 'contract_facility_values.registered'
           else 'contract_facility_values.conflict_recorded' end,
      jsonb_build_object('facility_id', v_site.facility_id, 'grid_area_code', v_site.grid_area_code,
        'price_area_code', v_site.price_area_code)
        || case when v_has_point then jsonb_build_object('metering_point', jsonb_build_object(
             'site_facility_id', v_point.site_facility_id, 'grid_area_code', v_point.grid_area_code,
             'price_area_code', v_point.price_area_code, 'meter_point_id', v_point.meter_point_id)) else '{}'::jsonb end,
      v_site_set
        || case when v_point_set <> '{}'::jsonb or v_meter_point_set is not null
             then jsonb_build_object('metering_point', v_point_set
               || case when v_meter_point_set is not null then jsonb_build_object('meter_point_id', v_meter_point_set) else '{}'::jsonb end)
             else '{}'::jsonb end,
      jsonb_build_object('customer_id', p_customer_id, 'contract_id', p_contract_id,
        'metering_point_id', case when v_has_point then v_point.id end, 'changed', v_changed,
        'conflicts', v_conflicts, 'refused', v_refused, 'issue_id', v_issue_id,
        'confirm_issue_id', p_confirm_issue_id, 'overwrite_reasons', v_reasons,
        'reason', case when jsonb_array_length(v_reasons) > 0
          then (select string_agg(r, '; ') from jsonb_array_elements_text(v_reasons) r) end)
        || case when v_verification is not null
             then jsonb_build_object('verification', v_verification, 'verification_note', v_verification_note)
             else '{}'::jsonb end,
      gen_random_uuid()::text, 'contract-send-facility:' || p_contract_id::text, 'customer_site', v_site.id::text,
      case when v_site_outcome = 'reset' then v_site.facility_data_status end,
      case when v_site_outcome = 'reset' then 'unverified' end);
  end if;

  return jsonb_build_object(
    'ok', true,
    'site_id', v_site.id,
    'metering_point_id', case when v_has_point then v_point.id end,
    'changed', v_changed,
    'conflicts', v_conflicts,
    'refused', v_refused,
    'issue_id', case when jsonb_array_length(v_conflicts) > 0 then v_issue_id end,
    'verification', v_verification);
end;
$$;

comment on function public.gridex_register_contract_facility_values_v1(uuid, uuid, uuid, uuid, jsonb, uuid) is
  'Plan §11 (810000, owner decisions 2026-12-20 in 811000 and 812000): company-bound write-back of the facility values of a sent contract to its site and metering point, including meter_point_id from a valid Swedish facility id; every different stored value, also a grid-owner verified one or one after signing, is overwritten only with a confirmation of the exact stored value; a verified value replaced with one the grid owner has not confirmed for the site resets the verification and opens one grid-owner follow-up; a facility id or meter_point_id used elsewhere in the company is refused; audited with reason; idempotent.';

revoke all on function public.gridex_register_contract_facility_values_v1(uuid, uuid, uuid, uuid, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.gridex_register_contract_facility_values_v1(uuid, uuid, uuid, uuid, jsonb, uuid)
  to service_role;

commit;
