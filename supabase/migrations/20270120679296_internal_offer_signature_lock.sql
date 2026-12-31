-- Private candidate for a single forward change after 79295. No data backfill.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
-- Apply only after the canonical internal offer writer at the reviewed revision.
-- No data backfill. Keep the existing function, signature, owner and service grants.
do $offer_start$
declare
  target regprocedure:='public.gridex_create_internal_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,uuid)'::regprocedure;
  definition text:=pg_get_functiondef(target);
  original text:=(select prosrc from pg_proc where oid=target);
begin
  if encode(sha256(convert_to(original,'UTF8')),'hex') <> 'f02e5a0ca869a7b6a7f266e1e1c9bf72faee72a55ce9f8c76386d064f75c5e14' then
    raise exception 'internal_offer_start_unreviewed_writer';
  end if;
  definition:=replace(definition,$anchor$if not exists(select 1 from public.customers customer$anchor$,$patch$-- The server calculates the earliest ordinary switch day. A posted date must
  -- agree with the date used for the commercial selection, never replace it.
  if v_offer.energy_direction='consumption' then
    if (p_contract->>'start_date_source'='internal_offer_switch'
        and jsonb_typeof(p_contract->'requested_start_date')='string'
        and p_contract->>'starts_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and p_contract->>'requested_start_date'=p_contract->>'starts_at'
        and (p_contract->>'requested_start_mode'='specific_date'
              and p_contract->'calculated_earliest_start_date'='null'::jsonb
          or p_contract->>'requested_start_mode'='earliest_possible'
              and p_contract->>'calculated_earliest_start_date'=p_contract->>'starts_at')) is not true then
      raise exception using errcode='23514',message='internal_offer_switch_choice_required';
    end if;
  elsif p_contract ?| array['requested_start_date','requested_start_mode','calculated_earliest_start_date','start_date_source'] then
    raise exception using errcode='23514',message='internal_offer_switch_direction_invalid';
  end if;
  if not exists(select 1 from public.customers customer$patch$);
  definition:=replace(definition,$anchor$override_reason,metadata,created_by,updated_by$anchor$,$patch$requested_start_mode,requested_start_date,calculated_earliest_start_date,expected_start_at,start_date_source,
    override_reason,metadata,created_by,updated_by$patch$);
  definition:=replace(definition,$anchor$nullif(p_contract->>'override_reason',''),$anchor$,$patch$
    coalesce(p_contract->>'requested_start_mode','earliest_possible'),(p_contract->>'requested_start_date')::date,
    (p_contract->>'calculated_earliest_start_date')::date,(p_contract->>'requested_start_date')::date,p_contract->>'start_date_source',
    nullif(p_contract->>'override_reason',''),$patch$);
  definition:=replace(definition,$anchor$return jsonb_build_object('ok',true,'contract',$anchor$,$patch$if v_offer.energy_direction='consumption' and (
      v_contract.company_id=p_company_id and v_contract.customer_id=p_customer_id and v_contract.contract_offer_id=p_contract_offer_id
      and v_contract.energy_direction='consumption' and v_contract.status='draft' and v_contract.signed_at is null
      and v_contract.requested_start_mode=p_contract->>'requested_start_mode'
      and v_contract.requested_start_date=(p_contract->>'starts_at')::date
      and v_contract.calculated_earliest_start_date is not distinct from (p_contract->>'calculated_earliest_start_date')::date
      and v_contract.starts_at=v_contract.requested_start_date and v_contract.expected_start_at=v_contract.starts_at
      and v_contract.start_date_source='internal_offer_switch') is not true then
    raise exception using errcode='23514',message='internal_offer_switch_choice_mismatch';
  end if;
  return jsonb_build_object('ok',true,'contract',$patch$);
  execute definition;
  if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=target)
     is distinct from 'dafe0a15ebb8f5860cef51a2e282899d605647003ed55b1c2ed004a9e2fd4d8f' then
    raise exception 'internal_offer_start_writer_mismatch';
  end if;
end
$offer_start$;

DO $lock_offer$
DECLARE
 target constant regprocedure:='public.gridex_get_customer_contract_signature_receipt_v1(text)'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='jsonb'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='fc21f0cac2ba4f51f1d9a14c454505b7350ba6e109e0d0fbda9ce5709803573c';
  IF cardinality(string_to_array(d,$old$  v_legal_versions jsonb;$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$  v_legal_versions jsonb;$old$,$new$  v_legal_versions jsonb; display jsonb; source_lock jsonb;$new$);
  IF cardinality(string_to_array(d,$old$  return jsonb_build_object($old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$  return jsonb_build_object($old$,$new$  display:=(case when v_contract.start_date_source='internal_offer_switch'
      and v_contract.signed_at is null then jsonb_build_object(
        'switch_start',jsonb_build_object('source',v_contract.start_date_source,'mode',v_contract.requested_start_mode,
        'direction',v_contract.energy_direction,'day',v_contract.requested_start_date,
        'expected',v_contract.expected_start_at,'calculated',v_contract.calculated_earliest_start_date))
        else '{}'::jsonb end) || jsonb_build_object($new$);
  IF cardinality(string_to_array(d,$old$    'signature_snapshot_sha256',v_contract.signature_snapshot_sha256
  );$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$    'signature_snapshot_sha256',v_contract.signature_snapshot_sha256
  );$old$,$new$    'signature_snapshot_sha256',v_contract.signature_snapshot_sha256
  );
  IF v_contract.start_date_source='internal_offer_switch' AND v_contract.signed_at IS NULL THEN
    -- The expiration can be extended by a pending actor check. It is still enforced on every read.
    -- No customer details or extra contract identifiers are exposed.
    source_lock:=gridex_contract_source_intake.bound_v1(v_contract,NULL::text);
    IF (v_contract.energy_direction='consumption' AND isfinite(v_contract.starts_at)
      AND v_contract.requested_start_date=v_contract.starts_at AND v_contract.expected_start_at=v_contract.starts_at
      AND ((v_contract.requested_start_mode='specific_date' AND v_contract.calculated_earliest_start_date IS NULL)
        OR (v_contract.requested_start_mode='earliest_possible' AND v_contract.calculated_earliest_start_date=v_contract.starts_at))
      AND num_nonnulls(v_contract.contract_publication_version_id,v_contract.contract_product_version_id,
         v_contract.price_plan_version_id,v_contract.legal_bundle_version_id,v_contract.contract_price_snapshot_id)=5
      AND nullif(btrim(v_contract.contract_version),'') IS NOT NULL AND jsonb_array_length(v_legal_versions)>0
      AND v_customer.id=v_contract.customer_id AND v_customer.archived_at IS NULL AND v_customer.anonymized_at IS NULL
      AND v_customer.merged_into_customer_id IS NULL AND nullif(v_customer.normalized_email,'')=v_request.recipient_email
      AND v_price.contract_id=v_contract.id AND v_price.company_id=v_contract.company_id
      AND v_price.snapshot_hash=encode(sha256(convert_to(v_price.snapshot_json::text,'UTF8')),'hex')
      AND source_lock ?& ARRAY['identity','name','point','network','address','date'] AND NOT (source_lock ? 'gap')
    ) IS NOT TRUE THEN RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='23514'; END IF;
    display:=jsonb_set(display,'{switch_start,review}',to_jsonb(encode(sha256(convert_to(
       jsonb_build_array('internal-offer-display/v1',display-'expires_at',source_lock,
          v_contract.contract_product_version_id,v_contract.contract_price_snapshot_id,
          v_contract.contract_version,v_contract.terms_version,v_contract.contract_offer_id,
          v_contract.customer_site_id,v_contract.site_id,v_contract.metering_point_id,v_contract.customer_contract_reference,
          v_contract.tenant_communication_snapshot_sha256,v_customer.customer_type,v_customer.normalized_email,
          (SELECT site.move_in_date FROM public.customer_sites site
            WHERE site.id=coalesce(v_contract.customer_site_id,v_contract.site_id)
            AND site.company_id=v_contract.company_id AND site.customer_id=v_contract.customer_id))::text,
       'UTF8')),'hex')));
  END IF;
  RETURN display;$new$);
  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='1838b1488feaf9ce3332bdf77aafb262d5bdd9dde77926da1d1d6215caec46ce') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;

DO $lock_offer$
DECLARE
 target constant regprocedure:='public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='jsonb'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='bfb65ea9a56894b5ec64dc9215a28e39f60fe5ac6c9cfe674e1be02ea046df1a';
  IF cardinality(string_to_array(d,$old$ evidence jsonb;$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$ evidence jsonb;$old$,$new$ evidence jsonb; current_proof jsonb; submitted jsonb; wording jsonb;$new$);
  IF cardinality(string_to_array(d,$old$   IF r.metadata ? 'accepted_order' THEN$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$   IF r.metadata ? 'accepted_order' THEN$old$,$new$   IF ct.start_date_source='internal_offer_switch' OR p_order_confirmation ? 'switch_review' THEN
     IF ct.start_date_source IS DISTINCT FROM 'internal_offer_switch' OR ct.signed_at IS NOT NULL
       OR (p_order_confirmation ? 'switch_review') IS NOT TRUE THEN
       RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
     END IF;
     -- All paths acquire the terms lock before the customer and the legal bundle.
     PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(ct.company_id));
     PERFORM 1 FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id FOR UPDATE;
     current_proof:=public.gridex_get_customer_contract_signature_receipt_v1(p_token_hash)#>'{switch_start,review}';
     submitted:=p_order_confirmation->'switch_review';
     IF r.metadata ? 'accepted_order' AND p_requested_method IS DISTINCT FROM
        (r.metadata#>>'{accepted_switch_basis,requestedMethod}') THEN
       RAISE EXCEPTION 'signature_request_scope_changed' USING ERRCODE='40001';
     END IF;
     IF current_proof IS NULL OR submitted IS DISTINCT FROM jsonb_build_object(
        'review',current_proof,'early_version',submitted->'early_version') THEN
       RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
     END IF;
     IF submitted->'early_version'<>'null'::jsonb AND NOT (r.metadata ? 'accepted_order') THEN
       SELECT public.gridex_early_start_text_v1() INTO wording;
       IF submitted->'early_version' IS DISTINCT FROM wording->'version'
          OR nullif(btrim(wording->>'text'),'') IS NULL OR NOT EXISTS(
           SELECT FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id AND u.customer_type='private'
          ) THEN RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001'; END IF;
     END IF;
   END IF;
   IF r.metadata ? 'accepted_order' THEN$new$);
  IF cardinality(string_to_array(d,$old$     evidence:=gridex_production_settings.bind_order_v1(ct,p_order_confirmation,clock_timestamp());$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$     evidence:=gridex_production_settings.bind_order_v1(ct,p_order_confirmation,clock_timestamp());$old$,$new$     IF submitted IS NOT NULL THEN
       evidence:=gridex_production_settings.bind_order_v1(ct,nullif(p_order_confirmation-'switch_review','{}'::jsonb),clock_timestamp())
         ||jsonb_build_object('switch_review',submitted);
     ELSE
     evidence:=gridex_production_settings.bind_order_v1(ct,p_order_confirmation,clock_timestamp());
     END IF;$new$);
  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d4ecefc936978af241665b212eec51f90ed88090999cafb0122b4eb1dcf7da54') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;

DO $lock_offer$
DECLARE
 target constant regprocedure:='public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='jsonb'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='adf9526cd16985e938d59ca54fb9b7e3cc561b2c8504d078dbdaf8cdf40da90d';
  IF cardinality(string_to_array(d,$old$  v_signature_hash text;$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$  v_signature_hash text;$old$,$new$  v_signature_hash text; review_answer jsonb; review_bound jsonb; current_proof jsonb;$new$);
  IF cardinality(string_to_array(d,$old$  select * into v_price from public.contract_price_snapshots where id=v_contract.contract_price_snapshot_id and company_id=v_contract.company_id and contract_id=v_contract.id;$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$  select * into v_price from public.contract_price_snapshots where id=v_contract.contract_price_snapshot_id and company_id=v_contract.company_id and contract_id=v_contract.id;$old$,$new$  IF v_contract.start_date_source='internal_offer_switch'
      OR v_request.metadata#>'{order_answer,switch_review}' IS NOT NULL
      OR v_request.metadata#>'{accepted_order,switch_review}' IS NOT NULL THEN
    IF v_contract.start_date_source IS DISTINCT FROM 'internal_offer_switch'
       OR v_request.metadata#>'{order_answer,switch_review}' IS NULL THEN
       RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
    END IF;
    -- The FK to the customer prevents a new address from entering the set.
    -- Lock existing inactive rows as well so none can become active mid-write.
    -- Match v4 and v3 before locking the address set and the document bundle.
    -- The final evidence checks below still re-read the locked source rows.
    PERFORM gridex_contract_source_intake.bound_v1(v_contract,NULL::text);
    PERFORM 1 FROM public.customer_addresses a WHERE a.company_id=v_contract.company_id AND a.customer_id=v_contract.customer_id
      ORDER BY a.id FOR SHARE;
    PERFORM 1 FROM public.contract_publication_versions cpv
      JOIN public.contract_publications cp ON cp.id=cpv.contract_publication_id
      JOIN public.tenant_contract_assignments ta ON ta.id=cp.assignment_id AND ta.company_id=v_contract.company_id
      JOIN public.contract_product_versions product ON product.id=cpv.contract_product_version_id
      JOIN public.price_plan_versions plan ON plan.id=cpv.price_plan_version_id
      JOIN public.legal_bundle_versions bundle ON bundle.id=cpv.legal_bundle_version_id
     WHERE cpv.id=v_contract.contract_publication_version_id AND product.id=v_contract.contract_product_version_id
       AND plan.id=v_contract.price_plan_version_id AND bundle.id=v_contract.legal_bundle_version_id
     FOR SHARE OF cpv,cp,ta,product,plan FOR UPDATE OF bundle;
    IF NOT FOUND THEN RAISE EXCEPTION 'signature_exact_locked_chain_invalid' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM public.legal_bundle_version_documents d
      WHERE d.legal_bundle_version_id=v_contract.legal_bundle_version_id ORDER BY d.id FOR SHARE;
    PERFORM 1 FROM public.contract_price_snapshots p
      WHERE p.id=v_contract.contract_price_snapshot_id AND p.company_id=v_contract.company_id AND p.contract_id=v_contract.id FOR SHARE;
    review_answer:=v_request.metadata->'order_answer';
    review_bound:=review_answer->'switch_review';
    IF v_request.metadata ? 'accepted_switch_basis' AND v_request.metadata->'accepted_switch_basis'
       IS DISTINCT FROM gridex_contract_source_intake.bound_v1(v_contract,v_request.metadata#>>'{accepted_switch_basis,requestedMethod}') THEN
       RAISE EXCEPTION 'signature_request_scope_changed' USING ERRCODE='40001';
    END IF;
    -- The same function is used for a later release of a waiting acceptance.
    -- Revalidate the original evidence with its own acceptance time, never create new consent.
    IF (v_request.metadata->'accepted_order') IS DISTINCT FROM
       (gridex_production_settings.bind_order_v1(v_contract,nullif(review_answer-'switch_review','{}'::jsonb),
          coalesce((v_request.metadata#>>'{accepted_order,payment_obligation,accepted_at}')::timestamptz,clock_timestamp()))
        ||jsonb_build_object('switch_review',review_bound)) THEN
      RAISE EXCEPTION 'receipt_version_changed' USING ERRCODE='40001';
    END IF;
  END IF;
  select * into v_price from public.contract_price_snapshots where id=v_contract.contract_price_snapshot_id and company_id=v_contract.company_id and contract_id=v_contract.id;$new$);
  IF cardinality(string_to_array(d,$old$  -- Capture one actual acceptance instant after all blocking locks and validations.$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$  -- Capture one actual acceptance instant after all blocking locks and validations.$old$,$new$  IF review_bound IS NOT NULL THEN
    current_proof:=public.gridex_get_customer_contract_signature_receipt_v1(p_token_hash)#>'{switch_start,review}';
    IF current_proof IS NULL OR review_bound IS DISTINCT FROM jsonb_build_object(
        'review',current_proof,'early_version',review_bound->'early_version')
       OR (review_bound->'early_version'<>'null'::jsonb AND NOT EXISTS(
           SELECT FROM gridex_contract_notice_receipts.early_start_texts e WHERE to_jsonb(e.version)=review_bound->'early_version'
           AND nullif(btrim(e.body),'') IS NOT NULL))
       OR v_contract.starts_at<(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date THEN
      RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
    END IF;
  END IF;
  -- Capture one actual acceptance instant after all blocking locks and validations.$new$);
  IF cardinality(string_to_array(d,$old$  select * into v_customer from public.customers where id=v_contract.customer_id and company_id=v_contract.company_id for share;$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$  select * into v_customer from public.customers where id=v_contract.customer_id and company_id=v_contract.company_id for share;$old$,$new$  IF v_contract.start_date_source='internal_offer_switch' THEN
    -- Waiting releases and v2 enter here directly. Take the same locks as v4
    -- before reading the customer, without upgrading a previous shared lock.
    PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(v_contract.company_id));
    SELECT * INTO v_customer FROM public.customers
      WHERE id=v_contract.customer_id AND company_id=v_contract.company_id FOR UPDATE;
  ELSE
    select * into v_customer from public.customers where id=v_contract.customer_id and company_id=v_contract.company_id for share;
  END IF;$new$);
  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='9fc3d3886e9fdd591efe97e49eaff3d143def4603150e9266b77d165464c4bef') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;

DO $lock_offer$
DECLARE
 target constant regprocedure:='public.gridex_finalize_customer_contract_signature_v1(text,text,text)'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='jsonb'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='781d8eaf41dc87ebdc45d07e3c4235c2b0fa2fdb990e63cb65f4773b726a2e42';
  IF cardinality(string_to_array(d,$old$  if v_request.revoked_at is not null then$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$  if v_request.revoked_at is not null then$old$,$new$  IF v_contract.start_date_source='internal_offer_switch'
      OR v_request.metadata#>'{order_answer,switch_review}' IS NOT NULL
      OR v_request.metadata#>'{accepted_order,switch_review}' IS NOT NULL THEN
    RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
  END IF;
  if v_request.revoked_at is not null then$new$);
  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='77fd0a2e810d2ee6a045931aef514b8ff58f8687867adb1564b4bf58c48b873a') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;

DO $lock_offer$
DECLARE
 target constant regprocedure:='public.gridex_record_early_start_v1(uuid,uuid,uuid,text,integer,text,uuid,date)'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='boolean'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='2064e066ec25262766653cd577abfb79e7d932239e9b1dbac22dcee0a1e8645b';
  IF cardinality(string_to_array(d,$old$      AND s.id::text=p_reference AND s.revoked_at IS NULL;$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$      AND s.id::text=p_reference AND s.revoked_at IS NULL;$old$,$new$      AND s.id::text=p_reference AND s.revoked_at IS NULL
      AND CASE WHEN c.start_date_source='internal_offer_switch'
        OR s.metadata#>'{accepted_order,switch_review}' IS NOT NULL OR c.signature_snapshot ? 'switch_review'
        THEN s.metadata#>'{accepted_order,switch_review,early_version}'=to_jsonb(p_version)
          AND s.metadata#>'{order_answer,switch_review}'=s.metadata#>'{accepted_order,switch_review}'
          AND (s.used_at IS NULL OR c.signature_snapshot->'switch_review'=s.metadata#>'{accepted_order,switch_review}')
        ELSE true END;$new$);
  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='9ffeac76cb48796a39947a1a9d5d53b779b125580773577b45d1b6efff271a4c') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;

DO $lock_offer$
DECLARE
 target constant regprocedure:='public.gridex_finalize_customer_contract_signature_v3(text,text,text,text,boolean,text[],text,text)'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='jsonb'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='83d7b04fee46c3f30799bca3ba7fa5062a8587f151164e416f930a48b810aa5b';
  IF cardinality(string_to_array(d,$old$   binding:=gridex_contract_source_intake.bound_v1(ct,p_requested_method);$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$   binding:=gridex_contract_source_intake.bound_v1(ct,p_requested_method);$old$,$new$   IF ct.start_date_source='internal_offer_switch' THEN
     -- A standalone v3 call must not take SHARE via bound_v1 before the writer.
     PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(ct.company_id));
     PERFORM 1 FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id FOR UPDATE;
   END IF;
   binding:=gridex_contract_source_intake.bound_v1(ct,p_requested_method);$new$);
  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='3efa71b5052db2fe045f76746c23402c547afc2cb5f0e02756945b68c1e4edcc') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;
COMMIT;
