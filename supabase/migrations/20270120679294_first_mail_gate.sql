-- No approvals, queue changes or deliveries at installation. The existing
-- owner assignment identifies the user only. A Z03 decision cannot open mail.
begin;
set local lock_timeout='5s';
create schema gridex_first_mail;
revoke all on schema gridex_first_mail from public,anon,authenticated,service_role;

create table gridex_first_mail.decisions (
 decision_id uuid primary key default gen_random_uuid(),
 company_id uuid not null,
 channel text not null check (channel in ('customer_email','manual_email')),
 purpose text not null check (btrim(purpose)<>''),
 outbox_id uuid not null,
 actor_id uuid not null,
 binding_id uuid not null,
 basis bytea not null check(octet_length(basis)=32),
 approved_at timestamptz not null default clock_timestamp(),
 reserved_claim text,
 accepted_at timestamptz,
 prior_id uuid references gridex_first_mail.decisions(decision_id),
 superseded_at timestamptz,
 check (superseded_at is null or (accepted_at is null and reserved_claim is null))
);
create unique index first_mail_current on gridex_first_mail.decisions(company_id,channel,purpose) where superseded_at is null;
create unique index first_mail_current_row on gridex_first_mail.decisions(channel,outbox_id) where superseded_at is null;
alter table gridex_first_mail.decisions enable row level security;
alter table gridex_first_mail.decisions force row level security;
revoke all on gridex_first_mail.decisions from public,anon,authenticated,service_role;

-- Fields that reach the provider, in the same order as mailTransportDigest.
-- Private forward model. No permission grants, contact edits or queue writes.
-- The gate must be installed inside the same transaction as the caller changes.
create function gridex_first_mail.signature_contact_v1(c uuid,u uuid,recipient text)
 returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if recipient is null or length(recipient)>254
   or recipient !~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+[.][^[:space:]@<>;,]+$'
 then return false; end if;
 perform 1 from public.customers x
  where x.company_id=c and x.id=u and x.merged_into_customer_id is null
    and x.archived_at is null and x.anonymized_at is null
    and x.normalized_email=recipient and public.gridex_normalize_email(x.email)=recipient
  for share nowait;
 return found;
exception when lock_not_available then return false;
end $$;

-- Existing command creates log, request and queue in one transaction. Reject
-- the insert if the customer changed even after a successful server preflight.
create function gridex_first_mail.check_signature_insert_v1()
 returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if gridex_first_mail.signature_contact_v1(new.company_id,new.customer_id,new.to_email) is not true then
   raise exception 'signature_contact_unavailable' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function gridex_first_mail.signature_contact_v1(uuid,uuid,text),
 gridex_first_mail.check_signature_insert_v1() from public,anon,authenticated,service_role;
create trigger first_mail_signature_contact before insert on public.tenant_email_outbox
 for each row when (new.email_type='contract.signature_requested')
 execute function gridex_first_mail.check_signature_insert_v1();

create function gridex_first_mail.content_v1(m jsonb) returns text
language sql immutable set search_path=pg_catalog as $$
 select encode(sha256(convert_to(array_to_json(array[
   m->>'to_email',m->>'from_email',coalesce(m->>'reply_to_email',m->>'reply_to'),m->>'subject',
   coalesce(m->>'html_body',m->>'body_html'),coalesce(m->>'text_body',m->>'body_text')
 ] || array(
   select value from jsonb_array_elements(m->'attachments') with ordinality as x(a,n)
   cross join lateral (values(1,a->>'filename'),(2,a->>'content'),(3,coalesce(a->>'contentType',a->>'content_type'))) as f(pos,value)
   order by n,pos
 ))::text,'UTF8')),'hex')
$$;

