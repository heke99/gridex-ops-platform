-- Tre vägar ut ur ett stoppat mejl:
--  1. Leverantören har sagt nej. Mejlet är säkert inte skickat, så reservationen släpps och ärendet säger varför.
--  2. Support kan avbryta ett mejl. Det loggas, och ett nytt mejl kan skapas och godkännas.
--  3. Support ser alla stoppade och oklara mejl och kan skicka ett säkert oskickat mejl igen. Spärren prövar det på nytt.
-- Ingen spärr eller frysning ändras. Inget godkänns, avbryts eller skickas när filen körs.
begin;
set local lock_timeout='5s';
do $guard$
declare f record;
begin
 for f in select * from (values
  ('gridex_first_mail.follow_hold_v1()','2fe0defab2d0c3df28249c0ebcc45942060bfb7eb99b7d3228158f467e0dd0a0'),
  ('public.gridex_approve_first_mail_v1(uuid,text,uuid,uuid,text,boolean)','bec48625134ef123dbd7ab617d2699160fedc9fa6e77b5c2ea4fe294cc9aaa44'),
  ('public.gridex_first_mail_overview_v1(uuid)','cf1789682bc6281c68c29b2c0e0f2f5b1aae6d7dcfbaa6789bd681254b99834b')) x(name,hash)
 loop
  if not exists(select from pg_catalog.pg_proc p where p.oid=f.name::regprocedure and p.prosecdef
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=f.hash) then raise exception 'first_mail_source_changed: %',f.name; end if;
 end loop;
end $guard$;

-- Leverantörens nej i klarspråk. Tomt för alla andra skäl.
create function gridex_first_mail.refusal_v1(reason text) returns text
language sql immutable set search_path=pg_catalog as $$
 select case reason
  when 'mail_sender_not_approved' then 'Mejlet har inte skickats, eftersom avsändaren inte är godkänd. Bolagets avsändaradress eller domän behöver godkännas.'
  when 'mail_provider_key_rejected' then 'Mejlet har inte skickats, eftersom plattformens anslutning till mejltjänsten inte godkändes. Support behöver rätta anslutningen.'
  when 'mail_content_rejected' then 'Mejlet har inte skickats, eftersom mejltjänsten inte godtog det. Kontrollera mottagarens adress och bilagorna.' end
$$;

create or replace function gridex_first_mail.follow_hold_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare ch text:=tg_argv[0]; customer uuid; whom text:=case tg_argv[0] when 'manual_email' then 'nätägaren' else 'kund' end; head text; body text; opens boolean:=true; reason text;
 stopped_by_support boolean:=ch='manual_email' and new.status='failed' and to_jsonb(new)->>'last_error_code'='cancelled_by_support';
begin
 if new.status in ('sent','cancelled') or stopped_by_support then
   update public.customer_operation_tasks set status=case new.status when 'sent' then 'completed' else 'cancelled' end,
     resolved_at=clock_timestamp(),updated_at=clock_timestamp()
    where company_id=new.company_id and task_type='first_mail_approval' and metadata->>'outboxId'=new.id::text
      and status not in ('completed','done','cancelled');
   return null;
 end if;
 reason:=case when new.status='blocked_tenant_state' then gridex_first_mail.refusal_v1(new.blocked_reason) end;
 if reason is not null and gridex_first_mail.untried_v1(ch,to_jsonb(new)) then
   head:='Mejlet till '||whom||' kunde inte skickas';
   body:=reason||' När felet är rättat kan mejlet skickas igen.';
 elsif new.status='blocked_tenant_state' and new.blocked_reason='first_mail_owner_consent_required' then
   head:='Första mejlet till '||whom||' väntar på godkännande';
   body:='Mejlet har inte skickats. Bolagets utsedda ägare behöver läsa och godkänna det. Därefter skickas det i den vanliga kön.';
 elsif new.status='blocked_tenant_state' and new.blocked_reason='mail_delivery_unverified' and gridex_first_mail.untried_v1(ch,to_jsonb(new)) then
   head:='Mejlet till '||whom||' har stannat';
   body:='Kontrollen före utskicket kunde inte slutföras, så mejlet har inte skickats. Bolagets utsedda ägare behöver läsa och godkänna det igen.';
 elsif (new.status='blocked_tenant_state' and (reason is not null or new.blocked_reason='mail_delivery_unverified')) or (new.status='delivery_uncertain'
   and exists(select from gridex_first_mail.decisions d where d.channel=ch and d.outbox_id=new.id and d.superseded_at is null and d.accepted_at is null)) then
   head:='Leveransen av mejlet till '||whom||' är oklar';
   body:='Mejlet kan ha skickats. Fråga mottagaren om det har kommit fram. Har det inte det behöver plattformens support skicka det igen.';
 elsif new.status='failed' and exists(select from gridex_first_mail.decisions d where d.channel=ch and d.outbox_id=new.id
   and d.superseded_at is null and d.accepted_at is null) then
   head:='Mejlet till '||whom||' kunde inte skickas';
   body:='Mejlet har inte skickats trots flera försök. Skapa mejlet på nytt. Det nya mejlet behöver godkännas innan det skickas.';
 elsif new.status='queued' then
   opens:=false; head:='Mejlet till '||whom||' är godkänt men inte skickat';
   body:='Mejlet ligger i kö och skickas automatiskt. Ärendet stängs när mejlet är skickat.';
 elsif new.status='blocked_tenant_state' then
   opens:=false; head:='Mejlet till '||whom||' är stoppat';
   body:='Mejlet har inte skickats. Det är stoppat av något annat än godkännandet. Kontrollera bolagets driftstatus.';
 else return null; end if;
 if not opens then
   update public.customer_operation_tasks set title=head,description=body,updated_at=clock_timestamp()
    where company_id=new.company_id and task_type='first_mail_approval' and metadata->>'outboxId'=new.id::text
      and status not in ('completed','done','cancelled') and title is distinct from head;
   return null;
 end if;
 if ch='manual_email' then
   select r.customer_id into customer from public.grid_owner_information_requests r
    where r.company_id=new.company_id and r.id=(to_jsonb(new)->>'request_id')::uuid;
 else
   customer:=(to_jsonb(new)->>'customer_id')::uuid;
 end if;
 if customer is null then return null; end if;
 insert into public.customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,description,metadata)
 values(new.company_id,customer,'first_mail_approval','open','high',head,body,
   jsonb_build_object('source','first_mail_gate','channel',ch,'outboxId',new.id))
 on conflict (company_id,(metadata->>'outboxId')) where task_type='first_mail_approval'
 do update set title=excluded.title,description=excluded.description,resolved_at=null,updated_at=clock_timestamp(),
   status=case when customer_operation_tasks.status in ('completed','done','cancelled') then 'open' else customer_operation_tasks.status end;
 return null;
