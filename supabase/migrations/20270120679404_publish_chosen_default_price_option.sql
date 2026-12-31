-- EX-08: mallen sparar vilket prisalternativ som är standard i metadata, inte i kolumnen. Med två alternativ fick
-- därför inget av dem standardvalet när avtalet publicerades. Nu följer mallens val med. Finns två standardval stoppas
-- publiceringen som förut, och utan val sätts inget.
CREATE OR REPLACE FUNCTION public.gridex_materialize_publication_price_options_v1(p_publication_version_id uuid, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
    AS $$
declare
  v public.contract_publication_versions%rowtype;
  v_company_id uuid;
  v_source_publication_version_id uuid;
  v_source_kind text;
  v_prior_candidate_count integer:=0;
  v_prior_graph_count integer:=0;
  v_source_option_count integer:=0;
  v_source_default_count integer:=0;
  v_inserted integer:=0;
  v_target_option_count integer:=0;
begin
  select publication_version.* into v
  from public.contract_publication_versions publication_version
  where publication_version.id=p_publication_version_id
  for update;

  if not found then
    raise exception using errcode='P0002',
      message='PUBLICATION_VERSION_NOT_FOUND';
  end if;

  select assignment.company_id into v_company_id
  from public.contract_publications publication
  join public.tenant_contract_assignments assignment
    on assignment.id=publication.assignment_id
  where publication.id=v.contract_publication_id;

  if not found then
    raise exception using errcode='23514',
      message='PUBLICATION_TENANT_NOT_READY';
  end if;

  if exists(
    select 1 from public.contract_price_options target
    where target.contract_publication_version_id=v.id
      and target.status='active'
  ) then
    v_source_kind:='existing_snapshot';
  elsif exists(
    select 1 from public.contract_price_options template
    where template.company_id=v_company_id
      and template.contract_product_version_id=v.contract_product_version_id
      and template.price_plan_version_id=v.price_plan_version_id
      and template.contract_publication_version_id is null
      and template.status='active'
  ) then
    v_source_kind:='template';
  else
    with candidate_versions as (
      select distinct source.contract_publication_version_id id
      from public.contract_price_options source
      join public.contract_publication_versions source_version
        on source_version.id=source.contract_publication_version_id
      join public.contract_publications source_publication
        on source_publication.id=source_version.contract_publication_id
      join public.tenant_contract_assignments source_assignment
        on source_assignment.id=source_publication.assignment_id
      where source_assignment.company_id=v_company_id
        and source.contract_product_version_id=v.contract_product_version_id
        and source.price_plan_version_id=v.price_plan_version_id
        and source.contract_publication_version_id<>v.id
        and source.status='active'
    )
    select count(*),count(distinct
      public.gridex_publication_price_options_json_v1(candidate.id)::text)
      into v_prior_candidate_count,v_prior_graph_count
    from candidate_versions candidate;

    if v_prior_candidate_count=0 then
      raise exception using errcode='23514',
        message='PUBLICATION_PRICE_OPTIONS_MISSING';
    elsif v_prior_graph_count<>1 then
      raise exception using errcode='23514',
        message='PUBLICATION_PRICE_SOURCE_AMBIGUOUS';
    end if;

    select source.contract_publication_version_id
      into v_source_publication_version_id
    from public.contract_price_options source
    join public.contract_publication_versions source_version
      on source_version.id=source.contract_publication_version_id
    join public.contract_publications source_publication
      on source_publication.id=source_version.contract_publication_id
    join public.tenant_contract_assignments source_assignment
      on source_assignment.id=source_publication.assignment_id
    where source_assignment.company_id=v_company_id
      and source.contract_product_version_id=v.contract_product_version_id
      and source.price_plan_version_id=v.price_plan_version_id
      and source.contract_publication_version_id<>v.id
      and source.status='active'
    group by source.contract_publication_version_id,
      source_version.version_number,source_version.created_at
    order by source_version.version_number desc,source_version.created_at desc
    limit 1;
    v_source_kind:='prior_snapshot';
  end if;

  if v_source_kind<>'existing_snapshot' then
    select count(*),count(*) filter(where coalesce(source.is_default,source.metadata->>'is_default'='true',false))
      into v_source_option_count,v_source_default_count
    from public.contract_price_options source
    where source.company_id=v_company_id
      and source.contract_product_version_id=v.contract_product_version_id
      and source.price_plan_version_id=v.price_plan_version_id
      and source.status='active'
      and (
        (v_source_kind='template'
          and source.contract_publication_version_id is null)
        or (v_source_kind='prior_snapshot'
          and source.contract_publication_version_id=
            v_source_publication_version_id)
      );

    if v_source_option_count=0 then
      raise exception using errcode='23514',
        message='PUBLICATION_PRICE_OPTIONS_MISSING';
    elsif v_source_default_count>1 then
      raise exception using errcode='23514',
        message='PUBLICATION_PRICE_OPTION_DEFAULT_INVALID';
    end if;

    with source_options as (
      select source.*
      from public.contract_price_options source
      where source.company_id=v_company_id
        and source.contract_product_version_id=v.contract_product_version_id
        and source.price_plan_version_id=v.price_plan_version_id
        and source.status='active'
        and (
          (v_source_kind='template'
            and source.contract_publication_version_id is null)
          or (v_source_kind='prior_snapshot'
            and source.contract_publication_version_id=
              v_source_publication_version_id)
        )
    ), source_stats as (
      select count(*) option_count from source_options
    ), inserted as (
      insert into public.contract_price_options(
        company_id,contract_product_version_id,price_plan_version_id,
        contract_publication_version_id,option_reference,option_code,
        customer_name,internal_description,contract_type,binding_months,
        notice_months,auto_renew_enabled,renewal_term_months,valid_from,
        valid_to,earliest_start_date,latest_start_date,status,sort_order,
        version_number,metadata,created_by,customer_type,is_default,
        selection_required
      )
      select source.company_id,source.contract_product_version_id,
        source.price_plan_version_id,v.id,source.option_reference,
        source.option_code,source.customer_name,source.internal_description,
        source.contract_type,source.binding_months,source.notice_months,
        source.auto_renew_enabled,source.renewal_term_months,
        source.valid_from,source.valid_to,source.earliest_start_date,
        source.latest_start_date,source.status,source.sort_order,
        source.version_number,
        coalesce(source.metadata,'{}'::jsonb)||jsonb_build_object(
          'materialized_from_price_option_id',source.id,
          'materialized_source_kind',v_source_kind
        ),coalesce(p_actor_user_id,source.created_by),
        coalesce(source.customer_type,v.customer_type),
        coalesce(source.is_default,source_stats.option_count=1
          or coalesce(source.metadata->>'is_default'='true',false)),
        coalesce(source.selection_required,source_stats.option_count>1)
      from source_options source
      cross join source_stats
      where not exists(
        select 1 from public.contract_price_options target
        where target.contract_publication_version_id=v.id
          and (
            target.option_reference=source.option_reference
            or target.option_code=source.option_code
          )
      )
      returning id
    )
    select count(*) into v_inserted from inserted;
  end if;

  select count(*) into v_target_option_count
  from public.contract_price_options target
  where target.contract_publication_version_id=v.id
    and target.status='active';

  if v_target_option_count=0 then
    raise exception using errcode='23514',
      message='PUBLICATION_PRICE_OPTION_SNAPSHOT_INSERT_FAILED',
      detail=jsonb_build_object(
        'publication_version_id',v.id,
        'source_kind',v_source_kind,
        'source_publication_version_id',v_source_publication_version_id,
        'source_option_count',v_source_option_count,
        'inserted_price_options',v_inserted,
        'target_price_option_count',v_target_option_count,
        'unique_objects',public.gridex_price_option_unique_objects_v1()
      )::text;
  end if;

  if v_source_kind<>'existing_snapshot'
     and v_target_option_count<>v_source_option_count then
    raise exception using errcode='23514',
      message='PUBLICATION_PRICE_OPTION_SNAPSHOT_COUNT_MISMATCH',
      detail=jsonb_build_object(
        'publication_version_id',v.id,
        'source_kind',v_source_kind,
        'source_publication_version_id',v_source_publication_version_id,
        'source_option_count',v_source_option_count,
        'inserted_price_options',v_inserted,
        'target_price_option_count',v_target_option_count,
        'unique_objects',public.gridex_price_option_unique_objects_v1()
      )::text;
  end if;

  -- Copy area rows without a broad conflict handler. Existing rows are skipped
  -- only by their canonical option + area identity.
  insert into public.contract_price_option_area_prices(
    company_id,contract_price_option_id,price_plan_version_id,
    price_row_reference,price_area,amount,unit,vat_treatment,
    valid_from,valid_to,metadata,created_by,status
  )
  select target.company_id,target.id,target.price_plan_version_id,
    source_area.price_row_reference,source_area.price_area,
    source_area.amount,source_area.unit,source_area.vat_treatment,
    source_area.valid_from,source_area.valid_to,
    coalesce(source_area.metadata,'{}'::jsonb)||jsonb_build_object(
      'materialized_from_area_price_id',source_area.id
    ),coalesce(p_actor_user_id,source_area.created_by),source_area.status
  from public.contract_price_options target
  join public.contract_price_options source
    on source.id=(target.metadata->>'materialized_from_price_option_id')::uuid
  join public.contract_price_option_area_prices source_area
    on source_area.contract_price_option_id=source.id
  where target.contract_publication_version_id=v.id
    and not exists(
      select 1 from public.contract_price_option_area_prices existing_area
      where existing_area.contract_price_option_id=target.id
        and existing_area.price_area=source_area.price_area
    );

  -- Legacy partial snapshots may lack materialization metadata. Complete only
  -- from the exact same template identity and unchanged commercial values.
  insert into public.contract_price_option_area_prices(
    company_id,contract_price_option_id,price_plan_version_id,
    price_row_reference,price_area,amount,unit,vat_treatment,
    valid_from,valid_to,metadata,created_by,status
  )
  select target.company_id,target.id,target.price_plan_version_id,
    source_area.price_row_reference,source_area.price_area,
    source_area.amount,source_area.unit,source_area.vat_treatment,
    source_area.valid_from,source_area.valid_to,
    coalesce(source_area.metadata,'{}'::jsonb)||jsonb_build_object(
      'materialized_from_area_price_id',source_area.id,
      'materialized_source_kind','template_reference_match'
    ),coalesce(p_actor_user_id,source_area.created_by),source_area.status
  from public.contract_price_options target
  join public.contract_price_options source
    on source.company_id=target.company_id
   and source.contract_product_version_id=target.contract_product_version_id
   and source.price_plan_version_id=target.price_plan_version_id
   and source.contract_publication_version_id is null
   and source.status='active'
   and source.option_reference=target.option_reference
   and source.option_code=target.option_code
   and source.contract_type=target.contract_type
   and source.binding_months is not distinct from target.binding_months
   and source.notice_months is not distinct from target.notice_months
   and source.auto_renew_enabled is not distinct from target.auto_renew_enabled
   and source.renewal_term_months is not distinct from target.renewal_term_months
   and source.valid_from is not distinct from target.valid_from
   and source.valid_to is not distinct from target.valid_to
   and source.earliest_start_date is not distinct from target.earliest_start_date
   and source.latest_start_date is not distinct from target.latest_start_date
   and coalesce(source.metadata->>'fixed_price','')=
     coalesce(target.metadata->>'fixed_price','')
   and coalesce(source.metadata->>'markup','')=
     coalesce(target.metadata->>'markup','')
   and coalesce(source.metadata->>'monthly_fee','')=
     coalesce(target.metadata->>'monthly_fee','')
  join public.contract_price_option_area_prices source_area
    on source_area.contract_price_option_id=source.id
  where target.contract_publication_version_id=v.id
    and not exists(
      select 1 from public.contract_price_option_area_prices existing_area
      where existing_area.contract_price_option_id=target.id
        and existing_area.price_area=source_area.price_area
    );

  -- Complete only relation-policy metadata; commercial values remain unchanged.
  perform set_config('gridex.publication_graph_repair','on',true);
  update public.contract_price_options target
  set is_default=true,selection_required=false
  where target.contract_publication_version_id=v.id
    and (target.is_default is null or target.selection_required is null)
    and 1=(
      select count(*) from public.contract_price_options all_options
      where all_options.contract_publication_version_id=v.id
        and all_options.status='active'
    );
  perform set_config('gridex.publication_graph_repair','off',true);

  return jsonb_build_object(
    'publication_version_id',v.id,
    'source_kind',v_source_kind,
    'source_publication_version_id',v_source_publication_version_id,
    'source_price_option_count',v_source_option_count,
    'inserted_price_options',v_inserted,
    'target_price_option_count',v_target_option_count,
    'price_options',public.gridex_publication_price_options_json_v1(v.id)
  );
end $$;
