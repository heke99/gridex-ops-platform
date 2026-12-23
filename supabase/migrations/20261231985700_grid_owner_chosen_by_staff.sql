-- Kundresan F24: en kund som personalen registrerar utan anläggnings-ID fick aldrig någon begäran till nätägaren, trots att
-- personalen hade valt nätägaren. Ägarbeslut: ett val av personalen räknas som verifierat. Vem, när och varifrån sparas.
-- En nätägare som systemet bara har gissat sig till räknas aldrig som vald och får aldrig kundens uppgifter.
begin;

-- Sparar personalens val som anläggningens nätägaruppgift. Nätområdet hämtas ur registret: det personalen angav, eller nätägarens enda.
create function public.gridex_confirm_site_grid_owner_v1(
  p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_grid_owner_id uuid, p_grid_area_code text, p_price_area text,
  p_actor_user_id uuid, p_source text, p_chosen_at timestamptz default null
) returns jsonb language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  v_site public.customer_sites%rowtype;
  v_owner public.grid_owners%rowtype;
  v_area public.platform_grid_areas%rowtype;
  v_area_owner uuid;
  v_code text := nullif(upper(regexp_replace(coalesce(p_grid_area_code, ''), '\s+', '', 'g')), '');
  v_price text := nullif(upper(btrim(coalesce(p_price_area, ''))), '');
  v_resolution uuid;
  v_status text;
  v_now timestamptz := now();
begin
  if nullif(btrim(coalesce(p_source, '')), '') is null then raise exception using errcode = '22023', message = 'grid_owner_choice_source_required'; end if;
  if p_actor_user_id is null then return jsonb_build_object('ok', false, 'code', 'grid_owner_choice_person_required'); end if;
  if v_price is not null and v_price not in ('SE1', 'SE2', 'SE3', 'SE4') then raise exception using errcode = '22023', message = 'invalid_price_area'; end if;
  select * into v_site from public.customer_sites where id = p_site_id and company_id = p_company_id and customer_id = p_customer_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'customer_site_not_found_or_wrong_tenant'; end if;
  select * into v_owner from public.grid_owners where id = p_grid_owner_id and (company_id is null or company_id = p_company_id);
  if not found or v_owner.is_active is not true or v_owner.lifecycle_status = 'blocked' then
    return jsonb_build_object('ok', false, 'code', 'grid_owner_not_available');
  end if;

  if v_code is null then
    -- Bara när nätägaren har ett enda nätområde (i det angivna elområdet) är nätområdet entydigt.
    select upper(btrim(min(a.grid_area_code))) into v_code from public.platform_grid_areas a join public.platform_grid_owners o on o.id = a.grid_owner_id
     where a.is_active and o.ops_grid_owner_id = p_grid_owner_id and (v_price is null or a.price_area = v_price) having count(*) = 1;
  end if;
  if v_code is not null then
    select a.* into v_area from public.platform_grid_areas a where a.is_active and upper(btrim(a.grid_area_code)) = v_code;
    if not found then return jsonb_build_object('ok', false, 'code', 'grid_area_unknown'); end if;
    select o.ops_grid_owner_id into v_area_owner from public.platform_grid_owners o where o.id = v_area.grid_owner_id;
    if v_area_owner is distinct from p_grid_owner_id then return jsonb_build_object('ok', false, 'code', 'grid_area_has_another_owner'); end if;
    if v_price is not null and v_area.price_area is not null and v_area.price_area <> v_price then return jsonb_build_object('ok', false, 'code', 'price_area_conflict'); end if;
    v_price := coalesce(v_area.price_area, v_price);
  end if;

  if v_site.grid_owner_id = p_grid_owner_id and v_site.grid_area_code is not distinct from v_code and v_site.price_area_code is not distinct from v_price
     and public.gridex_site_grid_owner_chosen_by_staff_v1(p_company_id, p_customer_id, p_site_id) then
    return jsonb_build_object('ok', true, 'alreadyChosen', true, 'resolutionId', v_site.resolution_id, 'gridAreaCode', v_code, 'priceArea', v_price);
  end if;

  v_status := case when v_code is null then 'address_resolved' else 'grid_area_master_validated' end;
  insert into public.customer_site_resolution(company_id, customer_id, customer_site_id, grid_owner_id, grid_area_code, grid_area_name, grid_owner_name, price_area,
    resolution_status, confidence, source_chain, input_snapshot, result_snapshot, automation_allowed, next_required_action, verified_by, resolved_at, resolver_version, source_claims,
    price_area_assurance_status, price_area_assurance_source, price_area_assurance_confidence, price_area_candidate_count, price_area_unique_count, price_area_evidence, updated_at)
  values (p_company_id, p_customer_id, p_site_id, p_grid_owner_id, v_code, v_area.grid_area_name, v_owner.name, v_price,
    v_status, 1, jsonb_build_array('staff_choice', p_source) || case when v_code is null then '[]'::jsonb else '["platform_grid_areas"]'::jsonb end,
    jsonb_build_object('grid_owner_id', p_grid_owner_id, 'grid_area_code', p_grid_area_code, 'price_area', p_price_area, 'previous_resolution_id', v_site.resolution_id),
    jsonb_build_object('gridOwnerId', p_grid_owner_id, 'gridAreaCode', v_code, 'priceArea', v_price,
      'coordinates', jsonb_build_object('latitude', v_site.latitude, 'longitude', v_site.longitude, 'sweref99X', v_site.sweref99_x, 'sweref99Y', v_site.sweref99_y)),
    v_code is not null, 'Begär anläggningsuppgifter från nätägaren som personalen har valt.', p_actor_user_id, coalesce(p_chosen_at, v_now), 'staff-choice-v1',
    jsonb_build_object('manual_grid_owner_confirmation', true, 'chosen_by', p_actor_user_id, 'chosen_at', coalesce(p_chosen_at, v_now), 'source', p_source),
    case when v_area.price_area is not null then 'verified' else 'unresolved' end, case when v_area.price_area is not null then 'grid_area_master' end,
    case when v_area.price_area is not null then 1 else 0 end, case when v_area.price_area is not null then 1 else 0 end, case when v_area.price_area is not null then 1 else 0 end,
    jsonb_build_object('grid_area_code', v_code, 'chosen_by_staff', true), v_now)
  returning id into v_resolution;
  -- Bindningen kopierar nätägare, nätområde och registrets elområde till anläggningen (materialiseringsspärren).
  update public.customer_sites set resolution_id = v_resolution, resolution_status = v_status, resolution_confidence = 1, selected_grid_owner_id = null, updated_at = v_now, updated_by = p_actor_user_id
   where id = p_site_id;
  -- Utan nätområde finns inget register att läsa elområdet ur: personalens uppgift behålls.
  if v_code is null and v_price is not null then update public.customer_sites set price_area_code = v_price where id = p_site_id; end if;
  return jsonb_build_object('ok', true, 'alreadyChosen', false, 'resolutionId', v_resolution, 'gridAreaCode', v_code, 'priceArea', v_price);
