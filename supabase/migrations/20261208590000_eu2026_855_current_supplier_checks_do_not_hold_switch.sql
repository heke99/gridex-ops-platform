-- EU 2026/855 (G2-BINDNINGSTID-SPARR): nothing from or about the current
-- supplier may stop or delay a supplier switch. Owner mandate 2026-12-07.
--
-- Source (regelmatris v54):
--   V46-EU-R21, EU 2026/855 bilaga tabell III.1 steg 1.2: "Denna kontrollprocess,
--   som omfattar stegen 1.2–1.4, får inte hindra eller försena bytesprocessen".
--   V46-EU-R23, tabell III.1 steg 1.4: "ger inte den nuvarande leverantören
--   befogenhet att lägga in veto mot eller försena bytesprocessen".
--
-- Every function below is copied verbatim from supabase/schema.sql; only the
-- marked conditions change.
--
-- 1. public.gridex_guard_manual_supplier_transport_entry_v1 (first entry on
--    gridex_ediel_transport.attempts):
--    * binding_period, termination_fee, blocked, a positive fee,
--      waiting_response, an open current_supplier_contract_information_request,
--      manual supplier terms and their source proof no longer refuse entry;
--    * Gridex's own check still refuses, read directly: customer_sites
--      .protected_identity, customer_sites.is_active, and the customer's status
--      inactive, terminated, archived or blocked (not moved: a moved customer
--      may have a new site) (public.customers has no protected_identity or
--      is_active column), joined on company_id, independent of the supplier
--      status and any stored reason; and manual_review whose
--      metadata->>'current_supplier_review_reason' is missing_automation_user.
--      A missing customer row of the same company also refuses.
--      The reason supplier_customer_context_invalid only records the direct
--      facts and is re-read from them, so it clears when they do (same lists as
--      lib/customer-operations/manualSupplierReadiness.ts);
--    * the start-floor check (manual_supplier_transport_start_before_floor) is
--      removed. The floor is gridex_manual_supplier_start_floor_v1 =
--      max(terms.effectiveStartDate) of the current supplier's reply, computed by
--      gridex_manual_reply_application_v2 as greatest(earliestStartDate,
--      contractEndDate + 1): both are the current supplier's dates.
-- 2. public.gridex_apply_manual_commercial_reply_v1 no longer raises
--    supplier_switch_requests.requested_start_date to that date; it only records
--    the terms on the request and clears current_supplier_review_reason. The
--    manual_reply_outbound_original_bound refusal protected only the raised date
--    and is removed: terms after a bound Z03 are recorded as information.
-- 3. public.gridex_hold_manual_counterparty_reply_v1 no longer pauses the switch
--    (lifecycle_blocked, current_supplier_poa_rejected) when the current
--    supplier denies the PoA; the denial is recorded as information, with
--    current_supplier_review_reason set to the denial code when it sets
--    manual_review.
-- 4. Trigger gridex_manual_supplier_start_floor_v1 on
--    public.supplier_switch_requests and its function
--    public.gridex_guard_manual_supplier_start_floor_v1(), which raised
--    requested_start_date to the same floor, are dropped; nothing else calls it.
--
-- Gridex's own floors (market lead time, the customer's requested or contracted
-- date, move-in date) are applied in the application and unchanged.
-- None of these functions is SECURITY DEFINER; search_path stays fixed.

BEGIN;

CREATE OR REPLACE FUNCTION public.gridex_guard_manual_supplier_transport_entry_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
declare
  m public.ediel_messages%rowtype;
  ss public.supplier_switch_requests%rowtype;
  s public.customer_sites%rowtype;
  resolved_site uuid;
  original_reason text;
