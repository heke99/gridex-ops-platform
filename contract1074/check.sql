begin;
set local statement_timeout='5s';
do $$begin if current_database()<>'snapshot1062' or current_setting('listen_addresses')<>'' or inet_client_addr() is not null or exists(select from public.companies where operating_environment='production' or not outbound_frozen) or exists(select from public.tenant_email_outbox) then raise exception 'test_only';end if;end $$;

create schema proof912;
revoke all on schema proof912 from public,anon,authenticated,service_role;
create table proof912.chosen (
 binding uuid primary key references gridex_first_z03.decisions(binding_id),
 digest bytea not null check(octet_length(digest)=32));
create table proof912.signed (
 binding uuid primary key references proof912.chosen(binding),
 digest bytea not null check(octet_length(digest)=32));
create table proof912.rendered (
 binding uuid primary key references proof912.signed(binding),
 mid uuid unique not null,digest bytea not null check(octet_length(digest)=32));

-- Approval, signature and release use the same domain-separated digest.
-- Only fields stable across signature go in the first digest.
create function proof912.basis(r public.customer_contracts,b uuid) returns bytea
 language plpgsql set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare fingerprint bytea; intake jsonb; h bytea;
begin
 perform 1 from gridex_first_z03.owner_bindings o
 join public.company_memberships m on m.id=o.membership_id and m.company_id=o.company_id and m.user_id=o.owner_user_id
 join public.ediel_production_state t on t.company_id=o.company_id
 join public.companies c on c.id=t.company_id
 where o.company_id=r.company_id and o.id=b and o.revoked_at is null and o.require_platform_owner
 for share of m,t,c nowait;
 if not found then return null;end if;
 perform 1 from gridex_first_z03.owner_bindings o where o.id=b and o.company_id=r.company_id and o.require_platform_owner
  and o.revoked_at is null for share nowait;
 if not found or not exists(select from gridex_first_z03.current_owner_v1(r.company_id) where binding_id=b)
    or r.withdrawal_requested_at is not null or r.ended_at is not null
    or (r.contract_version is null or btrim(r.contract_version)='')
    or r.contract_publication_version_id is null or r.contract_product_version_id is null or r.price_plan_version_id is null or r.legal_bundle_version_id is null or r.contract_price_snapshot_id is null or r.starts_at is null or (r.requested_start_mode='specific_date' and r.requested_start_date=r.starts_at
       or r.requested_start_mode='earliest_possible' and r.requested_start_date is null) is not true then return null;end if;
 intake:=gridex_contract_source_intake.bound_v1(r,'Z03');
 fingerprint:=gridex_first_z03.source_v1(r,b);
 if fingerprint is null or intake is null or intake ? 'gap'
   or not (intake ?& array['point','network','name','identity','address','date']) then return null;end if;
 select sha256(convert_to(jsonb_build_array('gridex/first-z03/owner/2',b,r.company_id,r.customer_id,r.id,r.contract_version,r.terms_version,r.contract_publication_version_id,r.contract_product_version_id,r.price_plan_version_id,r.legal_bundle_version_id,r.contract_price_snapshot_id,
   encode(fingerprint,'hex'),intake,s.id,s.normalized_facility_id,p.id,p.normalized_metering_point_id,p.product_direction,
   g.id,g.ediel_id,g.company_id,p.grid_area_code,r.requested_start_mode,r.requested_start_date,r.starts_at,r.ends_at)::text,'UTF8'))
 into strict h from public.customer_sites s
 join public.metering_points p on p.company_id=s.company_id and p.customer_id=s.customer_id and p.site_id=s.id
 join public.grid_owners g on g.id=p.grid_owner_id and (g.company_id is null or g.company_id=r.company_id)
 where s.company_id=r.company_id and s.customer_id=r.customer_id and s.id=coalesce(r.customer_site_id,r.site_id)
  and p.id=r.metering_point_id and not p.is_test_data and p.product_direction='consumption'
  and s.protected_identity is false and s.normalized_facility_id=p.normalized_metering_point_id
  and p.normalized_metering_point_id=coalesce(nullif(p.ediel_metering_point_id,''),nullif(p.meter_point_id,''))
  and g.is_active and g.ediel_id=p.grid_owner_ediel_id and g.ediel_id ~ '^[0-9]{5}$'
  and (s.grid_owner_id is null or s.grid_owner_id=g.id)
  and (s.selected_grid_owner_id is null or s.selected_grid_owner_id=g.id)
  and (s.grid_owner_ediel_id is null or s.grid_owner_ediel_id=g.ediel_id)
  and (s.grid_area_code is null or s.grid_area_code=p.grid_area_code)
 for share of s,p,g nowait;
 return h;
exception when no_data_found or too_many_rows then return null;
end $$;

