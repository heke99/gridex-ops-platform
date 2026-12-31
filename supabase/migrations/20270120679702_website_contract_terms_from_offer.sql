-- AVT-037. Webbavtalets bindningstid och uppsägningstid hämtas från det valda låsta prisalternativet.
-- Ett annat värde i anropet nekas.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $patch$
DECLARE
  target regprocedure:='public.gridex_create_website_customer_contract(uuid,jsonb,text)'::regprocedure;
  definition text:=replace(pg_get_functiondef(target),E'\r','');
  edit text[];
BEGIN
  FOREACH edit SLICE 1 IN ARRAY ARRAY[
    ARRAY[E'  v_contract_id uuid:=gen_random_uuid();\nbegin',
          E'  v_contract_id uuid:=gen_random_uuid();\n  v_binding_months integer;\n  v_notice_months integer;\nbegin'],
    ARRAY[E'  insert into public.customer_contracts(',
$code$  select o.binding_months,o.notice_months into v_binding_months,v_notice_months
  from public.contract_price_options o
  where o.company_id=p_company_id and o.contract_publication_version_id=v_publication.id
    and o.option_reference=nullif(p_contract_payload->>'price_option_reference','');
  if not found then v_binding_months:=v_offer.binding_months; v_notice_months:=v_offer.notice_months; end if;
  if (nullif(p_contract_payload->>'binding_months','') is not null
      and (p_contract_payload->>'binding_months')::integer<>coalesce(v_binding_months,0))
     or (nullif(p_contract_payload->>'notice_months','') is not null
      and (p_contract_payload->>'notice_months')::integer<>coalesce(v_notice_months,0)) then
    raise exception using errcode='23514',message='website_contract_terms_differ_from_offer';
  end if;

  insert into public.customer_contracts($code$],
    ARRAY[$code$nullif(p_contract_payload->>'binding_months','')::integer,nullif(p_contract_payload->>'notice_months','')::integer,
    nullif(p_contract_payload->>'campaign_code','')$code$,
$code$v_binding_months,v_notice_months,
    nullif(p_contract_payload->>'campaign_code','')$code$]
  ] LOOP
    IF (length(definition)-length(replace(definition,edit[1],'')))/length(edit[1])<>1 THEN
      RAISE EXCEPTION 'website_contract_predecessor_changed';
    END IF;
    definition:=replace(definition,edit[1],edit[2]);
  END LOOP;
  EXECUTE definition;
END
$patch$;
COMMIT;
