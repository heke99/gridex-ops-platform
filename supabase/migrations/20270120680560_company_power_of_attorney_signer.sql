-- Ägarbeslut 2026-12-31: ett företag eller en förening kan lämna fullmakt via signeringslänken. Varje bolag väljer själv
-- om undertecknarens intyg räcker eller om personalen kontrollerar behörigheten innan fullmakten används. Privatpersoner påverkas inte.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.patch_function(target regprocedure,edits text[]) RETURNS void LANGUAGE plpgsql AS $$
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

ALTER TABLE public.companies ADD COLUMN signer_authority_mode text NOT NULL DEFAULT 'accept_statement'
  CONSTRAINT companies_signer_authority_mode_check CHECK (signer_authority_mode IN ('accept_statement','company_checks_first'));
COMMENT ON COLUMN public.companies.signer_authority_mode IS 'Hur bolaget hanterar behörigheten hos den som skriver under för ett företag: godta intyget, eller kontrollera själva innan fullmakten används.';

CREATE FUNCTION public.gridex_set_signer_authority_mode_v1(p_company_id uuid,p_actor_user_id uuid,p_mode text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
declare v_before text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501',message='signer_authority_service_role_required';
  end if;
  if public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'contracts.write') is not true then
    raise exception using errcode='42501',message='signer_authority_forbidden';
  end if;
  if coalesce(p_mode,'') not in ('accept_statement','company_checks_first') then
    raise exception using errcode='22023',message='signer_authority_mode_invalid';
  end if;
  select signer_authority_mode into v_before from public.companies where id=p_company_id for update;
  if not found then raise exception using errcode='P0002',message='signer_authority_company_not_found'; end if;
  if v_before=p_mode then return false; end if;
  update public.companies set signer_authority_mode=p_mode where id=p_company_id;
  insert into public.audit_logs(company_id,actor_user_id,actor_type,entity_type,entity_id,action,previous_status,new_status)
  values(p_company_id,p_actor_user_id,'user','company',p_company_id::text,'signer_authority_mode_changed',v_before,p_mode);
  return true;
end $$;
REVOKE ALL ON FUNCTION public.gridex_set_signer_authority_mode_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_set_signer_authority_mode_v1(uuid,uuid,text) TO service_role;

