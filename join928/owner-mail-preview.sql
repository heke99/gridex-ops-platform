-- Private prototype only. No public RPC and no grant, even to service_role.
-- Run in a trusted, authenticated owner transaction, never from browser data.
-- Returns ONLY the reviewed sub-record expected by OwnerPreview. A null result
-- means no disclosure. This is a locking read, not a confirmation or a send.
begin;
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
commit;
