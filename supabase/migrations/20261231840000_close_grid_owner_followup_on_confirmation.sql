-- Closes the grid-owner follow-up of 20261231812000 when the grid owner has answered.
--
-- 812000 opens one facility_data_quality_issues row per site (issue_type
-- 'needs_grid_owner_followup', source 'contract_send') when a verified value is overwritten.
-- Nothing closed it. Now, whenever the grid owner's confirmation of a site is stored, each
-- open row of exactly that company and site is checked field by field:
--   * the row names its fields in metadata.site_fields and metadata.metering_point_fields;
--   * a field is confirmed when the value stored NOW on the site (or on the row's metering
--     point) equals a value the grid owner confirmed for the same company and site
--     (gridex_contract_facility_value_grid_owner_confirmed_v1, 812000);
--   * confirmed fields leave the row; when none is left the row becomes 'resolved'. A
--     remaining field keeps the row open. Every change is audited as the system actor.
--
-- The confirmation is stored in three places (812000 reads the same three), also by the Z02
-- receipt. Deferred constraint triggers there run at commit, after the same transaction has
-- written the site and metering point, so every path is covered without changing any of them.
-- A failure here never stops the receipt of the answer: the row stays open for the operator.
--
-- Forward only: no table, column, constraint, policy or existing row changes.

begin;
set local lock_timeout = '3s';

create function public.gridex_close_grid_owner_followups_v1(p_company_id uuid, p_site_id uuid)
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_site public.customer_sites%rowtype;
  v_point public.metering_points%rowtype;
  v_issue public.facility_data_quality_issues%rowtype;
  v_field text;
  v_value text;
  v_site_left jsonb;
  v_point_left jsonb;
  v_confirmed jsonb;
  v_status text;
  v_metadata jsonb;
  v_now timestamptz := now();
  v_request text;
  v_closed integer := 0;
begin
  if p_company_id is null or p_site_id is null then return 0; end if;
  -- Cheap exit: almost no answer has an open follow-up.
  if not exists (select 1 from public.facility_data_quality_issues q
      where q.company_id = p_company_id and q.customer_site_id = p_site_id
        and q.issue_type = 'needs_grid_owner_followup' and q.source = 'contract_send'
        and q.status in ('open', 'waiting_grid_owner')) then
    return 0;
  end if;
  -- The site first, then the row: the order 812000 locks them in.
  select * into v_site from public.customer_sites s where s.id = p_site_id and s.company_id = p_company_id for update;
  if not found then return 0; end if;

  for v_issue in
    select * from public.facility_data_quality_issues q
     where q.company_id = p_company_id and q.customer_site_id = p_site_id
       and q.issue_type = 'needs_grid_owner_followup' and q.source = 'contract_send'
       and q.status in ('open', 'waiting_grid_owner')
     order by q.created_at
     for update
  loop
    v_site_left := '[]'::jsonb;
    v_point_left := '[]'::jsonb;
    v_confirmed := '[]'::jsonb;

    for v_field in select jsonb_array_elements_text(case when jsonb_typeof(v_issue.metadata -> 'site_fields') = 'array'
        then v_issue.metadata -> 'site_fields' else '[]'::jsonb end) loop
      v_value := case v_field when 'facility_id' then v_site.facility_id when 'grid_area_code' then v_site.grid_area_code
        when 'price_area_code' then v_site.price_area_code end;
      if public.gridex_contract_facility_value_grid_owner_confirmed_v1(p_company_id, p_site_id, v_field, v_value) then
        v_confirmed := v_confirmed || jsonb_build_object('target', 'site', 'field', v_field, 'value', v_value);
      else
        v_site_left := v_site_left || to_jsonb(v_field);
      end if;
    end loop;

    select * into v_point from public.metering_points m
     where m.id = v_issue.metering_point_id and m.company_id = p_company_id
       and coalesce(m.customer_site_id, m.site_id) = p_site_id;
    for v_field in select jsonb_array_elements_text(case when jsonb_typeof(v_issue.metadata -> 'metering_point_fields') = 'array'
        then v_issue.metadata -> 'metering_point_fields' else '[]'::jsonb end) loop
      v_value := case v_field when 'facility_id' then v_point.site_facility_id when 'grid_area_code' then v_point.grid_area_code
        when 'price_area_code' then v_point.price_area_code when 'meter_point_id' then v_point.meter_point_id end;
      if public.gridex_contract_facility_value_grid_owner_confirmed_v1(p_company_id, p_site_id, v_field, v_value) then
        v_confirmed := v_confirmed || jsonb_build_object('target', 'metering_point', 'field', v_field, 'value', v_value);
      else
        v_point_left := v_point_left || to_jsonb(v_field);
      end if;
    end loop;

    -- Nothing new is confirmed, or the row names no field: it stays for the operator.
    continue when jsonb_array_length(v_confirmed) = 0;

    v_status := case when jsonb_array_length(v_site_left) + jsonb_array_length(v_point_left) = 0
      then 'resolved' else v_issue.status end;
    v_metadata := coalesce(v_issue.metadata, '{}'::jsonb) || jsonb_build_object(
      'site_fields', v_site_left, 'metering_point_fields', v_point_left,
      'confirmed_fields', case when jsonb_typeof(v_issue.metadata -> 'confirmed_fields') = 'array'
        then v_issue.metadata -> 'confirmed_fields' else '[]'::jsonb end || v_confirmed,
      'confirmed_by_grid_owner_at', v_now);
    update public.facility_data_quality_issues q
       set status = v_status, resolved_at = case when v_status = 'resolved' then v_now else q.resolved_at end, metadata = v_metadata
     where q.id = v_issue.id and q.company_id = p_company_id;

    v_request := 'grid-owner-followup:' || v_issue.id::text || ':' || gen_random_uuid()::text;
    insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
    values (p_company_id, null, 'system', 'grid_owner_confirmation', 'facility_data_quality_issue', v_issue.id::text,
      case when v_status = 'resolved' then 'facility_followup.resolved_by_grid_owner' else 'facility_followup.partly_confirmed_by_grid_owner' end,
      jsonb_build_object('status', v_issue.status, 'site_fields', v_issue.metadata -> 'site_fields',
        'metering_point_fields', v_issue.metadata -> 'metering_point_fields'),
      jsonb_build_object('status', v_status, 'site_fields', v_site_left, 'metering_point_fields', v_point_left),
      jsonb_build_object('customer_id', v_issue.customer_id, 'customer_site_id', p_site_id,
        'contract_id', v_issue.metadata -> 'contract_id', 'confirmed_fields', v_confirmed),
      v_request, v_request, 'facility_data_quality_issue', v_issue.id::text, v_issue.status, v_status);
    if v_status = 'resolved' then v_closed := v_closed + 1; end if;
  end loop;
  return v_closed;
