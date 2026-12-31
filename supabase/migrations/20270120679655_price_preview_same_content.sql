-- En ny kontrolltid för samma pris skapade en ny version av prisindikationen.
-- Tidigare versioner ligger kvar oförändrade.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
CREATE OR REPLACE FUNCTION public.gridex_publish_market_price_preview_v2(p_provider text, p_price_area text, p_reference_period text, p_period_start date, p_period_end date, p_source_as_of timestamp with time zone, p_generated_at timestamp with time zone, p_price_sek_per_kwh numeric, p_stale_after timestamp with time zone, p_requested_days integer, p_included_days integer, p_fallback_used boolean DEFAULT false, p_fallback_reason text DEFAULT NULL::text, p_source_summary_ids uuid[] DEFAULT '{}'::uuid[], p_source_checksum text DEFAULT NULL::text, p_source_resolution text DEFAULT 'daily'::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_active public.market_price_previews%rowtype;
  v_id uuid;
  v_provider text := lower(trim(p_provider));
  v_area text := upper(trim(p_price_area));
  v_now timestamptz := now();
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'market_preview_publish_service_role_required' using errcode='42501';
  end if;
  if v_area not in ('SE1','SE2','SE3','SE4')
     or p_reference_period not in ('latest_complete_day','rolling_7_days','rolling_30_days','month_to_date','forecast')
     or p_period_end < p_period_start
     or p_source_as_of is null
     or p_generated_at is null
     or p_stale_after <= p_generated_at
     or p_price_sek_per_kwh is null
     or p_requested_days is null or p_requested_days <= 0
     or p_included_days is null or p_included_days <= 0 or p_included_days > p_requested_days then
    raise exception 'invalid_market_preview' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(v_provider||':'||v_area||':'||p_reference_period,0)
  );

  select * into v_active
  from public.market_price_previews m
  where m.provider = v_provider
    and m.price_area = v_area
    and m.reference_period = p_reference_period
    and m.status = 'active'
  for update;

  if found
     and v_active.source_checksum is not distinct from p_source_checksum
     and v_active.price_sek_per_kwh is not distinct from p_price_sek_per_kwh
     and v_active.period_start = p_period_start
     and v_active.period_end = p_period_end
     and v_active.requested_days is not distinct from p_requested_days
     and v_active.included_days is not distinct from p_included_days
     and v_active.fallback_used is not distinct from coalesce(p_fallback_used,false)
     and v_active.fallback_reason is not distinct from nullif(btrim(p_fallback_reason),'') then
    -- Samma pris och underlag. En ny kontrolltid flyttar bara giltigheten på den
    -- gällande raden. En äldre kontrolltid från en samtidig körning ändrar inget.
    if p_source_as_of > v_active.source_as_of then
      update public.market_price_previews
      set as_of=p_source_as_of, source_as_of=p_source_as_of, generated_at=p_generated_at,
        stale_after=greatest(stale_after,p_stale_after), metadata=coalesce(p_metadata,'{}'::jsonb), updated_at=v_now
      where id=v_active.id;
    end if;
    return jsonb_build_object(
      'created', false,
      'unchanged', true,
      'preview_id', v_active.id,
      'source_checksum', v_active.source_checksum
    );
  end if;

  update public.market_price_previews
  set status='superseded', updated_at=v_now
  where provider=v_provider
    and price_area=v_area
    and reference_period=p_reference_period
    and status='active';

  insert into public.market_price_previews(
    provider,price_area,reference_period,period_start,period_end,
    as_of,source_as_of,generated_at,price_sek_per_kwh,stale_after,
    requested_days,included_days,status,fallback_used,fallback_reason,
    source_summary_ids,source_checksum,source_resolution,metadata,updated_at
  ) values (
    v_provider,v_area,p_reference_period,p_period_start,p_period_end,
    p_source_as_of,p_source_as_of,p_generated_at,p_price_sek_per_kwh,p_stale_after,
    p_requested_days,p_included_days,'active',coalesce(p_fallback_used,false),
    nullif(btrim(p_fallback_reason),''),coalesce(p_source_summary_ids,'{}'::uuid[]),
    p_source_checksum,coalesce(nullif(btrim(p_source_resolution),''),'daily'),
    coalesce(p_metadata,'{}'::jsonb),v_now
  ) returning id into v_id;

  return jsonb_build_object(
    'created', true,
    'unchanged', false,
    'preview_id', v_id,
    'source_checksum', p_source_checksum
  );
end;
$function$;
COMMIT;
