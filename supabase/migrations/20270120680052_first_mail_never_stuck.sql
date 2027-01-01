-- Första mejlet får aldrig fastna. Fyra luckor i 20270120679294 stängs:
--  1. Ett stopp före leverantören släpper reservationen. Ett oklart utfall blir en leverans att granska, aldrig ett dött läge.
--  2. Mejl som stoppades innan det första av samma slag var skickat kan släppas, ett ja per mejl.
--  3. Den utsedda godkänner mejl även när bolaget inte är i drift på elmarknaden.
--  4. Ärendet är öppet tills mejlet är skickat.
-- Samma innehållskontroll, frysning, mottagarkontroll och bolagsgräns som förut. Inget godkänns eller skickas när filen körs.
begin;
set local lock_timeout='5s';
do $guard$
declare f record;
begin
 for f in select * from (values
  ('public.gridex_review_first_mail_v1(uuid,text,uuid)','a8df229dda8c93b0cf27e77351db9158b0f4f3b77781ce8b72a701f608afa0e3'),
  ('public.gridex_confirm_first_mail_v1(uuid,text,uuid,uuid,text,boolean)','5bde5fd5932f00e0c8e8a36bb3540b337020e0e96375a78de65d047be4f42ca2'),
  ('public.gridex_first_mail_transport_v1(uuid,text,uuid,text,text,text)','b53995295fbf130e32cdda18ef44271fc3131eadf3d4fa10002c5f6a3aff2093'),
  ('gridex_first_mail.follow_hold_v1()','027e8e7ebe7419903f8eef6c042ae3033b190e09d6539477404950044ed24659'),
  ('public.gridex_approve_first_mail_v1(uuid,text,uuid,uuid,text,boolean)','e952506e49ab3d12dcdbda44df5a6044a7de9a9a49e869de986ef1ea695ae76e'),
  ('public.gridex_first_mail_overview_v1(uuid)','e9839c7ff20f43bc1d0d69d694495260c34fa74e650c0d6740cd5fdf2365c67b')) x(name,hash)
 loop
  if not exists(select from pg_catalog.pg_proc p where p.oid=f.name::regprocedure and p.prosecdef
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=f.hash) then raise exception 'first_mail_source_changed: %',f.name; end if;
 end loop;
end $guard$;

-- Ingen ny rad kan komma till medan gränsen nedan sätts.
lock table public.tenant_email_outbox,public.manual_email_outbox in share row exclusive mode;

-- Ett anrop till leverantören som kan ha gått iväg. Raden tas bort när mejlet är skickat, när felet säkert kom
-- före anropet eller när någon har granskat leveransen och valt att skicka igen.
create table gridex_first_mail.open_calls(
 channel text not null, outbox_id uuid not null, company_id uuid not null, claim text not null,
 entered_at timestamptz not null default clock_timestamp(), primary key(channel,outbox_id));
-- Antalet försök säger inget om leverantören nåddes. För mejl skapade från och med nu vet databasen det i stället.
create table gridex_first_mail.tracking(only_row boolean primary key default true check(only_row), since timestamptz not null);
insert into gridex_first_mail.tracking(since) values(clock_timestamp());
-- Den utsedda släpper ett enskilt mejl efter att det första av samma slag är skickat.
create table gridex_first_mail.releases(
 channel text not null, outbox_id uuid not null, company_id uuid not null,
 decision_id uuid not null references gridex_first_mail.decisions(decision_id),
 actor_id uuid not null, binding_id uuid not null, basis bytea not null check(octet_length(basis)=32),
 approved_at timestamptz not null default clock_timestamp(), primary key(channel,outbox_id));
create index first_mail_release_company on gridex_first_mail.releases(company_id,approved_at desc);
create index first_mail_release_decision on gridex_first_mail.releases(decision_id);
alter table gridex_first_mail.open_calls enable row level security; alter table gridex_first_mail.open_calls force row level security;
alter table gridex_first_mail.tracking enable row level security; alter table gridex_first_mail.tracking force row level security;
alter table gridex_first_mail.releases enable row level security; alter table gridex_first_mail.releases force row level security;
revoke all on gridex_first_mail.open_calls,gridex_first_mail.tracking,gridex_first_mail.releases from public,anon,authenticated,service_role;

