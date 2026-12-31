-- New acceptances only. Never recalculate or rewrite a signed agreement.
CREATE FUNCTION gridex_production_settings.order_terms_v1(company uuid, created timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET timezone TO 'UTC' AS $$
DECLARE
 t gridex_production_settings.term_versions%rowtype;
 company_name text; model jsonb; receipt jsonb; examples text; choice text;
 payment constant jsonb:=jsonb_build_object('version','payment_obligation_v1',
   'text','Jag godkänner att beställningen av el innebär att jag blir betalningsskyldig enligt avtalet.',
   'button','Beställ el med betalningsskyldighet');
BEGIN
 SELECT * INTO t FROM gridex_production_settings.term_versions v
 WHERE v.company_id=company AND v.kind='receipt_terms' AND v.created_at<=created
   AND v.valid_from<=gridex_production_settings.stockholm_day_v1(created)
 ORDER BY v.sequence_number DESC LIMIT 1;
 IF t.id IS NULL THEN RETURN jsonb_build_object('payment_obligation',payment); END IF;
 SELECT nullif(btrim(legal_name),'') INTO company_name FROM public.companies WHERE id=company;
 -- Deliberate allowlist. Never publish approvers, labels or internal notes.
 SELECT jsonb_object_agg(k,v) INTO model FROM jsonb_each(t.price_model) e(k,v) WHERE k IN
   ('kind','adjustmentOrePerKwh','fixedOrePerKwh','monthlyFeeSekExVat','monthlyFeePartialMonth','negativePrice','sharedUnusedCompensated');
 IF company_name IS NULL OR nullif(btrim(t.terms_text),'') IS NULL OR
    (model->>'kind' IN ('quarter_hour','fixed') AND
     model->>'negativePrice' IN ('floor_zero','pay_negative_spot_only') AND
     (model->>'adjustmentOrePerKwh') ~ '^-?[0-9]{1,7}([.][0-9]{1,6})?$' AND
     (model->>'monthlyFeeSekExVat') ~ '^[0-9]{1,7}([.][0-9]{1,6})?$') IS NOT TRUE THEN
   RAISE EXCEPTION 'production_receipt_order_incomplete';
 END IF;
 IF model->>'kind'='quarter_hour' AND (model->>'adjustmentOrePerKwh')::numeric=-2
     AND (model->>'monthlyFeeSekExVat')::numeric=0 THEN
   examples:='Exempel för 1 kWh under en kvart, exklusive moms. Vid spotpriset 50 öre får du 48 öre efter avdraget på 2 öre. Vid 2, 1 eller 0 öre får du 0 öre. Vid −10 öre får du 0 öre och betalar inget om du inte väljer att betala vid negativa spotpriser.';
   IF model->>'negativePrice'='pay_negative_spot_only' THEN
     IF length(btrim(coalesce(t.price_model->>'accountingApproval',''))) NOT BETWEEN 2 AND 200 THEN
       RAISE EXCEPTION 'production_receipt_approval_missing';
     END IF;
     choice:='Jag godkänner att jag vid negativt spotpris betalar för den el jag matar in. Jag betalar beloppet som spotpriset är under noll, utan ytterligare avdrag. Vid −10 öre betalar jag 10 öre per kWh exklusive moms på elfakturan. Valet är frivilligt. Utan mitt godkännande är ersättningen aldrig under 0 öre.';
   ELSE
     examples:=replace(examples,' om du inte väljer att betala vid negativa spotpriser','');
   END IF;
 ELSIF model->>'negativePrice'='pay_negative_spot_only' THEN
   RAISE EXCEPTION 'production_receipt_order_unsupported_price';
 END IF;
 receipt:=jsonb_strip_nulls(jsonb_build_object('id',t.id,'sequence_number',t.sequence_number::text,
   'valid_from',t.valid_from,'created_at',t.created_at,'terms_text',replace(t.terms_text,'[Bolagets namn]',company_name),
   'price_model',model,'examples',examples,'optional_payment',choice));
 RETURN jsonb_build_object('payment_obligation',payment,'production_receipt_terms',
   receipt||jsonb_build_object('sha256',encode(sha256(convert_to(receipt::text,'UTF8')),'hex')));
END $$;
REVOKE ALL ON FUNCTION gridex_production_settings.order_terms_v1(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Verify exactly the version, wording, price and independent opt-in inside the
-- immutable signature. An absent, inconsistent or old decision grants nothing.
CREATE FUNCTION gridex_production_settings.accepted_spot_payment_v1(ct public.customer_contracts,term_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' SET timezone TO 'UTC' AS $$
DECLARE
 snapshot jsonb:=ct.signature_snapshot;
 r jsonb:=snapshot->'production_receipt_terms';
BEGIN
 RETURN coalesce(ct.signed_at IS NOT NULL AND ct.energy_direction='consumption'
   AND snapshot->>'schema' IN ('gridex_online_contract_signature_v2','gridex_website_contract_signature_v2')
   AND snapshot->>'company_id'=ct.company_id::text AND snapshot->>'customer_id'=ct.customer_id::text
   AND snapshot->>'contract_id'=ct.id::text
   AND ct.signature_snapshot_sha256=encode(sha256(convert_to(snapshot::text,'UTF8')),'hex')
   AND r->>'id'=term_id::text AND r->'accepted'='true'::jsonb
   AND r->>'accepted_at'=snapshot#>>'{payment_obligation,accepted_at}'
   AND snapshot#>'{payment_obligation,accepted}'='true'::jsonb
   AND r#>>'{price_model,negativePrice}'='pay_negative_spot_only'
   AND length(r->>'optional_payment')>0
   AND (r-'accepted'-'accepted_at')=gridex_production_settings.order_terms_v1(ct.company_id,ct.created_at)->'production_receipt_terms'
   AND isfinite((r->>'accepted_at')::timestamptz) AND (r->>'accepted_at')::timestamptz<=ct.signed_at
   AND r->>'sha256'=encode(sha256(convert_to((r-'sha256'-'accepted'-'accepted_at')::text,'UTF8')),'hex')
   AND EXISTS(SELECT FROM gridex_production_settings.term_versions v
     WHERE v.company_id=ct.company_id AND v.kind='receipt_terms' AND v.id=term_id
       AND v.created_at<=ct.created_at AND v.valid_from<=gridex_production_settings.stockholm_day_v1(ct.created_at)
       AND v.sequence_number::text=r->>'sequence_number' AND v.price_model->>'negativePrice'='pay_negative_spot_only'),false);
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_production_settings.accepted_spot_payment_v1(public.customer_contracts,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- This offer has already passed the website publication and tenant checks.
-- Recheck the corporate boundary independently before returning public wording.
CREATE FUNCTION public.gridex_website_order_terms_v1(p_company_id uuid,p_offer_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR NOT EXISTS(
   SELECT FROM public.public_contract_offers WHERE company_id=p_company_id AND id=p_offer_id
     AND customer_type IN ('private','both') AND energy_direction='consumption'
     AND is_public AND NOT is_archived AND publication_status='published') THEN
   RAISE EXCEPTION 'order_offer_unavailable' USING ERRCODE='42501';
 END IF;
 RETURN gridex_production_settings.order_terms_v1(p_company_id,clock_timestamp());
END $$;
REVOKE ALL ON FUNCTION public.gridex_website_order_terms_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_website_order_terms_v1(uuid,uuid) TO service_role;

CREATE FUNCTION gridex_production_settings.bind_order_v1(
 ct public.customer_contracts, answer jsonb, instant timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET timezone TO 'UTC' AS $$
DECLARE
 offer jsonb; summary jsonb; chosen jsonb; opt_in boolean;
BEGIN
 IF ct.energy_direction IS DISTINCT FROM 'consumption' OR NOT EXISTS(
   SELECT FROM public.customers WHERE id=ct.customer_id AND company_id=ct.company_id AND coalesce(customer_type,'private')='private') THEN
   IF answer IS NOT NULL THEN RAISE EXCEPTION 'order_offer_unavailable'; END IF;
   RETURN '{}'::jsonb;
 END IF;
 PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(ct.company_id));
 offer:=gridex_production_settings.order_terms_v1(ct.company_id,ct.created_at);
 IF isfinite(instant) IS NOT TRUE OR answer->'payment_obligation' IS DISTINCT FROM
    jsonb_build_object('accepted',true,'version',offer#>>'{payment_obligation,version}') THEN
   RAISE EXCEPTION 'payment_obligation_required' USING ERRCODE='23514';
 END IF;
 summary:=offer->'production_receipt_terms';
 chosen:=answer->'production_receipt_terms';
 IF summary IS NULL THEN
   IF chosen IS NOT NULL THEN RAISE EXCEPTION 'receipt_version_changed' USING ERRCODE='40001'; END IF;
 ELSE
   opt_in:=coalesce(chosen->'accepted'='true'::jsonb,false);
   IF chosen IS DISTINCT FROM jsonb_build_object('id',summary->>'id','sha256',summary->>'sha256','accepted',opt_in)
      OR (opt_in AND NOT (summary ? 'optional_payment')) THEN
     RAISE EXCEPTION 'receipt_version_changed' USING ERRCODE='40001';
   END IF;
   offer:=jsonb_set(offer,'{production_receipt_terms}',summary||
     jsonb_build_object('accepted',opt_in,'accepted_at',CASE WHEN opt_in THEN instant END));
 END IF;
 RETURN jsonb_set(offer,'{payment_obligation}',offer->'payment_obligation'||jsonb_build_object('accepted',true,'accepted_at',instant));
END $$;
REVOKE ALL ON FUNCTION gridex_production_settings.bind_order_v1(public.customer_contracts,jsonb,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_finalize_customer_contract_signature_v4(
 p_token_hash text, p_signed_ip_hash text, p_signed_user_agent text, p_signer_ip text, p_poa_accepted boolean,
 p_poa_scopes text[], p_poa_terms_version text, p_requested_method text, p_order_confirmation jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 r public.customer_contract_signature_requests%rowtype;
 ct public.customer_contracts%rowtype;
 evidence jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'signature_service_role_required' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT r FROM public.customer_contract_signature_requests WHERE token_hash=p_token_hash;
 PERFORM id FROM public.companies WHERE id=r.company_id FOR SHARE;
 SELECT * INTO STRICT ct FROM public.customer_contracts WHERE id=r.customer_contract_id AND company_id=r.company_id FOR UPDATE;
 SELECT * INTO STRICT r FROM public.customer_contract_signature_requests WHERE token_hash=p_token_hash
   AND company_id=ct.company_id AND customer_contract_id=ct.id AND customer_id=ct.customer_id FOR UPDATE;
 IF r.used_at IS NULL THEN
   IF r.metadata ? 'accepted_order' THEN
     IF r.metadata->'order_answer' IS DISTINCT FROM p_order_confirmation THEN RAISE EXCEPTION 'receipt_version_changed' USING ERRCODE='40001'; END IF;
   ELSE
     IF EXISTS(SELECT FROM gridex_ediel_readiness.waiting_new_business w WHERE w.company_id=ct.company_id
        AND w.customer_contract_id=ct.id AND w.action='contract_sign' AND w.finished_at IS NULL) THEN
       RAISE EXCEPTION 'order_already_waiting';
     END IF;
     evidence:=gridex_production_settings.bind_order_v1(ct,p_order_confirmation,clock_timestamp());
     UPDATE public.customer_contract_signature_requests SET metadata=metadata||
       jsonb_build_object('accepted_order',evidence,'order_answer',p_order_confirmation) WHERE id=r.id AND company_id=ct.company_id;
   END IF;
 END IF;
 IF p_requested_method IS NOT NULL THEN
   RETURN public.gridex_finalize_customer_contract_signature_v3(p_token_hash,p_signed_ip_hash,p_signed_user_agent,
     p_signer_ip,p_poa_accepted,p_poa_scopes,p_poa_terms_version,p_requested_method);
 END IF;
 RETURN public.gridex_finalize_customer_contract_signature_v2(p_token_hash,p_signed_ip_hash,p_signed_user_agent,
   p_signer_ip,p_poa_accepted,p_poa_scopes,p_poa_terms_version);
END $$;
REVOKE ALL ON FUNCTION public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb) TO service_role;

DO $order$
DECLARE definition text; anchor text;
BEGIN
 definition:=pg_get_functiondef('public.gridex_get_customer_contract_signature_receipt_v1(text)'::regprocedure);
 anchor:='  return jsonb_build_object(';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_order_receipt'; END IF;
 EXECUTE replace(definition,anchor,anchor||$insert$
    'order_terms',CASE WHEN v_request.used_at IS NULL AND v_contract.signed_at IS NULL
      AND v_contract.energy_direction='consumption' AND coalesce(v_customer.customer_type,'private')='private'
      THEN gridex_production_settings.order_terms_v1(v_contract.company_id,v_contract.created_at) END,
$insert$);
 definition:=pg_get_functiondef('public.gridex_finalize_customer_contract_signature_v2(text,text,text,text,boolean,text[],text)'::regprocedure);
 anchor:=' BEGIN'||chr(10)||'  RETURN public.gridex_finalize_signature_before_new_business_v1(';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_order_guard'; END IF;
 EXECUTE replace(definition,anchor,$insert$
 IF EXISTS(SELECT FROM public.customer_contract_signature_requests req
     JOIN public.customer_contracts ct ON ct.id=req.customer_contract_id AND ct.company_id=req.company_id
     JOIN public.customers c ON c.company_id=ct.company_id AND c.id=ct.customer_id
     WHERE req.token_hash=p_token_hash AND req.used_at IS NULL AND ct.signed_at IS NULL
     AND ct.energy_direction='consumption' AND coalesce(c.customer_type,'private')='private'
     AND req.metadata#>'{accepted_order,payment_obligation,accepted}' IS DISTINCT FROM 'true'::jsonb) THEN
    RAISE EXCEPTION 'payment_obligation_required' USING ERRCODE='23514';
 END IF;
$insert$||anchor);

 definition:=pg_get_functiondef('public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)'::regprocedure);
 anchor:='v_signature_hash:=encode(extensions.digest(convert_to(v_signature::text,';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_order_signature'; END IF;
 EXECUTE replace(definition,anchor,$insert$
  IF v_request.metadata ? 'accepted_order' THEN
    v_signature:=v_signature||(v_request.metadata->'accepted_order');
  END IF;
  $insert$||anchor);

 definition:=pg_get_functiondef('public.gridex_finalize_website_contract_signature(uuid,uuid,uuid,uuid,text,timestamptz,jsonb,jsonb,jsonb,text,text,text)'::regprocedure);
 anchor:=' IF p_signature_snapshot ? ''switch_basis'' THEN';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_website_order'; END IF;
 EXECUTE replace(definition,anchor,$insert$
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_signature_snapshot ?| array['payment_obligation','production_receipt_terms'] THEN
   RAISE EXCEPTION 'website_order_derived_fields_only' USING ERRCODE='42501';
 END IF;
 SELECT * INTO STRICT v_signed FROM public.customer_contracts WHERE company_id=p_company_id AND id=p_contract_id
   AND customer_id::text=p_signature_snapshot->>'customer_id' FOR UPDATE;
 p_signature_snapshot:=(p_signature_snapshot-'order_confirmation')||
   gridex_production_settings.bind_order_v1(v_signed,p_signature_snapshot->'order_confirmation',p_accepted_at);
$insert$||anchor);
END $order$;