create function proof912.review(c uuid,b uuid,u uuid,k uuid) returns text
 language plpgsql set search_path=pg_catalog as $$
declare h bytea; previous text;
begin
 previous:=gridex_first_z03.review_subject_v1(c,b,u,k);
 select proof912.basis(r,b) into strict h from public.customer_contracts r where
   r.company_id=c and r.customer_id=u and r.id=k for share nowait;
 if h is null or previous is null then raise exception 'proof_basis_missing';end if;
 return encode(sha256(convert_to(jsonb_build_array('gridex/first-z03/review/1',previous,encode(h,'hex'))::text,'UTF8')),'hex');
end $$;
create function proof912.choose(c uuid,b uuid,u uuid,k uuid,seen text,yes boolean) returns boolean
 language plpgsql set search_path=pg_catalog as $$
declare h bytea; previous text;
begin
 if yes is not true or seen is null or proof912.review(c,b,u,k) is distinct from seen then
    raise exception 'proof_changed';end if;
 previous:=gridex_first_z03.review_subject_v1(c,b,u,k);
 if gridex_first_z03.confirm_reviewed_v1(c,b,u,k,previous,yes) is not true then
    raise exception 'proof_not_confirmed';end if;
 select proof912.basis(r,b) into strict h from public.customer_contracts r where
  r.id=k and r.company_id=c and r.customer_id=u for share nowait;
 if h is null or seen is distinct from encode(sha256(convert_to(jsonb_build_array('gridex/first-z03/review/1',previous,encode(h,'hex'))::text,'UTF8')),'hex') then raise exception 'proof_changed';end if;
 insert into proof912.chosen values(b,h);
 return true;
end $$;

create function proof912.signature(r public.customer_contracts,b uuid) returns bytea
 language plpgsql set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare h bytea:=proof912.basis(r,b);sig jsonb:=r.signature_snapshot;
begin
 if h is null or not exists(select from proof912.chosen x join gridex_first_z03.decisions d on d.binding_id=x.binding
  where x.binding=b and x.digest=h and d.contract_id=r.id and d.company_id=r.company_id and d.customer_id=r.customer_id
    and d.decided_at<=r.signed_at) then return null;end if;
 if (r.status in ('signed','active') and r.signed_at<=clock_timestamp() and r.signed_version=r.contract_version
   and sig->>'company_id'=r.company_id::text and sig->>'customer_id'=r.customer_id::text and sig->>'contract_id'=r.id::text
   and sig->'switch_basis'=gridex_contract_source_intake.bound_v1(r,'Z03')
   and r.signature_snapshot_sha256=encode(sha256(convert_to(sig::text,'UTF8')),'hex')) is not true then return null;end if;
 return sha256(convert_to(jsonb_build_array('gridex/first-z03/signature/1',encode(h,'hex'),r.signed_at,
      r.signed_version,r.signature_snapshot_sha256)::text,'UTF8'));
end $$;


