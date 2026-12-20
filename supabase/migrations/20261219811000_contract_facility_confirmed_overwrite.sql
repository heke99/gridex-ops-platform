-- Plan §11 owner decisions 2026-12-20 (avtalsmallar-plan §11, follow-up to 20261219810000).
--
-- Replaces public.gridex_register_contract_facility_values_v1 (same signature, same grants)
-- and adds one helper. Forward only: no table, column, policy or row changes.
--
-- 1. Overwrite with confirmation is allowed after signing and for values the grid owner
--    verified (site facility_data_status verified / facility_data_verified_at, or a
--    verified metering point). These were refused even with a confirmation before. Now:
--      * such a value is a conflict like any other, recorded on the contract's open
--        contract_send_value_conflict row with `protections`
--        (grid_owner_verified and/or contract_signed) so staff see why it is protected;
--      * it is overwritten only with an explicit confirmation of that row naming the exact
--        current stored value (site and, when it differs, metering point), the same entered
--        value and the same protections. A value that became verified or a contract that
--        was signed after the row was recorded needs a new confirmation;
--      * the change is audited with old and new values and the reason
--        "confirmed overwrite of verified value" or "after signing".
--    A facility id another site of the same company uses stays refused.
-- 2. The facility id is copied into metering_points.meter_point_id when that is empty
--    (in Sweden the anläggnings-ID is the 18-digit mätpunkts-ID). Only a valid Swedish
--    GSRN (18 digits, prefix 735999, GS1 mod-10 check digit, as lib/identity/swedish.ts)
--    is copied, digits only. A meter_point_id another metering point of the company uses
--    is refused (unique index metering_points_company_meter_point_uk). A different stored
--    meter_point_id is a conflict with the same confirm flow; it is written only together
--    with an accepted (filled, equal or confirmed) facility id.
--
-- Unchanged: company/customer/contract/site/metering point binding, contracts.write in the
-- company, invalid values refused, idempotency (same values again change nothing and write
-- no audit row), one open conflict row per contract, keep function (810000).

begin;

create or replace function public.gridex_is_valid_swedish_facility_id_v1(p_value text)
returns boolean
language sql
immutable
set search_path to 'pg_catalog', 'pg_temp'
as $$
  -- Mirrors isValidSwedishFacilityId (lib/identity/swedish.ts): spaces and hyphens removed,
  -- 18 digits, prefix 735999, GS1 mod-10 check digit (weights 3,1,3,1,... from the left).
  with v as (select regexp_replace(coalesce(p_value, ''), '[\s-]', '', 'g') as d)
  select coalesce((
    select v.d ~ '^735999[0-9]{12}$'
       and (select sum(substr(v.d, i, 1)::int * case when i % 2 = 1 then 3 else 1 end)
              from generate_series(1, 18) i) % 10 = 0
      from v), false)
$$;

comment on function public.gridex_is_valid_swedish_facility_id_v1(text) is
  'Plan §11 owner decision 2026-12-20: a Swedish anläggnings-ID (18-digit GSRN, prefix 735999, GS1 mod-10 check digit); mirrors lib/identity/swedish.ts isValidSwedishFacilityId.';

revoke all on function public.gridex_is_valid_swedish_facility_id_v1(text) from public, anon;
grant execute on function public.gridex_is_valid_swedish_facility_id_v1(text) to authenticated, service_role;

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

    v_site_set := v_site_set || jsonb_build_object(v_field, v_incoming);
    v_changed := v_changed || (jsonb_build_object('field', v_field, 'target', 'site', 'from', v_stored, 'to', v_incoming,
      'confirmed', v_needs_confirm)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason, 'protections', v_protections) else '{}'::jsonb end);
    if v_has_point and v_point_stored is distinct from v_incoming
       and (not v_point_verified or v_confirmed) then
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
    exception when unique_violation then
      -- Another metering point of the company took the id meanwhile.
      v_refused := v_refused || jsonb_build_object('field', 'meter_point_id', 'stored', v_mp_stored,
        'entered', v_meter_point_set, 'reason', 'meter_point_id_used_by_other_point');
      v_meter_point_set := null;
    end;
  end if;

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
          then (select string_agg(r, '; ') from jsonb_array_elements_text(v_reasons) r) end),
      gen_random_uuid()::text, 'contract-send-facility:' || p_contract_id::text, 'customer_site', v_site.id::text,
      null, null);
  end if;

  return jsonb_build_object(
    'ok', true,
    'site_id', v_site.id,
    'metering_point_id', case when v_has_point then v_point.id end,
    'changed', v_changed,
    'conflicts', v_conflicts,
    'refused', v_refused,
    'issue_id', case when jsonb_array_length(v_conflicts) > 0 then v_issue_id end);
end;
$$;

comment on function public.gridex_register_contract_facility_values_v1(uuid, uuid, uuid, uuid, jsonb, uuid) is
  'Plan §11 (810000, owner decisions 2026-12-20 in 811000): company-bound write-back of the facility values of a sent contract to its site and metering point, including meter_point_id from a valid Swedish facility id; every different stored value, also a grid-owner verified one or one after signing, is overwritten only with a confirmation of the exact stored value; a facility id or meter_point_id used elsewhere in the company is refused; audited with reason; idempotent.';

revoke all on function public.gridex_register_contract_facility_values_v1(uuid, uuid, uuid, uuid, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.gridex_register_contract_facility_values_v1(uuid, uuid, uuid, uuid, jsonb, uuid)
  to service_role;

commit;