-- Sant bara när leverantören säkert inte har fått mejlet. Okänt räknas som nej.
create function gridex_first_mail.untried_v1(ch text,m jsonb) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select (m->>'delivery_review_id' is null and m->>'delivery_uncertain_at' is null and m->>'provider_message_id' is null
   and m->>'sent_at' is null and m->>'id' is not null
   and (m->>'attempts'='0' or (m->>'created_at')::timestamptz>=(select since from gridex_first_mail.tracking))
   and not exists(select from gridex_first_mail.open_calls o where o.channel=ch and o.outbox_id=(m->>'id')::uuid)) is true
$$;

create or replace function public.gridex_review_first_mail_v1(p_company uuid,p_channel text,p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); m jsonb; binding uuid; prior uuid;
begin
 if actor is null or auth.role() is distinct from 'authenticated' or public.gridex_is_current_session_allowed() is not true
 then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 select binding_id into binding from gridex_first_z03.assigned_owner_v1(p_company) where actor_id=actor;
 if binding is null then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 m:=gridex_first_mail.lock_mail_v1(p_company,p_channel,p_id);
 if (m->>'status' in ('queued','blocked_tenant_state')) is not true then raise exception 'first_mail_review_changed'; end if;
 if gridex_first_mail.untried_v1(p_channel,m) is not true then raise exception 'first_mail_delivery_unverified'; end if;
 if gridex_first_mail.eligible_v1(p_channel,m) is not true then raise exception 'first_mail_recipient_changed'; end if;
 select decision_id into prior from gridex_first_mail.decisions where company_id=p_company and channel=p_channel and superseded_at is null
     and purpose=gridex_first_mail.purpose_v1(p_channel,m);
 return jsonb_build_object('binding',binding,'basis',gridex_first_mail.review_hash_v1(gridex_first_mail.basis_v1(m),prior));
end $$;

