BEGIN;
SET LOCAL lock_timeout='5s';

-- Preserve the published components (including JSON nulls). The earlier
-- binding trigger strips nulls recursively and can carry several areas.
-- Only normalize a catalog intake from the contract's frozen terms.
CREATE FUNCTION gridex_unsigned_contract_revision.catalog_v8_components(
  c public.customer_contracts, s public.contract_price_snapshots
) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE
  area text:=c.price_area_used;
  j jsonb:=s.snapshot_json;
  bases jsonb:=coalesce(c.commercial_snapshot->'base_price_components_snapshot',c.commercial_snapshot->'base_components');
  fees jsonb:=coalesce(c.commercial_snapshot->'price_components_snapshot',c.commercial_snapshot->'price_components');
  fixed_count integer;
  fixed_ore numeric;
BEGIN
  IF c.source_type IS DISTINCT FROM 'catalog' OR c.contract_offer_id IS NULL
    OR (s.company_id,s.customer_id,s.contract_id,s.price_plan_version_id,s.price_plan_id,s.price_book_id)
      IS DISTINCT FROM (c.company_id,c.customer_id,c.id,c.price_plan_version_id,c.price_plan_id,c.price_book_id)
    OR num_nulls(c.customer_id,c.contract_product_version_id,c.contract_publication_version_id,
         c.legal_bundle_version_id,c.price_plan_version_id,c.price_plan_id,c.price_book_id)>0
    OR area IS NULL OR area NOT IN ('SE1','SE2','SE3','SE4')
    OR (j ? 'company_id' AND j->>'company_id' IS DISTINCT FROM c.company_id::text)
    OR (j ? 'customer_id' AND j->>'customer_id' IS DISTINCT FROM c.customer_id::text)
    OR (j ? 'contract_id' AND j->>'contract_id' IS DISTINCT FROM c.id::text)
    OR s.valid_from IS NULL OR s.valid_from>coalesce(c.starts_at,current_date)
    OR s.pricing_model IS DISTINCT FROM c.contract_type
    OR (j @> jsonb_build_object('offerId',c.contract_offer_id,'price_area',area,
      'contract_product_version_id',c.contract_product_version_id,'contract_publication_version_id',c.contract_publication_version_id,
      'legal_bundle_version_id',c.legal_bundle_version_id,'price_plan_version_id',c.price_plan_version_id,
      'price_plan_id',c.price_plan_id,'price_book_id',c.price_book_id)) IS NOT TRUE
    OR jsonb_typeof(bases) IS DISTINCT FROM 'array' OR bases='[]'::jsonb
    OR jsonb_typeof(fees) IS DISTINCT FROM 'array'
    OR s.price_components_snapshot IS DISTINCT FROM fees OR s.base_price_components_snapshot IS DISTINCT FROM bases
    OR j->'price_components_snapshot' IS DISTINCT FROM jsonb_strip_nulls(fees)
    OR j->'base_price_components_snapshot' IS DISTINCT FROM jsonb_strip_nulls(bases)
    OR (j ? 'price_components' AND j->'price_components' IS DISTINCT FROM fees)
    OR (j ? 'base_components' AND j->'base_components' IS DISTINCT FROM bases) THEN
    RETURN NULL;
  END IF;
  SELECT count(*),min((b->>'fixed_price_sek_per_kwh')::numeric)*100 INTO fixed_count,fixed_ore
    FROM jsonb_array_elements(bases) b WHERE lower(b->>'source_type')='fixed'
      AND coalesce(nullif(b->>'price_area',''),area)=area;
  IF fixed_count>1 OR (c.contract_type='fixed' AND (fixed_count<>1 OR fixed_ore IS NULL
    OR (j->>'fixedPriceOrePerKwh')::numeric IS DISTINCT FROM fixed_ore
    OR c.fixed_price_ore_per_kwh IS DISTINCT FROM fixed_ore)) THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(b ORDER BY ord),'[]'::jsonb) INTO bases
    FROM jsonb_array_elements(bases) WITH ORDINALITY t(b,ord)
    WHERE lower(b->>'source_type') IS DISTINCT FROM 'fixed' OR coalesce(nullif(b->>'price_area',''),area)=area;
  IF bases='[]'::jsonb THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('base_price_components_snapshot',bases,'price_components_snapshot',fees,
    'base_components',bases,'price_components',fees,'company_id',c.company_id,'customer_id',c.customer_id,'contract_id',c.id);
