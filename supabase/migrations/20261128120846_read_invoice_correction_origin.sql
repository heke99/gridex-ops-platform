-- Add a correction review reader. Keep the registration transaction and
-- its original-read / amendment lock order unchanged.
BEGIN;

-- Group documents are frozen at issue. A later neutral file is optional.
CREATE FUNCTION gridex_invoice_groups.read_correction_origin_v1(
  p_company_id uuid, p_invoice_id uuid, p_original_underlay_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = pg_catalog
SET timezone = 'UTC'
AS $group_origin$
DECLARE
  parent record;
  member record;
  approved_hash text;
  snapshots jsonb;
  document gridex_invoice_groups.customer_documents%ROWTYPE;
  period tstzrange;
BEGIN
  SELECT i.customer_id,i.invoice_number,i.issued_at,i.currency,i.calculation_snapshot,i.calculation_snapshot_sha256,
    g.environment,g.billing_month,g.provider,g.intent,o.effective_at,o.review_hash
  INTO parent
  FROM public.customer_invoices i
  JOIN gridex_invoice_groups.drafts g ON (g.company_id,g.invoice_id,g.customer_id)=(i.company_id,i.id,i.customer_id)
  JOIN gridex_invoice_groups.issue_outcomes o ON (o.company_id,o.invoice_id)=(i.company_id,i.id)
  WHERE i.company_id=p_company_id AND i.id=p_invoice_id AND i.source_system='invoice_group_v1'
    AND i.status IN ('issued','sent','paid','overdue') AND nullif(btrim(i.invoice_number),'') IS NOT NULL
    AND o.outcome='issued' AND o.number=i.invoice_number AND i.issued_at IS NOT NULL
  FOR SHARE OF i,g,o;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_correction_original_not_found' USING ERRCODE='P0002'; END IF;

  SELECT a.review_hash INTO approved_hash FROM gridex_invoice_groups.approvals a
    WHERE a.company_id=p_company_id AND a.invoice_id=p_invoice_id FOR SHARE;
  IF NOT FOUND OR parent.effective_at IS DISTINCT FROM parent.issued_at
    OR approved_hash IS DISTINCT FROM parent.review_hash
    OR parent.review_hash IS DISTINCT FROM gridex_invoice_groups.review_hash(
      p_company_id,p_invoice_id,parent.billing_month,parent.provider,parent.environment,parent.calculation_snapshot,parent.intent)
    OR parent.calculation_snapshot_sha256 IS DISTINCT FROM
      encode(sha256(convert_to(parent.calculation_snapshot::text,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'invoice_correction_origin_unqualified' USING ERRCODE='23514';
  END IF;

  -- A source reference derived from another member is not a selector.
  IF NOT EXISTS(SELECT FROM gridex_invoice_groups.sources s
    WHERE (s.company_id,s.invoice_id,s.billing_underlay_id)=(p_company_id,p_invoice_id,p_original_underlay_id)) THEN
    RAISE EXCEPTION 'invoice_correction_original_not_found' USING ERRCODE='P0002';
  END IF;

  SELECT jsonb_agg(s.snapshot ORDER BY s.billing_underlay_id) INTO snapshots
  FROM (SELECT s.billing_underlay_id,s.snapshot FROM gridex_invoice_groups.sources s
    WHERE s.company_id=p_company_id AND s.invoice_id=p_invoice_id ORDER BY s.billing_underlay_id FOR SHARE) s;
  IF jsonb_array_length(snapshots)<2 OR snapshots IS DISTINCT FROM parent.calculation_snapshot->'sources' THEN
    RAISE EXCEPTION 'invoice_correction_origin_unqualified' USING ERRCODE='23514';
  END IF;
  document:=gridex_invoice_groups.verified_neutral_file_source(p_company_id,p_invoice_id,parent.review_hash);

  SELECT sp.id AS supply_period_id,u.metering_point_id,
    coalesce(u.customer_site_id,u.site_id) AS site_id,coalesce(u.customer_contract_id,u.contract_id) AS contract_id,
    u.billing_period_start,u.billing_period_end,u.payload,b.source_basis,b.source_basis_hash
  INTO member
  FROM gridex_invoice_groups.sources s
  JOIN public.billing_underlays u ON (u.company_id,u.id)=(s.company_id,s.billing_underlay_id)
  JOIN public.customer_supply_periods sp ON (sp.company_id,sp.id)=(u.company_id,u.supply_period_id)
  JOIN gridex_billing_source.underlay_bindings b ON (b.company_id,b.underlay_id)=(u.company_id,u.id)
  WHERE (s.company_id,s.invoice_id,s.billing_underlay_id)=(p_company_id,p_invoice_id,p_original_underlay_id)
    AND u.customer_id=parent.customer_id AND u.currency=parent.currency
    AND u.settlement_type='invoice' AND u.energy_direction='consumption'
    AND (u.customer_site_id IS NULL OR u.site_id IS NULL OR u.customer_site_id=u.site_id)
    AND (u.customer_contract_id IS NULL OR u.contract_id IS NULL OR u.customer_contract_id=u.contract_id)
    AND s.snapshot->>'underlayId'=u.id::text AND s.snapshot->>'siteId'=coalesce(u.customer_site_id,u.site_id)::text
    AND s.snapshot->>'meteringPointId'=u.metering_point_id::text
    AND s.snapshot->>'contractId'=coalesce(u.customer_contract_id,u.contract_id)::text
    AND s.snapshot->>'periodStart'=u.billing_period_start::text AND s.snapshot->>'periodEnd'=u.billing_period_end::text
    AND sp.customer_id=u.customer_id AND sp.metering_point_id=u.metering_point_id
    AND coalesce(sp.customer_contract_id,sp.contract_id)=coalesce(u.customer_contract_id,u.contract_id)
    AND (sp.customer_contract_id IS NULL OR sp.contract_id IS NULL OR sp.customer_contract_id=sp.contract_id)
    AND b.source_basis_hash=encode(sha256(convert_to(b.source_basis::text,'UTF8')),'hex')
    AND b.exact_total_kwh=u.total_kwh AND b.exact_total_kwh=(s.snapshot#>>'{calculation,total_kwh}')::numeric
    AND b.source_basis->>'contractId'=coalesce(u.customer_contract_id,u.contract_id)::text
    AND b.source_basis#>>'{supply,periodId}'=sp.id::text
    AND b.source_basis#>>'{supply,customerId}'=u.customer_id::text
    AND b.source_basis#>>'{supply,meteringPointId}'=u.metering_point_id::text
    AND b.source_basis#>>'{supply,qualified}'='true'
  FOR SHARE OF s,u,sp,b;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_correction_origin_unqualified' USING ERRCODE='23514'; END IF;

  -- Current corrections can make the old source non-reusable for pricing.
  -- Compare the retained historical binding; never reprice or advance it.
  period:=gridex_invoice_file_archive.correction_period_v1(
    member.billing_period_start,member.billing_period_end,member.payload);
  IF NOT coalesce(member.payload ?& ARRAY['billing_period_start_instant','billing_period_end_instant'],false)
    OR period IS NULL
    OR NOT coalesce(pg_input_is_valid(member.source_basis->>'start','timestamptz'),false)
    OR NOT coalesce(pg_input_is_valid(member.source_basis->>'end','timestamptz'),false) THEN
    RAISE EXCEPTION 'invoice_correction_origin_unqualified' USING ERRCODE='23514';
  END IF;
  IF lower(period) IS DISTINCT FROM (member.source_basis->>'start')::timestamptz
    OR upper(period) IS DISTINCT FROM (member.source_basis->>'end')::timestamptz THEN
    RAISE EXCEPTION 'invoice_correction_origin_unqualified' USING ERRCODE='23514';
  END IF;

  RETURN jsonb_build_object('kind','grouped_member','invoiceId',p_invoice_id,'invoiceNumber',parent.invoice_number,
    'underlayId',p_original_underlay_id,'environment',parent.environment,'customerId',parent.customer_id,
    'siteId',member.site_id,'meteringPointId',member.metering_point_id,
    'supplyPeriodId',member.supply_period_id,'contractId',member.contract_id,
    'periodStart',lower(period),'periodEnd',upper(period),'reviewHash',parent.review_hash,
    'calculationSha256',parent.calculation_snapshot_sha256,'documentSha256',document.body_sha256,
    'sourceReference',gridex_invoice_groups.public_source_reference(p_company_id,p_original_underlay_id),
    'sourceBasisSha256',member.source_basis_hash);
END
$group_origin$;

REVOKE ALL ON FUNCTION gridex_invoice_groups.read_correction_origin_v1(uuid,uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_read_invoice_correction_origin_v1(
  p_company_id uuid, p_invoice_id uuid, p_actor_user_id uuid, p_original_underlay_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
SET timezone = 'UTC'
AS $origin$
DECLARE
  original record;
  artifact jsonb;
  document jsonb;
  period tstzrange;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR
     public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_correction_permission_denied' USING ERRCODE='42501';
  END IF;
  IF p_invoice_id IS NULL OR p_original_underlay_id IS NULL THEN
    RAISE EXCEPTION 'invoice_correction_invalid' USING ERRCODE='22023';
  END IF;

  PERFORM 1 FROM public.companies c
    WHERE c.id=p_company_id AND c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_correction_permission_denied' USING ERRCODE='42501'; END IF;

  IF EXISTS(SELECT FROM public.customer_invoices i
    WHERE (i.company_id,i.id)=(p_company_id,p_invoice_id) AND i.source_system='invoice_group_v1') THEN
    RETURN gridex_invoice_groups.read_correction_origin_v1(p_company_id,p_invoice_id,p_original_underlay_id);
  END IF;

  SELECT i.customer_id,i.invoice_number,i.currency,i.calculation_snapshot_sha256,i.amount_inc_vat,
    e.id AS item_id,f.id AS file_id,f.environment,f.billing_month,f.rows,f.rows_sha256,
    e.metadata->'approval' AS approval,i.metadata->'approval' AS mirror_approval,r.selection,r.created_at_wire,
    coalesce(u.customer_site_id,u.site_id) AS site_id,u.metering_point_id,
    coalesce(u.customer_contract_id,u.contract_id) AS contract_id,u.billing_period_start,u.billing_period_end,u.payload AS period_payload,u.supply_period_id
  INTO original
  FROM public.customer_invoices i
  JOIN public.invoice_export_items e ON e.company_id=i.company_id AND e.id=i.invoice_export_item_id
  JOIN public.billing_underlays u ON u.company_id=i.company_id AND u.id=i.billing_underlay_id
  JOIN public.customer_supply_periods sp ON sp.company_id=u.company_id AND sp.id=u.supply_period_id
  JOIN public.invoice_export_files f ON f.company_id=i.company_id AND f.id=e.export_file_id
  JOIN gridex_invoice_file_archive.receipts r ON r.company_id=f.company_id AND r.file_id=f.id
  WHERE i.company_id=p_company_id AND i.id=p_invoice_id AND u.id=p_original_underlay_id
    AND i.status IN ('issued','sent','paid','overdue') AND i.issued_at IS NOT NULL AND nullif(btrim(i.invoice_number),'') IS NOT NULL
    AND i.customer_id=u.customer_id AND e.customer_id=i.customer_id AND e.billing_underlay_id=u.id
    AND sp.customer_id=u.customer_id AND sp.metering_point_id=u.metering_point_id
    AND coalesce(sp.customer_contract_id,sp.contract_id)=coalesce(u.customer_contract_id,u.contract_id)
    AND (sp.customer_contract_id IS NULL OR sp.contract_id IS NULL OR sp.customer_contract_id=sp.contract_id)
    AND i.period_start=u.billing_period_start AND i.period_end=u.billing_period_end
    AND coalesce(i.customer_contract_id,i.contract_id)=coalesce(u.customer_contract_id,u.contract_id)
    AND u.energy_direction='consumption' AND u.settlement_type='invoice' AND u.currency=i.currency
    AND (u.customer_site_id IS NULL OR u.site_id IS NULL OR u.customer_site_id=u.site_id)
    AND (u.customer_contract_id IS NULL OR u.contract_id IS NULL OR u.customer_contract_id=u.contract_id)
    AND f.artifact_archive_version=2 AND f.provider IN ('file_export','nordfin')
    AND e.provider=f.provider AND e.environment=f.environment
  FOR SHARE OF i,e,u,f,sp;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_correction_original_not_found' USING ERRCODE='P0002'; END IF;

  PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company_id,p_original_underlay_id,p_invoice_id,original.item_id);
  IF jsonb_typeof(original.rows) IS DISTINCT FROM 'array' OR jsonb_typeof(original.selection) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invoice_correction_origin_unqualified' USING ERRCODE='23514';
  END IF;
  IF original.approval->>'status' IS DISTINCT FROM 'approved'
    OR coalesce(original.approval->>'review_hash','') !~ '^[a-f0-9]{64}$'
    OR coalesce(original.calculation_snapshot_sha256,'') !~ '^[a-f0-9]{64}$'
    OR original.approval->>'calculation_snapshot_sha256' IS DISTINCT FROM original.calculation_snapshot_sha256
    OR original.mirror_approval IS DISTINCT FROM original.approval
    OR (SELECT count(*) FROM jsonb_array_elements(original.selection) choice WHERE choice->>'itemId'=original.item_id::text)<>1
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(original.selection) choice
      WHERE choice=jsonb_build_object('itemId',original.item_id,'reviewHash',original.approval->'review_hash',
        'approvedAt',original.approval->'approved_at','approvedBy',original.approval->'approved_by'))
    OR (SELECT count(*) FROM jsonb_array_elements(original.rows) row_data
      WHERE row_data->>'invoice_export_item_id'=original.item_id::text)<>1
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(original.rows) row_data
      WHERE row_data->>'invoice_export_item_id'=original.item_id::text AND row_data->>'invoice_number'=original.invoice_number
        AND row_data->'amount_inc_vat'=to_jsonb(original.amount_inc_vat) AND row_data->>'currency'=original.currency
        AND row_data->>'period_start'=original.billing_period_start::text AND row_data->>'period_end'=original.billing_period_end::text) THEN
    RAISE EXCEPTION 'invoice_correction_origin_unqualified' USING ERRCODE='23514';
  END IF;

  artifact:=public.gridex_read_invoice_file_artifact_v2(p_company_id,original.file_id,'json');
  document:=convert_from(decode(artifact->>'bodyBase64','base64'),'UTF8')::jsonb;
  IF document->>'format' IS DISTINCT FROM 'gridex_invoice_file_v1'
    OR document->>'file_id' IS DISTINCT FROM original.file_id::text
    OR document->>'billing_month' IS DISTINCT FROM original.billing_month
    OR document->>'created_at' IS DISTINCT FROM original.created_at_wire
    OR document->>'rows_sha256' IS DISTINCT FROM original.rows_sha256
    OR coalesce(original.rows_sha256,'') !~ '^[a-f0-9]{64}$'
    OR document->'invoices' IS DISTINCT FROM original.rows THEN
    RAISE EXCEPTION 'invoice_correction_origin_unqualified' USING ERRCODE='23514';
  END IF;

  period:=gridex_invoice_file_archive.correction_period_v1(
    original.billing_period_start,original.billing_period_end,original.period_payload);
  -- Preparation requires observed instants. Historical civil-date-only rows
  -- keep their existing registration behavior and need separate review here.
  IF NOT coalesce(original.period_payload ?& ARRAY['billing_period_start_instant','billing_period_end_instant'],false)
    OR period IS NULL OR original.customer_id IS NULL OR original.site_id IS NULL
    OR original.metering_point_id IS NULL OR original.supply_period_id IS NULL OR original.contract_id IS NULL THEN
    RAISE EXCEPTION 'invoice_correction_origin_unqualified' USING ERRCODE='23514';
  END IF;
  RETURN jsonb_build_object(
    'invoiceId',p_invoice_id,'invoiceNumber',original.invoice_number,'underlayId',p_original_underlay_id,
    'fileId',original.file_id,'environment',original.environment,
    'customerId',original.customer_id,'siteId',original.site_id,'meteringPointId',original.metering_point_id,
    'supplyPeriodId',original.supply_period_id,'contractId',original.contract_id,
    'periodStart',lower(period),'periodEnd',upper(period),
    'reviewHash',original.approval->>'review_hash','calculationSha256',original.calculation_snapshot_sha256,
    'rowsSha256',original.rows_sha256,'artifactSha256',artifact->>'sha256'
  );
END
$origin$;

REVOKE ALL ON FUNCTION public.gridex_read_invoice_correction_origin_v1(uuid,uuid,uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_read_invoice_correction_origin_v1(uuid,uuid,uuid,uuid) TO service_role;

COMMIT;
