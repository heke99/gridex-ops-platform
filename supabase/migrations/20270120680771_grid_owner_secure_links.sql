-- Mejl till nätägare och till kundens nuvarande elhandlare utan personuppgifter. Kundens namn, nummer och fullmakt hämtas via en engångslänk.
-- Databasen sparar bara hashen av länkens hemliga id och av engångskoden. Loggen har inga personuppgifter.
-- Inget skickas och ingen länk skapas när filen körs.
begin;
set local lock_timeout='5s';
create schema gridex_grid_owner_links;
revoke all on schema gridex_grid_owner_links from public,anon,authenticated,service_role;

create table gridex_grid_owner_links.links(
 -- Samma id som mejlet i kön. Ett nytt försök med samma mejl ger samma länk.
 id uuid primary key,
 company_id uuid not null,
 request_id uuid not null,
 poa_id uuid not null,
 recipient_hash text not null check(recipient_hash~'^[0-9a-f]{64}$'),
 token_hash text not null unique check(token_hash~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 revoked_at timestamptz, revoked_reason text, revoked_by uuid,
 code_hash text check(code_hash~'^[0-9a-f]{64}$'), code_sent_at timestamptz, code_expires_at timestamptz,
 codes_sent integer not null default 0, wrong_codes integer not null default 0,
 used_at timestamptz, session_hash text unique check(session_hash~'^[0-9a-f]{64}$'), session_expires_at timestamptz,
 foreign key(company_id,request_id) references public.grid_owner_information_requests(company_id,id),
 check((revoked_at is null)=(revoked_reason is null)), check((used_at is null)=(session_hash is null)));
create index grid_owner_links_request on gridex_grid_owner_links.links(company_id,request_id,created_at desc);

create table gridex_grid_owner_links.events(
 id bigint generated always as identity primary key,
 link_id uuid not null references gridex_grid_owner_links.links(id), company_id uuid not null,
 event text not null check(event in('issued','code_sent','code_wrong','opened','document_opened','refused','revoked')),
 reason text, ip_hash text check(ip_hash~'^[0-9a-f]{64}$'), at timestamptz not null default clock_timestamp());
create index grid_owner_link_events_link on gridex_grid_owner_links.events(link_id,at);
-- Försök med ett id som inte finns. Bara en hash av avsändarens adress, och raderna gallras efter ett dygn.
create table gridex_grid_owner_links.guesses(id bigint generated always as identity primary key,
 ip_hash text not null, at timestamptz not null default clock_timestamp());
create index grid_owner_link_guesses_ip on gridex_grid_owner_links.guesses(ip_hash,at);
create index grid_owner_link_guesses_at on gridex_grid_owner_links.guesses(at);

do $rls$ declare t text; begin
 foreach t in array array['links','events','guesses'] loop
  execute format('alter table gridex_grid_owner_links.%I enable row level security',t);
  execute format('alter table gridex_grid_owner_links.%I force row level security',t);
  execute format('revoke all on gridex_grid_owner_links.%I from public,anon,authenticated,service_role',t);
 end loop;
end $rls$;

create function gridex_grid_owner_links.append_only_v1() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'grid_owner_link_log_immutable' using errcode='42501'; end $$;
create trigger append_only before update or delete on gridex_grid_owner_links.events
 for each row execute function gridex_grid_owner_links.append_only_v1();
create trigger append_only_truncate before truncate on gridex_grid_owner_links.events
 for each statement execute function gridex_grid_owner_links.append_only_v1();

create function gridex_grid_owner_links.mail_hash_v1(mail text) returns text language sql immutable strict set search_path=pg_catalog as $$
 select encode(sha256(convert_to(lower(btrim(mail)),'UTF8')),'hex')
$$;
-- Ärendet måste ha en känd mottagare: nätägaren eller kundens nuvarande elhandlare.
create function gridex_grid_owner_links.recipient_known_v1(r public.grid_owner_information_requests) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select case when r.request_type='current_supplier_contract_information_request' or r.metadata->>'target_party' is not distinct from 'current_supplier'
  then r.metadata->>'supplier_id' is not null else r.grid_owner_id is not null end
$$;

-- Varför länken inte får användas just nu. Tomt svar betyder att den gäller. Läget läses på nytt varje gång.
create function gridex_grid_owner_links.stop_v1(l gridex_grid_owner_links.links) returns text
language sql stable set search_path=pg_catalog as $$
 select case
  when l.revoked_at is not null then 'revoked'
  when l.expires_at<=clock_timestamp() then 'expired'
  when not exists(select from public.companies c where c.id=l.company_id and c.is_active and not c.is_paused) then 'closed'
  when not exists(select from public.grid_owner_information_requests r where r.company_id=l.company_id and r.id=l.request_id
    and r.channel='manual_email' and r.poa_id=l.poa_id and gridex_grid_owner_links.recipient_known_v1(r)
    and r.status in('manual_email_queued','manual_email_sent','waiting_manual_response','manual_response_received','needs_review')) then 'closed'
  when not exists(select from public.manual_email_outbox o where o.id=l.id and o.company_id=l.company_id and o.request_id=l.request_id
    and gridex_grid_owner_links.mail_hash_v1(o.to_email)=l.recipient_hash) then 'closed'
  when not exists(select from public.powers_of_attorney p where p.company_id=l.company_id and p.id=l.poa_id and p.revoked_at is null) then 'closed'
 end
$$;

-- Länken skapas först när mejlet skickas. Äldre länkar i samma ärende slutar gälla samtidigt.
create function public.gridex_issue_grid_owner_link_v1(p_company_id uuid,p_outbox_id uuid,p_worker text,p_token_hash text) returns timestamptz
language plpgsql security definer set search_path=pg_catalog as $$
declare o public.manual_email_outbox%rowtype; r public.grid_owner_information_requests%rowtype; l gridex_grid_owner_links.links%rowtype;
begin
 -- Ärendet låses först. En handläggare som återkallar samtidigt hinner då antingen före eller efter, aldrig mitt i.
 select * into r from public.grid_owner_information_requests where company_id=p_company_id
   and id=(select request_id from public.manual_email_outbox where id=p_outbox_id and company_id=p_company_id) for update;
 select * into o from public.manual_email_outbox where id=p_outbox_id and company_id=p_company_id
   and status='sending' and locked_by=p_worker and external_delivery;
 if not found then raise exception 'grid_owner_link_claim_missing' using errcode='23514'; end if;
 if r.id is null or r.poa_id is null or r.channel is distinct from 'manual_email'
   or not gridex_grid_owner_links.recipient_known_v1(r)
 then raise exception 'grid_owner_link_request_invalid' using errcode='23514'; end if;
 select * into l from gridex_grid_owner_links.links where id=p_outbox_id;
 if found then
  if l.token_hash is distinct from p_token_hash or l.company_id<>p_company_id or l.request_id<>r.id or l.poa_id<>r.poa_id
    or l.revoked_at is not null or l.used_at is not null or l.expires_at<=clock_timestamp()
    or l.recipient_hash<>gridex_grid_owner_links.mail_hash_v1(o.to_email)
  then raise exception 'grid_owner_link_changed' using errcode='23514'; end if;
  return l.expires_at;
 end if;
 with old as(update gridex_grid_owner_links.links set revoked_at=clock_timestamp(),revoked_reason='replaced'
   where company_id=p_company_id and request_id=r.id and revoked_at is null returning id)
 insert into gridex_grid_owner_links.events(link_id,company_id,event,reason) select id,p_company_id,'revoked','replaced' from old;
 insert into gridex_grid_owner_links.links(id,company_id,request_id,poa_id,recipient_hash,token_hash,expires_at)
  values(o.id,p_company_id,r.id,r.poa_id,gridex_grid_owner_links.mail_hash_v1(o.to_email),p_token_hash,clock_timestamp()+interval '14 days') returning * into l;
 insert into gridex_grid_owner_links.events(link_id,company_id,event) values(l.id,p_company_id,'issued');
 return l.expires_at;
end $$;

-- Vilket ärende länken gäller. Svaret har aldrig kunduppgifter. Ett okänt id räknas som ett gissningsförsök.
create function public.gridex_grid_owner_link_state_v1(p_token_hash text,p_ip_hash text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare l gridex_grid_owner_links.links%rowtype; stop text; visitor text:=coalesce(p_ip_hash,repeat('0',64));
begin
 delete from gridex_grid_owner_links.guesses where at<clock_timestamp()-interval '1 day';
 if (select count(*) from gridex_grid_owner_links.guesses where ip_hash=visitor and at>clock_timestamp()-interval '1 hour')>=10
 then return jsonb_build_object('stop','too_many_attempts'); end if;
 select * into l from gridex_grid_owner_links.links where token_hash=p_token_hash;
 if not found then
  insert into gridex_grid_owner_links.guesses(ip_hash) values(visitor);
  return jsonb_build_object('stop','unknown');
 end if;
 stop:=coalesce(gridex_grid_owner_links.stop_v1(l),case when l.used_at is not null then 'used' end);
 if stop is not null then
  insert into gridex_grid_owner_links.events(link_id,company_id,event,reason,ip_hash) values(l.id,l.company_id,'refused',stop,p_ip_hash);
  return jsonb_build_object('stop',stop);
 end if;
 return jsonb_build_object('link',l.id,'company',l.company_id,'request',l.request_id,'poa',l.poa_id);
end $$;

-- Högst tre koder per länk och en minut mellan dem.
create function public.gridex_grid_owner_link_code_v1(p_company_id uuid,p_link_id uuid,p_code_hash text,p_ip_hash text) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare l gridex_grid_owner_links.links%rowtype; stop text;
begin
 select * into l from gridex_grid_owner_links.links where id=p_link_id and company_id=p_company_id for update;
 if not found then return 'unknown'; end if;
 stop:=coalesce(gridex_grid_owner_links.stop_v1(l),case when l.used_at is not null then 'used'
   when l.code_sent_at>clock_timestamp()-interval '1 minute' then 'wait' when l.codes_sent>=3 then 'too_many_codes' end);
 if stop is not null then
  insert into gridex_grid_owner_links.events(link_id,company_id,event,reason,ip_hash) values(l.id,l.company_id,'refused',stop,p_ip_hash);
  return stop;
 end if;
 update gridex_grid_owner_links.links set code_hash=p_code_hash,code_sent_at=clock_timestamp(),
   code_expires_at=clock_timestamp()+interval '15 minutes',codes_sent=codes_sent+1 where id=l.id;
 insert into gridex_grid_owner_links.events(link_id,company_id,event,ip_hash) values(l.id,l.company_id,'code_sent',p_ip_hash);
 return 'sent';
end $$;

-- Rätt kod förbrukar länken och ger en session på 30 minuter. Fem fel drar tillbaka länken.
create function public.gridex_open_grid_owner_link_v1(p_company_id uuid,p_link_id uuid,p_code_hash text,p_session_hash text,p_ip_hash text) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare l gridex_grid_owner_links.links%rowtype; stop text; last boolean;
begin
 select * into l from gridex_grid_owner_links.links where id=p_link_id and company_id=p_company_id for update;
 if not found then return 'unknown'; end if;
 stop:=coalesce(gridex_grid_owner_links.stop_v1(l),case when l.used_at is not null then 'used' when l.code_hash is null then 'code_missing'
   when l.code_expires_at<=clock_timestamp() then 'code_expired' end);
 if stop is not null then
  insert into gridex_grid_owner_links.events(link_id,company_id,event,reason,ip_hash) values(l.id,l.company_id,'refused',stop,p_ip_hash);
  return stop;
 end if;
 if l.code_hash is distinct from p_code_hash then
  last:=l.wrong_codes>=4;
  update gridex_grid_owner_links.links set wrong_codes=wrong_codes+1,
    revoked_at=case when last then clock_timestamp() end,revoked_reason=case when last then 'too_many_attempts' end where id=l.id;
  insert into gridex_grid_owner_links.events(link_id,company_id,event,ip_hash) values(l.id,l.company_id,'code_wrong',p_ip_hash);
  if last then insert into gridex_grid_owner_links.events(link_id,company_id,event,reason) values(l.id,l.company_id,'revoked','too_many_attempts'); end if;
  return case when last then 'revoked' else 'code_wrong' end;
 end if;
 update gridex_grid_owner_links.links set used_at=clock_timestamp(),code_hash=null,session_hash=p_session_hash,
   session_expires_at=clock_timestamp()+interval '30 minutes' where id=l.id;
 return 'opened';
end $$;

-- Varje visning prövas och loggas innan uppgifterna läses.
create function public.gridex_read_grid_owner_link_session_v1(p_session_hash text,p_view text,p_ip_hash text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare l gridex_grid_owner_links.links%rowtype; stop text;
begin
 if (p_view in('opened','document_opened')) is not true then raise exception 'grid_owner_link_view_invalid' using errcode='22023'; end if;
 select * into l from gridex_grid_owner_links.links where session_hash=p_session_hash for share;
 if not found then return jsonb_build_object('stop','unknown'); end if;
 stop:=coalesce(gridex_grid_owner_links.stop_v1(l),case when l.session_expires_at<=clock_timestamp() then 'session_expired' end);
 insert into gridex_grid_owner_links.events(link_id,company_id,event,reason,ip_hash)
  values(l.id,l.company_id,case when stop is null then p_view else 'refused' end,stop,p_ip_hash);
 if stop is not null then return jsonb_build_object('stop',stop); end if;
 return jsonb_build_object('link',l.id,'company',l.company_id,'request',l.request_id,'poa',l.poa_id);
end $$;

-- Den som får skicka mejl för bolaget ser när länken öppnats och kan dra tillbaka den.
create function gridex_grid_owner_links.staff_v1(c uuid) returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select auth.uid() is not null and auth.role()='authenticated' and public.gridex_is_current_session_allowed() is true
  and public.gridex_actor_has_company_permission(auth.uid(),c,'communication.write') is true
$$;
-- Ärendets mejl med länk som inte har lämnats till e-posttjänsten. Koder och svar räknas inte.
create function gridex_grid_owner_links.waiting_mails_v1(c uuid,request uuid) returns setof uuid language sql stable security definer set search_path=pg_catalog as $$
 select o.id from public.manual_email_outbox o where o.company_id=c and o.request_id=request and position('[[personlig-lank]]' in o.body_html)>0
  and (o.status in('queued','blocked_tenant_state') or o.status='sending' and not exists(select from gridex_grid_owner_links.links l where l.id=o.id))
$$;
create function public.gridex_grid_owner_link_status_v1(p_company_id uuid,p_request_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if gridex_grid_owner_links.staff_v1(p_company_id) is not true then raise exception 'grid_owner_link_forbidden' using errcode='42501'; end if;
 return (select jsonb_build_object('sentAt',l.created_at,'expiresAt',l.expires_at,'usedAt',l.used_at,
   'stop',coalesce(gridex_grid_owner_links.stop_v1(l),case when l.used_at is not null then 'used' end),
   'waiting',w.waiting,
   'revocable',w.waiting or l.revoked_at is null and (case when l.used_at is null then l.expires_at else l.session_expires_at end)>clock_timestamp(),
   'events',(select coalesce(jsonb_agg(jsonb_build_object('event',e.event,'reason',e.reason,'at',e.at) order by e.id desc),'[]')
     from (select * from gridex_grid_owner_links.events where link_id=l.id order by id desc limit 20) e))
  from gridex_grid_owner_links.links l cross join (select exists(select from gridex_grid_owner_links.waiting_mails_v1(p_company_id,p_request_id)) waiting) w
  where l.company_id=p_company_id and l.request_id=p_request_id order by l.created_at desc limit 1);
end $$;
create function public.gridex_revoke_grid_owner_link_v1(p_company_id uuid,p_request_id uuid) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare changed integer; stopped integer;
begin
 if gridex_grid_owner_links.staff_v1(p_company_id) is not true then raise exception 'grid_owner_link_forbidden' using errcode='42501'; end if;
 perform 1 from public.grid_owner_information_requests where id=p_request_id and company_id=p_company_id for update;
 if not found then return false; end if;
 -- Ett mejl som väntar skulle annars ge en ny länk efter återkallelsen.
 update public.manual_email_outbox set status='failed',delivery_status='failed',last_error_code='grid_owner_link_revoked',
   last_error='Länken återkallades innan mejlet skickades. Skicka en ny länk om uppgifterna fortfarande behövs.',
   next_attempt_at=null,locked_at=null,locked_by=null,failed_at=now(),updated_at=now()
  where company_id=p_company_id and id in(select gridex_grid_owner_links.waiting_mails_v1(p_company_id,p_request_id));
 get diagnostics stopped=row_count;
 -- Om det var det första mejlet väntar ärendet inte längre på svar.
 if stopped>0 then update public.grid_owner_information_requests set status='needs_review',dispatch_status='failed',last_error_code='grid_owner_link_revoked',
   last_error_message='Länken återkallades innan mejlet skickades.',updated_at=now()
  where id=p_request_id and company_id=p_company_id and status in('ready_to_send_manual_email','manual_email_queued'); end if;
 with old as(update gridex_grid_owner_links.links set revoked_at=clock_timestamp(),revoked_reason='staff',revoked_by=auth.uid()
   where company_id=p_company_id and request_id=p_request_id and revoked_at is null returning id)
 insert into gridex_grid_owner_links.events(link_id,company_id,event,reason) select id,p_company_id,'revoked','staff' from old;
 get diagnostics changed=row_count;
 return changed+stopped>0;
end $$;

-- Sista spärren för alla mejl till nätägare och nuvarande elhandlare: ingen bilaga, inget person- eller organisationsnummer för kunden,
-- och begäran måste vara skriven i den nya formen. Ett äldre köat mejl kan därför inte skickas.
-- EIFS 2025:1 1 kap. 4 §: en anmälan till nätföretag ska ske elektroniskt i Ediel. Den får därför inte gå som mejl.
create function gridex_grid_owner_links.guard_mail_v1() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare r public.grid_owner_information_requests%rowtype; u public.customers%rowtype; own text; content text; n text;
 reply boolean:=new.recipient_resolution->>'follow_up_kind' is not distinct from 'reply';
begin
 if new.external_delivery is not true or new.status not in('queued','sending') or new.request_id is null then return new; end if;
 select * into r from public.grid_owner_information_requests where id=new.request_id and company_id=new.company_id;
 if not found then return new; end if;
 if r.request_type='supplier_switch_manual' and not reply then raise exception 'grid_owner_switch_mail_forbidden' using errcode='23514'; end if;
 if new.attachments is not null and new.attachments<>'[]'::jsonb then raise exception 'grid_owner_mail_attachment_forbidden' using errcode='23514'; end if;
 if r.request_type<>'metering_values_request' and not reply and new.recipient_resolution->>'content_version' is distinct from 'secure-link/1'
 then raise exception 'grid_owner_mail_old_content' using errcode='23514'; end if;
 select * into u from public.customers where id=r.customer_id and company_id=r.company_id;
 if not found then return new; end if;
 select regexp_replace(coalesce(c.org_number,''),'\D','','g') into own from public.companies c where c.id=r.company_id;
 content:=regexp_replace(concat_ws(' | ',new.subject,new.body_text,new.body_html),'(\d)[ -]+(?=\d)','\1','g');
 foreach n in array array[u.personal_number,u.identity_number,u.org_number,u.organization_number] loop
  n:=regexp_replace(coalesce(n,''),'\D','','g');
  -- De tio sista siffrorna är desamma med och utan sekel.
  if length(n)>=10 and right(n,10)<>right(own,10) and position(right(n,10) in content)>0
  then raise exception 'grid_owner_mail_identity_forbidden' using errcode='23514'; end if;
 end loop;
 return new;
end $$;
create trigger zzy_grid_owner_mail_content before insert or update of status,external_delivery,request_id,company_id,subject,body_text,body_html,attachments,recipient_resolution
 on public.manual_email_outbox for each row execute function gridex_grid_owner_links.guard_mail_v1();

-- Köade mejl i den gamla formen avslutas och ärendet visas för handläggaren. Inget raderas.
with old as(
 update public.manual_email_outbox o set status='failed',delivery_status='failed',last_error_code='grid_owner_mail_old_content',
   last_error='Mejlet var skrivet i den äldre formen och skickades inte. Skapa om utskicket.',next_attempt_at=null,failed_at=now(),updated_at=now()
 from public.grid_owner_information_requests r
 where r.id=o.request_id and r.company_id=o.company_id and o.external_delivery and o.status in('queued','blocked_tenant_state')
  and r.request_type<>'metering_values_request'
  and o.recipient_resolution->>'follow_up_kind' is distinct from 'reply'
 returning o.company_id,o.request_id)
update public.grid_owner_information_requests r set status='needs_review',dispatch_status='failed',last_error_code='grid_owner_mail_old_content',
  last_error_message='Mejlet var skrivet i den äldre formen och skickades inte. Skapa om utskicket.',updated_at=now()
 from old where r.id=old.request_id and r.company_id=old.company_id
  and r.status in('ready_to_send_manual_email','manual_email_queued','manual_email_sent','waiting_manual_response');

revoke all on all functions in schema gridex_grid_owner_links from public,anon,authenticated,service_role;
revoke all on function public.gridex_issue_grid_owner_link_v1(uuid,uuid,text,text),public.gridex_grid_owner_link_state_v1(text,text),
 public.gridex_grid_owner_link_code_v1(uuid,uuid,text,text),public.gridex_open_grid_owner_link_v1(uuid,uuid,text,text,text),
 public.gridex_read_grid_owner_link_session_v1(text,text,text),public.gridex_grid_owner_link_status_v1(uuid,uuid),
 public.gridex_revoke_grid_owner_link_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.gridex_issue_grid_owner_link_v1(uuid,uuid,text,text),public.gridex_grid_owner_link_state_v1(text,text),
 public.gridex_grid_owner_link_code_v1(uuid,uuid,text,text),public.gridex_open_grid_owner_link_v1(uuid,uuid,text,text,text),
 public.gridex_read_grid_owner_link_session_v1(text,text,text) to service_role;
grant execute on function public.gridex_grid_owner_link_status_v1(uuid,uuid),public.gridex_revoke_grid_owner_link_v1(uuid,uuid) to authenticated;
commit;