-- The recipient address alone cannot distinguish two owners, customers or
-- facilities. Retain the identity in the decision digest only.
create function gridex_first_mail.scope_v1(m jsonb) returns jsonb
language sql stable set search_path=pg_catalog as $$
 select jsonb_build_array(r.grid_owner_id,r.customer_id,r.customer_site_id,r.site_address_hash,
   r.request_type,r.metadata->>'target_party',r.poa_id,r.facility_id,r.metering_point_id,s.facility_id,s.grid_owner_ediel_id,
   s.grid_owner_id,s.selected_grid_owner_id)
 from public.grid_owner_information_requests r
 join public.customers c on c.id=r.customer_id and c.company_id=r.company_id
 join public.customer_sites s on s.id=r.customer_site_id and s.customer_id=c.id and s.company_id=c.company_id
 where r.company_id=(m->>'company_id')::uuid and r.id=(m->>'request_id')::uuid
   and r.channel='manual_email' and r.request_type in ('facility_lookup','metering_point_lookup','grid_area_confirmation',
     'metering_values_request','switch_prerequisite_check','facility_identifier_lookup','supplier_switch_manual',
     'grid_contract_information','ai_list_request')
   and jsonb_typeof(r.metadata)='object' and (not (r.metadata ? 'target_party') or r.metadata->>'target_party'='grid_owner')
   and r.grid_owner_id is not null and (s.grid_owner_id is null or s.grid_owner_id=r.grid_owner_id)
   and (s.selected_grid_owner_id is null or s.selected_grid_owner_id=r.grid_owner_id)
$$;

-- Only use the purpose on the row or its validated owner request, never
-- the caller's label. The same purpose is already part of the approval basis.
create function gridex_first_mail.purpose_v1(ch text,m jsonb) returns text
language sql stable set search_path=pg_catalog as $$
 select case ch
   when 'customer_email' then m->>'email_type'
   when 'manual_email' then gridex_first_mail.scope_v1(m)->>4
 end
$$;

-- Nullable, no default and no backfill. The stamp is not an approval or a
-- token. It only proves this exact row could already see the prior receipt.
alter table public.tenant_email_outbox add column first_mail_receipt_stamp text;
alter table public.manual_email_outbox add column first_mail_receipt_stamp text;

create function gridex_first_mail.stamp_v1(d uuid,k uuid) returns text
language sql immutable strict set search_path=pg_catalog as $$
 select encode(sha256(uuid_send(d)||uuid_send(k)),'hex')
$$;

-- STABLE reads the original INSERT statement snapshot even after a lock
-- wait. Change only NEW. Never fetch the decision from an AFTER trigger
-- with a newer snapshot. Ignore client stamps and conflict-update values.
create function gridex_first_mail.stamp_insert_v1() returns trigger
language plpgsql stable security definer set search_path=pg_catalog as $$
declare ch text:=tg_argv[0]; identity_fields jsonb;
begin
 new.first_mail_receipt_stamp:=null;
 if tg_op='UPDATE' then
   if new.id=old.id and new.company_id=old.company_id then
     new.first_mail_receipt_stamp:=old.first_mail_receipt_stamp;
   end if;
   return new;
 end if;
 if ch='manual_email' then
   identity_fields:=jsonb_build_object('company_id',new.company_id,'request_id',new.request_id);
 else
   identity_fields:=jsonb_build_object('email_type',new.email_type);
 end if;
 select gridex_first_mail.stamp_v1(d.decision_id,new.id) into new.first_mail_receipt_stamp
 from gridex_first_mail.decisions d
 where d.company_id=new.company_id and d.channel=ch and d.accepted_at is not null
   and d.superseded_at is null and d.purpose=gridex_first_mail.purpose_v1(ch,identity_fields);
 return new;
end $$;
create trigger first_mail_customer_insert before insert or update on public.tenant_email_outbox
 for each row execute function gridex_first_mail.stamp_insert_v1('customer_email');
create trigger first_mail_manual_insert before insert or update on public.manual_email_outbox
 for each row execute function gridex_first_mail.stamp_insert_v1('manual_email');