begin
  if new.entered_at is null or (tg_op='UPDATE' and old.entered_at is not null) then return new; end if;
  select * into m from public.ediel_messages where id=new.message_id and company_id=new.company_id and environment=new.environment;
  if not found or m.direction is distinct from 'outbound' or m.message_family is distinct from 'PRODAT' or m.message_code is distinct from 'Z03' then return new; end if;
  -- Only the message's canonical owner may select its switch/move/cancel
  -- lane. An unrelated row can share an outbound reference and proves nothing.
  select * into ss from public.supplier_switch_requests where id=m.switch_request_id and company_id=m.company_id;
  if not found then
    if exists(select 1 from public.supplier_switch_requests candidate where candidate.company_id=m.company_id
      and candidate.outbound_z03_message_id=m.id and candidate.request_type='switch')
      or exists(select 1 from public.customer_sites candidate where candidate.id=m.site_id and candidate.company_id=m.company_id
        and candidate.customer_id=m.customer_id and (
          candidate.protected_identity is true or candidate.is_active is false
          or not exists(select 1 from public.customers c where c.id=candidate.customer_id and c.company_id=candidate.company_id)
          or exists(select 1 from public.customers c where c.id=candidate.customer_id and c.company_id=candidate.company_id
            and lower(coalesce(c.status,'')) in ('inactive','terminated','archived','blocked'))
          or (lower(coalesce(candidate.current_supplier_response_status,''))='manual_review'
            and coalesce(candidate.metadata->>'current_supplier_review_reason','') in ('missing_automation_user'))))
      then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
    return new; -- Unrelated legacy/native source admission remains its owner's job.
  end if;
  if ss.customer_id is distinct from m.customer_id
    or coalesce(ss.customer_site_id,ss.site_id) is distinct from m.site_id
    or (ss.customer_site_id is not null and ss.customer_site_id<>m.site_id) or (ss.site_id is not null and ss.site_id<>m.site_id)
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  -- Native-owned immutable originals select the lane. Mutable switch fields
  -- cannot turn a sealed normal Z22 message into a move or cancellation.
  select o.original_object->>'reason' into original_reason from gridex_received_sources.switch_originals o
    where o.message_id=m.id and o.company_id=m.company_id and o.switch_id=ss.id;
  if original_reason is null and exists(select 1 from gridex_switch_cancellations.origins cancellation
    where cancellation.message_id=m.id and cancellation.company_id=m.company_id and cancellation.switch_id=ss.id
      and cancellation.original_message_id=ss.outbound_z03_message_id and cancellation.payload_hash=m.immutable_payload_hash
      and m.immutable_rendered_at is not null and m.immutable_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'))
    then return new; end if; -- Exact separately bound Z24; its native owner still admits entry.
  if ss.outbound_z03_message_id is distinct from m.id
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  if original_reason='Z23' then return new; end if;
  resolved_site:=coalesce(ss.customer_site_id,ss.site_id);
  -- Positive application and negative holds both own this row FOR UPDATE.
  -- Take site before switch, matching the new mail commands, and retain it
  -- through native entry. Reading request proof adds no reverse row locks.
  select * into s from public.customer_sites where id=resolved_site and company_id=ss.company_id and customer_id=ss.customer_id for share;
  if not found then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  select * into ss from public.supplier_switch_requests where id=ss.id and company_id=m.company_id for share;
  if ss.outbound_z03_message_id is distinct from m.id or ss.customer_id is distinct from s.customer_id
    or coalesce(ss.customer_site_id,ss.site_id) is distinct from s.id
    or (ss.customer_site_id is not null and ss.customer_site_id<>s.id) or (ss.site_id is not null and ss.site_id<>s.id)
    or m.switch_request_id is distinct from ss.id or m.customer_id is distinct from s.customer_id or m.site_id is distinct from s.id
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  -- Only Gridex's own check of the customer holds the Z03: protected identity
  -- and an inactive site or an inactive or missing customer, read directly
  -- whatever the supplier status says, and a manual_review whose recorded
  -- reason is Gridex's own.
  -- Waiting for or reviewing the current supplier, its terms and its dates
  -- do not (EU 2026/855 III.1 steg 1.2–1.4).
  if s.protected_identity is true or s.is_active is false
    or not exists(select 1 from public.customers c where c.id=s.customer_id and c.company_id=s.company_id)
    or exists(select 1 from public.customers c where c.id=s.customer_id and c.company_id=s.company_id
      and lower(coalesce(c.status,'')) in ('inactive','terminated','archived','blocked'))
    or (lower(coalesce(s.current_supplier_response_status,''))='manual_review'
      and coalesce(s.metadata->>'current_supplier_review_reason','') in ('missing_automation_user'))
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  return new;
end $$;

CREATE OR REPLACE FUNCTION public.gridex_apply_manual_commercial_reply_v1(p_company_id uuid, p_request_id uuid, p_inbound_id uuid, p_payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $_$
declare
  ctx jsonb;
  terms jsonb := p_payload->'terms';
  evidence jsonb := p_payload->'evidence';
  k text;
  value text;
  contract_end date;
  earliest date;
  deadline date;
  effective date;
  fee numeric;
  complete boolean;
  response_status text;
  snapshot jsonb;
  site jsonb;
  previous jsonb;
  received timestamptz;
  v_customer_id uuid;
  v_site_id uuid;
  result_payload jsonb;
  next_follow_up timestamptz;
  missing_fields jsonb;
  field_sources jsonb:='{}'::jsonb;
  current_terms jsonb:=p_payload->'terms';
  hint_key text; hint_value text; expected_value text;
begin
  ctx := public.gridex_manual_reply_context_v1(p_company_id,p_request_id,p_inbound_id,p_payload->>'sourceHash','commercial');
  if ctx->'ok' is distinct from 'true'::jsonb or ctx->'alreadyApplied'='true'::jsonb then return ctx; end if;
  if p_payload ? 'nextFollowUpAt' then
    if jsonb_typeof(p_payload->'nextFollowUpAt') is distinct from 'string'
      or p_payload->>'nextFollowUpAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$'
      then return jsonb_build_object('ok',false,'code','manual_reply_invalid_follow_up'); end if;
    next_follow_up:=(p_payload->>'nextFollowUpAt')::timestamptz;
    if next_follow_up>now()+interval '1 month'
      then return jsonb_build_object('ok',false,'code','manual_reply_invalid_follow_up'); end if;
  end if;
  site := ctx->'site';
  v_customer_id := (ctx->>'customerId')::uuid;
  v_site_id := (ctx->>'customerSiteId')::uuid;
  received := (ctx->>'receivedAt')::timestamptz;
  if next_follow_up<received then return jsonb_build_object('ok',false,'code','manual_reply_invalid_follow_up'); end if;
  if jsonb_typeof(terms) is distinct from 'object' or terms='{}'::jsonb or jsonb_typeof(evidence) is distinct from 'object'
    or jsonb_typeof(p_payload->'extracted') is distinct from 'object'
    then return jsonb_build_object('ok',false,'code','manual_reply_invalid_terms'); end if;
  -- A strong thread identifies a candidate request; explicit body/AI hints
  -- must still agree with its locked customer, site and canonical meter.
  for hint_key,expected_value in select * from (values
    ('company_id',p_company_id::text),('customer_id',v_customer_id::text),('customer_site_id',v_site_id::text),('site_id',v_site_id::text),
    ('request_id',p_request_id::text),('customer_number',ctx#>>'{customer,customer_number}')) hints(k,v) loop
    hint_value:=nullif(btrim(p_payload#>>array['extracted',hint_key]),'');
    if hint_value is not null and (jsonb_typeof(p_payload#>array['extracted',hint_key]) is distinct from 'string'
      or lower(hint_value) is distinct from lower(expected_value))
      then return jsonb_build_object('ok',false,'code','manual_reply_identity_hint_conflict'); end if;
  end loop;
  foreach hint_key in array array['personal_number','org_number','customer_identity_number'] loop
    if p_payload#>array['extracted',hint_key] is not null and p_payload#>array['extracted',hint_key]<>'null'::jsonb then
      if jsonb_typeof(p_payload#>array['extracted',hint_key]) is distinct from 'string'
        then return jsonb_build_object('ok',false,'code','manual_reply_customer_identity_conflict'); end if;
      hint_value:=regexp_replace(p_payload#>>array['extracted',hint_key],'[^0-9]','','g');
      expected_value:=regexp_replace(ctx#>>array['customer',hint_key],'[^0-9]','','g');
      if (hint_key='personal_number' and (length(hint_value) not in (10,12)
        or not coalesce(hint_value=expected_value or (length(hint_value)=10 and length(expected_value)=12 and hint_value=right(expected_value,10)),false)))
        or (hint_key='org_number' and (length(hint_value)<>10 or hint_value is distinct from expected_value))
        or (hint_key='customer_identity_number' and (length(hint_value) not in (10,12) or not coalesce(
          hint_value=regexp_replace(ctx#>>'{customer,personal_number}','[^0-9]','','g')
          or (length(hint_value)=10 and length(regexp_replace(ctx#>>'{customer,personal_number}','[^0-9]','','g'))=12
            and hint_value=right(regexp_replace(ctx#>>'{customer,personal_number}','[^0-9]','','g'),10))
          or (length(hint_value)=10 and hint_value=regexp_replace(ctx#>>'{customer,org_number}','[^0-9]','','g')),false)))
        then return jsonb_build_object('ok',false,'code','manual_reply_customer_identity_conflict'); end if;
    end if;
  end loop;
  hint_value:=nullif(btrim(p_payload#>>'{extracted,facility_id}'),'');
  if hint_value is not null and (jsonb_typeof(p_payload#>'{extracted,facility_id}') is distinct from 'string'
    or hint_value !~ '^[0-9]{18}$' or hint_value is distinct from nullif(btrim(site->>'facility_id'),''))
    then return jsonb_build_object('ok',false,'code','manual_reply_facility_hint_conflict'); end if;
  foreach hint_key in array array['metering_point_id','metering_point_record_id'] loop
    hint_value:=nullif(btrim(p_payload#>>array['extracted',hint_key]),'');
    if hint_value is not null then
      if jsonb_typeof(p_payload#>array['extracted',hint_key]) is distinct from 'string'
        or (hint_key='metering_point_id' and hint_value !~ '^[0-9]{18}$')
        then return jsonb_build_object('ok',false,'code','manual_reply_meter_hint_conflict'); end if;
      perform 1 from public.metering_points mp where mp.company_id=p_company_id and mp.customer_id=v_customer_id and mp.site_id=v_site_id
        and (mp.customer_site_id is null or mp.customer_site_id=v_site_id)
        and (case when hint_key='metering_point_record_id' then mp.id::text=hint_value else hint_value in (mp.metering_point_id,mp.meter_point_id,mp.ediel_reference) end) for share;
      if not found then return jsonb_build_object('ok',false,'code','manual_reply_meter_hint_conflict'); end if;
    end if;
  end loop;
  hint_value:=case when ctx->'batchMember'='true'::jsonb then null else ctx#>>'{inbound,metering_point_id}' end;
  if hint_value is not null then
    perform 1 from public.metering_points mp where mp.id::text=hint_value and mp.company_id=p_company_id and mp.customer_id=v_customer_id
      and mp.site_id=v_site_id and (mp.customer_site_id is null or mp.customer_site_id=v_site_id) for share;
    if not found then return jsonb_build_object('ok',false,'code','manual_reply_meter_ownership_conflict'); end if;
  end if;
  -- Earlier facts may be accumulated only from the previous atomic source
  -- application. Editable site metadata is a projection and is never authority.
  if ctx#>'{request,parsed_payload,applied}'='true'::jsonb then
    select public.gridex_manual_reply_application_v2(to_jsonb(pi),ctx->'request') into previous
      from public.manual_inbound_messages pi
      where pi.id::text=ctx#>>'{request,parsed_payload,inbound_id}'
        and pi.company_id=p_company_id and pi.customer_id=v_customer_id and public.gridex_manual_reply_source_matches_v2(to_jsonb(pi),ctx->'request',false)
        and pi.resolution_status='matched' and pi.processing_state='applied'
        and pi.extracted_payload->'sender_credible'='true'::jsonb and pi.extracted_payload#>>'{sender_verification,status}'='verified'
        and pi.extracted_payload->'manual_reply_structure_requires_review' is distinct from 'true'::jsonb
        and pi.extracted_payload->'mime_requires_review' is distinct from 'true'::jsonb
        and coalesce(pi.extracted_payload->'customer_identity_review_reasons','[]'::jsonb)='[]'::jsonb
        and pi.extracted_payload#>>'{manual_automation,sourceHash}'=ctx#>>'{request,parsed_payload,sourceHash}'
        and public.gridex_manual_reply_application_v2(to_jsonb(pi),ctx->'request')=ctx#>'{request,parsed_payload}'
        and ctx#>>'{request,parsed_payload,customerInfoRequestId}'=ctx#>>'{request,metadata,customer_info_request_id}'
        and ctx#>>'{request,parsed_payload,supplierId}'=ctx#>>'{request,metadata,supplier_id}'
        and ctx#>>'{request,parsed_payload,supplierActorId}'=ctx#>>'{request,metadata,supplier_actor_id}'
        and ctx#>>'{request,parsed_payload,powerOfAttorneyId}'=ctx#>>'{request,poa_id}'
        and ctx#>>'{request,parsed_payload,authorizationDocumentId}'=ctx#>>'{request,metadata,authorization_document_id}';
    if not found then return jsonb_build_object('ok',false,'code','manual_reply_previous_source_unverified'); end if;
    if (previous->>'receivedAt')::timestamptz>received then return jsonb_build_object('ok',false,'code','manual_reply_stale_source'); end if;
    if exists(select 1 from jsonb_each(coalesce(previous->'terms','{}'::jsonb)) old where old.key<>'effectiveStartDate' and terms ? old.key and terms->old.key is distinct from old.value)
      then return jsonb_build_object('ok',false,'code','manual_reply_existing_fact_conflict'); end if;
    terms:=coalesce(previous->'terms','{}'::jsonb)||terms;
    evidence:=coalesce(previous->'evidence','{}'::jsonb)||evidence;
    field_sources:=coalesce(previous->'fieldSources','{}'::jsonb);
  end if;
  for k in select key from jsonb_object_keys(current_terms) key where key<>'effectiveStartDate' loop
    field_sources:=field_sources||jsonb_build_object(k,jsonb_build_object('inboundId',p_inbound_id,'sourceHash',p_payload->>'sourceHash','receivedAt',received,'evidence',p_payload#>>array['evidence',k]));
  end loop;
  for k,value in select key,terms->>key from jsonb_object_keys(terms) key loop
    if k not in ('contractEndDate','earliestStartDate','cancellationDeadline','noticePeriod','bindingPeriod','terminationFee','contractStatus','cancellationRegistered','effectiveStartDate')
      or jsonb_typeof(terms->k) is distinct from 'string' or value='' or length(value)>200
      or (k<>'effectiveStartDate' and (jsonb_typeof(evidence->k) is distinct from 'string' or length(evidence->>k)<1 or length(evidence->>k)>12000))
      then return jsonb_build_object('ok',false,'code','manual_reply_invalid_terms'); end if;
    if k in ('contractEndDate','earliestStartDate','cancellationDeadline','effectiveStartDate') then
      if value !~ '^\d{4}-\d{2}-\d{2}$' or value::date<'1900-01-01'::date
        or value::date > make_date(extract(year from received at time zone 'Europe/Stockholm')::int+10,12,31)
        then return jsonb_build_object('ok',false,'code','manual_reply_invalid_date'); end if;
    elsif k in ('noticePeriod','bindingPeriod') and value !~ '^\d{1,3} (dag|dagar|månad|månader)$' then
      return jsonb_build_object('ok',false,'code','manual_reply_invalid_duration');
    elsif k='terminationFee' then
      if lower(value) in ('ingen','ingen brytavgift') then fee:=0;
      elsif value ~* '^\d+(?:[,.]\d{1,2})?\s*(kr|sek)$' then fee:=replace(regexp_replace(value,'\s*(kr|sek)$','','i'),',','.')::numeric;
      else return jsonb_build_object('ok',false,'code','manual_reply_invalid_fee'); end if;
    elsif k='contractStatus' and lower(value) !~ '^(tills ?vidare|aktivt?|löpande|tidsbundet?|uppsagt?|avslutat?|rörligt|fastpris)$' then
      return jsonb_build_object('ok',false,'code','manual_reply_invalid_contract_status');
    elsif k='cancellationRegistered' and lower(value) !~ '^(ja|nej|registrerad|bekräftad|mottagen|ej registrerad|inte registrerad)$' then
      return jsonb_build_object('ok',false,'code','manual_reply_invalid_cancellation_status');
    end if;
  end loop;
  contract_end := (terms->>'contractEndDate')::date;
  earliest := (terms->>'earliestStartDate')::date;
  deadline := (terms->>'cancellationDeadline')::date;
  effective := (terms->>'effectiveStartDate')::date;
  if (earliest is not null and contract_end is not null and earliest<=contract_end)
    or (deadline is not null and contract_end is not null and deadline>contract_end)
    or (deadline<(received at time zone 'Europe/Stockholm')::date and lower(coalesce(terms->>'cancellationRegistered','')) not in ('ja','registrerad','bekräftad','mottagen'))
    or (current_terms ? 'effectiveStartDate' and (((current_terms->>'effectiveStartDate')::date<(current_terms->>'earliestStartDate')::date) or ((current_terms->>'effectiveStartDate')::date<=(current_terms->>'contractEndDate')::date)))
    or (effective is not null and earliest is null and contract_end is null)
    then return jsonb_build_object('ok',false,'code','manual_reply_contradictory_terms'); end if;
  effective := greatest(effective,(previous#>>'{terms,effectiveStartDate}')::date,earliest,contract_end+1);
  if effective is not null then terms:=terms||jsonb_build_object('effectiveStartDate',effective); end if;
  -- Established facts without a verified automatic predecessor are manual facts.
  -- They must never be silently replaced by a conflicting inbound claim.
  if (contract_end is not null and site->>'current_supplier_contract_end_date' is not null and (site->>'current_supplier_contract_end_date')::date<>contract_end)
    or (terms ? 'noticePeriod' and site->>'current_supplier_notice_period' is not null and site->>'current_supplier_notice_period'<>terms->>'noticePeriod')
    or (terms ? 'contractStatus' and site->>'current_supplier_contract_status' is not null and site->>'current_supplier_contract_status'<>terms->>'contractStatus')
    or (fee is not null and site->>'current_supplier_termination_fee' is not null and (site->>'current_supplier_termination_fee')::numeric<>fee)
    then return jsonb_build_object('ok',false,'code','manual_reply_existing_fact_conflict'); end if;
  -- Serialize the existing normal switches whose metadata is recorded below.
  perform ss.id from public.supplier_switch_requests ss
    where ss.company_id=p_company_id and ss.customer_id=v_customer_id and coalesce(ss.customer_site_id,ss.site_id)=v_site_id
      and ss.request_type='switch' and (ss.site_id is null or ss.site_id=v_site_id) and (ss.customer_site_id is null or ss.customer_site_id=v_site_id)
    order by ss.id for update;
  -- manual_reply_outbound_original_bound is removed: it protected the raised
  -- date. No date changes now, so terms after a bound Z03 are recorded as
  -- information; bound originals are never rewritten (see the update below).
  complete := earliest is not null and coalesce(fee=0,false);
  response_status := case when fee>0 then 'termination_fee' when complete then 'free_to_switch' else 'waiting_response' end;
  snapshot:=jsonb_build_object('version',1,'inboundId',p_inbound_id,'sourceHash',p_payload->>'sourceHash','receivedAt',received,'companyId',p_company_id,'customerId',v_customer_id,'siteId',v_site_id,'requestId',p_request_id,'customerInfoRequestId',ctx#>'{request,metadata,customer_info_request_id}','supplierId',ctx#>'{request,metadata,supplier_id}','supplierActorId',ctx#>'{request,metadata,supplier_actor_id}','supplierContactId',ctx#>'{request,metadata,supplier_contact_id}','powerOfAttorneyId',ctx#>'{request,poa_id}','authorizationDocumentId',ctx#>'{request,metadata,authorization_document_id}','terms',terms,'evidence',evidence,'fieldSources',field_sources,'extracted',p_payload->'extracted');
  missing_fields:='[]'::jsonb;
  if earliest is null then missing_fields:=missing_fields||jsonb_build_array('earliest_supplier_start_date'); end if;
  if fee is null then missing_fields:=missing_fields||jsonb_build_array('termination_fee'); end if;
  result_payload:=snapshot||jsonb_build_object('applied',true,'inbound_id',p_inbound_id,'complete',complete,'responseStatus',response_status,'missingFields',missing_fields);
  update public.customer_sites set
    current_supplier_contract_end_date=coalesce(contract_end,current_supplier_contract_end_date),
    current_supplier_contract_status=coalesce(terms->>'contractStatus',current_supplier_contract_status),
    current_supplier_notice_period=coalesce(terms->>'noticePeriod',current_supplier_notice_period),
    current_supplier_termination_fee=coalesce(fee,current_supplier_termination_fee),
    current_supplier_response_status=response_status,
    -- The status now comes from the reply, so no manual_review reason applies.
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('manual_supplier_terms',snapshot,'current_supplier_review_reason',null),updated_at=now()
    where company_id=p_company_id and customer_id=v_customer_id and id=v_site_id;
  update public.grid_owner_information_requests set status=case when complete then 'completed' else 'manual_response_received' end,
    completed_at=case when complete then now() else null end,next_follow_up_at=case when complete then null else next_follow_up end,received_at=received,
    parsed_payload=result_payload,received_payload=coalesce(received_payload,'{}'::jsonb)||jsonb_build_object('manual_supplier_terms',snapshot),
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('manual_supplier_terms',snapshot),
    last_error_code=null,last_error_message=null,updated_at=now()
    where company_id=p_company_id and id=p_request_id;
  update public.customer_info_requests set status=case when complete then 'ready_for_switch' else 'partially_received' end,
    verified_payload=coalesce(verified_payload,'{}'::jsonb)||jsonb_build_object('manual_supplier_terms',snapshot),
    received_at=received,updated_at=now(),
    blocker_code=case when complete then null else 'supplier_terms_incomplete' end,
    blocker_reason=case when complete then null else 'Leverantörssvaret innehåller verifierade deluppgifter. Ett komplett besked om start och avgifter inväntas.' end,
    blocker_details=case when complete then '{}'::jsonb else jsonb_build_object('manual_supplier_request_id',p_request_id,'inbound_id',p_inbound_id) end,
    next_required_action=case when complete then 'Utvärdera leverantörsbyte genom ordinarie readiness.' else 'Invänta kompletterande avtalsuppgifter.' end
    where company_id=p_company_id and customer_id=v_customer_id and site_id=v_site_id
      and id::text=ctx#>>'{request,metadata,customer_info_request_id}';
  insert into public.customer_operation_events(company_id,customer_id,customer_site_id,event_code,title,message,status,severity,action_required,source,payload,idempotency_key)
    values(p_company_id,v_customer_id,v_site_id,'manual_supplier_terms_applied','Leverantörssvar registrerat','Verifierade avtalsuppgifter har kopplats till rätt kund och anläggning.',case when complete then 'completed' else 'response_received' end,'info',false,'manual_inbound_ingestion',snapshot,'manual-supplier-terms:'||p_inbound_id::text||case when ctx->'batchMember'='true'::jsonb then ':'||p_request_id::text else '' end)
    on conflict(company_id,idempotency_key) where idempotency_key is not null do nothing;
  perform public.gridex_store_manual_reply_application_v2(p_company_id,p_request_id,p_inbound_id,result_payload);
  if effective is not null then
    -- The current supplier's date is recorded, never applied (EU 2026/855).
    update public.supplier_switch_requests ss set
      metadata=coalesce(ss.metadata,'{}'::jsonb)||jsonb_build_object('manual_supplier_terms',snapshot),updated_at=now()
      where ss.company_id=p_company_id and ss.customer_id=v_customer_id and coalesce(ss.customer_site_id,ss.site_id)=v_site_id
        and ss.request_type='switch' and (ss.site_id is null or ss.site_id=v_site_id) and (ss.customer_site_id is null or ss.customer_site_id=v_site_id)
        and ss.status in ('draft','pending','ready','ready_to_send','waiting','waiting_for_start','scheduled')
        and ss.submitted_at is null and ss.completed_at is null and ss.paused_at is null
        and ss.outbound_z03_message_id is null and ss.lifecycle_blocked=false;
  end if;
  return jsonb_build_object('ok',true,'applied',true,'alreadyApplied',false,'complete',complete,'effectiveStartDate',effective,'customerId',v_customer_id,'customerSiteId',v_site_id);
exception when others then
  -- PL/pgSQL exception block rolls back every write in this command.
  return jsonb_build_object('ok',false,'applied',false,'code','manual_reply_transaction_failed');
end $_$;

CREATE OR REPLACE FUNCTION public.gridex_hold_manual_counterparty_reply_v1(p_company_id uuid, p_request_id uuid, p_inbound_id uuid, p_assessment jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $_$
declare
  r public.grid_owner_information_requests%rowtype;
  i public.manual_inbound_messages%rowtype;
  s public.customer_sites%rowtype;
  cir public.customer_info_requests%rowtype;
  source_hash text;
  hold_payload jsonb;
  latest_positive timestamptz;
  previous_hold_received timestamptz;
  blocker text;
begin
  select * into r from public.grid_owner_information_requests where company_id=p_company_id and id=p_request_id for update;
  if not found or r.request_type is distinct from 'current_supplier_contract_information_request'
    then return jsonb_build_object('ok',false,'held',false,'code','counterparty_hold_request_invalid'); end if;
  select * into i from public.manual_inbound_messages where id=p_inbound_id for update;
  source_hash:=i.extracted_payload#>>'{manual_automation,sourceHash}';
  if not found or r.customer_id is null or r.customer_site_id is null
    or i.company_id is distinct from p_company_id or i.request_id is distinct from r.id
    or i.customer_id is distinct from r.customer_id or i.customer_site_id is distinct from r.customer_site_id
    or i.resolution_status is distinct from 'matched'
    or coalesce(i.processing_state,'') not in ('received','normalized','matched','parsed','needs_review')
    or i.extracted_payload->'sender_credible' is distinct from 'true'::jsonb
    or i.extracted_payload#>>'{sender_verification,status}' is distinct from 'verified'
    or i.extracted_payload#>'{sender_verification,version}' is distinct from '1'::jsonb
    or i.extracted_payload#>>'{sender_verification,method}' is distinct from 'dkim'
    or coalesce(i.extracted_payload#>>'{sender_verification,raw_sha256}','') !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(i.extracted_payload#>'{sender_verification,signed_headers}') is distinct from 'array'
    or not (i.extracted_payload#>'{sender_verification,signed_headers}' ? 'from')
    or coalesce(to_jsonb(i)->>'from_email','') !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or lower(trim(to_jsonb(i)->>'from_email')) is distinct from lower(trim(i.extracted_payload#>>'{sender_verification,from_email}'))
    or coalesce(i.extracted_payload#>>'{sender_verification,signing_domain}','')=''
    or source_hash is null or source_hash !~ '^[a-f0-9]{64}$'
    or i.extracted_payload->'manual_reply_structure_requires_review'='true'::jsonb
    or i.extracted_payload->'mime_requires_review'='true'::jsonb
    or coalesce(i.extracted_payload->'customer_identity_review_reasons','[]'::jsonb) is distinct from '[]'::jsonb
    or i.received_at is null
    then return jsonb_build_object('ok',false,'held',false,'code','counterparty_hold_source_unverified'); end if;
  if jsonb_typeof(p_assessment) is distinct from 'object'
    or p_assessment is distinct from i.extracted_payload->'reply_assessment'
    or coalesce(p_assessment->>'outcome','') not in ('rejected','completion_requested')
    or p_assessment->>'intent' is distinct from (case when p_assessment->>'outcome'='rejected' then 'power_of_attorney_rejected' else 'power_of_attorney_completion_requested' end)
    or jsonb_typeof(p_assessment->'reason_codes') is distinct from 'array'
    or jsonb_array_length(p_assessment->'reason_codes') not between 1 and 20
    or jsonb_typeof(p_assessment->'evidence') is distinct from 'array'
    or jsonb_array_length(p_assessment->'evidence') not between 1 and 20
    or jsonb_typeof(p_assessment->'message') is distinct from 'string'
    or length(p_assessment->>'message') not between 1 and 5000
    then return jsonb_build_object('ok',false,'held',false,'code','counterparty_hold_assessment_unverified'); end if;

  select * into s from public.customer_sites where id=r.customer_site_id and company_id=p_company_id and customer_id=r.customer_id for update;
  if not found then return jsonb_build_object('ok',false,'held',false,'code','counterparty_hold_site_invalid'); end if;
  select * into cir from public.customer_info_requests where id::text=r.metadata->>'customer_info_request_id'
    and company_id=p_company_id and customer_id=r.customer_id and site_id=r.customer_site_id and target_party_type='current_supplier' for update;
  if not found or r.grid_owner_id is not null or r.metadata->>'target_party' is distinct from 'current_supplier'
    or r.metadata->>'supplier_id' is distinct from s.current_supplier_id::text
    or cir.verified_payload->>'manual_supplier_request_id' is distinct from r.id::text
    or cir.verified_payload->>'supplier_id' is distinct from s.current_supplier_id::text
    or cir.verified_payload->>'supplier_actor_id' is distinct from r.metadata->>'supplier_actor_id'
    or cir.verified_payload->>'supplier_contact_id' is distinct from r.metadata->>'supplier_contact_id'
    or not exists(select 1 from public.electricity_suppliers es
      join public.platform_market_actors actor on actor.id=es.platform_market_actor_id and actor.status='active' and actor.match_status='verified'
      join public.platform_actor_contacts pc on pc.actor_id=actor.id and pc.id::text=r.metadata->>'supplier_contact_id'
      where es.id=s.current_supplier_id and (es.company_id is null or es.company_id=p_company_id) and es.is_active=true
        and es.platform_market_actor_id::text=r.metadata->>'supplier_actor_id'
        and pc.channel='email' and pc.is_verified=true and pc.verified_at is not null
        and pc.contact_type in ('poa','customer_service','switching','general')
        and lower(trim(pc.email))=lower(trim(r.recipient_email))
        and (pc.valid_from is null or pc.valid_from<=(now() at time zone 'Europe/Stockholm')::date)
        and (pc.valid_to is null or pc.valid_to>=(now() at time zone 'Europe/Stockholm')::date)
        and exists(select 1 from public.platform_actor_roles ar where ar.actor_id=actor.id and ar.is_active=true and ar.actor_role in ('electricity_supplier','supplier')))
    then return jsonb_build_object('ok',false,'held',false,'code','counterparty_hold_current_supplier_changed'); end if;

  if r.metadata#>'{counterparty_reply,requires_review}'='true'::jsonb
    and r.metadata#>>'{counterparty_reply,inbound_id}'=p_inbound_id::text
    then return jsonb_build_object('ok',true,'held',true,'alreadyHeld',true,'customerId',r.customer_id,'customerSiteId',r.customer_site_id); end if;
  if r.status not in ('completed','needs_review','ready_to_send_manual_email','manual_email_queued','manual_email_sent','waiting_manual_response','manual_response_received','manual_response_parsed','sent','waiting_response','received')
    then return jsonb_build_object('ok',false,'held',false,'code','counterparty_hold_request_not_completed'); end if;
  -- Explicit review resolves a source; it does not erase its ordering. A
  -- replay/older callback cannot undo that review, but a new later source can.
  if r.metadata#>>'{counterparty_reply,inbound_id}' is not null then
    select previous.received_at into previous_hold_received from public.manual_inbound_messages previous
      where previous.id::text=r.metadata#>>'{counterparty_reply,inbound_id}' and previous.request_id=r.id
        and previous.company_id=p_company_id and previous.customer_id=r.customer_id and previous.customer_site_id=r.customer_site_id;
    if (previous_hold_received is null and r.metadata#>'{counterparty_reply,requires_review}'='true'::jsonb)
      or (previous_hold_received is not null and i.received_at<=previous_hold_received)
      then return jsonb_build_object('ok',false,'held',false,'code','counterparty_hold_stale_source'); end if;
  end if;
  -- Compare durable source receipt, never completed_at (a processing clock).
  -- A later positive conversation for this same provider also wins over an
  -- older denial addressed to a previous conversation.
  select max(pi.received_at) into latest_positive from public.grid_owner_information_requests pr
    join public.manual_inbound_messages pi on pi.id::text=pr.parsed_payload->>'inbound_id'
      and pi.company_id=pr.company_id and pi.customer_id=pr.customer_id and public.gridex_manual_reply_source_matches_v2(to_jsonb(pi),to_jsonb(pr),false)
    where pr.company_id=p_company_id and pr.customer_id=r.customer_id
      and (pr.customer_site_id=r.customer_site_id or pi.request_id=r.id)
      and pr.request_type='current_supplier_contract_information_request' and pr.parsed_payload->'complete'='true'::jsonb
      and pr.metadata->>'supplier_id'=s.current_supplier_id::text and pi.processing_state='applied'
      and pi.extracted_payload->'sender_credible'='true'::jsonb and pi.extracted_payload#>>'{sender_verification,status}'='verified'
      and public.gridex_manual_reply_application_v2(to_jsonb(pi),to_jsonb(pr))=pr.parsed_payload;
  if latest_positive is not null and i.received_at<=latest_positive
    then return jsonb_build_object('ok',false,'held',false,'code','counterparty_hold_stale_source'); end if;

  blocker:=case when p_assessment->>'outcome'='rejected' then 'current_supplier_poa_rejected' else 'current_supplier_poa_completion_required' end;
  hold_payload:=p_assessment||jsonb_build_object('requires_review',true,'inbound_id',p_inbound_id,'poa_id',r.poa_id,'received_at',i.received_at,'sourceHash',source_hash);
  -- Keep terminal history terminal. Reopening a completed inquiry may collide
  -- with an existing open-site/idempotency index; its authoritative hold flag
  -- blocks proof and physical entry independently of the status projection.
  update public.grid_owner_information_requests set status=case when r.status='completed' then 'completed' else 'needs_review' end,next_follow_up_at=null,received_at=i.received_at,
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('counterparty_reply',hold_payload),
    received_payload=coalesce(received_payload,'{}'::jsonb)||jsonb_build_object('counterparty_reply',hold_payload),
    last_error_code=p_assessment#>>'{reason_codes,0}',last_error_message=left(p_assessment->>'message',500),updated_at=now()
    where company_id=p_company_id and id=r.id;
  -- The manual_review it sets records the current supplier's reason, which is
  -- information and never one of Gridex's own customer checks.
  update public.customer_sites set
    metadata=case when current_supplier_response_status is null or current_supplier_response_status in ('free_to_switch','waiting_response','received','response_received')
      then coalesce(metadata,'{}'::jsonb)||jsonb_build_object('current_supplier_review_reason',blocker) else metadata end,
    current_supplier_response_status=case
      when current_supplier_response_status is null or current_supplier_response_status in ('free_to_switch','waiting_response','received','response_received') then 'manual_review'
      else current_supplier_response_status end,updated_at=now()
    where company_id=p_company_id and customer_id=r.customer_id and id=r.customer_site_id;
  update public.customer_info_requests set status='manual_review_required',blocker_code=blocker,
    blocker_reason=left(p_assessment->>'message',500),blocker_details=jsonb_build_object('manual_supplier_request_id',r.id,'inbound_id',i.id),
    next_required_action='Granska motpartens fullmaktsbesked. Leverantörsbytet fortsätter; nuvarande leverantör har inget veto.',
    verified_payload=coalesce(verified_payload,'{}'::jsonb)||jsonb_build_object('counterparty_reply',hold_payload),updated_at=now()
    where company_id=p_company_id and customer_id=r.customer_id and site_id=r.customer_site_id and id=cir.id;
  -- The current supplier has no veto (EU 2026/855 III.1 steg 1.4): its PoA
  -- denial is recorded on untouched normal-switch projections as information
  -- and never pauses them. Sent/submitted rows, cancellation flows and
  -- immutable market originals are not rewritten.
  update public.supplier_switch_requests ss set
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('manual_counterparty_hold',hold_payload),updated_at=now()
    where ss.company_id=p_company_id and ss.customer_id=r.customer_id and coalesce(ss.customer_site_id,ss.site_id)=r.customer_site_id
      and (ss.site_id is null or ss.site_id=r.customer_site_id) and (ss.customer_site_id is null or ss.customer_site_id=r.customer_site_id)
      and ss.request_type='switch' and coalesce(ss.prodat_variant,'L')='L' and coalesce(ss.prodat_reason,'Z22')='Z22'
      and ss.status in ('draft','queued','manual_followup_required') and ss.submitted_at is null and ss.completed_at is null
      and ss.outbound_z03_message_id is null and ss.lifecycle_blocked=false;
  update public.manual_inbound_messages set processing_state='needs_review',extracted_payload=jsonb_set(extracted_payload,'{manual_automation}',
    coalesce(extracted_payload->'manual_automation','{}'::jsonb)||jsonb_build_object('counterparty_hold',hold_payload))
    where id=i.id and company_id=p_company_id and request_id=r.id;
  insert into public.customer_operation_events(company_id,customer_id,customer_site_id,event_code,title,message,status,severity,action_required,source,payload,idempotency_key)
    values(p_company_id,r.customer_id,r.customer_site_id,p_assessment->>'intent','Motpartens fullmaktsbesked kräver granskning',left(p_assessment->>'message',500),
      'needs_review','warning',true,'manual_inbound_ingestion',jsonb_build_object('request_id',r.id,'inbound_id',i.id,'reason_codes',p_assessment->'reason_codes'),
      'manual-counterparty-reply:'||i.id::text)
    on conflict(company_id,idempotency_key) where idempotency_key is not null do nothing;
  return jsonb_build_object('ok',true,'held',true,'alreadyHeld',false,'customerId',r.customer_id,'customerSiteId',r.customer_site_id);
end $_$;

REVOKE ALL ON FUNCTION public.gridex_guard_manual_supplier_transport_entry_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_apply_manual_commercial_reply_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.gridex_apply_manual_commercial_reply_v1(uuid, uuid, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_hold_manual_counterparty_reply_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.gridex_hold_manual_counterparty_reply_v1(uuid, uuid, uuid, jsonb) TO service_role;

DROP TRIGGER IF EXISTS gridex_manual_supplier_start_floor_v1 ON public.supplier_switch_requests;
DROP FUNCTION IF EXISTS public.gridex_guard_manual_supplier_start_floor_v1();

COMMIT;