create or replace function public.gridex_confirm_first_mail_v1(
 p_company uuid,p_channel text,p_id uuid,p_binding uuid,p_basis text,p_confirm boolean
) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); m jsonb; basis_hash bytea; d gridex_first_mail.decisions%rowtype;
begin
 if p_confirm is not true or actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true or not exists(
      select from gridex_first_z03.assigned_owner_v1(p_company)
       where binding_id=p_binding and actor_id=actor)
 then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 -- Medlemskap och bolag före uppdraget. Rätten prövas igen efter väntan på något av låsen.
 perform 1 from gridex_first_z03.owner_bindings b
   join public.company_memberships mbr on mbr.id=b.membership_id
      and mbr.company_id=b.company_id and mbr.user_id=b.owner_user_id
   join public.companies c on c.id=b.company_id
   where b.company_id=p_company and b.owner_user_id=actor and b.id=p_binding and b.revoked_at is null
   for share of mbr,c;
 if not found then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 perform 1 from gridex_first_z03.owner_bindings b
   where b.id=p_binding and b.company_id=p_company and b.owner_user_id=actor and b.revoked_at is null
   for share;
 if not found or public.gridex_is_current_session_allowed() is not true or not exists(
   select from gridex_first_z03.assigned_owner_v1(p_company)
    where binding_id=p_binding and actor_id=actor)
 then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 m:=gridex_first_mail.lock_mail_v1(p_company,p_channel,p_id);
 basis_hash:=gridex_first_mail.basis_v1(m);
 if (m->>'status' in ('queued','blocked_tenant_state')) is not true then raise exception 'first_mail_review_changed'; end if;
 if gridex_first_mail.untried_v1(p_channel,m) is not true then raise exception 'first_mail_delivery_unverified'; end if;
 if gridex_first_mail.eligible_v1(p_channel,m) is not true then raise exception 'first_mail_recipient_changed'; end if;
 select * into d from gridex_first_mail.decisions
   where company_id=p_company and channel=p_channel and superseded_at is null
     and purpose=gridex_first_mail.purpose_v1(p_channel,m) for update;
 if d.accepted_at is not null then
   -- Det första är skickat. Det här ja:et gäller bara den här raden med just det här innehållet.
   if p_basis is distinct from gridex_first_mail.review_hash_v1(basis_hash,d.decision_id) then raise exception 'first_mail_review_changed'; end if;
   insert into gridex_first_mail.releases(channel,outbox_id,company_id,decision_id,actor_id,binding_id,basis)
    values(p_channel,p_id,p_company,d.decision_id,actor,p_binding,basis_hash)
    on conflict(channel,outbox_id) do update set decision_id=excluded.decision_id,actor_id=excluded.actor_id,
      binding_id=excluded.binding_id,basis=excluded.basis,approved_at=excluded.approved_at
     where (releases.decision_id,releases.actor_id,releases.binding_id,releases.basis)
       is distinct from (excluded.decision_id,excluded.actor_id,excluded.binding_id,excluded.basis);
   return true;
 end if;
 if d.reserved_claim is not null then raise exception 'first_mail_already_reserved'; end if;
 if d.outbox_id=p_id and d.binding_id=p_binding and d.actor_id=actor and d.basis=basis_hash
    and p_basis=gridex_first_mail.review_hash_v1(basis_hash,d.prior_id) then return true; end if;
 if p_basis is distinct from gridex_first_mail.review_hash_v1(basis_hash,d.decision_id)
 then raise exception 'first_mail_review_changed'; end if;
 if d.decision_id is not null then
   if d.outbox_id=p_id and d.binding_id=p_binding and d.actor_id=actor and d.basis=basis_hash then return true; end if;
   -- Ersätt aldrig ett ja vars mejl är på väg eller kan ha gått iväg. Utan reservation och öppet anrop har
   -- leverantören inte fått det, även om raden har gett upp efter flera försök eller är gallrad.
   if exists(select from gridex_first_mail.open_calls o where o.channel=p_channel and o.outbox_id=d.outbox_id)
     or (p_channel='customer_email' and exists(select from public.tenant_email_outbox x where x.id=d.outbox_id
       and (x.status in ('processing','delivery_uncertain','sent') or x.sent_at is not null or x.provider_message_id is not null)))
     or (p_channel='manual_email' and exists(select from public.manual_email_outbox x where x.id=d.outbox_id
       and (x.status in ('sending','delivery_uncertain','sent') or x.sent_at is not null or x.provider_message_id is not null)))
   then raise exception 'first_mail_prior_delivery_unverified'; end if;
   update gridex_first_mail.decisions set superseded_at=clock_timestamp() where decision_id=d.decision_id;
 end if;
 insert into gridex_first_mail.decisions(company_id,channel,purpose,outbox_id,actor_id,binding_id,basis,prior_id)
 values(p_company,p_channel,gridex_first_mail.purpose_v1(p_channel,m),p_id,actor,p_binding,basis_hash,d.decision_id);
 return true;
end $$;

