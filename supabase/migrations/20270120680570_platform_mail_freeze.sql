-- Rör inte spärren vid installation. Den globala spärren gäller alla kanaler.
begin;
set local lock_timeout='5s';

create function public.gridex_platform_mail_freeze_v1() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare state jsonb;
begin
 perform gridex_first_z03.require_superadmin_v1();
 select jsonb_build_object('globallyFrozen',globally_frozen,'frozenChannels',frozen_channels,
                           'reason',freeze_reason,'updatedAt',updated_at)
 into state from public.platform_outbound_state where id;
 if not found then raise exception 'mail_freeze_missing'; end if;
 return state;
end $$;

create function public.gridex_set_platform_mail_freeze_v1(
 p_frozen boolean,p_confirmed boolean,p_reason text,p_expected_updated_at timestamptz
) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
 actor uuid := gridex_first_z03.require_superadmin_v1();
 why text := regexp_replace(p_reason,'^[[:space:]]+|[[:space:]]+$','','g');
 prior jsonb;
 result jsonb;
 changed_at timestamptz;
 request uuid := gen_random_uuid();
begin
 if p_confirmed is not true or p_frozen is null then raise exception 'mail_freeze_confirmation_required'; end if;
 if why is null or length(why) not between 1 and 500 then raise exception 'mail_freeze_reason_required'; end if;

 -- Lås först, kontrollera sedan att operatörens bekräftelse gäller det läge som fortfarande visas.
 perform from public.platform_outbound_state where id for update;
 prior := public.gridex_platform_mail_freeze_v1();
 if (prior->>'updatedAt')::timestamptz is distinct from p_expected_updated_at
    or (prior->>'globallyFrozen')::boolean = p_frozen then raise exception 'mail_freeze_changed'; end if;

 changed_at := greatest(clock_timestamp(),p_expected_updated_at + interval '1 microsecond');
 update public.platform_outbound_state
 set globally_frozen=p_frozen, freeze_reason=why, updated_at=changed_at,
     frozen_at=case when p_frozen then changed_at else frozen_at end,
     unfrozen_at=case when not p_frozen then changed_at end,
     unfrozen_by=case when not p_frozen then actor end
 where id;
 result := public.gridex_platform_mail_freeze_v1();

 insert into public.audit_logs(request_id,correlation_id,resource_type,resource_id,actor_type,actor_user_id,
                               company_id,entity_type,entity_id,action,old_values,new_values,metadata)
 values(request,request,'platform_outbound_state','true','user',actor,null,'platform_outbound_state','true',
        'platform_outbound_freeze_changed',prior,result,
        jsonb_build_object('reason',why,'label',case when p_frozen then 'Stoppade plattformens utskick'
                                                               else 'Hävde plattformens globala utskicksstopp' end));
 return result;
end $$;

revoke all on function public.gridex_platform_mail_freeze_v1(),
 public.gridex_set_platform_mail_freeze_v1(boolean,boolean,text,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.gridex_platform_mail_freeze_v1(),
 public.gridex_set_platform_mail_freeze_v1(boolean,boolean,text,timestamptz) to authenticated;

-- Bolagets befintliga tjänstevy får bara veta om stoppet gäller. Saknad rad stoppar också transport.
do $guard$
begin
 if not exists(select from pg_proc where oid='public.gridex_first_mail_overview_v1(uuid)'::regprocedure
    and prosecdef and encode(sha256(convert_to(prosrc,'UTF8')),'hex')='949385421d70fdcfd5f35423195a30d144a16e934df5a1712ccec42b16e4386f')
 then raise exception 'first_mail_source_changed: gridex_first_mail_overview_v1'; end if;
end $guard$;
create or replace function public.gridex_first_mail_overview_v1(p_company uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 with approved as (
  select d.channel,d.purpose,d.outbox_id,d.actor_id,d.approved_at,d.accepted_at,d.reserved_claim is not null as reserved,true as is_first
   from gridex_first_mail.decisions d where d.company_id=p_company and d.superseded_at is null
  union all
  select r.channel,d.purpose,r.outbox_id,r.actor_id,r.approved_at,null,false,false
   from (select * from gridex_first_mail.releases x where x.company_id=p_company order by x.approved_at desc limit 50) r
   join gridex_first_mail.decisions d on d.decision_id=r.decision_id
 ), followed as (
  select a.*,coalesce(t.status,case when e.status='failed' and e.last_error_code='cancelled_by_support' then 'cancelled' else e.status end) as status
   from approved a
   left join public.tenant_email_outbox t on a.channel='customer_email' and t.company_id=p_company and t.id=a.outbox_id
   left join public.manual_email_outbox e on a.channel='manual_email' and e.company_id=p_company and e.id=a.outbox_id
 )
 select jsonb_build_object(
  'globallyFrozen',coalesce((select globally_frozen from public.platform_outbound_state where id),true),
  'ownerUserId',(select actor_id from gridex_first_z03.assigned_owner_v1(p_company)),
  'decisions',coalesce((select jsonb_agg(jsonb_build_object('channel',f.channel,'purpose',f.purpose,'outboxId',f.outbox_id,
     'actorUserId',f.actor_id,'approvedAt',f.approved_at,'acceptedAt',f.accepted_at,'first',f.is_first,
     'state',case when f.accepted_at is not null or f.status='sent' then 'sent'
       when f.status in ('processing','sending') then 'queued'
       when f.status='delivery_uncertain' or f.reserved then 'unclear'
       when f.status='queued' then 'queued' when f.status='blocked_tenant_state' then 'stopped' when f.status='cancelled' then 'cancelled' else 'failed' end) order by f.approved_at desc)
   from followed f),'[]'::jsonb))
$$;
commit;