create function gridex_first_mail.owner_mail_preview_v1(
 p_company uuid, p_actor uuid, p_binding uuid, p_snapshot uuid, p_customer uuid,
 p_channel text, p_id uuid, p_site uuid, p_grid_owner uuid
) returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare m jsonb; proof jsonb; basis text; v_purpose text; v_address text; contact_id uuid;
begin
 if p_actor is null or auth.uid() is distinct from p_actor
    or auth.role() is distinct from 'authenticated' or public.gridex_is_current_session_allowed() is not true
    or p_customer is null or p_id is null or p_channel is null or p_channel not in ('customer_email','manual_email')
    or not exists(select from gridex_first_z03.current_owner_v1(p_company)
       where binding_id=p_binding and actor_id=p_actor) then return null; end if;
 -- Same lock order as 79255. Require the current strict owner and a live,
 -- unfrozen cutover. A delegated assignment cannot disclose the recipient here.
 perform 1 from gridex_first_z03.owner_bindings b
   join public.company_memberships mb on mb.id=b.membership_id and mb.company_id=b.company_id and mb.user_id=b.owner_user_id
   join public.ediel_production_state s on s.company_id=b.company_id
   join public.companies c on c.id=b.company_id
   where b.id=p_binding and b.owner_user_id=p_actor and b.company_id=p_company and b.revoked_at is null
     and s.configuration_snapshot_id=p_snapshot and not c.outbound_frozen
     and not (c.outbound_frozen_channels && array['*',p_channel])
   for share of mb,s,c nowait;
 if not found then return null; end if;
 perform 1 from gridex_first_z03.owner_bindings b where b.id=p_binding and b.company_id=p_company
   and b.owner_user_id=p_actor and b.require_platform_owner and b.revoked_at is null and b.snapshot_id=p_snapshot
   for share nowait;
 if not found or not exists(select from gridex_first_z03.current_owner_v1(p_company)
     where binding_id=p_binding and actor_id=p_actor) then return null; end if;
 perform 1 from public.platform_outbound_state where id and not globally_frozen
   and not (frozen_channels && array['*',p_channel]) for share nowait;
 if not found then return null; end if;
 m:=gridex_first_mail.lock_mail_v1(p_company,p_channel,p_id);
 if gridex_first_mail.unattempted_v1(m) is not true or m->>'status' not in ('queued','blocked_tenant_state')
   or m->>'locked_at' is not null or m->>'locked_by' is not null or m->>'lock_token' is not null
   or m->>'dead_letter_at' is not null or m->>'failed_at' is not null
   or m->>'first_mail_receipt_stamp' is not null then return null; end if;
 v_purpose:=gridex_first_mail.purpose_v1(p_channel,m);
 if v_purpose is null then return null; end if;
 if p_channel='customer_email' then
   if v_purpose not in ('contract.signature_requested','contract.confirmation_sent')
      or m->>'customer_id' is distinct from p_customer::text or p_site is not null or p_grid_owner is not null
     then return null; end if;
   if v_purpose='contract.signature_requested' then
     if gridex_first_mail.signature_contact_v1(p_company,p_customer,m->>'to_email') is not true then return null; end if;
     select c.normalized_email into v_address from public.customers c where c.id=p_customer and c.company_id=p_company for share nowait;
   else
   select c.email into v_address from public.customers c where c.id=p_customer and c.company_id=p_company for share nowait;
   end if;
   if m->>'communication_log_id' is not null then
     perform 1 from public.communication_logs l where l.id::text=m->>'communication_log_id'
       and l.company_id=p_company and l.customer_id=p_customer and l.recipient_email=v_address
       and coalesce(l.metadata->>'recipient_role','customer')='customer' for share nowait;
     if not found then return null; end if;
   end if;
 else
   -- Metering requests need their own verified channel. No default, fallback
   -- or use of a power-of-attorney address when that channel is unavailable.
   if v_purpose<>'facility_identifier_lookup' or p_site is null or p_grid_owner is null then return null; end if;
   select r.recipient_email,r.recipient_contact_channel_id into v_address,contact_id
   from public.grid_owner_information_requests r
   where r.company_id=p_company and r.id::text=m->>'request_id' and r.customer_id=p_customer
     and r.grid_owner_id=p_grid_owner and r.customer_site_id=p_site and r.request_type=v_purpose
     and r.recipient_verified_at is not null and r.recipient_verified_at<=clock_timestamp()
     and coalesce(r.metadata->>'channel_type','facility_information_request')='facility_information_request'
   for share of r nowait;
   if contact_id is null or v_address is null or v_address is distinct from m->>'actual_recipient_email'
      or v_address is distinct from m#>>'{recipient_resolution,actual_grid_owner_contact_email}'
      or v_address is distinct from m#>>'{recipient_resolution,selected_to_email}'
      or contact_id::text is distinct from m#>>'{recipient_resolution,recipient_contact_channel_id}'
      or m#>>'{recipient_resolution,contact_channel_type}' is distinct from 'facility_information_request'
     then return null; end if;
   -- Rank before filtering the winner. Never fall through to a platform
   -- address when a tenant override is ambiguous or a technical address.
   perform 1 from public.grid_owner_contact_channels g where g.grid_owner_id=p_grid_owner
     and (g.company_id is null or g.company_id=p_company) and g.channel_type='facility_information_request'
     for share nowait;
   if not exists(
     select from (select c.*,rank() over(order by (c.company_id is not null) desc,c.verified_at desc nulls last) as priority,
       count(*) over(partition by c.company_id,c.verified_at) as ties
       from public.grid_owner_manual_contact_candidates_v1 c where c.grid_owner_id=p_grid_owner
         and (c.company_id is null or c.company_id=p_company) and c.channel_type='facility_information_request'
         and c.is_enabled and c.is_verified) w
     where w.priority=1 and w.ties=1 and w.is_technical_address is false and w.id=contact_id
       and w.email=v_address and w.verified_at<=clock_timestamp()
   ) then return null; end if;
 end if;
 if v_address is null or v_address is distinct from m->>'to_email' or length(v_address)>254
    or v_address !~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+[.][^[:space:]@<>;,]+$'
    or gridex_first_mail.eligible_v1(p_channel,m) is not true then return null; end if;
 -- This preview is solely for a first decision. Existing decisions, including
 -- a reservation or an accepted receipt, need their own status view.
 perform 1 from gridex_first_mail.decisions d where d.company_id=p_company and d.channel=p_channel
    and d.purpose=v_purpose and d.superseded_at is null for share nowait;
 if found then return null; end if;
 basis:=gridex_first_mail.review_hash_v1(gridex_first_mail.basis_v1(m),null);
 proof:=public.gridex_review_first_mail_v1(p_company,p_channel,p_id);
 if proof->>'basis' is distinct from basis or proof->>'binding' is distinct from p_binding::text
    or public.gridex_is_current_session_allowed() is not true then return null; end if;
 return jsonb_build_object('id',p_id,'bindingId',p_binding,'basis',basis,
   'channel',p_channel,'purpose',v_purpose,'address',v_address);