create or replace function public.gridex_first_mail_transport_v1(
 p_company uuid,p_channel text,p_id uuid,p_claim text,p_content text,p_scope text
) returns text language plpgsql security definer set search_path=pg_catalog as $$
declare m jsonb; d gridex_first_mail.decisions%rowtype; r gridex_first_mail.releases%rowtype; scope jsonb; untried boolean;
begin
 if (current_setting('role',true) is distinct from 'service_role' and session_user<>'service_role')
 then raise exception 'mail_service_required' using errcode='42501'; end if;
 m:=gridex_first_mail.lock_mail_v1(p_company,p_channel,p_id);
 if (nullif(p_claim,'') is not null and
     ((p_channel='customer_email' and m->>'status'='processing' and m->>'lock_token'=p_claim)
      or (p_channel='manual_email' and m->>'status'='sending' and m->>'locked_by'=p_claim))
     and gridex_first_mail.content_v1(m)=p_content) is not true
 then return 'mail_delivery_unverified'; end if;
 if not exists(select from public.companies c cross join public.platform_outbound_state s
   where c.id=p_company and c.is_active and not c.is_paused and c.status='active'
     and c.operating_environment='production' and coalesce(c.metadata->>'test_only','false')='false'
     and coalesce(c.metadata->>'e2e','false')='false'
     and not c.outbound_frozen and not (c.outbound_frozen_channels && array['*',p_channel])
     and s.id and not s.globally_frozen and not (s.frozen_channels && array['*',p_channel]))
 then return 'outbound_frozen'; end if;
 if p_channel='customer_email' and m->>'email_type'='contract.signature_requested'
    and gridex_first_mail.signature_contact_v1(p_company,(m->>'customer_id')::uuid,m->>'to_email') is not true
 then return 'mail_delivery_unverified'; end if;
 -- Customer consent does not authorize an invoice. A supplier is not the grid owner.
 if m->>'email_type' in ('invoice_settled_by_production','production_specification') then return 'invoice_mail_approval_required'; end if;
 if p_channel='manual_email' and m->'recipient_resolution'->>'resolution_mode' is distinct from 'real_grid_owner_contact'
 then return 'manual_mail_separate_approval_required'; end if;
 select * into d from gridex_first_mail.decisions
   where company_id=p_company and channel=p_channel and superseded_at is null
     and purpose=gridex_first_mail.purpose_v1(p_channel,m) for update;
 if p_channel='manual_email' then
   scope:=gridex_first_mail.scope_v1(m);
   if scope is null or p_scope is distinct from encode(sha256(convert_to(array_to_json(array[
     m->>'request_id',scope->>0,scope->>1,scope->>2,scope->>4,scope->>5
   ])::text,'UTF8')),'hex') then
     -- A detached or changed request can no longer resolve a purpose.
     return case when exists(select from gridex_first_mail.decisions
       where company_id=p_company and channel=p_channel and outbox_id=p_id
         and superseded_at is null and accepted_at is null)
       then 'first_mail_owner_consent_required' else 'mail_delivery_unverified' end;
   end if;
 end if;
 if d.decision_id is null then return 'first_mail_owner_consent_required'; end if;
 untried:=gridex_first_mail.untried_v1(p_channel,m);
 if d.accepted_at is not null then
   if d.outbox_id=p_id or gridex_first_mail.eligible_v1(p_channel,m) is not true then return 'mail_delivery_unverified'; end if;
   -- Skapat efter att det första var skickat: går direkt.
   if m->>'first_mail_receipt_stamp' is distinct from gridex_first_mail.stamp_v1(d.decision_id,p_id)
     or exists(select from gridex_first_mail.decisions prior
       where prior.company_id=p_company and prior.channel=p_channel and prior.outbox_id=p_id) then
     -- Skapat dessförinnan: kräver den utsedda personens ja till just det här mejlet.
     select * into r from gridex_first_mail.releases x where x.channel=p_channel and x.outbox_id=p_id
       and x.company_id=p_company and x.decision_id=d.decision_id and x.basis=gridex_first_mail.basis_v1(m);
     if r.outbox_id is null or (untried and not exists(select from gridex_first_z03.assigned_owner_v1(p_company) x
       where x.binding_id=r.binding_id and x.actor_id=r.actor_id))
     then return case when untried then 'first_mail_owner_consent_required' else 'mail_delivery_unverified' end; end if;
   end if;
 else
   if d.outbox_id<>p_id or gridex_first_mail.eligible_v1(p_channel,m) is not true or d.basis is distinct from gridex_first_mail.basis_v1(m)
     or not exists(select from gridex_first_z03.assigned_owner_v1(p_company) x
       where x.binding_id=d.binding_id and x.actor_id=d.actor_id)
   then return 'first_mail_owner_consent_required'; end if;
   if d.reserved_claim is not null or untried is not true then return 'mail_delivery_unverified'; end if;
   update gridex_first_mail.decisions set reserved_claim=p_claim where decision_id=d.decision_id;
 end if;
 -- Ett tidigare anrop med okänt utfall får inte släppas av ett senare fel som kom före leverantören.
 insert into gridex_first_mail.open_calls(channel,outbox_id,company_id,claim) values(p_channel,p_id,p_company,p_claim)
  on conflict(channel,outbox_id) do update set claim='flera' where open_calls.claim<>excluded.claim;
 return 'allowed';
