-- Ägarbeslut 2026-12-31: Gridex mejlar en person när ett mottaget meddelande måste besvaras inom 30 minuter.
-- Ett mejl direkt och en påminnelse när 10 minuter återstår, om uppgiften fortfarande är öppen. Aldrig för test.
-- En bekräftelse på byte eller inflyttning utan matchande byte går alltid till bolagets aktiva ägare, alla ägare.
-- Övriga går till den person som är vald för bolaget, annars till ägarna. Mejlen går i den befintliga larmkön.
-- Ingen väljs och inget skickas när filen körs. Adressen läses från personens konto när mejlet skapas.
begin;
set local lock_timeout='5s';

create schema gridex_answer_alarms;
revoke all on schema gridex_answer_alarms from public,anon,authenticated,service_role;

create table gridex_answer_alarms.recipients(
 company_id uuid primary key references public.companies(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 updated_by uuid references auth.users(id) on delete set null,
 updated_at timestamptz not null default now());
create index answer_alarm_recipients_user_idx on gridex_answer_alarms.recipients(user_id);
create index answer_alarm_recipients_updated_by_idx on gridex_answer_alarms.recipients(updated_by);
alter table gridex_answer_alarms.recipients enable row level security;
revoke all on gridex_answer_alarms.recipients from public,anon,authenticated,service_role;
insert into public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by) values
 ('gridex_answer_alarms.recipients','tenant','Who in the company gets mail when a received message must be answered within 30 minutes; company_id is the key, written only by gridex_save_answer_alarm_recipient_v1.',null,'migration:20270120680530');

-- Våra egna tider för när en person ska få mejl (ägarbeslut 2026-12-31). De är inga svarsfrister enligt Ediel:
-- uppgiftens frist sätts av den publicerade regelutgåvan och läses bara här. Ändras tiderna ändras bara larmet.
create function gridex_answer_alarms.settings_v1() returns table(answer_within interval,remind_before interval)
language sql immutable security definer set search_path=pg_catalog as $$
 select interval '30 minutes',interval '10 minutes'
$$;

-- Aktiva ägare i just det här bolaget. Adressen är tom om kontot är avstängt.
create function gridex_answer_alarms.owners_v1(c uuid) returns table(user_id uuid,email text)
language sql stable security definer set search_path=pg_catalog as $$
 select x.user_id,x.email from (select m.user_id,public.gridex_ops_alarm_staff_email_v1(m.user_id,c) as email
  from public.company_memberships m where m.company_id=c and m.membership_role='owner' and m.status='active' and m.is_active
   and m.accepted_at is not null and m.disabled_at is null and m.removed_at is null and m.suspended_at is null) x
 where x.email is not null
$$;

-- Får personen svara i just det här bolaget? Aktiva ägare får det (ägarbeslut 2026-12-31), liksom aktiva
-- medlemmar med behörigheten. Funktionen ger ingen rätt; den visar vem som har den.
create function gridex_answer_alarms.may_answer_v1(c uuid,u uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select from public.company_memberships m where m.company_id=c and m.user_id=u and m.status='active' and m.is_active
   and m.accepted_at is not null and m.disabled_at is null and m.removed_at is null and m.suspended_at is null)
  and public.gridex_ops_alarm_staff_email_v1(u,c) is not null
  and (exists(select from gridex_answer_alarms.owners_v1(c) o where o.user_id=u)
   or coalesce(public.gridex_actor_has_company_permission(u,c,'communication.write'),false))
$$;

create function gridex_answer_alarms.chosen_v1(c uuid) returns table(user_id uuid,email text)
language sql stable security definer set search_path=pg_catalog as $$
 select r.user_id,public.gridex_ops_alarm_staff_email_v1(r.user_id,c) from gridex_answer_alarms.recipients r
 where r.company_id=c and gridex_answer_alarms.may_answer_v1(c,r.user_id)
$$;

