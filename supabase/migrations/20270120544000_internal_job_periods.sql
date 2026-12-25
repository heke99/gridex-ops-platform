-- r4456: 14.5. Perioden är den svenska kalenderdagen för schemastarten.
begin;
create schema gridex_internal_jobs;
revoke all on schema gridex_internal_jobs from public, anon, authenticated, service_role;

-- Skapa inga luckor för tider innan bevakningen eller bolaget fanns.
create table gridex_internal_jobs.tracking (
  singleton boolean primary key default true check(singleton),
  since timestamptz not null default statement_timestamp()
);
insert into gridex_internal_jobs.tracking default values;

-- Separata kvitton bevarar äldre luckor även om en senare period är klar.
create table gridex_internal_jobs.periods (
  company_id uuid not null references public.companies(id),
  job text not null check(job in ('analytics/daily','analytics/monthly','forecast/run','data-quality/scan','metering/deadline')),
  period date not null,
  token uuid,
  attempted_at timestamptz not null,
  succeeded_at timestamptz,
  primary key(company_id,job,period)
);
create index internal_jobs_last_success on gridex_internal_jobs.periods(company_id,job,period desc) where succeeded_at is not null;
alter table gridex_internal_jobs.tracking enable row level security;
alter table gridex_internal_jobs.periods enable row level security;
revoke all on all tables in schema gridex_internal_jobs from public, anon, authenticated, service_role;

-- Samma tider som vercel.json. Bara mätkontrollen följer svensk sommartid.
create function gridex_internal_jobs.calendar_v1(p_job text,p_at timestamptz)
returns table(period date,due_at timestamptz,is_current boolean)
language sql stable set search_path=pg_catalog as $$
  with local_day as (select (p_at at time zone 'Europe/Stockholm')::date today),
  days as (
    select n, case p_job
      when 'analytics/monthly' then (date_trunc('month',today::timestamp)-make_interval(months=>n))::date
      when 'forecast/run' then date_trunc('week',today::timestamp)::date
      else today-n end as day
    from local_day cross join generate_series(0,case p_job
      when 'analytics/daily' then 35 when 'analytics/monthly' then 2 when 'data-quality/scan' then 7
      when 'forecast/run' then 0 when 'metering/deadline' then 1 else -1 end) n
  ), starts as (
    select day,n,case p_job
      when 'analytics/daily' then (day+time '03:45') at time zone 'UTC'
      when 'analytics/monthly' then (day+time '04:50') at time zone 'UTC'
      when 'forecast/run' then (day+time '04:05') at time zone 'UTC'
      when 'data-quality/scan' then (day+time '03:25') at time zone 'UTC'
      when 'metering/deadline' then (day+time '09:00') at time zone 'Europe/Stockholm' end as due
    from days
  )
  select day,due,n=0 from starts where due<=p_at
$$;

create function gridex_internal_jobs.due_v1(p_job text,p_at timestamptz,p_company_id uuid default null)
returns table(company_id uuid,job text,period date,due_at timestamptz,is_current boolean,attempted_at timestamptz)
language sql stable set search_path=pg_catalog as $$
  select c.id,p_job,d.period,d.due_at,d.is_current,r.attempted_at
  from public.companies c cross join gridex_internal_jobs.tracking t
  cross join gridex_internal_jobs.calendar_v1(p_job,p_at) d
  left join gridex_internal_jobs.periods r on r.company_id=c.id and r.job=p_job and r.period=d.period
  where c.status in ('active','onboarding') and (p_company_id is null or c.id=p_company_id)
    and d.due_at>=greatest(t.since,c.created_at) and r.succeeded_at is null
$$;