exception when lock_not_available then return null;
end $$;
revoke all on function gridex_first_mail.owner_mail_preview_v1(uuid,uuid,uuid,uuid,uuid,text,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;

create function gridex_first_mail.signature_preview_v1(
 p_company uuid, p_actor uuid, p_binding uuid, p_snapshot uuid, p_customer uuid,
 p_contract uuid, p_request uuid, p_id uuid
) returns jsonb language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare
 reviewed jsonb; contract_hash text; signature_hash text;
 draft public.customer_contracts;
 req public.customer_contract_signature_requests;
 log_row public.communication_logs;
 queue_row public.tenant_email_outbox;
 versions jsonb;
begin
 if p_contract is null or p_request is null then return null; end if;
 reviewed:=gridex_first_mail.owner_mail_preview_v1(p_company,p_actor,p_binding,p_snapshot,p_customer,
   'customer_email',p_id,null,null);
 if reviewed->>'purpose' is distinct from 'contract.signature_requested' then return null; end if;
 -- owner905 has locked this row and the customer. Require the precise command
 -- receipt on the service-held signature request, not just a mutable log.
 select * into queue_row from public.tenant_email_outbox o where o.company_id=p_company and o.id=p_id
   and o.customer_id=p_customer and o.communication_log_id is not null
   and o.provider_idempotency_key='tenant-email:'||p_company::text||':'||p_id::text
   and o.email_type='contract.signature_requested' and o.to_email=reviewed->>'address';
 if not found then return null; end if;
 select * into log_row from public.communication_logs l where l.id=queue_row.communication_log_id
   and l.company_id=p_company and l.customer_id=p_customer and l.contract_id=p_contract
   and l.channel='email' and l.event_key=queue_row.email_type and l.template_key=l.event_key
   and l.status='queued' and l.sent_at is null and l.delivered_at is null and l.failed_at is null
   and l.bounced_at is null and l.provider_message_id is null and l.recipient_email=queue_row.to_email
   and btrim(l.subject)=queue_row.subject and nullif(btrim(l.idempotency_key),'') is not null
   and l.metadata @> jsonb_build_object('contract_id',p_contract,'signature_request_id',p_request,
       'idempotency_key',l.idempotency_key) for share nowait;
 if not found then return null; end if;
 select c.* into draft from public.customer_contracts c
 join public.customer_sites s on s.id=coalesce(c.customer_site_id,c.site_id)
    and s.company_id=c.company_id and s.customer_id=c.customer_id
 join public.metering_points p on p.id=c.metering_point_id
    and p.company_id=c.company_id and p.customer_id=c.customer_id and p.site_id=s.id
 where c.company_id=p_company and c.customer_id=p_customer and c.id=p_contract
    and c.status='pending_signature' and c.signed_at is null and c.signed_version is null
    and c.signature_snapshot_sha256 is null and c.signature_snapshot='{}'::jsonb
    and c.contract_publication_version_id is not null and c.price_plan_version_id is not null
    and c.legal_bundle_version_id is not null and c.contract_price_snapshot_id is not null
 for share of c,s,p nowait;
 if not found then return null; end if;
 versions:=jsonb_build_object('contract_publication_version_id',draft.contract_publication_version_id,
    'price_plan_version_id',draft.price_plan_version_id,'legal_bundle_version_id',draft.legal_bundle_version_id,
    'contract_price_snapshot_id',draft.contract_price_snapshot_id);
 select * into req from public.customer_contract_signature_requests r
 where r.company_id=p_company and r.customer_id=p_customer and r.customer_contract_id=p_contract
   and r.id=p_request and r.recipient_email=queue_row.to_email and r.used_at is null and r.revoked_at is null
   and r.created_at<=clock_timestamp() and isfinite(r.expires_at) and r.expires_at>clock_timestamp()
   and r.created_by=log_row.created_by
   and r.metadata @> versions and log_row.metadata @> versions
   and r.metadata @> jsonb_build_object('contract_number',draft.contract_number,'offer_reference',draft.offer_reference,
     'signature_command_log_id',log_row.id,'signature_command_outbox_id',p_id,'signature_command_key',log_row.idempotency_key,
     'signature_command_scope',jsonb_build_object('contractId',p_contract,'customerId',p_customer,'actorId',r.created_by,'channel',r.channel),
     'signature_command_result',versions || jsonb_build_object('ok',true,'company_id',p_company,'customer_id',p_customer,
       'contract_id',p_contract,'request_id',p_request,'contract_name',draft.contract_name,'contract_number',draft.contract_number,
       'offer_reference',draft.offer_reference,'recipient_email',r.recipient_email,'channel',r.channel,'status',draft.status))
   and r.channel=log_row.metadata->>'signature_channel'
   and r.expires_at=(r.metadata#>>'{signature_command_result,expires_at}')::timestamptz
   and r.expires_at=(log_row.metadata->>'signature_expires_at')::timestamptz
 for share nowait;
 if not found then return null; end if;
 -- Current canonical preparation revokes any previous active request. Treat
 -- ambiguous history for this request, or more than one queue row, as a hold.
 if exists(select from public.customer_contract_signature_requests r
       where r.company_id=p_company and r.customer_contract_id=p_contract and r.id<>p_request
       and r.revoked_at is null and r.used_at is null and r.expires_at>clock_timestamp())
    or exists(select from public.communication_logs l where l.company_id=p_company and l.id<>log_row.id
       and l.event_key=log_row.event_key and l.metadata->>'signature_request_id'=p_request::text)
    or exists(select from public.tenant_email_outbox o where o.company_id=p_company
       and o.communication_log_id=log_row.id and o.id<>p_id)
    then return null; end if;
 -- Only compare the stored link digest internally. This is not an origin
 -- allowlist, a renderer, or a replacement for the existing sender checks.
 if position('/sign/contract/' in coalesce(queue_row.html_body,''))=0 or exists(
    select from unnest(string_to_array(concat_ws(' ',queue_row.html_body,queue_row.text_body),
      '/sign/contract/')) with ordinality as part(chunk,i)
    where i>1 and (chunk !~ '^[0-9a-f]{64}($|[[:space:]<>"''])'
      or encode(sha256(convert_to(left(chunk,64),'UTF8')),'hex') is distinct from req.token_hash)
    ) then return null; end if;
 -- The first signature command follows the owner's prior Z03 decision.
 -- A pre-approval only reader cannot run here. Verify the same stable facts
 -- again under locks using the private proof912 model, without writing.
 perform 1 from public.customer_addresses a where a.customer_id=p_customer and a.company_id=p_company
   and a.type='registered' and a.is_active for share nowait;
 perform 1 from gridex_first_z03.decisions d join proof912.chosen x on x.binding=d.binding_id
 where d.binding_id=p_binding and d.actor_user_id=p_actor and d.company_id=p_company
    and d.customer_id=p_customer and d.contract_id=p_contract and d.decided_at<=req.created_at
    and d.decision='first_production_prodat_z03' and d.source_hash=gridex_first_z03.source_v1(draft,p_binding)
    and x.digest=proof912.basis(draft,p_binding)
    and not exists(select from gridex_first_z03.first_messages f where f.binding_id=p_binding)
    and not exists(select from gridex_first_z03.receipts r where r.binding_id=p_binding)
 for share of d,x nowait;
 if not found or gridex_first_z03.allows_v1(draft,null) is not true then return null; end if;
 select encode(sha256(convert_to(jsonb_build_array('first-z03-review/1',p_actor,p_binding,
     encode(gridex_first_z03.source_v1(draft,p_binding),'hex'),to_jsonb(draft),to_jsonb(p),to_jsonb(s))::text,'UTF8')),'hex')
 into contract_hash
 from public.customers u
 join public.customer_sites s on s.company_id=u.company_id and s.customer_id=u.id and s.id=coalesce(draft.customer_site_id,draft.site_id)
 join public.metering_points p on p.company_id=u.company_id and p.customer_id=u.id and p.id=draft.metering_point_id
    and p.site_id=s.id and (p.customer_site_id is null or p.customer_site_id=s.id)
 where u.id=p_customer and u.company_id=p_company and u.merged_into_customer_id is null
    and (draft.site_id is null or draft.site_id=s.id) and draft.energy_direction='consumption'
    and gridex_first_z03.source_v1(draft,p_binding) is not null;
 if not found or contract_hash is null then return null; end if;
 -- Supplement the original mail basis. The server must read again and compare
 -- BOTH proofs against a trusted earlier review whenever the user acts.
 signature_hash:=encode(sha256(convert_to(jsonb_build_array('owner-signature-preview/1',p_company,
     p_actor,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id,contract_hash,reviewed->>'basis',
     to_jsonb(log_row),to_jsonb(req))::text,'UTF8')),'hex');
 if req.expires_at<=clock_timestamp() or public.gridex_is_current_session_allowed() is not true then return null; end if;
 return jsonb_build_object('reviewed',reviewed,'contractHash',contract_hash,'signatureBasis',signature_hash);
exception when lock_not_available or insufficient_privilege or data_exception then return null;
end $$;
revoke all on function gridex_first_mail.signature_preview_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;

create function gridex_first_mail.confirmation_preview_v1(
 p_company uuid,p_actor uuid,p_binding uuid,p_snapshot uuid,p_customer uuid,p_contract uuid,p_request uuid,p_id uuid
) returns jsonb language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare
 review jsonb; m public.tenant_email_outbox; l public.communication_logs;
 c public.customer_contracts; r public.customer_contract_signature_requests;
 doc public.customer_contract_documents; h bytea; sig jsonb; versions jsonb;
 purpose constant text:='contract.confirmation_sent'; k text; addr text;
 poa uuid; proof text; doc_hash text; item jsonb; idx integer;
begin
 if p_contract is null or p_request is null then return null;end if;
 review:=gridex_first_mail.owner_mail_preview_v1(p_company,p_actor,p_binding,p_snapshot,p_customer,
   'customer_email',p_id,null,null);
 if review->>'purpose' is distinct from purpose then return null;end if;
 addr:=review->>'address';
 if gridex_first_mail.signature_contact_v1(p_company,p_customer,addr) is not true then return null;end if;
 select * into strict m from public.tenant_email_outbox where company_id=p_company and id=p_id
   and customer_id=p_customer and email_type=purpose and to_email=addr
   and provider_idempotency_key='tenant-email:'||p_company||':'||p_id;
 k:=p_company||':'||purpose||':'||purpose||':'||p_customer||':online_signature_'||p_request||'_confirmation';
 select * into strict l from public.communication_logs where company_id=p_company
   and customer_id=p_customer and contract_id=p_contract and channel='email'
   and event_key=purpose and template_key=purpose and recipient_email=addr
   and status='queued' and idempotency_key=k and sent_at is null and delivered_at is null
   and failed_at is null and bounced_at is null and complained_at is null and provider_message_id is null
   and metadata @> jsonb_build_object('source','canonical_online_signature','contract_id',p_contract,
     'signature_request_id',p_request,'company_email_revision',p_id,'idempotency_key',k)
   and btrim(subject)=m.subject and btrim(metadata#>>'{rendered_snapshot,subject}')=m.subject
   and btrim(metadata#>>'{rendered_snapshot,html}')=m.html_body
   and nullif(btrim(metadata#>>'{rendered_snapshot,text}'),'') is not distinct from m.text_body
   for share nowait;
 if l.id is distinct from m.communication_log_id or exists(select from public.tenant_email_outbox
    where company_id=p_company and communication_log_id=l.id and id<>m.id)
    or exists(select from public.communication_logs where company_id=p_company and event_key=purpose
      and metadata->>'signature_request_id'=p_request::text and id<>l.id) then return null;end if;
 select * into strict c from public.customer_contracts where company_id=p_company and customer_id=p_customer
   and id=p_contract and status in ('signed','active') and energy_direction='consumption'
   and signed_at<=clock_timestamp() and signed_version=contract_version and nullif(btrim(signed_version),'') is not null
   and signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex')
   and document_sha256 ~ '^[0-9a-f]{64}$' and snapshot_hash ~ '^[0-9a-f]{64}$'
   and contract_publication_version_id is not null and price_plan_version_id is not null
   and legal_bundle_version_id is not null and contract_product_version_id is not null and contract_price_snapshot_id is not null
   for share nowait;
 select * into strict r from public.customer_contract_signature_requests
   where company_id=p_company and customer_id=p_customer and customer_contract_id=p_contract
     and id=p_request and recipient_email=addr and used_at=c.signed_at and revoked_at is null
     and created_at<=used_at and expires_at>used_at for share nowait;
 -- Check the previously chosen pair. A Z03 receipt can exist before mail review.
 perform 1 from gridex_first_z03.decisions d where d.binding_id=p_binding and d.actor_user_id=p_actor
    and d.decision='first_production_prodat_z03' and d.company_id=p_company and d.customer_id=p_customer
    and d.contract_id=p_contract and d.decided_at<=r.created_at and d.source_hash=gridex_first_z03.source_v1(c,p_binding)
    for share nowait;
 if not found then return null;end if;
 if exists(select from public.customer_cases cc where cc.company_id=p_company and cc.customer_id=p_customer
   and cc.case_type='contract_validity_disputed' and cc.status not in ('resolved','closed','cancelled')
   and (cc.customer_contract_id is null or cc.customer_contract_id=c.id)) then return null;end if;
 h:=proof912.signature(c,p_binding);
 perform 1 from proof912.signed s join proof912.chosen x using(binding)
    where s.binding=p_binding and s.digest=h and x.digest=proof912.basis(c,p_binding) for share of s,x nowait;
 if not found then return null;end if;
 sig:=c.signature_snapshot;
 versions:=jsonb_build_object('contract_publication_version_id',c.contract_publication_version_id,
      'price_plan_version_id',c.price_plan_version_id,'legal_bundle_version_id',c.legal_bundle_version_id,
      'pricing_snapshot_sha256',c.snapshot_hash);
 if (sig @> (versions||jsonb_build_object('schema','gridex_online_contract_signature_v2',
    'contract_product_version_id',c.contract_product_version_id,'contract_price_snapshot_id',c.contract_price_snapshot_id,
    'signature_request_id',p_request,'recipient_email',addr,'channel',r.channel))
    and (sig->>'accepted_at')::timestamptz=c.signed_at
    and l.metadata @> (versions||jsonb_build_object('signature_snapshot_sha256',c.signature_snapshot_sha256,
      'document_sha256',c.document_sha256))) is not true then return null;end if;
 perform 1 from public.customer_contract_evidence e where e.company_id=p_company and e.customer_contract_id=p_contract
   and e.evidence_type='online_acceptance' and e.captured_at=c.signed_at and e.evidence_snapshot=sig
   and e.evidence_sha256=c.signature_snapshot_sha256 for share nowait;
 if not found then return null;end if;
 select * into strict doc from public.customer_contract_documents d where d.company_id=p_company and d.customer_contract_id=p_contract
   and d.document_type='signed_contract_pdf' and d.document_sha256=c.document_sha256
   and d.storage_bucket='customer-contract-documents' and nullif(btrim(d.storage_path),'') is not null
   and d.mime_type='application/pdf' and d.archived_at is not null and d.verified_at is not null
   and d.generation_snapshot @> (versions||jsonb_build_object('schema','gridex_signed_contract_document_v1',
      'signature_request_id',p_request,'contract_id',p_contract,'signature_snapshot_sha256',c.signature_snapshot_sha256))
   and (d.generation_snapshot->>'signed_at')::timestamptz=c.signed_at for share nowait;
 poa:=(sig#>>'{power_of_attorney_snapshot,power_of_attorney_id}')::uuid;
 if poa is null and sig->'power_of_attorney_snapshot' is distinct from '{}'::jsonb then return null;end if;
 if jsonb_array_length(m.attachments) is distinct from (case when poa is null then 1 else 2 end) then return null;end if;
 for idx in 0..jsonb_array_length(m.attachments)-1 loop
   item:=m.attachments->idx;
   if (item->>'contentType'='application/pdf' and item->>'filename' ~ '[.]pdf$'
      and jsonb_typeof(item->'content')='string' and length(item->>'content') between 4 and 13981016) is not true then return null;end if;
   doc_hash:=encode(sha256(decode(item->>'content','base64')),'hex');
   if idx=0 then
     if doc_hash is distinct from doc.document_sha256 then return null;end if;
   else
     if doc_hash=doc.document_sha256 then return null;end if;
     perform 1 from public.powers_of_attorney p join public.customer_authorization_documents d on d.id=p.document_id
      and d.company_id=p.company_id and d.customer_id=p.customer_id and d.customer_contract_id=p.customer_contract_id
     where p.id=poa and p.company_id=p_company and p.customer_id=p_customer and p.customer_contract_id=p_contract
       and p.status='signed' and p.source='ops_online_signature' and p.revoked_at is null
       and p.accepted_at=c.signed_at and p.fullmakt_snapshot=sig->'power_of_attorney_snapshot'
       and p.evidence_payload @> jsonb_build_object('signature_request_id',p_request,
         'signature_snapshot_sha256',c.signature_snapshot_sha256,'capture_source','actual_signing_request')
       and p.metadata#>'{online_signature_archive_pending}'='false'::jsonb
       and p.metadata#>>'{document_archive,sha256}'=doc_hash and d.file_checksum=doc_hash
       and d.mime_type='application/pdf' and d.status='active' and d.document_type='power_of_attorney'
       and d.storage_bucket='customer-documents' and d.file_path=p.document_path
       and d.metadata @> jsonb_build_object('signature_request_id',p_request,'signature_snapshot_sha256',c.signature_snapshot_sha256)
       for share of p,d nowait;
     if not found then return null;end if;
   end if;
 end loop;
 proof:=encode(sha256(convert_to(jsonb_build_array('confirmation-review/1',p_company,p_actor,p_binding,
   p_snapshot,p_customer,p_contract,p_request,p_id,review->>'basis',encode(h,'hex'),doc.id,
   doc.document_sha256,l.id,l.idempotency_key,l.metadata,c.signature_snapshot_sha256)::text,'UTF8')),'hex');
 if public.gridex_is_current_session_allowed() is not true then return null;end if;
 return jsonb_build_object('reviewed',review,'confirmationBasis',proof);
exception when no_data_found or too_many_rows or data_exception or lock_not_available or insufficient_privilege then return null;
end $$;
revoke all on function gridex_first_mail.confirmation_preview_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
-- Private integration proposal. The caller must be the authenticated current owner.
-- This deliberately supplies no API grants and no automatic restart or delivery.
create function public.gridex_review_first_contract_mail_v1(
 p_company uuid,p_binding uuid,p_snapshot uuid,p_customer uuid,p_contract uuid,p_request uuid,p_id uuid,p_purpose text
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare
 actor uuid := auth.uid();
 obj jsonb; reviewed jsonb; proof text;
begin
 if auth.role() is distinct from 'authenticated' or actor is null or public.gridex_is_current_session_allowed() is not true
    or num_nulls(p_company,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id,p_purpose)<>0
 then raise exception 'contract_mail_review_denied' using errcode='42501';end if;
 case p_purpose
  when 'contract.signature_requested' then
   obj:=gridex_first_mail.signature_preview_v1(p_company,actor,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id);
   proof:=obj->>'signatureBasis';
   if (obj->>'contractHash' ~ '^[0-9a-f]{64}$') is not true then raise exception 'contract_mail_not_reviewable';end if;
  when 'contract.confirmation_sent' then
   obj:=gridex_first_mail.confirmation_preview_v1(p_company,actor,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id);
   proof:=obj->>'confirmationBasis';
  else raise exception 'contract_mail_not_reviewable';
 end case;
 reviewed:=obj->'reviewed';
 if (reviewed->>'channel'='customer_email' and reviewed->>'purpose'=p_purpose
    and reviewed->>'id'=p_id::text and reviewed->>'bindingId'=p_binding::text
    and reviewed->>'basis' ~ '^[0-9a-f]{64}$' and proof ~ '^[0-9a-f]{64}$'
    and nullif(btrim(reviewed->>'address'),'') is not null
    and public.gridex_is_current_session_allowed() and auth.uid()=actor) is not true
 then raise exception 'contract_mail_not_reviewable';end if;
 return obj;
end $$;
revoke all on function public.gridex_review_first_contract_mail_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

create function public.gridex_confirm_first_contract_mail_v1(
 p_company uuid,p_binding uuid,p_snapshot uuid,p_customer uuid,p_contract uuid,p_request uuid,p_id uuid,p_purpose text,
 p_basis text,p_proof text,p_contract_hash text,p_confirm boolean
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare obj jsonb; proof text;
begin
 if (p_confirm and p_basis ~ '^[0-9a-f]{64}$' and p_proof ~ '^[0-9a-f]{64}$'
   and ((p_purpose='contract.confirmation_sent' and p_contract_hash is null)
      or (p_purpose='contract.signature_requested' and p_contract_hash ~ '^[0-9a-f]{64}$'))) is not true
 then raise exception 'contract_mail_confirmation_required';end if;
 obj:=public.gridex_review_first_contract_mail_v1(p_company,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id,p_purpose);
 proof:=case when p_purpose='contract.signature_requested' then obj->>'signatureBasis' else obj->>'confirmationBasis' end;
 if proof is distinct from p_proof or obj->>'contractHash' is distinct from p_contract_hash
    or obj#>>'{reviewed,basis}' is distinct from p_basis then raise exception 'contract_mail_review_changed';end if;
 if public.gridex_confirm_first_mail_v1(p_company,'customer_email',p_id,p_binding,p_basis,p_confirm) is not true
 then raise exception 'contract_mail_confirmation_failed';end if;
 return jsonb_build_object('companyId',p_company,'bindingId',p_binding,'id',p_id,'purpose',p_purpose,'saved',true);
end $$;
revoke all on function public.gridex_confirm_first_contract_mail_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,boolean) from public,anon,authenticated,service_role;

do $a$
declare
 cnt int:=0; role_name text; sig record;
begin
 for sig in select oid,prosecdef from pg_proc where pronamespace='public'::regnamespace and proname in ('gridex_review_first_contract_mail_v1','gridex_confirm_first_contract_mail_v1') loop
  cnt:=cnt+1;
  foreach role_name in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(role_name,sig.oid,'execute') then raise exception 'unexpected access';end if;
  end loop;
 end loop;
 if cnt<>2 then raise exception 'incomplete';end if;
 begin
  perform public.gridex_review_first_contract_mail_v1(null,null,null,null,null,null,null,null);
  raise exception 'unexpected access';
 exception when insufficient_privilege then null;end;
 begin
  perform public.gridex_confirm_first_contract_mail_v1(null,null,null,null,null,null,null,null,null,null,null,false);
  raise exception 'unexpected acceptance';
 exception when raise_exception then if sqlerrm<>'contract_mail_confirmation_required' then raise;end if;end;
 if exists(select from gridex_first_mail.decisions) then raise exception 'unexpected decision';end if;
end $a$;
rollback;
select count(*)=0 from pg_proc where pronamespace='public'::regnamespace and proname in ('gridex_review_first_contract_mail_v1','gridex_confirm_first_contract_mail_v1');