-- Bekräftelse på byte eller inflyttning som inte har hört ihop med något byte hos oss. Anvisning och
-- mottagning av el (A och D) bekräftar inget byte och räknas inte hit.
create function gridex_answer_alarms.unmatched_confirmation_v1(c uuid,message uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select from public.ediel_messages m where m.company_id=c and m.id=message and m.direction='inbound'
   and m.message_family='PRODAT' and m.message_code='Z04' and coalesce(m.rule_profile_key,'') !~ '^PRODAT:Z04:[AD]:')
  and not exists(select from public.customer_operation_tasks t where t.company_id=c and t.metadata->>'lastResortTaskKey'='notice:'||message)
  and not exists(select from public.supplier_switch_requests s where s.company_id=c and s.inbound_z04_message_id=message)
  and not exists(select from gridex_received_sources.supply_source_transitions x where x.company_id=c and x.source_message_id=message)
  and not exists(select from public.ediel_inbound_cases i where i.company_id=c and i.ediel_message_id=message and i.switch_request_id is not null)
$$;

-- Öppna uppgifter om ett mottaget meddelande i drift som ska besvaras inom 30 minuter, en rad per uppgift.
-- En bekräftelse utan byte finns med även när svaret är klart, så länge granskningen är öppen.
create function gridex_answer_alarms.open_v1() returns table(message_id uuid,company_id uuid,task_id uuid,rank int,occurred_at timestamptz,
 received_at timestamptz,due_at timestamptz,owner_always boolean)
language sql stable security definer set search_path=pg_catalog as $$
 with task as materialized (
  select t.id,t.company_id,t.created_at,t.due_at,case t.task_type when 'ediel_answer_review' then 1 when 'ediel_response_risk' then 3 else 2 end as rank,
   case when t.task_type in ('ediel_answer_review','ediel_response_risk') then t.metadata->>'edielMessageId' else t.metadata->>'lastResortMessageId' end as message
  from public.customer_operation_tasks t
  where t.task_type in ('ediel_answer_review','ediel_response_risk','ediel_supply_reception','last_resort_notice')
   and t.status in ('open','in_progress','blocked','action_required') and t.company_id is not null and t.due_at is not null
   and (t.task_type<>'ediel_response_risk' or t.metadata->>'source'='ediel_ack_deadline')
 ), found as (
  select m.id as message_id,m.company_id,t.id as task_id,t.rank,t.created_at as occurred_at,coalesce(m.message_received_at,m.created_at) as received_at,t.due_at
  from task t join public.ediel_messages m on m.company_id=t.company_id
   and m.id=case when t.message ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then t.message::uuid end
  where m.environment='production' and m.direction='inbound'
   and t.due_at<=coalesce(m.message_received_at,m.created_at)+(select s.answer_within from gridex_answer_alarms.settings_v1() s)
  union all
  select m.id,m.company_id,null,4,i.created_at,coalesce(m.message_received_at,m.created_at),null
  from public.ediel_inbound_cases i join public.ediel_messages m on m.company_id=i.company_id and m.id=i.ediel_message_id
  where i.status='pending_review' and i.message_code='Z04' and m.environment='production'
   and gridex_answer_alarms.unmatched_confirmation_v1(m.company_id,m.id)
 )
 select f.message_id,f.company_id,f.task_id,f.rank,f.occurred_at,f.received_at,f.due_at,
  gridex_answer_alarms.unmatched_confirmation_v1(f.company_id,f.message_id) from found f
$$;

-- Mottagaren är adressen som faktiskt ska få mejlet. Samma adress ger ett larm även om två konton delar den.
-- Om en omatchad bekräftelse saknar aktiv ägare får en vald handläggare aldrig ersätta driften.
create function gridex_answer_alarms.targets_v1(c uuid,p_owner_always boolean) returns table(target text,email text)
language sql stable security definer set search_path=pg_catalog as $$
 with owner as materialized (select * from gridex_answer_alarms.owners_v1(c)), chosen as materialized (select * from gridex_answer_alarms.chosen_v1(c)),
 person as (select o.email from owner o where p_owner_always or not exists(select from chosen)
  union select x.email from chosen x where not p_owner_always),
 targets as (select p.email from person p
  union all select coalesce(public.gridex_ops_alarm_staff_email_v1(public.gridex_company_operations_contact_user_v1(c,'production'),c),
   (select s.recipient_email from public.ops_alarm_mail_settings s where s.id)) where not exists(select from person))
 select encode(sha256(convert_to(lower(btrim(t.email)),'UTF8')),'hex'),t.email from targets t