end;
$$;

comment on function public.gridex_close_grid_owner_followups_v1(uuid, uuid) is
  'Resolves the open grid-owner follow-ups (812000) of one company and site whose fields the grid owner has confirmed; audited per row (840000).';
revoke all on function public.gridex_close_grid_owner_followups_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_close_grid_owner_followups_v1(uuid, uuid) to service_role;

create function public.gridex_close_grid_owner_followups_trigger_v1()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_row jsonb := to_jsonb(new);
begin
  perform public.gridex_close_grid_owner_followups_v1((v_row ->> 'company_id')::uuid,
    coalesce(v_row ->> 'customer_site_id', v_row ->> 'site_id')::uuid);
  return null;
exception when others then
  -- The grid owner's answer is always kept; the follow-up stays open and visible.
  raise warning 'grid-owner follow-up not closed for %: %', tg_table_name, sqlerrm;
  return null;
end;
$$;
revoke all on function public.gridex_close_grid_owner_followups_trigger_v1() from public, anon, authenticated;

create constraint trigger gridex_close_grid_owner_followups_request
  after insert or update on public.grid_owner_information_requests
  deferrable initially deferred for each row
  when (new.status = 'completed' and new.customer_site_id is not null)
  execute function public.gridex_close_grid_owner_followups_trigger_v1();

create constraint trigger gridex_close_grid_owner_followups_resolution
  after insert or update on public.customer_site_resolution
  deferrable initially deferred for each row
  when (new.resolution_status = 'facility_verified' and new.customer_site_id is not null)
  execute function public.gridex_close_grid_owner_followups_trigger_v1();

create constraint trigger gridex_close_grid_owner_followups_z02
  after insert or update on public.customer_info_requests
  deferrable initially deferred for each row
  when (jsonb_typeof(new.verified_payload -> 'z02') = 'object' and new.site_id is not null)
  execute function public.gridex_close_grid_owner_followups_trigger_v1();

commit;
