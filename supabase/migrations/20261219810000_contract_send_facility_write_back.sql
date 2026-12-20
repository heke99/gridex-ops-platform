-- Plan §11 phase 2 (avtalsmallar-plan): the facility values staff enter or confirm when a
-- contract is sent for signing are written back to the contract's own site and metering
-- point, so the switch and the grid-owner requests use the values the customer signed.
--
-- What this adds (forward only; no existing table, column, function, grant or row changes):
--
--   public.gridex_register_contract_facility_values_v1(company, customer, contract, actor,
--     values, confirm_issue_id) -> jsonb
--
--   * Company-bound: the contract is locked by id, company and customer; its site
--     (customer_site_id, else site_id) and its metering point must be in the same company,
--     customer and site. The actor needs contracts.write in that company.
--   * Fields: facility_id, grid_area_code, price_area_code (SE1-SE4). The address is not
--     written here (the address commit gridex_commit_customer_site_address keeps its own
--     rules); the facility id is never copied into meter_point_id.
--   * Per field: an empty stored value is filled; an equal value (facility ids compared
--     normalised) changes nothing; a different value is a conflict and nothing is
--     written for it. A conflict is recorded as one open facility_data_quality_issues row
--     per contract (issue_type contract_send_value_conflict) with the stored and entered
--     value. Staff confirm that row: a later call with p_confirm_issue_id overwrites a
--     field only when the row still names the current stored value and the same entered
--     value.
--   * Never overwritten, even with a confirmation (owner default 2026-12-20): a value the
--     grid owner verified (site facility_data_status verified or facility_data_verified_at;
--     a verified metering point), and any value once the contract is signed. A facility id
--     another site of the company already uses is refused. Refusals say why.
--   * The metering point follows the site: site_facility_id, grid_area_code and
--     price_area_code are filled or set with the site's new value, never against a
--     verified metering point.
--   * Idempotent: the same values again change nothing and write no audit row; an open
--     conflict row for the contract is reused.
--   * Audit: one audit_logs row per call that changes a value or records a conflict.
--
--   public.gridex_keep_contract_facility_values_v1(company, customer, contract, actor, issue)
--     -> jsonb: staff keep the stored values; the open conflict row is closed as ignored
--     and audited, nothing else changes.

begin;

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
  v_confirmed boolean;
  v_entry jsonb;
  v_site_set jsonb := '{}'::jsonb;
  v_point_set jsonb := '{}'::jsonb;
  v_changed jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_refused jsonb := '[]'::jsonb;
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

    if v_field = 'price_area_code' and v_incoming not in ('SE1', 'SE2', 'SE3', 'SE4') then
      v_refused := v_refused || jsonb_build_object('field', v_field, 'entered', v_incoming, 'reason', 'invalid_value');
      continue;
    end if;
    if v_field = 'grid_area_code' and v_incoming !~ '^[A-Z0-9]{3,8}$' then
      v_refused := v_refused || jsonb_build_object('field', v_field, 'entered', v_incoming, 'reason', 'invalid_value');
      continue;
    end if;
    if v_field = 'facility_id' and public.gridex_normalize_facility_id(v_incoming) is null then
      v_refused := v_refused || jsonb_build_object('field', v_field, 'entered', v_incoming, 'reason', 'invalid_value');
      continue;
    end if;

    v_same := case when v_field = 'facility_id'
      then public.gridex_normalize_facility_id(v_stored) is not distinct from public.gridex_normalize_facility_id(v_incoming)
      else v_stored is not distinct from v_incoming end;

    -- A facility id belongs to one site of the company.
    if v_field = 'facility_id' and not v_same and exists (
      select 1 from public.customer_sites o
       where o.company_id = p_company_id and o.id <> v_site.id
         and o.normalized_facility_id = public.gridex_normalize_facility_id(v_incoming)
    ) then
      v_refused := v_refused || jsonb_build_object('field', v_field, 'stored', v_stored, 'entered', v_incoming,
        'reason', 'facility_id_used_by_other_site');
      continue;
    end if;

    if v_same then
      -- The site already has it; only an empty metering point value is completed.
      if v_has_point and v_point_stored is null and v_stored is not null and not v_point_verified then
        v_point_set := v_point_set || jsonb_build_object(v_point_field, v_stored);
        v_changed := v_changed || jsonb_build_object('field', v_field, 'target', 'metering_point', 'from', null, 'to', v_stored);
      end if;
      continue;
    end if;

    -- The metering point must agree with the new value; a verified one is never changed.
    if v_has_point and v_point_stored is not null and v_point_verified and (
      case when v_field = 'facility_id'
        then public.gridex_normalize_facility_id(v_point_stored) is distinct from public.gridex_normalize_facility_id(v_incoming)
        else v_point_stored is distinct from v_incoming end
    ) then
      v_refused := v_refused || jsonb_build_object('field', v_field, 'stored', v_point_stored, 'entered', v_incoming,
        'reason', 'metering_point_verified');
      continue;
    end if;

    if v_stored is not null then
      if v_site_verified then
        v_refused := v_refused || jsonb_build_object('field', v_field, 'stored', v_stored, 'entered', v_incoming,
          'reason', 'grid_owner_verified');
        continue;
      end if;
      if v_signed then
        v_refused := v_refused || jsonb_build_object('field', v_field, 'stored', v_stored, 'entered', v_incoming,
          'reason', 'contract_signed');
        continue;
      end if;
      v_confirmed := v_has_issue and exists (
        select 1 from jsonb_array_elements(coalesce(v_issue.metadata -> 'conflicts', '[]'::jsonb)) e
         where e ->> 'field' = v_field and e ->> 'stored' = v_stored and e ->> 'entered' = v_incoming
      );
      if not v_confirmed then
        v_conflicts := v_conflicts || jsonb_build_object('field', v_field, 'stored', v_stored, 'entered', v_incoming);
        continue;
      end if;
    end if;

    v_site_set := v_site_set || jsonb_build_object(v_field, v_incoming);
    v_changed := v_changed || jsonb_build_object('field', v_field, 'target', 'site', 'from', v_stored, 'to', v_incoming,
      'confirmed', v_stored is not null);
    if v_has_point and not v_point_verified
       and v_point_stored is distinct from v_incoming then
      v_point_set := v_point_set || jsonb_build_object(v_point_field, v_incoming);
      v_changed := v_changed || jsonb_build_object('field', v_field, 'target', 'metering_point', 'from', v_point_stored, 'to', v_incoming);
    end if;
  end loop;

  if v_site_set <> '{}'::jsonb then
    update public.customer_sites s
       set facility_id = case when v_site_set ? 'facility_id' then v_site_set ->> 'facility_id' else s.facility_id end,
           grid_area_code = case when v_site_set ? 'grid_area_code' then v_site_set ->> 'grid_area_code' else s.grid_area_code end,
           price_area_code = case when v_site_set ? 'price_area_code' then v_site_set ->> 'price_area_code' else s.price_area_code end,
           metadata = coalesce(s.metadata, '{}'::jsonb) || jsonb_build_object('contract_send_facility', jsonb_build_object(
             'contract_id', p_contract_id, 'fields', (select jsonb_agg(k) from jsonb_object_keys(v_site_set) k),
             'source', 'contract_send_staff_entered', 'actor_user_id', p_actor_user_id, 'recorded_at', v_now)),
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
             'refused', v_refused, 'resolved_at', v_now)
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
        'price_area_code', v_site.price_area_code),
      v_site_set,
      jsonb_build_object('customer_id', p_customer_id, 'contract_id', p_contract_id,
        'metering_point_id', case when v_has_point then v_point.id end, 'changed', v_changed,
        'conflicts', v_conflicts, 'refused', v_refused, 'issue_id', v_issue_id,
        'confirm_issue_id', p_confirm_issue_id),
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
  'Plan §11 phase 2: company-bound write-back of the facility values of a sent contract to its site and metering point; confirm before overwrite, never over grid-owner verified values or after signing; audited; idempotent.';