-- Bind the message and its business references without keeping a second copy.
create function gridex_first_mail.basis_v1(m jsonb) returns bytea
language sql stable set search_path=pg_catalog as $$
 select sha256(convert_to(jsonb_build_array(m->'company_id',m->'id',m->'customer_id',m->'request_id',
   m->'communication_log_id',m->'email_type',m->'provider_idempotency_key',m->'idempotency_key',
   m->'actual_recipient_email',m->'recipient_resolution'->'resolution_mode',
   case when m ? 'recipient_resolution' then gridex_first_mail.scope_v1(m) end,
   gridex_first_mail.content_v1(m))::text,'UTF8'))
$$;

create function gridex_first_mail.lock_mail_v1(c uuid,ch text,k uuid) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare m jsonb;
begin
 if ch='customer_email' then
  select to_jsonb(x) into m from public.tenant_email_outbox x
   where company_id=c and id=k and email_type not in ('ops.alarm','withdrawal_received','password_reset','company_invite')
     and sent_at is null and provider_message_id is null and delivery_uncertain_at is null for update nowait;
 elsif ch='manual_email' then
  select to_jsonb(x) into m from public.manual_email_outbox x
   where company_id=c and id=k and external_delivery and actual_recipient_email=to_email
     and sent_at is null and provider_message_id is null and delivery_uncertain_at is null for update nowait;
  if m is not null then
   perform 1 from public.grid_owner_information_requests r
     join public.customers u on u.company_id=c and u.id=r.customer_id
     join public.customer_sites s on s.company_id=c and s.customer_id=u.id and s.id=r.customer_site_id
     where r.company_id=c and r.id=(m->>'request_id')::uuid for share of r,u,s nowait;
  end if;
 end if;
 return m;
end $$;

-- An admin notice, supplier question or test recipient must never release the
-- first customer or grid-owner message. Check the recipient at review and send.
create function gridex_first_mail.eligible_v1(ch text,m jsonb) returns boolean
language sql stable set search_path=pg_catalog as $$
 select case ch
 when 'customer_email' then btrim(m->>'email_type')<>'' and m->>'email_type' not in ('test_email','invoice_settled_by_production','production_specification') and exists(
   select from public.customers c where c.company_id=(m->>'company_id')::uuid and c.id=(m->>'customer_id')::uuid
     and lower(btrim(c.email))=lower(btrim(m->>'to_email')))
   and (m->>'communication_log_id' is null or exists(
     select from public.communication_logs l where l.company_id=(m->>'company_id')::uuid
       and l.id=(m->>'communication_log_id')::uuid and l.customer_id=(m->>'customer_id')::uuid
       and coalesce(l.metadata->>'recipient_role','customer')='customer'
       and lower(btrim(l.recipient_email))=lower(btrim(m->>'to_email'))))
 when 'manual_email' then m->'recipient_resolution'->>'resolution_mode'='real_grid_owner_contact'
   and gridex_first_mail.scope_v1(m) is not null
 else false end
$$;

-- Every fresh review is bound to the exact predecessor. Never replace a
-- decision if a provider call is possible, including a lost or late receipt.
create function gridex_first_mail.unattempted_v1(m jsonb) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select (m->>'attempts'='0' and m->>'delivery_review_id' is null
     and m->>'delivery_uncertain_at' is null and m->>'provider_message_id' is null
     and m->>'sent_at' is null and m->>'status' in ('queued','blocked_tenant_state','cancelled')) is true
$$;

create function gridex_first_mail.review_hash_v1(basis bytea, prior uuid) returns text
language sql immutable set search_path=pg_catalog as $$
 select encode(sha256(basis||convert_to(coalesce(prior::text,'initial'),'UTF8')),'hex')
$$;