end $$;

-- Köns arbetare stoppar en rad bara före leverantören. Då släpps reservationen, även om svaret från spärren försvann.
-- Mejlet är skickat, eller någon har granskat en oklar leverans och valt att skicka igen. Raden behåller samma
-- leveransnyckel hos leverantören, så ett mejl som redan kom fram skickas inte en gång till.
create function gridex_first_mail.settle_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare ch text:=tg_argv[0]; m jsonb:=to_jsonb(old); held text:=case ch when 'manual_email' then to_jsonb(old)->>'locked_by' else to_jsonb(old)->>'lock_token' end;
begin
 if new.status='sent' then
   delete from gridex_first_mail.open_calls where channel=ch and outbox_id=new.id;
   if old.status='delivery_uncertain' and nullif(btrim(new.provider_message_id),'') is not null and new.sent_at is not null
     and (current_setting('role',true)='service_role' or session_user='service_role') then
     update gridex_first_mail.decisions set accepted_at=clock_timestamp() where company_id=old.company_id and channel=ch and outbox_id=old.id
       and accepted_at is null and superseded_at is null and reserved_claim is not null and basis=gridex_first_mail.basis_v1(m);
   end if;
 elsif old.status in ('processing','sending') and new.status='blocked_tenant_state' then
   update gridex_first_mail.decisions set reserved_claim=null where company_id=new.company_id and channel=ch and outbox_id=new.id
     and accepted_at is null and superseded_at is null and reserved_claim=held;
   delete from gridex_first_mail.open_calls o where o.channel=ch and o.outbox_id=new.id and o.claim=held;
 elsif old.status='delivery_uncertain' and new.status='queued' then
   delete from gridex_first_mail.open_calls where channel=ch and outbox_id=new.id;
   update gridex_first_mail.decisions set reserved_claim=null where company_id=new.company_id and channel=ch and outbox_id=new.id
     and accepted_at is null and superseded_at is null;
 end if;
 return null;
end $$;
-- Namnet gör att reservationen är släppt innan ärendets text väljs (first_mail_..._hold).
create trigger first_mail_customer_cleared after update of status on public.tenant_email_outbox
 for each row when (old.status is distinct from new.status) execute function gridex_first_mail.settle_v1('customer_email');
create trigger first_mail_manual_cleared after update of status on public.manual_email_outbox
 for each row when (old.status is distinct from new.status) execute function gridex_first_mail.settle_v1('manual_email');

-- Bolagets första mejl har reserverat sitt anrop och arbetaren vill försöka igen. Då kan leverantören ha fått det.
-- Det skickas aldrig om på en gissning, utan blir en oklar leverans som en människa granskar.
create function gridex_first_mail.unclear_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if exists(select from gridex_first_mail.decisions d where d.company_id=new.company_id and d.channel=tg_argv[0] and d.outbox_id=new.id
   and d.accepted_at is null and d.superseded_at is null
   and d.reserved_claim=case tg_argv[0] when 'manual_email' then to_jsonb(old)->>'locked_by' else to_jsonb(old)->>'lock_token' end) then
   new.status:='delivery_uncertain'; new.delivery_uncertain_at:=clock_timestamp(); new.next_attempt_at:=null;
   if tg_argv[0]='manual_email' then
     new:=jsonb_populate_record(new,'{"delivery_status":"delivery_uncertain","last_error_code":"delivery_uncertain"}');
   else
     new:=jsonb_populate_record(new,'{"failure_reason":"delivery_uncertain_after_provider_send","failed_at":null,"dead_letter_at":null}');
   end if;
 end if;
 return new;
