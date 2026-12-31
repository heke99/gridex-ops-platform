-- Aktörstestets lås följer körningen i samma transaktion, oavsett var körningen startas.
-- Låset tas när körningen börjar pågå och släpps när den avslutas eller blir inaktuell.
-- Ett lås som gått ut, eller vars körning är avslutad, släpps innan ett nytt tas.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_ediel_readiness.hold_agt_test_lock_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_active boolean := new.status='running' and new.is_stale is not true and new.completed_at is null;
  v_was_active boolean := false;
  v_lock public.ediel_test_run_locks%rowtype;
begin
  if tg_op='UPDATE' then
    v_was_active := old.status='running' and old.is_stale is not true and old.completed_at is null;
  end if;
  if new.environment_type is distinct from 'agt_test'::public.ediel_environment_type or new.company_id is null then return null; end if;

  if new.status in ('passed','failed','cancelled') or new.is_stale is true or new.completed_at is not null then
    update public.ediel_test_run_locks l set released_at=now(),updated_at=now(),metadata=l.metadata||jsonb_build_object('releaseReason','run_ended')
    where l.company_id=new.company_id and l.active_test_run_id=new.id and l.released_at is null;
    return null;
  end if;
  if not v_active or v_was_active then return null; end if;

  select l.* into v_lock from public.ediel_test_run_locks l
  where l.company_id=new.company_id and l.actor_role=new.role_code and l.message_family=new.message_family
    and l.environment_type=new.environment_type and l.released_at is null
  for update;
  if v_lock.id is not null then
    -- Ett okopplat lås i kraft hör till den start som just skapar körningen.
    if v_lock.active_test_run_id is null and v_lock.expires_at>now() then
      update public.ediel_test_run_locks l set active_test_run_id=new.id,updated_at=now() where l.id=v_lock.id;
      return null;
    end if;
    if v_lock.expires_at>now() and exists(
      select 1 from public.ediel_test_runs r where r.id=v_lock.active_test_run_id and r.company_id=new.company_id
        and r.id<>new.id and r.status in ('draft','running') and r.is_stale is not true and r.completed_at is null
    ) then
      raise exception using errcode='55P03', message='agt_test_already_active';
    end if;
    update public.ediel_test_run_locks l set released_at=now(),updated_at=now(),
      metadata=l.metadata||jsonb_build_object('releaseReason',case when v_lock.expires_at>now() then 'run_ended' else 'expired' end)
    where l.id=v_lock.id;
  end if;

  insert into public.ediel_test_run_locks(company_id,actor_role,message_family,environment_type,active_test_run_id,locked_at,expires_at,metadata)
  values(new.company_id,new.role_code,new.message_family,new.environment_type,new.id,now(),now()+interval '2 hours',
    jsonb_strip_nulls(jsonb_build_object('actorUserId',new.created_by,'source','test_run')))
  on conflict (company_id,actor_role,message_family,environment_type) where released_at is null do nothing;
  if not found then
    raise exception using errcode='55P03', message='agt_test_already_active';
  end if;
  return null;
end;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.hold_agt_test_lock_v1() FROM PUBLIC,anon,authenticated;

CREATE TRIGGER ediel_test_runs_hold_agt_lock
  AFTER INSERT OR UPDATE OF status,is_stale,completed_at ON public.ediel_test_runs
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.hold_agt_test_lock_v1();

-- En ny körning ersätter den gamla för samma testfall i ett enda steg. Nekas den nya finns den gamla kvar orörd.
CREATE FUNCTION public.canonical_replace_agt_test_run(p_run jsonb,p_replaced jsonb,p_reason text) RETURNS public.ediel_test_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_old jsonb;
  v_columns text;
  v_run public.ediel_test_runs%rowtype;
begin
  if jsonb_typeof(p_run) is distinct from 'object' or jsonb_typeof(p_replaced) is distinct from 'array' or jsonb_array_length(p_replaced)=0
     or nullif(p_run->>'company_id','') is null or p_run ? 'id' or p_run->>'status' is distinct from 'running'
     or length(btrim(coalesce(p_reason,'')))<8 then
    raise exception using errcode='22023', message='agt_test_replacement_invalid';
  end if;
  for v_old in select value from jsonb_array_elements(p_replaced) loop
    update public.ediel_test_runs r set status='cancelled',failure_reason=btrim(p_reason),completed_at=now(),
      updated_by=(p_run->>'updated_by')::uuid,updated_at=now()
    where r.id=(v_old->>'id')::uuid and r.company_id=(p_run->>'company_id')::uuid
      and r.environment='test' and r.environment_type='agt_test'
      and r.test_suite=p_run->>'test_suite' and r.test_case_code=p_run->>'test_case_code' and r.role_code=p_run->>'role_code'
      and r.status in ('draft','running') and r.status=v_old->>'status'
      and r.configuration_snapshot_id=(v_old->>'configuration_snapshot_id')::uuid
      and r.is_stale is false and r.completed_at is null;
    if not found then
      raise exception using errcode='40001', message='agt_test_replacement_changed';
    end if;
  end loop;

  select string_agg(quote_ident(a.attname),',' order by a.attnum) into v_columns
  from pg_catalog.pg_attribute a
  where a.attrelid='public.ediel_test_runs'::regclass and a.attnum>0 and not a.attisdropped and p_run ? a.attname::text;
  if (select count(*) from jsonb_object_keys(p_run))<>coalesce(array_length(string_to_array(v_columns,','),1),0) then
    raise exception using errcode='22023', message='agt_test_replacement_unknown_field';
  end if;
  execute format('insert into public.ediel_test_runs(%1$s) select %1$s from jsonb_populate_record(null::public.ediel_test_runs,$1) returning *',v_columns)
    into strict v_run using p_run;
  if v_run.environment_type is distinct from 'agt_test'::public.ediel_environment_type then
    raise exception using errcode='22023', message='agt_test_replacement_invalid';
  end if;
  return v_run;
end;
$$;
REVOKE ALL ON FUNCTION public.canonical_replace_agt_test_run(jsonb,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_replace_agt_test_run(jsonb,jsonb,text) TO service_role;
COMMIT;