end $$;

-- Sant bara när just den nätägare som står på anläggningen är personalens val.
create function public.gridex_site_grid_owner_chosen_by_staff_v1(p_company_id uuid, p_customer_id uuid, p_site_id uuid) returns boolean
language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from public.customer_sites s join public.customer_site_resolution r on r.id = s.resolution_id
    where s.id = p_site_id and s.company_id = p_company_id and s.customer_id = p_customer_id and s.grid_owner_id is not null
      and r.company_id = s.company_id and r.customer_id = s.customer_id and r.customer_site_id = s.id and r.grid_owner_id = s.grid_owner_id
      and r.conflict_code is null and r.verified_by is not null and r.source_claims->'manual_grid_owner_confirmation' = 'true'::jsonb)
$$;
revoke all on function public.gridex_confirm_site_grid_owner_v1(uuid, uuid, uuid, uuid, text, text, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.gridex_site_grid_owner_chosen_by_staff_v1(uuid, uuid, uuid) from public, anon;
grant execute on function public.gridex_confirm_site_grid_owner_v1(uuid, uuid, uuid, uuid, text, text, uuid, text, timestamptz) to service_role;
-- Utskicksspärren körs med personalens egna rättigheter. Funktionen läser bara rader som radskyddet redan visar för personen.
grant execute on function public.gridex_site_grid_owner_chosen_by_staff_v1(uuid, uuid, uuid) to authenticated, service_role;

-- Utskicksspärren: personalens val godtas som nätägare för frågan om anläggningsuppgifter. I övrigt oförändrad (20261231200000).
CREATE OR REPLACE FUNCTION public.gridex_assert_verified_site_owner_for_manual_outbox()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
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
  v_staff_chosen boolean;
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
         ),
         public.gridex_site_grid_owner_chosen_by_staff_v1(s.company_id, s.customer_id, s.id)
    into v_request_type,
         v_request_grid_owner_id,
         v_site_grid_owner_id,
         v_site_grid_area_code,
         v_site_resolution_status,
         v_owner_verified,
         v_owner_technical_only,
         v_owner_verification_status,
         v_site_specific_verified,
         v_staff_chosen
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
       or (v_staff_chosen is not true and (
         nullif(btrim(coalesce(v_site_grid_area_code, '')), '') is null
         or coalesce(v_site_resolution_status, '') not in (
           'grid_area_master_validated',
           'facility_data_requested',
           'facility_data_received',
           'facility_verified'
         )
       )) then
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
$function$;
commit;