$$;

-- Ett larm per meddelande, mottagare och tillfälle. Uppgiften skapas innan svaren är klara; ett svar som går
-- av sig självt stänger den inom några sekunder. Därför väntar larmet 45 sekunder.
create function gridex_answer_alarms.alarms_v1() returns table(event_key text,kind text,company_id uuid,occurred_at timestamptz,due_at timestamptz,
 link_path text,email text,covers text[])
language sql stable security definer set search_path=pg_catalog as $$
 with message as (
  select distinct on (o.message_id) o.*,array_agg('task:'||o.task_id) filter (where o.task_id is not null) over (partition by o.message_id) as covers
  from gridex_answer_alarms.open_v1() o order by o.message_id,o.rank,o.due_at,o.task_id
 ), ready as (
  select m.*,t.target,t.email,'answer:'||m.message_id||':first:'||t.target as first_key
  from message m cross join lateral gridex_answer_alarms.targets_v1(m.company_id,m.owner_always) t
  where m.occurred_at<=now()-interval '45 seconds' and (m.owner_always or m.received_at>now()-interval '24 hours')
 ), checked as materialized (
  -- En äldre händelse kan gälla en annan person eller ett misslyckat försök. Bara faktisk
  -- leverans i samma bolag till samma adress räknas. Även tidigare uppgifter kan vara avslutade.
  select r.*, (
    select min(b.sent_at)
    from public.ops_alarm_mails x join public.tenant_email_outbox b on b.id=x.outbox_id and b.company_id=x.company_id
    where x.company_id=r.company_id and b.email_type='ops.alarm' and b.status='sent'
      and lower(btrim(b.to_email))=lower(btrim(r.email))
      and (x.event_key=r.first_key or x.event_key in (
        select 'task:'||p.id from public.customer_operation_tasks p
        where p.company_id=r.company_id and
          ((p.task_type in ('ediel_answer_review','ediel_response_risk') and p.metadata->>'edielMessageId'=r.message_id::text)
          or (p.task_type in ('ediel_supply_reception','last_resort_notice') and p.metadata->>'lastResortMessageId'=r.message_id::text))
      ))
   ) as first_sent_at
  from ready r
 )
 select r.first_key,case when r.owner_always then 'answer_switch_first' else 'answer_first' end,
  r.company_id,r.occurred_at,r.due_at,case when r.task_id is null then '/admin/messages/'||r.message_id else '/admin/operations/tasks?taskId='||r.task_id end,r.email,r.covers
 from checked r where r.first_sent_at is null
 union all
 select 'answer:'||r.message_id||':reminder:'||r.target,case when r.owner_always then 'answer_switch_reminder' else 'answer_reminder' end,
  r.company_id,r.occurred_at,r.due_at,'/admin/operations/tasks?taskId='||r.task_id,r.email,r.covers
 from checked r where r.task_id is not null and now()>=r.due_at-(select s.remind_before from gridex_answer_alarms.settings_v1() s) and now()<r.due_at
  and r.first_sent_at<r.due_at-(select s.remind_before from gridex_answer_alarms.settings_v1() s)
$$;

-- Alla aktuella uppgifter för samma meddelande täcks av ett och samma larm, även när det går till drift.
create function gridex_answer_alarms.covered_v1() returns text[]
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(array_agg('task:'||o.task_id) filter (where o.task_id is not null),'{}') from gridex_answer_alarms.open_v1() o
 where o.owner_always or o.received_at>now()-interval '24 hours'
$$;

do $patch$
declare source text:=pg_get_functiondef('public.gridex_ops_alarm_mail_queue_v1()'::regprocedure);
 old_source constant text:='FROM public.gridex_ops_alarm_mail_queue_base_v1() b'; patched text;
