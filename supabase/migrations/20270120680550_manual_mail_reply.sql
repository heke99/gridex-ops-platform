-- Ägarbeslut 2026-12-31: ett mejl från nätägaren besvaras i samma tråd, direkt i ärendet.
-- Superadmin får svara i alla bolag och bolagets ägare i sitt eget. Svaret går genom den befintliga utkorgen
-- med alla dess spärrar. Ingen ny tabell: svaret är en rad i utkorgen med en egen markering.
begin;
set local lock_timeout='5s';
create schema gridex_mail_reply;
revoke all on schema gridex_mail_reply from public,anon,authenticated,service_role;

create function gridex_mail_reply.may_reply_v1(c uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(auth.uid() is not null and auth.role()='authenticated' and public.gridex_is_current_session_allowed(),false)
  and (gridex_ediel_readiness.actor_is_super_admin_v1(auth.uid())
   or exists(select from public.company_memberships m where m.company_id=c and m.user_id=auth.uid() and m.membership_role='owner'
     and m.status='active' and m.is_active and m.accepted_at is not null and m.disabled_at is null and m.removed_at is null
     and m.suspended_at is null))
$$;

-- Ett id för tråden kommer utifrån. Bara ett enda rent id släpps vidare till mejlets rubriker.
create function gridex_mail_reply.message_id_v1(v text) returns text
language sql immutable strict set search_path=pg_catalog as $$
 select case when length(v)<=400 and btrim(v) ~ '^<?[!-;=?-~]+@[!-;=?-~]+>?$' then '<'||btrim(btrim(v),'<>')||'>' end
$$;

-- Allt som skickas räknas fram här, både för förhandsvisningen och när svaret läggs i kön.
-- Mottagaren kommer från bolagets godkända nätägarkontakt, aldrig från mejlets text eller avsändarrad.
create function gridex_mail_reply.draft_v1(c uuid,mail uuid,body text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare m public.manual_inbound_messages%rowtype; r public.grid_owner_information_requests%rowtype; o public.companies%rowtype;
 b public.manual_communication_mailboxes%rowtype; k record; channel text; own_id text; refs jsonb; subj text; company_name text; txt text; out jsonb;
 stop text; text_length integer;
begin
 select x.* into m from public.manual_inbound_messages x join gridex_manual_mail_read.visible_v1 v on v.id=x.id
  where x.id=mail and x.company_id=c;
 if m.id is null then return null; end if;
 select * into o from public.companies where id=c;
 select * into r from public.grid_owner_information_requests where id=m.request_id and company_id=c;
 if r.id is null or r.channel<>'manual_email' or m.resolution_status<>'matched' then return jsonb_build_object('stop','reply_case_missing'); end if;
 if r.request_type='current_supplier_contract_information_request' or coalesce(r.metadata->>'target_party','grid_owner')<>'grid_owner'
 then return jsonb_build_object('stop','reply_not_grid_owner'); end if;
 if r.status in ('completed','cancelled') then return jsonb_build_object('stop','reply_case_closed'); end if;
 if o.operating_environment is distinct from 'production' then return jsonb_build_object('stop','reply_test_company'); end if;

 select q.recipient_resolution->>'contact_channel_type' into channel from public.manual_email_outbox q
  where q.company_id=c and q.request_id=r.id and q.recipient_resolution->>'contact_channel_type' is not null order by q.created_at desc,q.id limit 1;
 channel:=coalesce(channel,r.metadata->>'channel_type','facility_information_request');
 if channel not in ('facility_information_request','supplier_switch_manual','power_of_attorney','ai_list','escalation') then channel:='facility_information_request'; end if;
 -- Samma ordning som utkorgen: bolagets egen kontakt först, sedan den senast kontrollerade.
 select x.id,x.email,x.source,x.is_technical_address,count(*) over() as same into k from (
   select t.*,rank() over(order by (t.company_id is null),t.verified_at desc nulls last) as place
   from public.grid_owner_manual_contact_candidates_v1 t
   where t.grid_owner_id=r.grid_owner_id and t.channel_type=channel and (t.company_id is null or t.company_id=c)) x where x.place=1 limit 1;
 if k.id is null or k.same>1 or k.is_technical_address is distinct from false or coalesce(btrim(k.email),'')='' or k.email<>btrim(k.email)
 then return jsonb_build_object('stop','reply_contact_missing','gridOwnerId',r.grid_owner_id); end if;

 -- Samma brevlåda som mejlet kom till. Finns den inte längre: bolagets egen. Bytet syns i förhandsvisningen.
 select x.* into b from public.manual_communication_mailboxes x
  where x.environment='production' and x.is_active and x.is_verified and (x.company_id=c or x.company_id is null) and coalesce(btrim(x.from_email),'')<>''
   and lower(btrim(m.mailbox)) in (lower(btrim(x.from_email)),lower(btrim(x.reply_to_email)),lower(btrim(x.imap_username)))
   and not exists(select from public.ediel_mailboxes e where e.is_active and lower(btrim(e.email_address))=lower(btrim(x.from_email)))
  order by (lower(btrim(x.from_email))=lower(btrim(m.mailbox))) desc,(x.company_id is null),x.id limit 1;
 if b.id is null then
  select x.* into b from public.manual_communication_mailboxes x
   where x.environment='production' and x.is_active and x.is_verified and x.company_id=c and coalesce(btrim(x.from_email),'')<>''
    and not exists(select from public.ediel_mailboxes e where e.is_active and lower(btrim(e.email_address))=lower(btrim(x.from_email)))
   order by (x.mailbox_type='facility_information_request') desc,(x.mailbox_type='general_manual_operations') desc,x.id limit 1;
  if b.id is null then return jsonb_build_object('stop','reply_mailbox_missing'); end if;
  stop:='changed';
 end if;

 own_id:=gridex_mail_reply.message_id_v1(m.provider_message_id);
 if own_id is null then return jsonb_build_object('stop','reply_thread_missing'); end if;
 select coalesce(jsonb_agg(y.v order by y.n),'[]') into refs from (
   select z.v,max(z.n) as n from (
     select gridex_mail_reply.message_id_v1(a.v) as v,a.n from jsonb_array_elements_text(case when jsonb_typeof(m.reference_message_ids)='array' then m.reference_message_ids else '[]' end) with ordinality a(v,n)
     union all select gridex_mail_reply.message_id_v1(m.in_reply_to),1000000
     union all select own_id,1000001) z where z.v is not null group by z.v order by n desc limit 20) y;

 subj:=btrim(regexp_replace(regexp_replace(coalesce(m.subject,''),'[[:cntrl:]]+',' ','g'),'^\s*((re|sv|vs|fw|fwd)\s*:\s*)+','','i'));
 subj:='Re: '||left(coalesce(nullif(subj,''),coalesce(r.case_reference,'Ert mejl')),200);
 company_name:=btrim(regexp_replace(coalesce(nullif(btrim(o.legal_name),''),o.name),'[[:cntrl:]"<>\\]+',' ','g'));
 txt:=btrim(regexp_replace(replace(coalesce(body,''),chr(13),''),'[\x01-\x08\x0b-\x1f\x7f]','','g'),E' \n\t');
 text_length:=length(txt);
 out:=jsonb_build_object('messageId',m.id,'requestId',r.id,'to',k.email,'contactId',k.id,'contactSource',k.source,'channel',channel,
  'gridOwnerId',r.grid_owner_id,'otherSender',lower(btrim(coalesce(m.from_email,'')))<>lower(k.email),
  'from',btrim(b.from_email),'fromName',company_name,'replyTo',coalesce(nullif(btrim(b.reply_to_email),''),btrim(b.from_email)),
  'shared',b.company_id is null,'mailboxChanged',stop is not null,'subject',subj,'inReplyTo',own_id,'references',refs,
  'text',txt||E'\n\n'||company_name||case when r.case_reference is not null then E'\nÄrende: '||r.case_reference else '' end);
 if text_length=0 then return out||jsonb_build_object('stop','reply_text_missing'); end if;
 if text_length>5000 then return out||jsonb_build_object('stop','reply_text_too_long'); end if;
 -- Ändras ärendet, kontakten, brevlådan eller texten efter förhandsvisningen måste den visas igen.
 return out||jsonb_build_object('basis',encode(sha256(convert_to((out||jsonb_build_object('status',r.status,'at',r.updated_at))::text,'UTF8')),'hex'));
end $$;

create function public.gridex_preview_mail_reply_v1(p_company uuid,p_message uuid,p_text text) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare d jsonb; allowed boolean:=gridex_mail_reply.may_reply_v1(p_company);
begin
 d:=gridex_mail_reply.draft_v1(p_company,p_message,p_text);
 if d is null then raise exception 'reply_message_missing' using errcode='42501'; end if;
 -- Skyddad kund: läsningen prövas och loggas precis som när mejlet öppnas.
 if (public.gridex_protected_file_access_v1(p_company,auth.uid(),p_message,'document')->>'access' in ('none','allowed')) is not true
 then raise exception 'reply_message_missing' using errcode='42501'; end if;
 return case when allowed then d else jsonb_build_object('stop','reply_forbidden') end||jsonb_build_object('replies',coalesce((
   select jsonb_agg(jsonb_build_object('id',q.id,'at',q.created_at,'status',q.status,'sentAt',q.sent_at,'text',q.body_text,'to',q.to_email,
     'by',(select coalesce(nullif(btrim(p.full_name),''),p.email) from public.user_profiles p where p.id::text=q.recipient_resolution#>>'{mail_reply,author}')) order by q.created_at,q.id)
   from public.manual_email_outbox q where q.company_id=p_company and q.recipient_resolution#>>'{mail_reply,message_id}'=p_message::text),'[]'));
end $$;

create function public.gridex_queue_mail_reply_v1(p_company uuid,p_message uuid,p_text text,p_basis text) returns uuid
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare d jsonb; r public.grid_owner_information_requests%rowtype; existing_id uuid; mail_key text; new_id uuid:=gen_random_uuid(); actor uuid:=auth.uid();
begin
 if gridex_mail_reply.may_reply_v1(p_company) is not true then raise exception 'reply_forbidden' using errcode='42501'; end if;
 perform 1 from public.manual_inbound_messages where id=p_message and company_id=p_company for update;
 if not found then raise exception 'reply_message_missing' using errcode='42501'; end if;
 if (public.gridex_protected_file_access_v1(p_company,actor,p_message,'document')->>'access' in ('none','allowed')) is not true
 then raise exception 'reply_message_missing' using errcode='42501'; end if;
 select x.* into r from public.grid_owner_information_requests x join public.manual_inbound_messages m on m.request_id=x.id
  where m.id=p_message and x.company_id=p_company for update of x;
 d:=gridex_mail_reply.draft_v1(p_company,p_message,p_text);
 if d is null then raise exception 'reply_message_missing' using errcode='42501'; end if;
 -- Samma text på samma mejl är samma svar, också vid dubbelklick eller om sidan laddas om.
 select q.id into existing_id from public.manual_email_outbox q where q.company_id=p_company and q.request_id=r.id
  and q.recipient_resolution#>>'{mail_reply,message_id}'=p_message::text and q.body_text=d->>'text' and q.status<>'failed' limit 1;
 if existing_id is not null then return existing_id; end if;
 if d->>'stop' is not null then raise exception '%',d->>'stop'; end if;
 if d->>'basis' is distinct from p_basis or p_basis is null then raise exception 'reply_changed'; end if;

 -- Personen har läst nätägarens svar och besvarar det. Samma uppgift som när andra svar granskas.
 update public.grid_owner_information_requests set status='waiting_manual_response',dispatch_status='waiting_response',
   last_error_code=null,last_error_message=null,dispatch_error_code=null,dispatch_error_message=null,
   next_follow_up_at=clock_timestamp()+interval '7 days',updated_at=clock_timestamp(),
   metadata=case when metadata#>>'{counterparty_reply,requires_review}'='true' then jsonb_set(metadata,'{counterparty_reply}',
     (metadata->'counterparty_reply')||jsonb_build_object('requires_review',false,'reviewed_at',clock_timestamp(),'reviewed_by',actor,
       'resolution_note','Svaret är läst och besvarat.')) else metadata end
  where id=r.id;
 mail_key:='mail-reply:'||new_id;
 insert into public.manual_email_outbox(id,company_id,request_id,to_email,actual_recipient_email,from_email,reply_to,subject,body_text,body_html,attachments,
   status,provider,idempotency_key,provider_idempotency_key,external_delivery,next_attempt_at,queued_at,recipient_resolution)
 values(new_id,p_company,r.id,d->>'to',d->>'to',d->>'from',d->>'replyTo',d->>'subject',d->>'text',
   '<p>'||replace(replace(replace(replace(replace(d->>'text','&','&amp;'),'<','&lt;'),'>','&gt;'),'"','&quot;'),E'\n','<br>')||'</p>','[]',
   'queued','resend',mail_key,mail_key,true,clock_timestamp(),clock_timestamp(),
   jsonb_build_object('resolution_mode','real_grid_owner_contact','selected_to_email',d->>'to','actual_grid_owner_contact_email',d->>'to',
     'contact_source_id',d->>'contactId','contact_source',d->>'contactSource','recipient_contact_channel_id',d->>'contactId',
     'contact_channel_type',d->>'channel','follow_up_kind','reply',
     'mail_reply',jsonb_build_object('message_id',p_message,'author',actor,'from_name',d->>'fromName','in_reply_to',d->>'inReplyTo','references',d->'references')));
 insert into public.audit_logs(company_id,actor_user_id,actor_type,entity_type,entity_id,action,metadata)
  values(p_company,actor,'user','manual_inbound_message',p_message::text,'manual_mail_reply_queued',jsonb_build_object('outboxId',new_id,'requestId',r.id));
 return new_id;
end $$;

-- Kundkortets och ärendets rad: vilka mejl som kommit och om de är besvarade. Ingen text och inga adresser lämnas ut här.
create function public.gridex_customer_mail_thread_v1(p_company uuid,p_customer uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'subject',t.subject,'receivedAt',t.received_at,'canReply',t.may,
   'replies',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'at',q.created_at,'sentAt',q.sent_at,'status',q.status) order by q.created_at,q.id)
     from public.manual_email_outbox q where q.company_id=p_company and q.request_id=t.request_id
      and q.recipient_resolution#>>'{mail_reply,message_id}'=t.id::text),'[]')) order by t.received_at desc,t.id),'[]')
 from (select v.id,v.subject,v.received_at,v.request_id,gridex_mail_reply.may_reply_v1(p_company) as may
   from gridex_manual_mail_read.visible_v1 v join public.grid_owner_information_requests r on r.id=v.request_id and r.company_id=p_company
   where v.company_id=p_company and r.customer_id=p_customer and (v.customer_id is null or v.customer_id=p_customer) and v.resolution_status='matched'
   order by v.received_at desc,v.id limit 50) t
$$;

revoke all on all functions in schema gridex_mail_reply from public,anon,authenticated,service_role;
revoke all on function public.gridex_preview_mail_reply_v1(uuid,uuid,text),public.gridex_queue_mail_reply_v1(uuid,uuid,text,text),
 public.gridex_customer_mail_thread_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.gridex_preview_mail_reply_v1(uuid,uuid,text),public.gridex_queue_mail_reply_v1(uuid,uuid,text,text),
 public.gridex_customer_mail_thread_v1(uuid,uuid) to authenticated;
commit;