revoke all on function public.gridex_register_contract_facility_values_v1(uuid, uuid, uuid, uuid, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.gridex_register_contract_facility_values_v1(uuid, uuid, uuid, uuid, jsonb, uuid)
  to service_role;

-- Staff keep the stored values: the open conflict row of the contract is closed as ignored
-- (nothing on the site or metering point changes) and the decision is audited. Same company,
-- customer and permission binding as the write-back; a closed or foreign row is not found.
create or replace function public.gridex_keep_contract_facility_values_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_contract_id uuid,
  p_actor_user_id uuid,
  p_issue_id uuid
) returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_issue public.facility_data_quality_issues%rowtype;
  v_now timestamptz := now();
begin
  if p_company_id is null or p_customer_id is null or p_contract_id is null or p_issue_id is null then
    raise exception using errcode = '22023', message = 'contract_facility_scope_required';
  end if;
  if not coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'contracts.write'), false) then
    raise exception using errcode = '42501', message = 'contract_facility_permission_denied';
  end if;
  perform 1 from public.customer_contracts c
   where c.id = p_contract_id and c.company_id = p_company_id and c.customer_id = p_customer_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'contract_facility_contract_not_found';
  end if;

  select * into v_issue
    from public.facility_data_quality_issues q
   where q.id = p_issue_id and q.company_id = p_company_id and q.customer_id = p_customer_id
     and q.issue_type = 'contract_send_value_conflict' and q.status = 'open'
     and q.metadata ->> 'contract_id' = p_contract_id::text
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'confirmation_not_found');
  end if;

  update public.facility_data_quality_issues
     set status = 'ignored', resolved_at = v_now, resolved_by = p_actor_user_id,
         metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('resolution', 'kept_stored_values', 'resolved_at', v_now)
   where id = v_issue.id and company_id = p_company_id;

  insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_company_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
    case when p_actor_user_id is null then 'contract_send_facility' end,
    'customer_site', v_issue.customer_site_id::text, 'contract_facility_values.kept_stored',
    null, null,
    jsonb_build_object('customer_id', p_customer_id, 'contract_id', p_contract_id, 'issue_id', v_issue.id,
      'conflicts', coalesce(v_issue.metadata -> 'conflicts', '[]'::jsonb)),
    gen_random_uuid()::text, 'contract-send-facility:' || p_contract_id::text, 'customer_site', v_issue.customer_site_id::text,
    'open', 'ignored');

  return jsonb_build_object('ok', true, 'issue_id', v_issue.id, 'site_id', v_issue.customer_site_id);
end;
$$;

comment on function public.gridex_keep_contract_facility_values_v1(uuid, uuid, uuid, uuid, uuid) is
  'Plan §11 phase 2: staff keep the stored facility values; closes the contract''s open contract_send_value_conflict row as ignored, company-bound and audited.';

revoke all on function public.gridex_keep_contract_facility_values_v1(uuid, uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.gridex_keep_contract_facility_values_v1(uuid, uuid, uuid, uuid, uuid)
  to service_role;

commit;
