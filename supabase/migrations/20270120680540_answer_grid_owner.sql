-- Ägarbeslut 2026-12-31: "Svara nätägaren". En person väljer svaret på ett mottaget PRODAT som systemet inte kan besvara själv.
-- Här sparas bara valet och vem som gjorde det. Kvittensen skapas och skickas av samma väg som i dag.
-- Aktiva ägare får svara i sitt eget bolag utan annan Ediel-rätt. En uppgift utan svar kan inte stängas utan skäl.
begin;
set local lock_timeout='5s';
create schema gridex_ediel_answers;
revoke all on schema gridex_ediel_answers from public,anon,authenticated,service_role;

create table public.ediel_answer_choices(
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id),
 message_id uuid not null references public.ediel_messages(id),
 line_no integer not null check (line_no>=0),
 choice text not null check (choice in ('match','refuse','elsewhere')),
 reason text check (reason='point_unknown'),
 switch_request_id uuid references public.supplier_switch_requests(id),
 note text check (length(note)<=1000),
 chosen_by uuid not null,
 chosen_at timestamptz not null default now(),
 unique(company_id,message_id,line_no),
 check ((choice='refuse')=(reason is not null)),
 check ((choice='match')=(switch_request_id is not null)),
 check ((choice='elsewhere')=(note is not null) and (choice='elsewhere')=(line_no=0))
);
create index ediel_answer_choices_message_idx on public.ediel_answer_choices(message_id);
create index ediel_answer_choices_switch_idx on public.ediel_answer_choices(switch_request_id);
alter table public.ediel_answer_choices enable row level security;
revoke all on public.ediel_answer_choices from public,anon,authenticated,service_role;
grant select on public.ediel_answer_choices to service_role;
insert into public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by) values
 ('ediel_answer_choices','tenant','The answer a person chose for a received PRODAT line; company_id is required and equals the company of the message. Written only by the answer functions.',null,'migration:20270120680540');

-- Aktiva ägare och personer med dagens skrivrätt i just det här bolaget, samt plattformens administratör.
create function gridex_ediel_answers.may_answer_v1(c uuid,u uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select public.gridex_ops_alarm_staff_email_v1(u,c) is not null
  and exists(select from public.companies x where x.id=c and x.status in ('active','onboarding') and coalesce(x.is_active,true))
  and (public.canonical_actor_is_platform_admin(u) is true
   or exists(select from public.company_memberships m where m.company_id=c and m.user_id=u and m.status='active' and m.is_active
     and m.accepted_at is not null and m.disabled_at is null and m.removed_at is null and m.suspended_at is null
     and (m.membership_role='owner' or public.gridex_actor_has_company_permission(u,c,'communication.write')
       or public.gridex_actor_has_company_permission(u,c,'ediel_testing.write'))))
$$;

create function gridex_ediel_answers.tokens_v1(raw text) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(raw)))
$$;

create function gridex_ediel_answers.elsewhere_v1(c uuid,message uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select from public.ediel_answer_choices x where x.company_id=c and x.message_id=message and x.choice='elsewhere')
$$;

-- Uppgiften, låst, om den inloggade får svara i dess bolag. Samma fel för en okänd uppgift som för ett annat bolags.
create function gridex_ediel_answers.own_task_v1(p_task uuid) returns public.customer_operation_tasks
language plpgsql security definer set search_path=pg_catalog as $$
declare t public.customer_operation_tasks;actor uuid:=auth.uid();
begin
 if actor is null or public.gridex_is_current_session_allowed() is not true then raise exception 'ediel_answer_forbidden' using errcode='42501';end if;
 select * into t from public.customer_operation_tasks x where x.id=p_task and x.task_type='ediel_answer_review';
 if not found or gridex_ediel_answers.may_answer_v1(t.company_id,actor) is not true then raise exception 'ediel_answer_forbidden' using errcode='42501';end if;
 -- Meddelandet låses före uppgiften, i samma ordning som när ett svar köas.
 perform 1 from public.ediel_messages m where m.id=(t.metadata->>'edielMessageId')::uuid and m.company_id=t.company_id
  and m.direction='inbound' and m.message_family='PRODAT' and m.message_standard='edifact' and nullif(btrim(m.sender_ediel_id),'') is not null for update;
 if not found then raise exception 'ediel_answer_channel_unknown' using errcode='23514';end if;
 select * into t from public.customer_operation_tasks x where x.id=p_task for update;
 return t;