end $$;

create or replace function public.gridex_approve_first_mail_v1(
 p_company uuid,p_channel text,p_id uuid,p_binding uuid,p_basis text,p_confirm boolean
) returns text language plpgsql security definer set search_path=pg_catalog as $$
declare queued boolean; released constant text[]:=array['first_mail_owner_consent_required','mail_delivery_unverified',
  'mail_sender_not_approved','mail_provider_key_rejected','mail_content_rejected'];
begin
 if public.gridex_confirm_first_mail_v1(p_company,p_channel,p_id,p_binding,p_basis,p_confirm) is not true
 then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 if p_channel='customer_email' then
   update public.tenant_email_outbox set status='queued',blocked_reason=null,blocked_at=null,
     company_status_snapshot=null,last_error=null,next_attempt_at=clock_timestamp(),updated_at=clock_timestamp()
    where company_id=p_company and id=p_id and status='blocked_tenant_state' and blocked_reason=any(released);
   select status='queued' into queued from public.tenant_email_outbox where company_id=p_company and id=p_id;
 else
   update public.manual_email_outbox set status='queued',delivery_status='queued',blocked_reason=null,blocked_at=null,
     company_status_snapshot=null,last_error=null,last_error_code=null,next_attempt_at=clock_timestamp(),updated_at=clock_timestamp()
    where company_id=p_company and id=p_id and status='blocked_tenant_state' and blocked_reason=any(released);
   select status='queued' into queued from public.manual_email_outbox where company_id=p_company and id=p_id;
 end if;
 return case when queued then 'queued' else 'held' end;
end $$;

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
  'ownerUserId',(select actor_id from gridex_first_z03.assigned_owner_v1(p_company)),
  'decisions',coalesce((select jsonb_agg(jsonb_build_object('channel',f.channel,'purpose',f.purpose,'outboxId',f.outbox_id,
     'actorUserId',f.actor_id,'approvedAt',f.approved_at,'acceptedAt',f.accepted_at,'first',f.is_first,
     'state',case when f.accepted_at is not null or f.status='sent' then 'sent'
       when f.status in ('processing','sending') then 'queued'
       when f.status='delivery_uncertain' or f.reserved then 'unclear'
       when f.status='queued' then 'queued' when f.status='blocked_tenant_state' then 'stopped' when f.status='cancelled' then 'cancelled' else 'failed' end) order by f.approved_at desc)
   from followed f),'[]'::jsonb))
$$;

-- Den som sköter plattformen, i egen inloggning. Tjänstekontot kan inte låna någon annans namn.
create function gridex_first_mail.require_support_v1() returns uuid
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or public.gridex_is_current_session_allowed() is not true
   or public.canonical_actor_is_platform_admin(auth.uid()) is not true
 then raise exception 'mail_support_required' using errcode='42501'; end if;
 return auth.uid();