begin
 if (length(source)-length(replace(source,old_source,'')))/length(old_source)<>1 or position('gridex_answer_alarms' in source)>0
 then raise exception 'answer_alarm_queue_source_changed'; end if;
 patched:=replace(source,old_source,old_source||'
  WHERE b.event_key<>ALL((SELECT gridex_answer_alarms.covered_v1())::text[])
 UNION ALL
 -- Meddelanden som ska besvaras inom 30 minuter. Alltid brådskande: de samlas inte med andra larm.
 SELECT a.event_key,a.kind,a.company_id,c.name,''production'',a.occurred_at,a.due_at,a.link_path,a.company_id,a.email,true
 FROM gridex_answer_alarms.alarms_v1() a JOIN public.companies c ON c.id=a.company_id
 WHERE NOT EXISTS(SELECT FROM public.ops_alarm_mails m WHERE m.event_key=a.event_key)');
 execute patched;
end $patch$;

-- Behåll befintlig låsning, mottagarkontroll och regler för sena leveransbesked.
-- När utkorgen redan prövar händelsen inför leverans hämtas också uppgiftens aktuella
-- länk och svarstid. Uppgiften kan ha blivit klar medan en separat granskning återstår.
do $patch$
declare source text:=pg_get_functiondef('public.gridex_claim_ops_alarm_mail_v1(uuid,uuid,text,uuid)'::regprocedure);
 patched text;
begin
 patched:=replace(source,'  matches boolean;', '  matches boolean;
  answer_alarm jsonb;');
 if patched=source then raise exception 'answer_alarm_claim_declaration_changed'; end if;
 source:=patched;
 patched:=replace(source,'INTO matches FROM unnest(events) e', $sql$,
      (jsonb_agg(jsonb_build_object('kind',q.kind,'company_name',q.company_name,'due_at',q.due_at,'link_path',q.link_path))
        filter (where q.event_key like 'answer:%'))->0
    INTO matches,answer_alarm FROM unnest(events) e$sql$);
 if patched=source then raise exception 'answer_alarm_claim_queue_changed'; end if;
 source:=patched;
 patched:=replace(source,'  RETURN to_jsonb(mail);',$sql$  IF transport AND answer_alarm IS NOT NULL THEN
    RETURN to_jsonb(mail) || jsonb_build_object('answer_alarm',answer_alarm);
  END IF;
  RETURN to_jsonb(mail);$sql$);
 if patched=source then raise exception 'answer_alarm_claim_result_changed'; end if;
 execute patched;
end $patch$;

-- Det uppgiften visar: om mejlet gick iväg, om bolaget saknar ägare och vilka som får svara.
create function public.gridex_answer_alarm_task_status_v1(p_company uuid,p_task_ids uuid[]) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(jsonb_build_object('taskId',o.task_id,'ownerMissing',o.owner_always and not exists(select from gridex_answer_alarms.owners_v1(p_company)),
  'mail',case when s.failed then 'failed' when s.sent then 'sent' when s.waiting or o.occurred_at>now()-interval '3 minutes' then 'waiting' else 'not_sent' end,
  'mayAnswer',(select coalesce(jsonb_agg(distinct coalesce(nullif(btrim(p.full_name),''),'Namn saknas')),'[]') from public.company_memberships m
    join public.user_profiles p on p.id=m.user_id where m.company_id=p_company and gridex_answer_alarms.may_answer_v1(p_company,m.user_id)))),'[]')
 from gridex_answer_alarms.open_v1() o cross join lateral (
  select coalesce(bool_or(b.status='sent'),false) as sent,coalesce(bool_or(b.status in ('queued','processing')),false) as waiting,
   coalesce(bool_or(b.status in ('failed','blocked_tenant_state','delivery_uncertain') or b.status='queued' and (b.attempts>0 or b.failed_at is not null)),false) as failed
  from public.ops_alarm_mails x join public.tenant_email_outbox b on b.company_id=p_company and b.id=x.outbox_id
  where x.company_id=p_company and (x.event_key='task:'||o.task_id or x.event_key like 'answer:'||o.message_id||':%')) s
 where o.company_id=p_company and o.task_id=any(p_task_ids)
$$;

create function public.gridex_answer_alarm_recipient_view_v1(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform gridex_first_z03.require_superadmin_v1();
 return jsonb_build_object('companyId',p_company,
  'currentUserId',(select c.user_id from gridex_answer_alarms.chosen_v1(p_company) c),
  -- Den valda personen har slutat eller får inte längre svara.
  'chosenUnavailable',exists(select from gridex_answer_alarms.recipients r where r.company_id=p_company)
    and not exists(select from gridex_answer_alarms.chosen_v1(p_company)),
  'owners',(select coalesce(jsonb_agg(coalesce(nullif(btrim(p.full_name),''),p.email) order by p.id),'[]') from gridex_answer_alarms.owners_v1(p_company) o
    join public.user_profiles p on p.id=o.user_id),
  'notSent',(select count(*) from public.ops_alarm_mails x join public.tenant_email_outbox b on b.company_id=p_company and b.id=x.outbox_id
    where x.company_id=p_company and x.kind like 'answer\_%' and b.created_at>now()-interval '7 days'
     and (b.status in ('failed','blocked_tenant_state','delivery_uncertain') or b.status='queued' and (b.attempts>0 or b.failed_at is not null))),
  'candidates',(select coalesce(jsonb_agg(jsonb_build_object('userId',p.id,'name',coalesce(nullif(btrim(p.full_name),''),p.email))
     order by coalesce(nullif(btrim(p.full_name),''),p.email),p.id),'[]')
    from public.company_memberships m join public.user_profiles p on p.id=m.user_id
    where m.company_id=p_company and gridex_answer_alarms.may_answer_v1(p_company,m.user_id)));
end $$;

-- Tom person tar bort valet. Då går larmen till bolagets ägare.
create function public.gridex_save_answer_alarm_recipient_v1(p_company uuid,p_user uuid) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=gridex_first_z03.require_superadmin_v1(); prior uuid;
begin
 perform 1 from public.companies c where c.id=p_company for share;
 if not found then raise exception 'answer_alarm_company_required' using errcode='23514'; end if;
 perform pg_advisory_xact_lock(hashtextextended('answer-alarm:'||p_company::text,0));
 select r.user_id into prior from gridex_answer_alarms.recipients r where r.company_id=p_company;
 if prior is not distinct from p_user then return 'unchanged'; end if;
 if p_user is null then delete from gridex_answer_alarms.recipients r where r.company_id=p_company;
 else
  if not gridex_answer_alarms.may_answer_v1(p_company,p_user) then raise exception 'answer_alarm_person_not_available' using errcode='23514'; end if;
  insert into gridex_answer_alarms.recipients(company_id,user_id,updated_by) values(p_company,p_user,actor)
   on conflict(company_id) do update set user_id=excluded.user_id,updated_by=excluded.updated_by,updated_at=now();
 end if;
 insert into public.audit_logs(request_id,correlation_id,resource_type,resource_id,actor_type,actor_user_id,company_id,entity_type,entity_id,action,old_values,new_values,metadata)
  values(gen_random_uuid(),gen_random_uuid(),'company',p_company::text,'user',actor,p_company,'company',p_company::text,'answer_alarm_recipient_saved',
   jsonb_build_object('userId',prior),jsonb_build_object('userId',p_user),jsonb_build_object('label','Valde vem som får mejl när ett meddelande måste besvaras'));
 return 'saved';
end $$;

revoke all on all functions in schema gridex_answer_alarms from public,anon,authenticated,service_role;
revoke all on function public.gridex_answer_alarm_task_status_v1(uuid,uuid[]),public.gridex_answer_alarm_recipient_view_v1(uuid),
 public.gridex_save_answer_alarm_recipient_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.gridex_answer_alarm_task_status_v1(uuid,uuid[]) to service_role;
-- Bara den inloggades egen session, som är superadmin.
grant execute on function public.gridex_answer_alarm_recipient_view_v1(uuid),public.gridex_save_answer_alarm_recipient_v1(uuid,uuid) to authenticated;
commit;