end $$;

create function gridex_ediel_answers.audit_v1(t public.customer_operation_tasks,p_action text,p_values jsonb) returns void
language sql security definer set search_path=pg_catalog as $$
 insert into public.audit_logs(request_id,correlation_id,resource_type,resource_id,actor_type,actor_user_id,company_id,entity_type,entity_id,action,new_values,metadata)
  values(gen_random_uuid(),gen_random_uuid(),'ediel_message',t.metadata->>'edielMessageId','user',auth.uid(),t.company_id,'ediel_message',t.metadata->>'edielMessageId',p_action,
   p_values,jsonb_build_object('taskId',t.id,'label','Svar till nätägaren'))
$$;

-- Vad den inloggade får se och göra. Null om uppgiften inte finns eller hör till ett annat bolag.
create function public.gridex_ediel_answer_view_v1(p_task uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object('taskId',t.id,'companyId',t.company_id,'companyName',c.name,'messageId',m.id,'code',m.message_code,'environment',m.environment,
  'receivedAt',coalesce(m.message_received_at,m.created_at),'dueAt',t.due_at,'taskStatus',t.status,
  'openLines',o.lines,'contrlMissing',coalesce((t.metadata->>'contrlMissing')::boolean,false),
  'obstacle',case when o.lines<>'[]'::jsonb then coalesce((select r.evidence->>'heldReason' from gridex_ediel_header_negative_birth.receipts r where r.source_message_id=m.id),
    gridex_received_sources.prodat_answer_obstacle_v1(m.message_code,gridex_ediel_answers.tokens_v1(m.raw_payload),o.lines)) end,
  'mayAnswer',gridex_ediel_answers.may_answer_v1(t.company_id,auth.uid()),
  'answerers',(select coalesce(jsonb_agg(distinct coalesce(nullif(btrim(p.full_name),''),'Namn saknas')),'[]') from public.company_memberships x join public.user_profiles p on p.id=x.user_id
    where x.company_id=t.company_id and gridex_ediel_answers.may_answer_v1(t.company_id,x.user_id)),
  'choices',(select coalesce(jsonb_agg(jsonb_build_object('line',x.line_no,'choice',x.choice,'reason',x.reason,'switchId',x.switch_request_id,'note',x.note,'at',x.chosen_at) order by x.line_no),'[]')
    from public.ediel_answer_choices x where x.company_id=t.company_id and x.message_id=m.id),
  'answers',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'family',a.message_family,'outcome',a.ack_outcome,'status',s.status,'at',s.at) order by s.at,a.id),'[]')
    from public.ediel_messages a cross join lateral (select b.status,coalesce(b.sent_at,b.created_at) at from public.ediel_outbox b where b.ediel_message_id=a.id and b.company_id=a.company_id
      and b.status in ('prepared','queued','sending','sent','delivery_uncertain') order by b.created_at desc limit 1) s
    where a.company_id=t.company_id and a.related_message_id=m.id and a.direction='outbound' and a.message_family in ('CONTRL','APERAK')))
 from public.customer_operation_tasks t join public.companies c on c.id=t.company_id
 join public.ediel_messages m on m.id=(t.metadata->>'edielMessageId')::uuid and m.company_id=t.company_id
 cross join lateral (select gridex_received_sources.prodat_open_installations_v1(m.company_id,m.id) lines) o
 where t.id=p_task and t.task_type='ediel_answer_review' and public.gridex_can_read_company(t.company_id)
$$;