-- The current owner can preview the binding for a selected pending row.
-- No mailbox address, subject, body, attachment or personal id leaves this RPC.
create function public.gridex_review_first_mail_v1(p_company uuid,p_channel text,p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); m jsonb; binding uuid; prior uuid;
begin
 if actor is null or auth.role() is distinct from 'authenticated' or public.gridex_is_current_session_allowed() is not true
 then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 select binding_id into binding from gridex_first_z03.current_owner_v1(p_company) where actor_id=actor;
 if binding is null then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 m:=gridex_first_mail.lock_mail_v1(p_company,p_channel,p_id);
 if (m->>'status' in ('queued','blocked_tenant_state') and gridex_first_mail.unattempted_v1(m)
     and gridex_first_mail.eligible_v1(p_channel,m)) is not true
 then raise exception 'first_mail_review_changed'; end if;
 select decision_id into prior from gridex_first_mail.decisions where company_id=p_company and channel=p_channel and superseded_at is null
     and purpose=gridex_first_mail.purpose_v1(p_channel,m);
 return jsonb_build_object('binding',binding,'basis',gridex_first_mail.review_hash_v1(gridex_first_mail.basis_v1(m),prior));
end $$;

-- Only the current owner can sign the digest of the indicated unsent row.
-- Previously stopped messages stay stopped until explicitly retried.
create function public.gridex_confirm_first_mail_v1(
 p_company uuid,p_channel text,p_id uuid,p_binding uuid,p_basis text,p_confirm boolean
) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); m jsonb; basis_hash bytea; d gridex_first_mail.decisions%rowtype;
begin
 if p_confirm is not true or actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true or not exists(
      select from gridex_first_z03.current_owner_v1(p_company)
       where binding_id=p_binding and actor_id=actor)
 then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 -- Lock the membership and live cutover before the binding, as for first Z03.
 -- A shared binding lock prevents revocation but keeps independent mail
 -- confirmations concurrent. Recheck authority after waiting on either lock.
 perform 1 from gridex_first_z03.owner_bindings b
   join public.company_memberships mbr on mbr.id=b.membership_id
      and mbr.company_id=b.company_id and mbr.user_id=b.owner_user_id
   join public.ediel_production_state s on s.company_id=b.company_id
   join public.companies c on c.id=b.company_id
   where b.company_id=p_company and b.owner_user_id=actor and b.id=p_binding and b.revoked_at is null
   for share of mbr,s,c;
 if not found then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 perform 1 from gridex_first_z03.owner_bindings b
   where b.id=p_binding and b.company_id=p_company and b.owner_user_id=actor and b.revoked_at is null
   for share;
 if not found or public.gridex_is_current_session_allowed() is not true or not exists(
   select from gridex_first_z03.current_owner_v1(p_company)
    where binding_id=p_binding and actor_id=actor)
 then raise exception 'first_mail_owner_required' using errcode='42501'; end if;
 m:=gridex_first_mail.lock_mail_v1(p_company,p_channel,p_id);
 basis_hash:=gridex_first_mail.basis_v1(m);
 if (m->>'status' in ('queued','blocked_tenant_state') and gridex_first_mail.unattempted_v1(m)
     and gridex_first_mail.eligible_v1(p_channel,m)) is not true then raise exception 'first_mail_review_changed'; end if;
 select * into d from gridex_first_mail.decisions
   where company_id=p_company and channel=p_channel and superseded_at is null
     and purpose=gridex_first_mail.purpose_v1(p_channel,m) for update;
 if d.accepted_at is not null or d.reserved_claim is not null then raise exception 'first_mail_already_reserved'; end if;
 if d.outbox_id=p_id and d.binding_id=p_binding and d.actor_id=actor and d.basis=basis_hash
    and p_basis=gridex_first_mail.review_hash_v1(basis_hash,d.prior_id) then return true; end if;
 if p_basis is distinct from gridex_first_mail.review_hash_v1(basis_hash,d.decision_id)
 then raise exception 'first_mail_review_changed'; end if;
 if d.decision_id is not null then
   if d.outbox_id=p_id and d.binding_id=p_binding and d.actor_id=actor and d.basis=basis_hash then return true; end if;
   -- Never change the other row's status or transfer an old approval.
   if not gridex_first_mail.unattempted_v1(gridex_first_mail.lock_mail_v1(p_company,p_channel,d.outbox_id))
   then raise exception 'first_mail_prior_delivery_unverified'; end if;
   update gridex_first_mail.decisions set superseded_at=clock_timestamp() where decision_id=d.decision_id;
 end if;
 insert into gridex_first_mail.decisions(company_id,channel,purpose,outbox_id,actor_id,binding_id,basis,prior_id)
 values(p_company,p_channel,gridex_first_mail.purpose_v1(p_channel,m),p_id,actor,p_binding,basis_hash,d.decision_id);
 return true;
