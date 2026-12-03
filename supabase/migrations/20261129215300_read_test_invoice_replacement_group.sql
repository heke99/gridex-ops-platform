BEGIN;
CREATE FUNCTION gridex_invoice_groups.read_test_replacement_group_v1(p_company uuid,p_actor uuid,p_credit uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog SET timezone='UTC' SET lock_timeout='750ms'
AS $replacement$
DECLARE
  credit gridex_invoice_groups.full_credit_test_issues%ROWTYPE;
  member gridex_invoice_groups.sources%ROWTYPE;
  correction gridex_invoice_groups.corrected_basis_test_receipts%ROWTYPE;
  price public.contract_price_snapshots%ROWTYPE;
  original jsonb;
  credit_body jsonb;
  basis jsonb;
  replacement_members jsonb:='[]';
  source_hash text;
  pricing_hash text;
  quantity text;
  source_kind text;
  checked_count int:=0;
  corrected_count int:=0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR
    public.gridex_actor_has_company_permission(p_actor,p_company,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'replacement_group_test_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT * INTO credit FROM gridex_invoice_groups.full_credit_test_issues
    WHERE (company_id,id,environment)=(p_company,p_credit,'test');
  IF NOT FOUND THEN RAISE EXCEPTION 'replacement_group_test_credit_unavailable' USING ERRCODE='P0002'; END IF;
  IF credit.body_sha256 IS DISTINCT FROM encode(sha256(credit.body),'hex') THEN
    RAISE EXCEPTION 'replacement_group_test_credit_unavailable' USING ERRCODE='23514';
  END IF;
  credit_body:=convert_from(credit.body,'UTF8')::jsonb;

  -- Match the corrected basis owner's lock order before reading the group.
  PERFORM gridex_bilateral_prodat.lock_supply_v1();
  PERFORM gridex_regulated_supply.lock_graph_v1();
  PERFORM FROM gridex_invoice_groups.drafts g
    WHERE (g.company_id,g.invoice_id,g.environment,g.provider)=(p_company,credit.original_invoice_id,'test','file_export')
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'replacement_group_test_credit_unavailable' USING ERRCODE='23514'; END IF;
  PERFORM FROM public.companies c WHERE (c.id,c.billing_provider_environment,c.invoice_export_target_system)=
    (p_company,'test','file_export') AND c.is_active AND NOT c.is_paused AND c.status IN ('active','onboarding')
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'replacement_group_test_forbidden' USING ERRCODE='42501'; END IF;

  FOR member IN SELECT * FROM gridex_invoice_groups.sources s
    WHERE (s.company_id,s.invoice_id)=(p_company,credit.original_invoice_id)
    ORDER BY s.billing_underlay_id FOR SHARE
  LOOP
    original:=public.gridex_read_invoice_correction_origin_v1(p_company,credit.original_invoice_id,p_actor,member.billing_underlay_id);
    IF (original->>'kind',original->>'environment',original->>'underlayId',
        original->>'documentSha256',original->>'calculationSha256',original->>'reviewHash') IS DISTINCT FROM
       ('grouped_member','test',member.billing_underlay_id::text,
        credit_body#>>'{original,documentSha256}',credit_body#>>'{original,calculationSha256}',credit_body#>>'{original,reviewHash}') THEN
      RAISE EXCEPTION 'replacement_group_test_original_unavailable' USING ERRCODE='23514';
    END IF;
    SELECT * INTO correction FROM gridex_invoice_groups.corrected_basis_test_receipts
      WHERE (company_id,credit_id,original_underlay_id)=(p_company,p_credit,member.billing_underlay_id);
    IF FOUND THEN
      -- Re-derive the immutable prepared cohort under its own authority. A
      -- changed current cohort invalidates this preview, even with old bytes.
      basis:=gridex_invoice_groups.prepare_test_corrected_basis_v1(
        p_company,p_actor,p_credit,member.billing_underlay_id,NULL);
      IF basis->>'basisSha256' IS DISTINCT FROM correction.basis_sha256
        OR basis->'basis' IS DISTINCT FROM correction.basis THEN
        RAISE EXCEPTION 'replacement_group_test_source_changed' USING ERRCODE='40001';
      END IF;
      quantity:=correction.basis#>>'{metering,totalKwh}';
      source_hash:=correction.basis_sha256;
      source_kind:='corrected';
      corrected_count:=corrected_count+1;
    ELSE
      -- A corrected original can never be mistaken for an unchanged member
      -- simply because its private corrected receipt is missing.
      PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company,ARRAY[member.billing_underlay_id]);
      PERFORM gridex_billing_source.require_underlay_v1(p_company,member.billing_underlay_id);
      quantity:=member.snapshot#>>'{calculation,total_kwh}';
      source_hash:=original->>'sourceBasisSha256';
      source_kind:='unchanged';
    END IF;

    SELECT p.* INTO price FROM public.contract_price_snapshots p
    WHERE (p.company_id,p.contract_id,p.id,p.snapshot_hash)=(p_company,(original->>'contractId')::uuid,
      (member.snapshot#>>'{calculation,contract_price_snapshot_id}')::uuid,member.snapshot#>>'{calculation,contract_price_snapshot_hash}')
    FOR SHARE;
    IF NOT FOUND OR price.pricing_model IS DISTINCT FROM 'fixed'
      OR jsonb_typeof(price.base_price_components_snapshot) IS DISTINCT FROM 'array'
      OR jsonb_typeof(price.price_components_snapshot) IS DISTINCT FROM 'array'
      OR quantity IS NULL OR quantity !~ '^[0-9]+(\.[0-9]+)?$'
      OR source_hash IS NULL OR source_hash !~ '^[a-f0-9]{64}$' THEN
      RAISE EXCEPTION 'replacement_group_test_pricing_unavailable' USING ERRCODE='23514';
    END IF;
    pricing_hash:=price.snapshot_hash;
    replacement_members:=replacement_members||jsonb_build_array(jsonb_build_object(
      'underlayId',member.billing_underlay_id,'contractId',price.contract_id,
      'customerId',original->'customerId','siteId',original->'siteId','meteringPointId',original->'meteringPointId',
      'periodStart',member.snapshot->'periodStart','periodEnd',member.snapshot->'periodEnd',
      'periodStartInstant',original->'periodStart','periodEndInstant',original->'periodEnd',
      'priceArea',member.snapshot#>'{calculation,price_area}','quantityKwh',trim_scale(quantity::numeric)::text,
      'sourceKind',source_kind,'sourceSha256',source_hash,
      'originalSourceSha256',original->'sourceBasisSha256','priceSnapshotId',price.id,'priceSnapshotSha256',pricing_hash,
      'pricingSnapshot',price.snapshot_json||jsonb_build_object(
        'pricing_model',price.pricing_model,'base_price_components_snapshot',price.base_price_components_snapshot,
        'price_components_snapshot',price.price_components_snapshot)));
    checked_count:=checked_count+1;
  END LOOP;
  IF checked_count NOT BETWEEN 2 AND 100 OR corrected_count=0 THEN
    RAISE EXCEPTION 'replacement_group_test_members_unavailable' USING ERRCODE='23514';
  END IF;
  IF public.gridex_actor_has_company_permission(p_actor,p_company,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'replacement_group_test_forbidden' USING ERRCODE='42501';
  END IF;
  basis:=jsonb_build_object('schema','gridex_test_replacement_group_basis_v1','environment','test','currency','SEK',
    'companyId',p_company,'creditId',credit.id,'creditSha256',credit.body_sha256,
    'originalInvoiceId',credit.original_invoice_id,'originalDocumentSha256',credit_body#>'{original,documentSha256}',
    'members',replacement_members);
  RETURN jsonb_build_object('basis',basis,'basisSha256',encode(sha256(convert_to(basis::text,'UTF8')),'hex'));
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'replacement_group_test_busy' USING ERRCODE='55P03';
END
$replacement$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.read_test_replacement_group_v1(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