-- Ett val för varje rad som saknar svar. Är raderna redan besvarade ändras inget.
create function public.gridex_choose_ediel_answer_v1(p_task uuid,p_choices jsonb) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare t public.customer_operation_tasks:=gridex_ediel_answers.own_task_v1(p_task);m public.ediel_messages;lines jsonb;tokens jsonb;own record;
begin
 select * into m from public.ediel_messages x where x.id=(t.metadata->>'edielMessageId')::uuid and x.company_id=t.company_id;
 if gridex_ediel_answers.elsewhere_v1(t.company_id,m.id) then raise exception 'ediel_answer_elsewhere' using errcode='23514';end if;
 lines:=gridex_received_sources.prodat_open_installations_v1(t.company_id,m.id);
 if lines='[]'::jsonb then return 'answered';end if;
 tokens:=gridex_ediel_answers.tokens_v1(m.raw_payload);
 if coalesce((select r.evidence->>'heldReason' from gridex_ediel_header_negative_birth.receipts r where r.source_message_id=m.id),
   gridex_received_sources.prodat_answer_obstacle_v1(m.message_code,tokens,lines)) is not null then raise exception 'ediel_answer_not_certain' using errcode='23514';end if;
 if jsonb_typeof(p_choices) is distinct from 'array' or jsonb_array_length(p_choices)>999
  or (select jsonb_agg(x->'line' order by (x->>'line')::int) from jsonb_array_elements(p_choices) x) is distinct from lines
 then raise exception 'ediel_answer_lines_changed' using errcode='23514';end if;
 for own in select i.part,i.id point,i.li,i.reason subtype,x->>'choice' choice,x->>'reason' reason,(x->>'switchId')::uuid switch_id
   from jsonb_array_elements(p_choices) x join gridex_received_sources.prodat_installations_v1(tokens) i on i.part=(x->>'line')::int loop
  if own.choice='match' then
   if m.message_code not in ('Z04','Z05') or not exists(select from public.supplier_switch_requests s where s.id=own.switch_id and s.company_id=t.company_id
     and s.status in ('queued','submitted','accepted','completed','cancellation_requested','cancellation_sent','manual_followup_required','prepared'))
   then raise exception 'ediel_answer_switch_not_in_company' using errcode='42501';end if;
   -- Ett valt byte måste stämma med just den här anläggningen och referensen.
   -- Ett gammalt kvitto för ett annat byte tillåter inte en ny koppling.
   if not exists(select from public.supplier_switch_requests s
      join public.metering_points p on p.company_id=s.company_id and p.id=s.metering_point_id
      where s.id=own.switch_id and s.company_id=t.company_id and s.rff_li_reference=own.li
       and coalesce(nullif(p.ediel_metering_point_id,''),nullif(p.meter_point_id,''),p.metering_point_id)=own.point
       and coalesce(nullif(s.grid_owner_ediel_id,''),p.grid_owner_ediel_id)=m.sender_ediel_id)
    or exists(select from gridex_received_sources.supply_object_effect_receipts r where r.company_id=m.company_id
      and r.source_message_id=m.id and r.object_scope->>'objectId'=own.point and r.effect_text::jsonb#>>'{plan,switchId}' is distinct from own.switch_id::text)
   then raise exception 'ediel_answer_switch_mismatch' using errcode='23514';end if;
  -- Bara Z04 och Z05 har ett val. Anvisad leverans och mottagning av inmatning gäller ofta en ny anläggning och avvisas inte så.
  elsif own.choice is distinct from 'refuse' or m.message_code not in ('Z04','Z05') or own.subtype is null or own.subtype in ('Z26','Z70')
    or own.reason is distinct from 'point_unknown'
  then raise exception 'ediel_answer_reason_not_allowed' using errcode='23514';end if;
  insert into public.ediel_answer_choices(company_id,message_id,line_no,choice,reason,switch_request_id,chosen_by)
   values(t.company_id,m.id,own.part,own.choice,case own.choice when 'refuse' then own.reason end,case own.choice when 'match' then own.switch_id end,auth.uid())
   on conflict(company_id,message_id,line_no) do update set choice=excluded.choice,reason=excluded.reason,switch_request_id=excluded.switch_request_id,chosen_by=excluded.chosen_by,chosen_at=now();
 end loop;
 perform gridex_ediel_answers.audit_v1(t,'ediel_answer_chosen',jsonb_build_object('choices',p_choices));
 return 'saved';
end $$;

-- Personen får svara: en ny prövning får köras. Ändrar inget.
create function public.gridex_check_ediel_answer_v1(p_task uuid) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare t public.customer_operation_tasks:=gridex_ediel_answers.own_task_v1(p_task);
begin
 if gridex_ediel_answers.elsewhere_v1(t.company_id,(t.metadata->>'edielMessageId')::uuid) then raise exception 'ediel_answer_elsewhere' using errcode='23514';end if;
 perform gridex_ediel_answers.audit_v1(t,'ediel_answer_checked_again','{}');
 return 'allowed';
end $$;

-- Nätägaren har fått svaret på annat sätt. Skälet är det enda som stänger en uppgift utan svar.
create function public.gridex_ediel_answered_elsewhere_v1(p_task uuid,p_note text) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare t public.customer_operation_tasks:=gridex_ediel_answers.own_task_v1(p_task);own_note text:=btrim(coalesce(p_note,''));
begin
 if length(own_note) not between 10 and 1000 then raise exception 'ediel_answer_note_required' using errcode='23514';end if;
 if t.status in ('done','cancelled','completed') then return 'closed';end if;
 insert into public.ediel_answer_choices(company_id,message_id,line_no,choice,note,chosen_by)
  values(t.company_id,(t.metadata->>'edielMessageId')::uuid,0,'elsewhere',own_note,auth.uid())
  on conflict(company_id,message_id,line_no) do update set note=excluded.note,chosen_by=excluded.chosen_by,chosen_at=now();
 update public.customer_operation_tasks x set status='done',resolved_at=now(),updated_at=now(),updated_by=auth.uid() where x.id=t.id;
 perform gridex_ediel_answers.audit_v1(t,'ediel_answered_elsewhere','{}');
 return 'saved';
end $$;

-- Ordinarie mottagning registrerar beviset i samma transaktion som leveransen.
-- En annan träff rullar tillbaka hela ändringen, även om underlaget ändrades efter personens val.
create function gridex_ediel_answers.check_effect_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if exists(select from public.ediel_answer_choices x where x.company_id=new.company_id and x.message_id=new.source_message_id and x.choice='match')
 and exists(select from public.ediel_answer_choices x
   join public.ediel_messages m on m.id=x.message_id and m.company_id=x.company_id
   join lateral gridex_received_sources.prodat_installations_v1(gridex_ediel_answers.tokens_v1(m.raw_payload)) i on i.part=x.line_no
   where x.company_id=new.company_id and x.message_id=new.source_message_id and x.choice='match' and i.id=new.object_scope->>'objectId'
    and (x.switch_request_id::text is distinct from new.effect_text::jsonb#>>'{plan,switchId}' or i.li is distinct from new.effect_text::jsonb#>>'{wire,li}'))
 then raise exception 'ediel_answer_switch_mismatch' using errcode='23514';end if;
 return new;
end $$;
create trigger ediel_answer_selected_switch before insert on gridex_received_sources.supply_object_effect_receipts
 for each row execute function gridex_ediel_answers.check_effect_v1();

-- Om ett svar på annat sätt sparades efter omprövningens läsning gäller det också här.
-- Lås samma källmeddelande som vid ett manuellt val, innan ett nytt svar börjar köas.
create function gridex_ediel_answers.check_queue_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare source_id uuid;
begin
 if tg_op='UPDATE' and old.status in ('prepared','queued','sending','sent','delivery_uncertain') then return new;end if;
 select m.id into source_id from public.ediel_messages a join public.ediel_messages m on m.id=a.related_message_id and m.company_id=a.company_id
 where a.id=new.ediel_message_id and a.company_id=new.company_id and a.direction='outbound' and a.message_family in ('APERAK','CONTRL')
   and m.direction='inbound' and m.message_family='PRODAT' for update of m;
 if found and gridex_ediel_answers.elsewhere_v1(new.company_id,source_id) then raise exception 'ediel_answer_elsewhere' using errcode='23514';end if;
 return new;
end $$;
create trigger ediel_answer_before_queue before insert or update of status on public.ediel_outbox
 for each row when (new.status in ('prepared','queued','sending','sent','delivery_uncertain')) execute function gridex_ediel_answers.check_queue_v1();

create function gridex_ediel_answers.keep_task_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare message uuid:=(old.metadata->>'edielMessageId')::uuid;
begin
 if gridex_ediel_answers.elsewhere_v1(old.company_id,message) then return new;end if;
 if new.metadata->'contrlMissing' is not distinct from 'true'::jsonb or gridex_received_sources.prodat_open_installations_v1(old.company_id,message)<>'[]'::jsonb
 then raise exception 'ediel_answer_missing: Nätägaren har inget svar. Svara, eller ange hur nätägaren fick svaret.' using errcode='23514';end if;
 return new;
end $$;
create trigger ediel_answer_task_stays_open before update of status on public.customer_operation_tasks for each row
 when (old.task_type='ediel_answer_review' and new.status in ('done','cancelled','completed') and old.status not in ('done','cancelled','completed'))
 execute function gridex_ediel_answers.keep_task_v1();

-- En stängd uppgift öppnas igen när svaret saknas, om ingen har angett att nätägaren fick svaret på annat sätt.
do $m$
declare own constant regprocedure:='gridex_received_sources.record_prodat_answer_review_v1(uuid,uuid,boolean)';
 body text:=pg_get_functiondef(own);grants aclitem[];settings text[];pair text[];
begin
 select proacl,proconfig into grants,settings from pg_proc where oid=own;
 foreach pair slice 1 in array array[
  [$o$and a closed task is not opened again.$o$,$n$and a closed task is opened again when the answer is missing, unless a person has written how it was given.$n$],
  [$o$UPDATE public.customer_operation_tasks t SET description=$o$,$n$UPDATE public.customer_operation_tasks t SET status=CASE WHEN t.status IN('open','in_progress','blocked') THEN t.status ELSE 'open' END,resolved_at=NULL,description=$n$],
  [$o$WHERE t.id=own.id AND t.status IN('open','in_progress','blocked') AND ($o$,$n$WHERE t.id=own.id AND (t.status IN('open','in_progress','blocked') OR NOT gridex_ediel_answers.elsewhere_v1(m.company_id,m.id)) AND (t.status NOT IN('open','in_progress','blocked') OR $n$]] loop
  if (length(body)-length(replace(body,pair[1],'')))/length(pair[1])<>1 then raise exception 'answer_grid_owner_anchor:%',pair[1];end if;
  body:=replace(body,pair[1],pair[2]);
 end loop;
 execute body;
 if not exists(select from pg_proc p where p.oid=own and p.proacl is not distinct from grants and p.proconfig is not distinct from settings and p.prosecdef) then raise exception 'answer_grid_owner_rights';end if;
end $m$;

revoke all on all functions in schema gridex_ediel_answers from public,anon,authenticated,service_role;
revoke all on function public.gridex_ediel_answer_view_v1(uuid),public.gridex_choose_ediel_answer_v1(uuid,jsonb),public.gridex_check_ediel_answer_v1(uuid),
 public.gridex_ediel_answered_elsewhere_v1(uuid,text) from public,anon,authenticated,service_role;
-- Bara den inloggades egen session.
grant execute on function public.gridex_ediel_answer_view_v1(uuid),public.gridex_choose_ediel_answer_v1(uuid,jsonb),public.gridex_check_ediel_answer_v1(uuid),
 public.gridex_ediel_answered_elsewhere_v1(uuid,text) to authenticated;
-- Filen skapar läsare av meddelandereferenser. Räkna om registret över äldre referenser sist, som provet kräver.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
commit;