end $$;

-- Only an existing live claim may reach this gate. Both freezes always win,
-- including on a later retry after a confirmed first provider receipt.
create function public.gridex_first_mail_transport_v1(
 p_company uuid,p_channel text,p_id uuid,p_claim text,p_content text,p_scope text
) returns text language plpgsql security definer set search_path=pg_catalog as $$
declare m jsonb; d gridex_first_mail.decisions%rowtype; scope jsonb;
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
 if d.accepted_at is not null then
   -- A late receipt never releases the backlog or a superseded decision.
   return case when d.outbox_id=p_id or gridex_first_mail.eligible_v1(p_channel,m) is not true
     or m->>'first_mail_receipt_stamp' is distinct from gridex_first_mail.stamp_v1(d.decision_id,p_id)
     or exists(select from gridex_first_mail.decisions prior
     where prior.company_id=p_company and prior.channel=p_channel and prior.outbox_id=p_id)
     then 'mail_delivery_unverified' else 'allowed' end;
 end if;
 if d.outbox_id<>p_id or gridex_first_mail.eligible_v1(p_channel,m) is not true or d.basis is distinct from gridex_first_mail.basis_v1(m)
   or not exists(select from gridex_first_z03.current_owner_v1(p_company) x
     where x.binding_id=d.binding_id and x.actor_id=d.actor_id)
 then return 'first_mail_owner_consent_required'; end if;
 if d.reserved_claim is not null or (m->>'attempts'='0' and m->>'delivery_review_id' is null) is not true
 then return 'mail_delivery_unverified'; end if;
 update gridex_first_mail.decisions set reserved_claim=p_claim where decision_id=d.decision_id;
 return 'allowed';
end $$;

-- Accept only the transition by the matching worker. Inspect the pre-update
-- copy because normal receipt handling removes attachment content.
create function gridex_first_mail.accept_v1() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare ch text:=tg_argv[0]; m jsonb:=to_jsonb(old);
begin
 if new.id=old.id and new.company_id=old.company_id and old.sent_at is null and new.sent_at is not null
   and nullif(btrim(new.provider_message_id),'') is not null and old.provider_message_id is null
   and (current_setting('role',true)='service_role' or session_user='service_role')
 then
  update gridex_first_mail.decisions set accepted_at=clock_timestamp()
   where company_id=old.company_id and channel=ch and outbox_id=old.id and accepted_at is null and superseded_at is null
    and purpose=gridex_first_mail.purpose_v1(ch,m)
    and reserved_claim=case when ch='manual_email' then m->>'locked_by' else m->>'lock_token' end
    and basis=gridex_first_mail.basis_v1(m);
 end if;
 return new;
end $$;
create trigger first_mail_customer_receipt after update of status on public.tenant_email_outbox
 for each row when (old.status='processing' and new.status='sent')
 execute function gridex_first_mail.accept_v1('customer_email');
create trigger first_mail_manual_receipt after update of status on public.manual_email_outbox
 for each row when (old.status='sending' and new.status='sent')
 execute function gridex_first_mail.accept_v1('manual_email');

revoke all on all functions in schema gridex_first_mail from public,anon,authenticated,service_role;
revoke all on function public.gridex_review_first_mail_v1(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.gridex_review_first_mail_v1(uuid,text,uuid) to authenticated;
revoke all on function public.gridex_confirm_first_mail_v1(uuid,text,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.gridex_confirm_first_mail_v1(uuid,text,uuid,uuid,text,boolean) to authenticated;
revoke all on function public.gridex_first_mail_transport_v1(uuid,text,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.gridex_first_mail_transport_v1(uuid,text,uuid,text,text,text) to service_role;
commit;
