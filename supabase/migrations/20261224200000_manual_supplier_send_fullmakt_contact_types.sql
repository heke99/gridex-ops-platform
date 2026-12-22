-- Samlad åtgärdsplan 2026-12-19, avsnitt 13 (delspår 6): AVT-080 in the database.
--
-- The application only sends a fullmakt to the current supplier's 'poa',
-- 'customer_service' or 'switching' address (MANUAL_SUPPLIER_POA_CONTACT_TYPES
-- in lib/customer-operations/manualGridOwnerSendGuards.ts). A 'general'
-- address alone is not a fullmakt address; the case goes to manual
-- verification instead. The send trigger from
-- 20261018183448_manual_mail_automatic_application.sql still accepted a
-- 'general' contact for the supplier branch. This forward migration replaces
-- the trigger function with the identical body except that the chosen
-- supplier contact must be one of the three fullmakt categories. The
-- priority rule is unchanged: a verified 'general' contact never outranks a
-- fullmakt category, so it does not block one either.
--
-- Unchanged on purpose: gridex_manual_supplier_route_current_v1 and the
-- reply-hold functions, which verify the sender of an existing conversation
-- (the application leaves forFullmaktSend unset there). The separate
-- reservation trigger from 20261219150000_manual_outbox_fullmakt_binding_guard.sql
-- is a different function and trigger and is not touched.
--
-- Forward only.

create or replace function public.gridex_assert_verified_site_owner_for_manual_outbox()
returns trigger
language plpgsql
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_request public.grid_owner_information_requests%rowtype;
  v_request_type text;
  v_request_grid_owner_id uuid;
  v_site_grid_owner_id uuid;
  v_site_grid_area_code text;
  v_site_resolution_status text;
  v_owner_verified boolean;
  v_owner_technical_only boolean;
  v_owner_verification_status text;
  v_site_specific_verified boolean;
