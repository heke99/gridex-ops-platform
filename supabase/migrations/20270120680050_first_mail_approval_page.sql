-- Bolagets första mejl av varje slag väntar på ägarens ja (20270120679294). Här får sidan det den behöver:
-- ett ärende när ett mejl stoppas, ett ja som i samma transaktion lägger mejlet i den vanliga kön, och
-- vem som kan godkänna och vem som har gjort det. All prövning av ja:et ligger kvar i
-- gridex_confirm_first_mail_v1. Inget godkänns, köas eller skickas när filen körs.
begin;
set local lock_timeout='5s';

create unique index customer_operation_tasks_first_mail_uidx on public.customer_operation_tasks
 (company_id,(metadata->>'outboxId')) where task_type='first_mail_approval';

-- Ärendet följer raden i kön. Det öppnas när mejlet stoppas och stängs när mejlet lämnar stoppet.
-- Ett mejl utan kund kan inte få ett ärende på ett kundkort. Det syns ändå på godkännandesidan.
create function gridex_first_mail.follow_hold_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare ch text:=tg_argv[0]; customer uuid; held constant text:='first_mail_owner_consent_required';
begin
 if new.status='blocked_tenant_state' and new.blocked_reason=held then
   if ch='manual_email' then
     select r.customer_id into customer from public.grid_owner_information_requests r
      where r.company_id=new.company_id and r.id=new.request_id;
   else
     customer:=(to_jsonb(new)->>'customer_id')::uuid;
   end if;
   if customer is null then return null; end if;
   insert into public.customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,description,metadata)
   values(new.company_id,customer,'first_mail_approval','open','high',
     case ch when 'manual_email' then 'Första mejlet till nätägaren väntar på godkännande'
       else 'Första mejlet till kund väntar på godkännande' end,
     'Mejlet har inte skickats. Bolagets utsedda ägare behöver läsa och godkänna det. Därefter skickas det i den vanliga kön.',
     jsonb_build_object('source','first_mail_gate','channel',ch,'outboxId',new.id))
   on conflict (company_id,(metadata->>'outboxId')) where task_type='first_mail_approval'
   do update set status='open',resolved_at=null,updated_at=clock_timestamp();
 elsif old.status='blocked_tenant_state' and old.blocked_reason=held then
   update public.customer_operation_tasks set status='completed',resolved_at=clock_timestamp(),updated_at=clock_timestamp()
    where company_id=new.company_id and task_type='first_mail_approval' and metadata->>'outboxId'=new.id::text
      and status not in ('completed','done','cancelled');
 end if;
 return null;
end $$;
revoke all on function gridex_first_mail.follow_hold_v1() from public,anon,authenticated,service_role;
create trigger first_mail_customer_hold after update of status,blocked_reason on public.tenant_email_outbox
 for each row when (old.status is distinct from new.status or old.blocked_reason is distinct from new.blocked_reason)
 execute function gridex_first_mail.follow_hold_v1('customer_email');
create trigger first_mail_manual_hold after update of status,blocked_reason on public.manual_email_outbox
 for each row when (old.status is distinct from new.status or old.blocked_reason is distinct from new.blocked_reason)
 execute function gridex_first_mail.follow_hold_v1('manual_email');

-- Ägarens ja och kön hör ihop. Ett dubbelklick ger samma svar och rör inte raden igen. Ett mejl som är
-- stoppat av något annat skäl förblir stoppat. Den inloggade är alltid den som prövas i bekräftelsen.
create function public.gridex_approve_first_mail_v1(
 p_company uuid,p_channel text,p_id uuid,p_binding uuid,p_basis text,p_confirm boolean
) returns text language plpgsql security definer set search_path=pg_catalog as $$
declare queued boolean;
begin
 if public.gridex_confirm_first_mail_v1(p_company,p_channel,p_id,p_binding,p_basis,p_confirm) is not true
 then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 if p_channel='customer_email' then
   update public.tenant_email_outbox set status='queued',blocked_reason=null,blocked_at=null,
     company_status_snapshot=null,last_error=null,next_attempt_at=clock_timestamp(),updated_at=clock_timestamp()
    where company_id=p_company and id=p_id and status='blocked_tenant_state'
      and blocked_reason='first_mail_owner_consent_required';
   select status='queued' into queued from public.tenant_email_outbox where company_id=p_company and id=p_id;
 else
   update public.manual_email_outbox set status='queued',delivery_status='queued',blocked_reason=null,blocked_at=null,
     company_status_snapshot=null,last_error=null,last_error_code=null,next_attempt_at=clock_timestamp(),updated_at=clock_timestamp()
    where company_id=p_company and id=p_id and status='blocked_tenant_state'
      and blocked_reason='first_mail_owner_consent_required';
   select status='queued' into queued from public.manual_email_outbox where company_id=p_company and id=p_id;
 end if;
 return case when queued then 'queued' else 'held' end;
end $$;
revoke all on function public.gridex_approve_first_mail_v1(uuid,text,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
-- Bekräftelsen kräver den inloggades egen session. Tjänstekontot kan därför aldrig säga ja.
grant execute on function public.gridex_approve_first_mail_v1(uuid,text,uuid,uuid,text,boolean) to authenticated;

-- Vem som kan godkänna nu och vilka gällande beslut som finns. Inga adresser, texter eller kunduppgifter.
create function public.gridex_first_mail_overview_v1(p_company uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object(
  'ownerUserId',(select actor_id from gridex_first_z03.current_owner_v1(p_company)),
  'decisions',coalesce((select jsonb_agg(jsonb_build_object('channel',d.channel,'purpose',d.purpose,'outboxId',d.outbox_id,
     'actorUserId',d.actor_id,'approvedAt',d.approved_at,'acceptedAt',d.accepted_at) order by d.approved_at desc)
   from gridex_first_mail.decisions d where d.company_id=p_company and d.superseded_at is null),'[]'::jsonb))
$$;
revoke all on function public.gridex_first_mail_overview_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.gridex_first_mail_overview_v1(uuid) to service_role;
commit;