end $$;
-- Namnen gör att de här körs före den befintliga kontrollen som ger varje oklar leverans ett eget granskningsnummer.
create trigger first_mail_customer_unclear before update of status on public.tenant_email_outbox
 for each row when (old.status='processing' and new.status in ('queued','failed')) execute function gridex_first_mail.unclear_v1('customer_email');
create trigger first_mail_manual_unclear before update of status on public.manual_email_outbox
 for each row when (old.status='sending' and new.status in ('queued','failed')) execute function gridex_first_mail.unclear_v1('manual_email');

-- Ärendet följer mejlet hela vägen och stängs först när mejlet är skickat eller avbrutet.
create or replace function gridex_first_mail.follow_hold_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare ch text:=tg_argv[0]; customer uuid; whom text:=case tg_argv[0] when 'manual_email' then 'nätägaren' else 'kund' end; head text; body text; opens boolean:=true;
begin
 if new.status in ('sent','cancelled') then
   update public.customer_operation_tasks set status=case new.status when 'sent' then 'completed' else 'cancelled' end,
     resolved_at=clock_timestamp(),updated_at=clock_timestamp()
    where company_id=new.company_id and task_type='first_mail_approval' and metadata->>'outboxId'=new.id::text
      and status not in ('completed','done','cancelled');
   return null;
 end if;
 if new.status='blocked_tenant_state' and new.blocked_reason='first_mail_owner_consent_required' then
   head:='Första mejlet till '||whom||' väntar på godkännande';
   body:='Mejlet har inte skickats. Bolagets utsedda ägare behöver läsa och godkänna det. Därefter skickas det i den vanliga kön.';
 elsif new.status='blocked_tenant_state' and new.blocked_reason='mail_delivery_unverified' and gridex_first_mail.untried_v1(ch,to_jsonb(new)) then
   head:='Mejlet till '||whom||' har stannat';
   body:='Kontrollen före utskicket kunde inte slutföras, så mejlet har inte skickats. Bolagets utsedda ägare behöver läsa och godkänna det igen.';
 elsif (new.status='blocked_tenant_state' and new.blocked_reason='mail_delivery_unverified') or (new.status='delivery_uncertain'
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

-- Ärendet kan inte stängas medan mejlet väntar. Det öppnas igen i samma ändring.
create function gridex_first_mail.keep_task_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare k uuid; waits boolean;
begin
 if new.metadata->>'outboxId' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return new; end if;
 k:=(new.metadata->>'outboxId')::uuid;
 if new.metadata->>'channel'='manual_email' then
   select x.status not in ('sent','failed') into waits from public.manual_email_outbox x where x.company_id=new.company_id and x.id=k;
 else
   select x.status not in ('sent','failed','cancelled') into waits from public.tenant_email_outbox x where x.company_id=new.company_id and x.id=k;
 end if;
 if waits then new.status:=case when old.status in ('completed','done','cancelled') then 'open' else old.status end; new.resolved_at:=null; end if;
 return new;
end $$;
create trigger first_mail_task_stays_open before update of status on public.customer_operation_tasks
 for each row when (new.task_type='first_mail_approval' and new.status in ('completed','done','cancelled'))
 execute function gridex_first_mail.keep_task_v1();

create or replace function public.gridex_approve_first_mail_v1(
 p_company uuid,p_channel text,p_id uuid,p_binding uuid,p_basis text,p_confirm boolean
) returns text language plpgsql security definer set search_path=pg_catalog as $$
declare queued boolean; released constant text[]:=array['first_mail_owner_consent_required','mail_delivery_unverified'];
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

-- Vem som kan godkänna, besluten och hur det gick för varje mejl. Inga adresser, texter eller kunduppgifter.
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
  select a.*,coalesce(t.status,e.status) as status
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
       when f.status='queued' then 'queued' when f.status='blocked_tenant_state' then 'stopped' else 'failed' end) order by f.approved_at desc)
   from followed f),'[]'::jsonb))
$$;

revoke all on all functions in schema gridex_first_mail from public,anon,authenticated,service_role;
commit;