END $$;
REVOKE ALL ON FUNCTION gridex_unsigned_contract_revision.catalog_v8_components(public.customer_contracts,public.contract_price_snapshots)
  FROM PUBLIC,anon,authenticated,service_role;

-- Runs after area binding, before quote validation and the final digest.
CREATE FUNCTION gridex_unsigned_contract_revision.finish_catalog_v8()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  c public.customer_contracts%ROWTYPE;
  bound jsonb;
BEGIN
  IF NEW.source='customer_contract_unsigned_edit' AND NEW.snapshot_json ? 'catalog_receipt_replaces' THEN
    -- The private revision ledger and origin trigger still have to match.
    NEW.snapshot_json:=NEW.snapshot_json||jsonb_build_object(
      'base_price_components_snapshot',NEW.base_price_components_snapshot,'price_components_snapshot',NEW.price_components_snapshot);
    RETURN NEW;
  END IF;
  IF auth.role() IS DISTINCT FROM 'service_role' OR NEW.source<>'pricing_engine' OR NEW.snapshot_schema_version IS DISTINCT FROM 'gridex_contract_pricing_v8_area_bound'
    OR NEW.snapshot_quality IS NOT NULL OR NEW.snapshot_json->>'offerId' IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.customer_contracts
    WHERE id=NEW.contract_id AND company_id=NEW.company_id AND customer_id=NEW.customer_id;
  IF NOT FOUND OR c.source_type IS DISTINCT FROM 'catalog' OR c.contract_offer_id IS NULL
    OR c.contract_price_snapshot_id IS NOT NULL OR c.signed_at IS NOT NULL OR c.locked_at IS NOT NULL THEN RETURN NEW; END IF;
  bound:=gridex_unsigned_contract_revision.catalog_v8_components(c,NEW);
  IF bound IS NULL OR NEW.snapshot_json ?| ARRAY['snapshot_schema','schema_version','signed_document_sha256']
    OR NOT EXISTS (SELECT FROM public.contract_offers o WHERE o.company_id=c.company_id AND o.id=c.contract_offer_id
      AND o.contract_product_version_id=c.contract_product_version_id AND o.price_plan_version_id=c.price_plan_version_id
      AND o.price_book_id=c.price_book_id AND o.price_plan_id=c.price_plan_id) THEN
    RAISE EXCEPTION 'catalog_intake_price_reconciliation_required' USING ERRCODE='23514';
  END IF;
  NEW.base_price_components_snapshot:=bound->'base_price_components_snapshot';
  NEW.snapshot_json:=NEW.snapshot_json||bound||jsonb_build_object(
    'snapshot_schema',NEW.snapshot_schema_version,'schema_version',NEW.snapshot_schema_version);
  NEW.snapshot_quality:='canonical';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_unsigned_contract_revision.finish_catalog_v8() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER aabb_catalog_price_receipt BEFORE INSERT ON public.contract_price_snapshots
  FOR EACH ROW EXECUTE FUNCTION gridex_unsigned_contract_revision.finish_catalog_v8();

