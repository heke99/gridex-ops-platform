-- 56. Independent additional veto. Never update the existing mail or company settings.
begin;
set local lock_timeout='5s';
create schema gridex_outbound_pause;
revoke all on schema gridex_outbound_pause from public,anon,authenticated,service_role;

create table gridex_outbound_pause.state (
 singleton boolean primary key check (singleton),
 stopped boolean not null,
 revision bigint not null check (revision>=0)
);
create table gridex_outbound_pause.history (
 revision bigint primary key,
 stopped boolean not null,
 actor uuid not null,
 reason text not null check(length(btrim(reason)) between 1 and 500),
 changed_at timestamptz not null default clock_timestamp()
);
insert into gridex_outbound_pause.state values(true,false,0);
alter table gridex_outbound_pause.state enable row level security;
alter table gridex_outbound_pause.history enable row level security;
revoke all on all tables in schema gridex_outbound_pause from public,anon,authenticated,service_role;

create function public.gridex_outbound_paused_v1() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce((select stopped from gridex_outbound_pause.state where singleton),true)
$$;

create function public.gridex_outbound_pause_view_v1() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
 perform gridex_first_z03.require_superadmin_v1();
 select jsonb_build_object('stopped',s.stopped,'revision',s.revision,'history',
   coalesce((select jsonb_agg(to_jsonb(h) order by h.revision desc)
    from (select revision,stopped,actor,reason,changed_at from gridex_outbound_pause.history
          order by revision desc limit 20) h),'[]'::jsonb))
 into strict result from gridex_outbound_pause.state s where singleton;
 return result;
end $$;

create function public.gridex_set_outbound_pause_v1(p_stop boolean,p_expected bigint,p_confirm boolean,p_reason text)
returns bigint language plpgsql security definer set search_path=pg_catalog as $$
declare
 actor_id uuid := gridex_first_z03.require_superadmin_v1();
 why text := regexp_replace(p_reason,'^[[:space:]]+|[[:space:]]+$','','g');
 new_revision bigint;
begin
 if p_confirm is not true or p_stop is null or why is null or length(why) not between 1 and 500
 then raise exception 'pause_confirmation_required'; end if;
 update gridex_outbound_pause.state set stopped=p_stop,revision=revision+1
 where singleton and revision=p_expected and stopped<>p_stop returning revision into new_revision;
 if not found then raise exception 'pause_state_changed'; end if;
 insert into gridex_outbound_pause.history(revision,stopped,actor,reason)
 values(new_revision,p_stop,actor_id,why);
 return new_revision;
end $$;

revoke all on function public.gridex_outbound_paused_v1(),public.gridex_outbound_pause_view_v1(),
 public.gridex_set_outbound_pause_v1(boolean,bigint,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.gridex_outbound_paused_v1() to service_role;
grant execute on function public.gridex_outbound_pause_view_v1(),
 public.gridex_set_outbound_pause_v1(boolean,bigint,boolean,text) to authenticated;

-- Preserve existing denials. Only veto an otherwise positive operation decision.
do $change$
declare
 r record;
 body text;
 ddl text;
begin
 for r in select * from (values
 ('public.canonical_tenant_operation_decision(uuid,text)'::regprocedure,
  '6d786fc22dea3cbd5a7519496d96ab9c78d9aae345a23018eec3d31d6d48c072',
  '  return query select true,',
  $new$  if p_operation in ('email.send','webhook.deliver','ediel.production.send','ediel.response.send','ediel.test.process')
     and public.gridex_outbound_paused_v1() is not false then
    return query select false,'platform_outbound_paused'::text,v_company.status,
      v_effective_capability_status,v_production_status,v_company.lifecycle_state_version;
    return;
  end if;
  return query select true,$new$),
 ('public.gridex_reserve_capway_dispatch_entry_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,text,timestamptz,text,text,text,text,text)'::regprocedure,
  'f2c7ecfa51c68e3cb03755352cfc177097917dcecf874158b2d28c544773d2bc',
  'IF (company.outbound_frozen IS TRUE',
  'IF (public.gridex_outbound_paused_v1() is not false OR company.outbound_frozen IS TRUE'),
 ('public.gridex_reserve_manual_capway_purchase_v1(uuid,uuid,uuid,uuid,text,text,text,timestamptz,text,text)'::regprocedure,
  '7b3b11e3dce568bf842e631fb115697748a19d5be50b2e134caf20e36f7444ed',
  'OR company.outbound_frozen IS TRUE',
  'OR public.gridex_outbound_paused_v1() is not false OR company.outbound_frozen IS TRUE'),
 ('public.gridex_first_mail_transport_v1(uuid,text,uuid,text,text,text)'::regprocedure,
  '9a7b2da8b087f1920ccc6affd5d12a7871e273be638234ebd7888ac1ff9aa4c5',
  'and s.id and not s.globally_frozen',
  'and s.id and not s.globally_frozen and public.gridex_outbound_paused_v1() is false')
 ) t(fn,expected,old_text,new_text)
 loop
   select p.prosrc, pg_get_functiondef(p.oid) into strict body,ddl from pg_proc p where p.oid=r.fn
     and p.prosecdef = (p.proname <> 'gridex_reserve_manual_capway_purchase_v1');
   if encode(sha256(convert_to(body,'UTF8')),'hex')<>r.expected
      or array_length(string_to_array(ddl,r.old_text),1)<>2
   then raise exception 'unexpected_pause_predecessor %',r.fn; end if;
   execute replace(ddl,r.old_text,r.new_text);
 end loop;
end $change$;
commit;