end $$;

create function gridex_first_mail.log_support_v1(c uuid,ch text,k uuid,actor uuid,did text,label text,old_state text,why text) returns void
language sql security definer set search_path=pg_catalog as $$
 insert into public.audit_logs(request_id,correlation_id,resource_type,resource_id,actor_type,actor_user_id,company_id,entity_type,entity_id,action,old_values,new_values,metadata)
 select gen_random_uuid(),gen_random_uuid(),t,k::text,'user',actor,c,t,k::text,did,jsonb_build_object('status',old_state,'reason',why),null,jsonb_build_object('label',label)
  from (values(case ch when 'manual_email' then 'manual_email_outbox' else 'tenant_email_outbox' end)) x(t)
$$;

-- Låser mejlet. Mejl med egna flöden (inloggning, larm och bekräftelse på ånger) hanteras inte här.
create function gridex_first_mail.lock_for_support_v1(c uuid,ch text,k uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare m jsonb;
begin
 if ch='customer_email' then
   select to_jsonb(x) into m from public.tenant_email_outbox x where x.company_id=c and x.id=k
     and x.email_type not in ('ops.alarm','withdrawal_received','password_reset','company_invite') for update nowait;
 elsif ch='manual_email' then
   select to_jsonb(x) into m from public.manual_email_outbox x where x.company_id=c and x.id=k for update nowait;
 end if;
 if m is null then raise exception 'mail_not_found' using errcode='P0002'; end if;
 return m;
end $$;

-- Avbryter ett mejl som väntar, är stoppat eller har en oklar leverans. Ett mejl som är skickat eller skickas just nu rörs inte.
create function public.gridex_cancel_mail_v1(p_company uuid,p_channel text,p_id uuid,p_confirm boolean) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=gridex_first_mail.require_support_v1(); m jsonb;
begin
 if p_confirm is not true then raise exception 'mail_confirmation_required' using errcode='42501'; end if;
 m:=gridex_first_mail.lock_for_support_v1(p_company,p_channel,p_id);
 if m->>'status'='cancelled' or (m->>'status'='failed' and m->>'last_error_code'='cancelled_by_support') then return 'unchanged'; end if;
 if (m->>'status' in ('queued','blocked_tenant_state','delivery_uncertain')) is not true
   or m->>'sent_at' is not null or m->>'provider_message_id' is not null
 then raise exception 'mail_not_cancellable' using errcode='23514'; end if;
 delete from gridex_first_mail.open_calls where channel=p_channel and outbox_id=p_id;
 update gridex_first_mail.decisions set reserved_claim=null
  where company_id=p_company and channel=p_channel and outbox_id=p_id and accepted_at is null and superseded_at is null;
 if p_channel='customer_email' then
   update public.tenant_email_outbox set status='cancelled',failure_reason='cancelled_by_support',next_attempt_at=null,updated_at=clock_timestamp()
    where company_id=p_company and id=p_id;
   update public.communication_logs set status='cancelled'
    where company_id=p_company and id=(m->>'communication_log_id')::uuid and status='queued';
 else
   -- Den här kön har inget eget läge för avbrutet. Koden skiljer det från ett misslyckat utskick.
   update public.manual_email_outbox set status='failed',delivery_status='failed',last_error_code='cancelled_by_support',last_error=null,
     failed_at=clock_timestamp(),next_attempt_at=null,updated_at=clock_timestamp(),
     attachments=coalesce((select jsonb_agg(a.value-'content' order by a.n) from jsonb_array_elements(m->'attachments') with ordinality a(value,n)),'[]')
    where company_id=p_company and id=p_id;
   update public.grid_owner_information_requests set status='needs_review',dispatch_status='failed',dispatch_error_code='cancelled_by_support',updated_at=clock_timestamp()
    where company_id=p_company and id=(m->>'request_id')::uuid and status in ('manual_email_queued','ready_to_send_manual_email');
 end if;
 perform gridex_first_mail.log_support_v1(p_company,p_channel,p_id,actor,'mail_cancelled','Avbröt mejlet',m->>'status',m->>'blocked_reason');
 return 'cancelled';
end $$;

-- Lägger ett stoppat mejl i kön igen. Bara när leverantören säkert inte har fått det. Ägarens godkännande, frysning
-- och mottagare prövas på nytt före utskicket, så knappen kan aldrig ersätta ett godkännande.
create function public.gridex_retry_stopped_mail_v1(p_company uuid,p_channel text,p_id uuid,p_confirm boolean) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=gridex_first_mail.require_support_v1(); m jsonb;
begin
 if p_confirm is not true then raise exception 'mail_confirmation_required' using errcode='42501'; end if;
 m:=gridex_first_mail.lock_for_support_v1(p_company,p_channel,p_id);
 if m->>'status' in ('queued','processing','sending','sent') then return 'unchanged'; end if;
 if (m->>'status'='blocked_tenant_state' and (m->>'blocked_reason'='mail_delivery_unverified' or gridex_first_mail.refusal_v1(m->>'blocked_reason') is not null)
   and gridex_first_mail.untried_v1(p_channel,m)) is not true
 then raise exception 'mail_not_retryable' using errcode='23514'; end if;
 if p_channel='customer_email' then
   update public.tenant_email_outbox set status='queued',blocked_reason=null,blocked_at=null,company_status_snapshot=null,
     last_error=null,next_attempt_at=clock_timestamp(),updated_at=clock_timestamp() where company_id=p_company and id=p_id;
 else
   update public.manual_email_outbox set status='queued',delivery_status='queued',blocked_reason=null,blocked_at=null,company_status_snapshot=null,
     last_error=null,last_error_code=null,next_attempt_at=clock_timestamp(),updated_at=clock_timestamp() where company_id=p_company and id=p_id;
 end if;
 perform gridex_first_mail.log_support_v1(p_company,p_channel,p_id,actor,'mail_retried','Skickade det stoppade mejlet till kön igen',m->>'status',m->>'blocked_reason');
 return 'queued';
end $$;

-- Support ser stoppade och oklara mejl först, därefter kön. Inga adresser eller kunduppgifter.
create function public.gridex_stopped_mail_v1(p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform gridex_first_mail.require_support_v1();
 return (with stopped as (
   select 'customer_email' as channel,x.id,x.company_id,x.email_type as purpose,x.status,x.blocked_reason,
     coalesce(x.delivery_uncertain_at,x.blocked_at,x.updated_at) as since,x.provider_message_id,x.sent_at
    from public.tenant_email_outbox x where x.status in ('queued','blocked_tenant_state','delivery_uncertain')
      and x.email_type not in ('ops.alarm','withdrawal_received','password_reset','company_invite')
   union all
   select 'manual_email',x.id,x.company_id,r.request_type,x.status,x.blocked_reason,
     coalesce(x.delivery_uncertain_at,x.blocked_at,x.updated_at),x.provider_message_id,x.sent_at
    from public.manual_email_outbox x left join public.grid_owner_information_requests r on r.company_id=x.company_id and r.id=x.request_id
    where x.status in ('queued','blocked_tenant_state','delivery_uncertain')
  ), page as (
   select * from stopped order by (status='queued'),since nulls first,id,channel
    limit 50 offset (greatest(1,p_page)::bigint-1)*50
  ), checked as (
   select p.*,p.status<>'delivery_uncertain' and gridex_first_mail.untried_v1(p.channel,case p.channel
     when 'customer_email' then (select to_jsonb(x) from public.tenant_email_outbox x where x.company_id=p.company_id and x.id=p.id)
     else (select to_jsonb(x) from public.manual_email_outbox x where x.company_id=p.company_id and x.id=p.id) end) as unsent
   from page p
  )
  select jsonb_build_object('total',(select count(*) from stopped),'mails',coalesce((select jsonb_agg(jsonb_build_object(
     'id',f.id,'channel',f.channel,'companyId',f.company_id,'companyName',c.name,'purpose',f.purpose,'since',f.since,
     'reason',case when f.status='queued' and not f.unsent then 'retry_pending'
       when not f.unsent then 'unclear' when f.status='queued' then 'queued'
       when f.blocked_reason in ('first_mail_owner_consent_required','mail_delivery_unverified')
         or gridex_first_mail.refusal_v1(f.blocked_reason) is not null then f.blocked_reason else 'held' end,
     'canRetry',f.unsent and f.status='blocked_tenant_state' and
       (f.blocked_reason='mail_delivery_unverified' or gridex_first_mail.refusal_v1(f.blocked_reason) is not null) is true,
     'canCancel',f.provider_message_id is null and f.sent_at is null)
     order by (f.status='queued'),f.since nulls first,f.id,f.channel)
    from checked f left join public.companies c on c.id=f.company_id),'[]'::jsonb)));
end $$;

revoke all on all functions in schema gridex_first_mail from public,anon,authenticated,service_role;
revoke all on function public.gridex_cancel_mail_v1(uuid,text,uuid,boolean),public.gridex_retry_stopped_mail_v1(uuid,text,uuid,boolean),
 public.gridex_stopped_mail_v1(integer) from public,anon,authenticated,service_role;
-- Bara den inloggades egen session.
grant execute on function public.gridex_cancel_mail_v1(uuid,text,uuid,boolean),public.gridex_retry_stopped_mail_v1(uuid,text,uuid,boolean),
 public.gridex_stopped_mail_v1(integer) to authenticated;
commit;