begin
  if coalesce(new.external_delivery, false) is not true
     or new.status not in ('queued','sending')
     or new.request_id is null then
    return new;
  end if;

  select * into v_request from public.grid_owner_information_requests where id=new.request_id and company_id=new.company_id;
  if not found then raise exception using errcode='23514',message='manual_outbox_request_ownership'; end if;
  if v_request.request_type='current_supplier_contract_information_request' then
    if not exists(
      select 1 from public.customer_sites s
      join public.customer_info_requests cir on cir.id::text=v_request.metadata->>'customer_info_request_id'
        and cir.company_id=s.company_id and cir.customer_id=s.customer_id and cir.site_id=s.id and cir.target_party_type='current_supplier'
      join public.electricity_suppliers es on es.id=s.current_supplier_id
        and (es.company_id is null or es.company_id=s.company_id) and es.is_active=true
      join public.platform_market_actors actor on actor.id=es.platform_market_actor_id and actor.status='active' and actor.match_status='verified'
      join public.platform_actor_contacts pc on pc.actor_id=actor.id and pc.id::text=v_request.metadata->>'supplier_contact_id'
      where s.id=v_request.customer_site_id and s.company_id=new.company_id and s.customer_id=v_request.customer_id
        and s.is_active=true and s.archived_at is null and s.closed_at is null and s.protected_identity=false
        and v_request.grid_owner_id is null and v_request.metadata->>'target_party'='current_supplier'
        and v_request.metadata->>'supplier_id'=es.id::text and v_request.metadata->>'supplier_actor_id'=actor.id::text
        and cir.verified_payload->>'manual_supplier_request_id'=v_request.id::text
        and cir.verified_payload->>'supplier_id'=es.id::text and cir.verified_payload->>'supplier_actor_id'=actor.id::text
        and cir.verified_payload->>'supplier_contact_id'=pc.id::text
        and public.gridex_manual_reply_poa_current_v1(new.company_id,v_request.customer_id,v_request.customer_site_id,v_request.poa_id,cir.authorization_document_id,'commercial',cir.metering_point_id)=true
        and cir.authorization_document_id::text=v_request.metadata->>'authorization_document_id'
        and cir.status in ('ready_to_send','sent','waiting_response','received','partially_received','missing_binding_info','missing_termination_info')
        and v_request.metadata#>'{counterparty_reply,requires_review}' is distinct from 'true'::jsonb
        and lower(trim(pc.email))=lower(trim(new.to_email)) and lower(trim(pc.email))=lower(trim(v_request.recipient_email))
        and pc.email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        and pc.channel='email' and pc.is_verified=true and pc.verified_at is not null
        and pc.contact_type in ('poa','customer_service','switching')
        and (pc.valid_from is null or pc.valid_from <= (now() at time zone 'Europe/Stockholm')::date)
        and (pc.valid_to is null or pc.valid_to >= (now() at time zone 'Europe/Stockholm')::date)
        and exists(select 1 from public.platform_actor_roles ar where ar.actor_id=actor.id and ar.is_active=true and ar.actor_role in ('electricity_supplier','supplier'))
        and not exists(select 1 from public.platform_actor_contacts other where other.actor_id=actor.id and other.id<>pc.id
          and other.channel='email' and other.is_verified=true and other.verified_at is not null
          and other.email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
          and (other.valid_from is null or other.valid_from <= (now() at time zone 'Europe/Stockholm')::date)
          and (other.valid_to is null or other.valid_to >= (now() at time zone 'Europe/Stockholm')::date)
          and case other.contact_type when 'poa' then 1 when 'customer_service' then 2 when 'switching' then 3 when 'general' then 4 else 100 end
            <= case pc.contact_type when 'poa' then 1 when 'customer_service' then 2 when 'switching' then 3 else 4 end)
    ) then raise exception using errcode='23514',message='manual_supplier_outbox_requires_verified_current_supplier'; end if;
    return new;
  end if;

  select r.request_type,
         r.grid_owner_id,
         s.grid_owner_id,
         s.grid_area_code,
         s.resolution_status,
         g.verified_for_customer_flow,
         g.technical_owner_only,
         g.verification_status,
         coalesce(
           csr.id is not null
           and csr.company_id = s.company_id
           and csr.customer_id = s.customer_id
           and csr.customer_site_id = s.id
           and csr.grid_owner_id = s.grid_owner_id
           and csr.resolution_status = 'grid_area_master_validated'
           and csr.automation_allowed is true
           and lower(coalesce(csr.source_claims->>'manual_grid_owner_confirmation','false')) in ('true','1','yes'),
           false
         )
    into v_request_type,
         v_request_grid_owner_id,
         v_site_grid_owner_id,
         v_site_grid_area_code,
         v_site_resolution_status,
         v_owner_verified,
         v_owner_technical_only,
         v_owner_verification_status,
         v_site_specific_verified
    from public.grid_owner_information_requests r
    join public.customer_sites s
      on s.id = r.customer_site_id
     and s.company_id = r.company_id
     and s.customer_id = r.customer_id
    left join public.grid_owners g on g.id = r.grid_owner_id
    left join public.customer_site_resolution csr on csr.id = s.resolution_id
   where r.id = new.request_id
     and r.company_id = new.company_id;

  if not found then
    return new;
  end if;

  if v_request_type in ('facility_lookup', 'facility_identifier_lookup') then
    if v_site_grid_owner_id is null
       or v_request_grid_owner_id is null
       or v_request_grid_owner_id is distinct from v_site_grid_owner_id
       or nullif(btrim(coalesce(v_site_grid_area_code, '')), '') is null
       or coalesce(v_site_resolution_status, '') not in (
         'grid_area_master_validated',
         'facility_data_requested',
         'facility_data_received',
         'facility_verified'
       ) then
      raise exception using
        errcode = '23514',
        message = 'manual_facility_outbox_requires_canonical_geographic_site_owner',
        detail = 'External facility-information mail requires customer_sites.grid_owner_id and grid_area_code from canonical site geography. selected_grid_owner_id and Ediel/PRODAT readiness are not geographical authority.';
    end if;
    return new;
  end if;

  if v_site_grid_owner_id is null
     or v_request_grid_owner_id is null
     or v_request_grid_owner_id is distinct from v_site_grid_owner_id
     or v_owner_verified is distinct from true
     or coalesce(v_owner_verification_status, '') <> 'verified'
     or (coalesce(v_owner_technical_only, false) is true and not coalesce(v_site_specific_verified, false)) then
    raise exception using
      errcode = '23514',
      message = 'manual_grid_owner_outbox_requires_verified_site_owner',
      detail = 'External non-facility grid-owner mail requires exact site ownership and customer-flow verified operational routing.';
  end if;

  return new;
end;
$$;