-- A declined comparison creates an issue. An affirmative comparison binds
-- the PDF digest before its import, so the existing signature trigger checks
-- the actual uploaded file. The old ledger entry is never changed.
CREATE FUNCTION public.gridex_review_catalog_price_receipt_v1(
  p_company_id uuid,p_customer_id uuid,p_contract_id uuid,p_actor_user_id uuid,
  p_snapshot_id uuid,p_document_sha256 text,p_matches boolean,p_fixed_ore numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  c public.customer_contracts%ROWTYPE;
  original public.contract_price_snapshots%ROWTYPE;
  fresh public.contract_price_snapshots%ROWTYPE;
  offer public.contract_offers%ROWTYPE;
  bound jsonb;
  j jsonb;
  next_id uuid:=gen_random_uuid();
  schema_name constant text:='gridex_unsigned_contract_edit_v1';
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR NOT EXISTS(SELECT FROM public.company_memberships WHERE company_id=p_company_id AND user_id=p_actor_user_id
      AND status='active' AND is_active AND accepted_at IS NOT NULL)
    OR EXISTS (SELECT FROM unnest(ARRAY['contracts.write','contracts.create','pricing.write']) permission
      WHERE public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,permission) IS NOT TRUE) THEN
    RAISE EXCEPTION 'catalog_review_not_authorized' USING ERRCODE='42501';
  END IF;
  PERFORM public.gridex_assert_contract_permission(p_actor_user_id,'contracts.create');
  PERFORM id FROM public.companies WHERE id=p_company_id AND is_active AND status='active'
    AND lifecycle_status='active' AND suspended_at IS NULL FOR SHARE;
  IF NOT FOUND OR coalesce(public.gridex_protected_customer_access_v1(p_company_id,p_actor_user_id,p_customer_id,'document'),'')
    NOT IN ('none','allowed') THEN
    RAISE EXCEPTION 'catalog_review_not_accessible' USING ERRCODE='42501';
  END IF;
  SELECT * INTO STRICT c FROM public.customer_contracts
    WHERE id=p_contract_id AND company_id=p_company_id AND customer_id=p_customer_id FOR UPDATE;
  PERFORM public.ediel_require_contract_records_available_v1(c.company_id,c.id);
  SELECT * INTO STRICT original FROM public.contract_price_snapshots
    WHERE company_id=c.company_id AND customer_id=c.customer_id AND contract_id=c.id AND id=p_snapshot_id;
  IF original.source<>'pricing_engine' OR original.snapshot_schema_version IS DISTINCT FROM 'gridex_contract_pricing_v8_area_bound'
    OR original.snapshot_quality IS NOT NULL OR original.snapshot_json ?| ARRAY['signed_document_sha256','schema_version','snapshot_schema']
    OR original.snapshot_hash IS DISTINCT FROM encode(sha256(convert_to(original.snapshot_json::text,'UTF8')),'hex')
    OR p_document_sha256 IS NULL OR p_document_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'catalog_review_original_required' USING ERRCODE='23514';
  END IF;
  IF c.contract_price_snapshot_id IS DISTINCT FROM original.id THEN
    SELECT s.* INTO fresh FROM public.contract_price_snapshots s
      JOIN gridex_unsigned_contract_revision.price_revisions r ON r.snapshot_id=s.id AND r.original_snapshot_id=original.id
      WHERE s.company_id=c.company_id AND s.contract_id=c.id AND s.customer_id=c.customer_id
        AND s.id=c.contract_price_snapshot_id AND s.source='customer_contract_unsigned_edit'
        AND s.snapshot_json->>'signed_document_sha256'=p_document_sha256;
    IF NOT FOUND OR p_matches IS NOT TRUE OR (c.contract_type='fixed' AND c.fixed_price_ore_per_kwh IS DISTINCT FROM p_fixed_ore)
      OR (c.signed_at IS NOT NULL AND c.document_sha256 IS DISTINCT FROM p_document_sha256) THEN
      RAISE EXCEPTION 'catalog_review_stale' USING ERRCODE='23514';
    END IF;
    RETURN jsonb_build_object('status',CASE WHEN c.signed_at IS NOT NULL THEN 'signed' ELSE 'ready' END,'snapshot_id',fresh.id);
  END IF;
  IF c.status IS DISTINCT FROM 'pending_signature' OR c.signed_at IS NOT NULL OR c.locked_at IS NOT NULL
    OR c.document_sha256 IS NOT NULL OR c.signature_snapshot_sha256 IS NOT NULL OR c.contract_offer_id IS NULL
    OR c.public_contract_offer_id IS NOT NULL OR c.quote_reference IS NOT NULL OR c.source_type IS DISTINCT FROM 'catalog' THEN
    RAISE EXCEPTION 'catalog_review_unsigned_required' USING ERRCODE='23514';
  END IF;
  bound:=gridex_unsigned_contract_revision.catalog_v8_components(c,original);
  SELECT * INTO offer FROM public.contract_offers WHERE id=c.contract_offer_id AND company_id=c.company_id FOR SHARE;
  IF NOT FOUND OR bound IS NULL OR p_matches IS NOT TRUE OR offer.status IS DISTINCT FROM 'active'
    OR (c.contract_type='fixed' AND c.fixed_price_ore_per_kwh IS DISTINCT FROM p_fixed_ore)
    -- Intaget prioriterar snapshot-fälten. Kontrollera båda representationerna
    -- så att en kvarliggande äldre lista aldrig döljer ett nytt pris.
    OR EXISTS (SELECT FROM unnest(ARRAY['base_price_components_snapshot','price_components_snapshot',
       'base_components','price_components','price_options',
       'commercial_components','vat_rate']) k WHERE offer.commercial_snapshot->k IS DISTINCT FROM c.commercial_snapshot->k)
    OR (offer.contract_product_version_id,offer.price_plan_version_id,offer.price_plan_id,offer.price_book_id,
       offer.fixed_price_ore_per_kwh,offer.spot_markup_ore_per_kwh,offer.variable_fee_ore_per_kwh,
       offer.invoice_fee_sek,offer.monthly_fee_sek,offer.admin_fee_sek,offer.start_fee_sek,offer.break_fee_sek,
       offer.green_fee_value,offer.discount_value,offer.discount_unit,coalesce(offer.price_version,'v1'))
       IS DISTINCT FROM (c.contract_product_version_id,c.price_plan_version_id,c.price_plan_id,c.price_book_id,
       c.fixed_price_ore_per_kwh,c.spot_markup_ore_per_kwh,c.variable_fee_ore_per_kwh,
       c.invoice_fee_sek,c.monthly_fee_sek,c.admin_fee_sek,c.start_fee_sek,c.break_fee_sek,
       c.green_fee_value,c.discount_value,c.discount_unit,c.price_version) THEN
    INSERT INTO public.customer_operation_events(company_id,customer_id,event_code,title,message,status,severity,
      action_required,action_url,payload,idempotency_key)
    VALUES(c.company_id,c.customer_id,'contract.catalog_price_mismatch','Kontrollera avtalspriset',
      'Jämför originalet med erbjudandet och prisuppgifterna för rätt elområde innan avtalet behandlas.',
      'needs_review','warning',true,'/admin/customers/'||c.customer_id,
      jsonb_build_object('contract_id',c.id,'snapshot_id',original.id,'actor_user_id',p_actor_user_id),
      'catalog-price-review:'||original.id)
    ON CONFLICT(company_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    RETURN jsonb_build_object('status','review');
  END IF;
  j:=original.snapshot_json||bound||jsonb_build_object(
    'source','customer_contract_unsigned_edit','snapshot_schema',schema_name,'schema_version',schema_name,
    'catalog_receipt_replaces',original.id,'signed_document_sha256',p_document_sha256);
  INSERT INTO gridex_unsigned_contract_revision.price_revisions(snapshot_id,company_id,customer_id,contract_id,
    price_plan_version_id,original_snapshot_id,actor_user_id,edit_id,creating_txid)
    VALUES(next_id,c.company_id,c.customer_id,c.id,c.price_plan_version_id,original.id,p_actor_user_id,gen_random_uuid(),txid_current());
  INSERT INTO public.contract_price_snapshots(id,company_id,customer_id,contract_id,price_plan_version_id,
    price_book_id,price_plan_id,source,pricing_model,valid_from,valid_to,snapshot_schema_version,snapshot_quality,
    base_price_components_snapshot,price_components_snapshot,snapshot_json,contract_number,customer_number,invoice_delivery_method)
    VALUES(next_id,c.company_id,c.customer_id,c.id,c.price_plan_version_id,c.price_book_id,c.price_plan_id,
      'customer_contract_unsigned_edit',original.pricing_model,original.valid_from,original.valid_to,schema_name,'canonical',
      j->'base_price_components_snapshot',j->'price_components_snapshot',j,c.contract_number,c.customer_number,original.invoice_delivery_method)
    RETURNING * INTO fresh;
  IF fresh.snapshot_json IS DISTINCT FROM j OR fresh.price_components_snapshot IS DISTINCT FROM j->'price_components_snapshot'
    OR fresh.base_price_components_snapshot IS DISTINCT FROM j->'base_price_components_snapshot' THEN
    RAISE EXCEPTION 'catalog_review_components_changed' USING ERRCODE='23514';
  END IF;
  UPDATE public.customer_contract_signature_requests SET revoked_at=clock_timestamp()
    WHERE company_id=c.company_id AND customer_id=c.customer_id AND customer_contract_id=c.id AND used_at IS NULL AND revoked_at IS NULL;
  UPDATE public.customer_contracts SET contract_price_snapshot_id=fresh.id,price_snapshot=j,snapshot_hash=fresh.snapshot_hash,
    updated_by=p_actor_user_id,updated_at=clock_timestamp() WHERE company_id=c.company_id AND customer_id=c.customer_id AND id=c.id;
  RETURN jsonb_build_object('status','ready','snapshot_id',fresh.id);
END $$;
REVOKE ALL ON FUNCTION public.gridex_review_catalog_price_receipt_v1(uuid,uuid,uuid,uuid,uuid,text,boolean,numeric)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_review_catalog_price_receipt_v1(uuid,uuid,uuid,uuid,uuid,text,boolean,numeric)
  TO service_role;
COMMIT;
