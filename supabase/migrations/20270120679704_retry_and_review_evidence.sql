-- PROD-153: samma kundbeslut ger ett ärende. PROD-84: personalen kan starta om bekräftelsen av ett signerat avtal.
-- Webbavtalet får bara peka på ett erbjudande i det egna bolaget.
-- AVT-084: granskningen av ett osäkert mejl visar vem som granskade. Mätpunktens status före bytet läses före aktiveringen.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.patch_function(target regprocedure,edits text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text:=replace(pg_get_functiondef(target),E'\r',''); edit text[];
BEGIN
  FOREACH edit SLICE 1 IN ARRAY edits LOOP
    IF (length(definition)-length(replace(definition,edit[1],'')))/length(edit[1])<>1 THEN
      RAISE EXCEPTION 'predecessor_changed: %: %',target,left(edit[1],60);
    END IF;
    definition:=replace(definition,edit[1],edit[2]);
  END LOOP;
  EXECUTE definition;
END $$;

CREATE UNIQUE INDEX customer_cases_operation_key_uidx ON public.customer_cases (company_id,(metadata->>'operation_key'))
  WHERE metadata->>'operation_key' IS NOT NULL;

-- Aktiveringen uppdaterar kundkortet (20270120679700). Läs därför mätpunkten före den.
SELECT pg_temp.patch_function('public.gridex_finalize_supplier_switch_v1(uuid,uuid,uuid,jsonb)',ARRAY[
  ARRAY[$a$  select count(*), jsonb_agg(to_jsonb(effect))$a$,$b$  if v_request.metering_point_id is not null then
    select * into v_point_before
    from public.metering_points
    where id = v_request.metering_point_id and company_id = p_company_id
    for update;
  end if;

  select count(*), jsonb_agg(to_jsonb(effect))$b$],
  ARRAY[$a$  if v_request.metering_point_id is not null then
    select * into v_point_before
    from public.metering_points
    where id = v_request.metering_point_id and company_id = p_company_id
    for update;
    if found then
      update public.metering_points$a$,$b$  if v_point_before.id is not null then
      update public.metering_points$b$],
  ARRAY[$a$      returning * into v_point_after;
    end if;
  end if;$a$,$b$      returning * into v_point_after;
  end if;$b$]
]);

-- Ett okänt eller annat bolags erbjudande sparades tidigare på avtalet utan prövning.
SELECT pg_temp.patch_function('public.gridex_create_website_customer_contract(uuid,jsonb,text)',ARRAY[
  ARRAY[$a$  select o.binding_months,o.notice_months into v_binding_months,v_notice_months$a$,
    $b$  if nullif(p_contract_payload->>'contract_offer_id','') is not null and not exists(select 1 from public.contract_offers offer
      where offer.id=(p_contract_payload->>'contract_offer_id')::uuid and offer.company_id=p_company_id) then
    raise exception using errcode='P0002',message='contract_offer_not_found_for_tenant';
  end if;

  select o.binding_months,o.notice_months into v_binding_months,v_notice_months$b$]
]);

-- Bolagets juridiska text och profil ändras bara av plattformens administratör. Tidigare prövade bara appen det.
SELECT pg_temp.patch_function('public.gridex_create_tenant_legal_override(uuid,text,text,text,text,text,boolean,uuid)',ARRAY[
  ARRAY[$a$  if not exists(select 1 from public.companies where id=p_company_id) then$a$,
    $b$  if public.canonical_actor_is_platform_admin(p_actor_user_id) is not true then
    raise exception using errcode='42501',message='tenant_legal_actor_forbidden';
  end if;
  if not exists(select 1 from public.companies where id=p_company_id) then$b$]
]);
SELECT pg_temp.patch_function('public.gridex_review_company_legal_profile_v2(uuid,uuid,text)',ARRAY[
  ARRAY[$a$  perform 1 from public.companies where id=p_company_id for update;$a$,
    $b$  if public.canonical_actor_is_platform_admin(p_actor_user_id) is not true then
    raise exception using errcode='42501',message='tenant_legal_actor_forbidden';
  end if;
  perform 1 from public.companies where id=p_company_id for update;$b$]
]);

ALTER TABLE public.manual_email_outbox ADD COLUMN delivery_reviewed_by uuid;
COMMENT ON COLUMN public.manual_email_outbox.delivery_reviewed_by IS 'Personen som senast granskade en osäker leverans och köade mejlet igen.';
SELECT pg_temp.patch_function('public.gridex_email_review_attempt_v1()',ARRAY[
  ARRAY[$a$            'delivery_review_id', OLD.delivery_review_id,$a$,$b$            'delivery_review_id', OLD.delivery_review_id,
            'reviewed_by', NEW.delivery_reviewed_by,
            'reviewed_at', now(),$b$]
]);

CREATE FUNCTION public.gridex_retry_contract_confirmation_v1(p_company_id uuid,p_contract_id uuid,p_request_id uuid,p_actor_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
declare
  d public.customer_contract_confirmation_deliveries%rowtype;
  v_previous_marker text:=coalesce(current_setting('gridex.confirmation_advance',true),'');
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501',message='confirmation_service_role_required';
  end if;
  if public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'contracts.write') is not true then
    raise exception using errcode='42501',message='confirmation_retry_forbidden';
  end if;
  select * into d from public.customer_contract_confirmation_deliveries
    where company_id=p_company_id and customer_contract_id=p_contract_id and signature_request_id=p_request_id for update;
  if not found then raise exception using errcode='23514',message='confirmation_binding_invalid'; end if;
  if d.state<>'failed' then return false; end if;
  -- Samma spärr som jobbets egen övergång; markören gäller bara den här raden.
  perform set_config('gridex.confirmation_advance',jsonb_build_array(d.id,d.company_id,d.customer_contract_id,d.signature_request_id,'claim')::text,true);
  update public.customer_contract_confirmation_deliveries
    set state='pending',attempts=0,next_attempt_at=now(),updated_at=now() where id=d.id;
  perform set_config('gridex.confirmation_advance',v_previous_marker,true);
  insert into public.audit_logs(company_id,actor_user_id,actor_type,entity_type,entity_id,resource_type,resource_id,action,
    previous_status,new_status,request_id,correlation_id,metadata)
  values(p_company_id,p_actor_user_id,'user','customer_contract',p_contract_id::text,'customer_contract',p_contract_id::text,
    'contract_confirmation_retry_requested','failed','pending',gen_random_uuid()::text,p_request_id::text,
    jsonb_build_object('attempts',d.attempts,'last_error',d.last_error));
  return true;
end $$;
REVOKE ALL ON FUNCTION public.gridex_retry_contract_confirmation_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_retry_contract_confirmation_v1(uuid,uuid,uuid,uuid) TO service_role;

DROP FUNCTION pg_temp.patch_function(regprocedure,text[]);
COMMIT;