create function public.gridex_internal_job_claim_v1(
  p_company_id uuid,p_job text,p_mode text,p_period date default null,p_actor_user_id uuid default null,
  p_reason text default null,p_at timestamptz default statement_timestamp()
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  v_key text:='internal-job:'||p_company_id::text||':'||p_job;
  v_token uuid:=gen_random_uuid();
  v_periods jsonb;
  v_empty constant jsonb:='{"periods":[]}';
begin
  if p_job is null or p_job not in ('analytics/daily','analytics/monthly','data-quality/scan','forecast/run','metering/deadline')
      or p_mode is null or p_mode not in ('scheduled','watch','manual') or not coalesce(isfinite(p_at),false) then
    raise exception 'internal_job_invalid' using errcode='22023';
  end if;
  if p_mode='manual' then
    if gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) is not true then
      raise exception 'internal_job_super_admin_required' using errcode='42501';
    end if;
    if nullif(btrim(p_reason),'') is null or length(p_reason)>500 or p_period is null then
      raise exception 'internal_job_reason_or_period_required' using errcode='22023';
    end if;
  elsif p_actor_user_id is not null or p_period is not null or p_reason is not null then
    raise exception 'internal_job_invalid' using errcode='22023';
  end if;
  perform from public.companies where id=p_company_id and status in ('active','onboarding') for share;
  if not found then raise exception 'internal_job_company_unavailable' using errcode='55000'; end if;
  if not public.gridex_acquire_automation_lock(v_key,v_token,p_company_id) then return v_empty; end if;

  -- Ordinarie anrop får dagens period och högst en tidigare lucka.
  -- Bevakningen tar bara den äldsta luckan. Omstart kräver ett uttryckligt val.
  with due as (
    select d.period,d.due_at,d.is_current from gridex_internal_jobs.due_v1(p_job,p_at,p_company_id) d
      where p_mode<>'manual'
    union all
    select d.period,d.due_at,d.is_current from gridex_internal_jobs.calendar_v1(p_job,p_at) d
      join public.companies c on c.id=p_company_id and d.due_at>=c.created_at
      where p_mode='manual' and d.period=p_period
  ), selected as (
    select * from due where period=(select min(period) from due) or (p_mode='scheduled' and is_current)
  ), claimed as (
    insert into gridex_internal_jobs.periods(company_id,job,period,token,attempted_at)
      select p_company_id,p_job,period,v_token,p_at from selected
      on conflict (company_id,job,period) do update set token=excluded.token,attempted_at=excluded.attempted_at
      returning period
  )
  select jsonb_agg(jsonb_build_object('day',s.period,'dueAt',s.due_at,'current',s.is_current) order by s.period)
    into v_periods from selected s join claimed c using(period);
  if v_periods is null then
    if p_mode='manual' then raise exception 'internal_job_period_unavailable' using errcode='22023'; end if;
    perform public.gridex_release_automation_lock(v_key,v_token);
    return v_empty;
  end if;
  if p_mode='manual' then
    insert into public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
      values(p_company_id,p_actor_user_id,'internal_job',p_job,'internal_job_restart',
        jsonb_build_object('period',p_period,'reason',btrim(p_reason)));
  end if;
  return jsonb_build_object('companyId',p_company_id,'job',p_job,'token',v_token,'periods',v_periods);
end $$;

create function public.gridex_internal_job_finish_v1(
  p_company_id uuid,p_job text,p_token uuid,p_period date,p_success boolean
) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare v_key text:='internal-job:'||p_company_id::text||':'||p_job;
begin
  perform from public.automation_locks where lock_key=v_key and company_id=p_company_id
    and lock_token=p_token and expires_at>clock_timestamp() for update;
  if not found then return false; end if;
  update gridex_internal_jobs.periods set token=null,
    succeeded_at=case when p_success then statement_timestamp() else succeeded_at end
    where company_id=p_company_id and job=p_job and period=p_period and token=p_token;
  if not found then return false; end if;
  if not exists(select from gridex_internal_jobs.periods where company_id=p_company_id and job=p_job and token=p_token) then
    perform public.gridex_release_automation_lock(v_key,p_token);
  end if;
  return true;
end $$;