-- Intyget sparas på länken före signeringen och fryses sedan i avtalets signerade underlag. Texten måste vara den som visas.
CREATE FUNCTION public.gridex_record_company_signer_v1(p_token_hash text,p_name text,p_role text,p_statement text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
declare r public.customer_contract_signature_requests%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501',message='signature_service_role_required';
  end if;
  if length(btrim(coalesce(p_name,''))) not between 3 and 200 or length(btrim(coalesce(p_role,''))) not between 2 and 100
    or p_statement is distinct from 'Jag har rätt att skriva under för företaget' then
    raise exception using errcode='22023',message='poa_authorized_business_signer_required';
  end if;
  select * into r from public.customer_contract_signature_requests where token_hash=p_token_hash for update;
  if not found then raise exception using errcode='P0002',message='signature_link_not_found'; end if;
  if r.used_at is not null then return; end if;
  if r.revoked_at is not null then raise exception using errcode='55000',message='signature_link_revoked'; end if;
  if r.expires_at<=clock_timestamp() then raise exception using errcode='55000',message='signature_link_expired'; end if;
  if not exists(select 1 from public.customers c where c.id=r.customer_id and c.company_id=r.company_id and coalesce(c.customer_type,'private')<>'private') then
    raise exception using errcode='23514',message='company_signer_private_customer';
  end if;
  update public.customer_contract_signature_requests set metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('company_signer',
    jsonb_build_object('name',btrim(p_name),'role',btrim(p_role),'statement',p_statement,'stated_at',clock_timestamp()))
  where id=r.id and company_id=r.company_id;
end $$;
REVOKE ALL ON FUNCTION public.gridex_record_company_signer_v1(text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_company_signer_v1(text,text,text,text) TO service_role;

SELECT pg_temp.patch_function('public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)',ARRAY[
  ARRAY[$a$  v_site_id uuid;
begin$a$,$b$  v_site_id uuid;
  v_company_signer jsonb;
  v_signer_check boolean := false;
begin$b$],
  ARRAY[$a$      raise exception using errcode='22023',message='poa_authorized_business_signer_required';
    end if;
    v_signer_name:=coalesce($a$,$b$      -- Intyget ska finnas på samma länk. Bolagets val fryses tillsammans med det.
      v_company_signer:=v_request.metadata->'company_signer';
      if nullif(btrim(v_company_signer->>'name'),'') is null or nullif(btrim(v_company_signer->>'role'),'') is null
        or v_company_signer->>'statement' is distinct from 'Jag har rätt att skriva under för företaget' then
        raise exception using errcode='22023',message='poa_authorized_business_signer_required';
      end if;
      v_signer_check:=v_company.signer_authority_mode is distinct from 'accept_statement';
      v_company_signer:=v_company_signer||jsonb_build_object('authority_mode',v_company.signer_authority_mode);
    end if;
    v_signer_name:=coalesce(case when v_company_signer is not null then nullif(btrim(v_customer.company_name),'') end,$b$],
  ARRAY[$a$    v_signer_identity:=coalesce($a$,$b$    v_signer_identity:=coalesce(case when v_company_signer is not null then coalesce(nullif(btrim(v_customer.org_number),''),nullif(btrim(v_customer.organization_number),'')) end,$b$],
  ARRAY[$a$'request_evidence',jsonb_build_object('ip_address',p_signer_ip,'ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000)));$a$,
    $b$'request_evidence',jsonb_build_object('ip_address',p_signer_ip,'ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000)))
      ||case when v_company_signer is null then '{}'::jsonb else jsonb_build_object('company_signer',v_company_signer) end;$b$],
  ARRAY[$a$      'supplier_switch','signed',v_accepted_at,$a$,$b$      'supplier_switch',case when v_signer_check then 'pending_verification' else 'signed' end,v_accepted_at,$b$],
  ARRAY[$a$jsonb_build_object('online_signature_archive_pending',true,'signature_request_id',v_request.id));$a$,
    $b$jsonb_build_object('online_signature_archive_pending',true,'signature_request_id',v_request.id)
        ||case when v_signer_check then jsonb_build_object('poa_verification',jsonb_build_object('rule','company_signer_v1',
          'status','pending_verification','reasons',jsonb_build_array('signer_authority_unverified'),'assessed_at',v_accepted_at)) else '{}'::jsonb end);$b$],
  ARRAY[$a$        v_scope,'active',true,v_valid_from,$a$,
    $b$        v_scope,case when v_signer_check then 'pending_verification' else 'active' end,not v_signer_check,v_valid_from,$b$],
  ARRAY[$a$  -- Signed-trigger enqueue and this hold commit atomically.$a$,$b$  if v_signer_check then
    insert into public.customer_operation_tasks(company_id,customer_id,site_id,task_type,status,priority,title,description,metadata)
    values(v_contract.company_id,v_contract.customer_id,v_site_id,'poa_signer_authority','open','high','Kontrollera vem som får skriva under för företaget',
      'Fullmakten är undertecknad av '||(v_company_signer->>'name')||' ('||(v_company_signer->>'role')||'). Kontrollera att personen får skriva under för företaget. Bytet väntar tills du har markerat kontrollen som klar.',
      jsonb_build_object('eventKey',v_poa_id,'power_of_attorney_id',v_poa_id,'contract_id',v_contract.id));
  end if;
  -- Signed-trigger enqueue and this hold commit atomically.$b$],
  ARRAY[$a$      else 'Fullmaktens privata PDF$a$,$b$      when v_signer_check then 'Kontrollera att undertecknaren får skriva under för företaget. Bytet väntar på den kontrollen.'
      else 'Fullmaktens privata PDF$b$]
]);

-- När personalen har bestämt sig: godkänd fullmakt börjar gälla och arkiveras av det vanliga jobbet, som sedan släpper bytet.
CREATE FUNCTION public.gridex_finish_company_signer_check_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
begin
  if new.status='signed' then
    update public.power_of_attorney_scopes set status='active',is_active=true,valid_to=new.valid_to,updated_at=now()
      where company_id=new.company_id and power_of_attorney_id=new.id;
  end if;
  update public.customer_operation_jobs set
      status=case when new.status='signed' then status else 'needs_review' end,
      review_reason_code=case when new.status='signed' then review_reason_code else 'poa_not_granted' end,
      last_error=case when new.status='signed' then 'Behörigheten är kontrollerad. Fullmaktens PDF förbereds, sedan fortsätter bytet.'
        else 'Fullmakten godtogs inte. Bytet behöver en ny fullmakt från någon som får skriva under för företaget.' end,
      updated_at=now()
    where company_id=new.company_id and customer_id=new.customer_id and job_type='start_supplier_switch'
      and status='blocked' and review_reason_code='poa_archive_pending' and payload->>'online_poa_id'=new.id::text;
  update public.customer_operation_tasks set status='done',resolved_at=now(),updated_at=now()
    where company_id=new.company_id and customer_id=new.customer_id and task_type='poa_signer_authority'
      and metadata->>'power_of_attorney_id'=new.id::text and status in ('open','in_progress','blocked','action_required');
  return null;
end $$;
REVOKE ALL ON FUNCTION public.gridex_finish_company_signer_check_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_finish_company_signer_check AFTER UPDATE OF status ON public.powers_of_attorney FOR EACH ROW
  WHEN (old.source='ops_online_signature' AND old.status='pending_verification' AND new.status IS DISTINCT FROM old.status)
  EXECUTE FUNCTION public.gridex_finish_company_signer_check_v1();

CREATE FUNCTION public.gridex_refuse_company_signer_v1(p_company_id uuid,p_actor_user_id uuid,p_power_of_attorney_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
declare v_customer uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501',message='company_signer_service_role_required';
  end if;
  if public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.write') is not true then
    raise exception using errcode='42501',message='company_signer_forbidden';
  end if;
  update public.powers_of_attorney set status='revoked',revoked_at=clock_timestamp(),updated_by=p_actor_user_id
    where id=p_power_of_attorney_id and company_id=p_company_id and source='ops_online_signature' and status='pending_verification'
    returning customer_id into v_customer;
  if not found then raise exception using errcode='P0002',message='company_signer_not_waiting'; end if;
  insert into public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
  values(p_company_id,p_actor_user_id,'power_of_attorney',p_power_of_attorney_id::text,'power_of_attorney.company_signer_refused',
    jsonb_build_object('status','pending_verification'),jsonb_build_object('status','revoked'),jsonb_build_object('customer_id',v_customer));
end $$;
REVOKE ALL ON FUNCTION public.gridex_refuse_company_signer_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_refuse_company_signer_v1(uuid,uuid,uuid) TO service_role;

DROP FUNCTION pg_temp.patch_function(regprocedure,text[]);
COMMIT;