-- Behåll varje befintlig larmtyp. Ett eget slag behövs så att lyckad posthämtning
-- inte släcker en period som fortfarande saknas för ett annat jobb.
do $$
declare previous text;
begin
  select pg_get_expr(conbin,conrelid) into strict previous from pg_constraint
    where conrelid='public.ediel_drift_alarms'::regclass and conname='ediel_drift_alarms_alarm_kind_check';
  execute format('alter table public.ediel_drift_alarms drop constraint ediel_drift_alarms_alarm_kind_check,
    add constraint ediel_drift_alarms_alarm_kind_check check ((%s) or alarm_kind=''internal_job_missed'')',previous);
end $$;

create function public.gridex_internal_job_watch_v1(p_at timestamptz default statement_timestamp())
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  v_work jsonb;
  -- Intern larmgräns för egna körningar. Den är ingen frist ur Ediels regelverk.
  alarm_delay constant interval := interval '24 hours';
begin
  if not coalesce(isfinite(p_at),false) then raise exception 'internal_job_invalid_clock' using errcode='22023'; end if;
  with due as materialized (
    select d.* from unnest(array['analytics/daily','analytics/monthly','data-quality/scan','forecast/run','metering/deadline']) j
    cross join lateral gridex_internal_jobs.due_v1(j,p_at) d
  ), oldest as materialized (
    select distinct on (company_id,job) * from due order by company_id,job,period
  ), late as materialized (
    select * from oldest where due_at<p_at-alarm_delay
  ), closed as (
    update public.ediel_drift_alarms a set status='resolved',resolved_at=p_at
      where a.environment='production' and a.alarm_kind='internal_job_missed' and a.status='open'
        and not exists(select from late d where d.company_id=a.company_id and d.job=a.alarm_key)
  ), raised as materialized (
    select public.gridex_raise_ediel_drift_alarm_v1(company_id,'production','internal_job_missed',job,
      'warning','En intern körning har saknats i mer än ett dygn.',
      jsonb_build_object('job',job,'period',period,'dueAt',due_at),p_at) from late
  ), candidates as (
    select distinct on (o.company_id) o.* from oldest o
    where not exists(select from public.automation_locks l
      where l.lock_key='internal-job:'||o.company_id::text||':'||o.job and l.expires_at>statement_timestamp())
    order by o.company_id,o.attempted_at nulls first,o.due_at
  )
  select jsonb_build_object('alarms',(select count(*) from raised),
    'work',coalesce(jsonb_agg(jsonb_build_object('companyId',company_id,'job',job)
      order by attempted_at nulls first,due_at,company_id),'[]'::jsonb)) into v_work
    from (select * from candidates order by attempted_at nulls first,due_at,company_id limit 25) batch;
  return v_work;
end $$;

-- Driftsidan visar kvitton och omstartbara perioder för ett valt bolag.
create function public.gridex_admin_internal_job_status_v1(p_actor_user_id uuid,p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare v_companies jsonb; v_jobs jsonb;
begin
  if gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) is not true then
    raise exception 'internal_job_super_admin_required' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id),'[]'::jsonb) into v_companies
    from public.companies where status in ('active','onboarding');
  select jsonb_agg(jsonb_build_object(
    'job',j,
    'lastSuccess',(select max(period) from gridex_internal_jobs.periods
      where company_id=p_company_id and job=j and succeeded_at is not null),
    'periods',(select coalesce(jsonb_agg(d.period order by d.period desc),'[]'::jsonb)
      from gridex_internal_jobs.calendar_v1(j,statement_timestamp()) d where d.due_at>=c.created_at),
    'oldestMissing',(select min(d.period) from gridex_internal_jobs.due_v1(j,statement_timestamp(),p_company_id) d)
    ) order by j) into v_jobs
  from public.companies c
  cross join unnest(array['analytics/daily','analytics/monthly','data-quality/scan','forecast/run','metering/deadline']) j
  where c.id=p_company_id and c.status in ('active','onboarding');
  return jsonb_build_object('companies',v_companies,'jobs',coalesce(v_jobs,'[]'::jsonb));
end $$;

revoke all on all functions in schema gridex_internal_jobs from public,anon,authenticated,service_role;
revoke all on function public.gridex_internal_job_claim_v1(uuid,text,text,date,uuid,text,timestamptz),
  public.gridex_internal_job_finish_v1(uuid,text,uuid,date,boolean),
  public.gridex_internal_job_watch_v1(timestamptz), public.gridex_admin_internal_job_status_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.gridex_internal_job_claim_v1(uuid,text,text,date,uuid,text,timestamptz),
  public.gridex_internal_job_finish_v1(uuid,text,uuid,date,boolean),
  public.gridex_internal_job_watch_v1(timestamptz), public.gridex_admin_internal_job_status_v1(uuid,uuid) to service_role;
commit;
