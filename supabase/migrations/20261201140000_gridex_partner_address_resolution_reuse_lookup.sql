-- API-106: let the Partner business resolver reuse a fresh address resolution
-- instead of recomputing it for every location/price request. Read-only lookup
-- of the receipt written by gridex_save_fresh_partner_address_resolution_v1,
-- bound to the same company, API client, scope key (TTL + input snapshot) and
-- address evidence digest, and only inside the receipt's existing expiry.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE FUNCTION public.gridex_get_fresh_partner_address_resolution_v1(
    p_company_id uuid, p_client_id uuid, p_ttl_hours numeric, p_address_evidence jsonb,
    p_input_snapshot jsonb, p_resolver_version text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $lookup$
DECLARE
    found_row public.customer_site_resolution%ROWTYPE;
    row_key bytea;
    source_key bytea;
    clock_at timestamptz;
BEGIN
    IF p_company_id IS NULL OR p_client_id IS NULL OR nullif(btrim(p_resolver_version),'') IS NULL
      OR NOT coalesce(p_ttl_hours BETWEEN 1 AND 168,false)
      OR jsonb_typeof(p_address_evidence->'addressEvidence') IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_input_snapshot) IS DISTINCT FROM 'object'
    THEN RAISE EXCEPTION 'partner_address_reuse_input_invalid' USING ERRCODE='22023'; END IF;
    -- Same scope as the writer: tenant-only partner business input, never a customer/site resolution.
    IF p_input_snapshot->>'companyId' IS DISTINCT FROM p_company_id::text
      OR p_input_snapshot#>>'{metadata,source_channel}' IS DISTINCT FROM 'partner_api'
      OR p_input_snapshot#>>'{metadata,partner_surface}' IS DISTINCT FROM 'business_v1'
      OR nullif(p_input_snapshot->>'customerId','') IS NOT NULL
      OR nullif(p_input_snapshot->>'customerSiteId','') IS NOT NULL
      OR nullif(p_input_snapshot->>'customerApplicationId','') IS NOT NULL
      OR nullif(p_input_snapshot->>'gridAreaCode','') IS NOT NULL
      OR nullif(btrim(p_input_snapshot->>'street'),'') IS NULL
      OR nullif(btrim(p_input_snapshot->>'city'),'') IS NULL
      OR p_input_snapshot->>'country' IS DISTINCT FROM 'SE'
    THEN RAISE EXCEPTION 'partner_address_reuse_scope_invalid' USING ERRCODE='22023'; END IF;
    PERFORM 1 FROM public.integration_api_clients
      WHERE id=p_client_id AND company_id=p_company_id AND status='active' AND deleted_at IS NULL
        AND (expires_at IS NULL OR expires_at>clock_timestamp())
      FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'partner_address_reuse_client_unavailable' USING ERRCODE='42501'; END IF;

    row_key:=sha256(convert_to(jsonb_build_array(p_ttl_hours, p_input_snapshot)::text,'UTF8'));
    source_key:=sha256(convert_to(p_address_evidence::text,'UTF8'));
    clock_at:=clock_timestamp();
    SELECT r.* INTO found_row
      FROM gridex_partner_address_receipts.entries k
      JOIN public.customer_site_resolution r ON r.id=k.resolution_id AND r.company_id=k.company_id
      JOIN public.canonical_energy_flow_events e ON e.id=k.event_id AND e.company_id=k.company_id AND e.resolution_id=r.id
      WHERE k.company_id=p_company_id AND k.client_id=p_client_id AND k.scope_key=row_key
        AND k.source_digest=source_key AND k.expires_at>clock_at
        AND r.expires_at=k.expires_at AND r.resolved_at=k.resolved_at AND r.expires_at>clock_at
        AND r.input_snapshot=p_input_snapshot AND r.resolver_version=p_resolver_version
        AND r.customer_id IS NULL AND r.customer_site_id IS NULL AND r.customer_application_id IS NULL
        AND r.resolution_status='grid_area_master_validated' AND r.conflict_code IS NULL
        AND r.price_area_assurance_status='verified' AND r.price_area_assurance_source='address_polygon'
        AND jsonb_typeof(r.result_snapshot)='object'
        AND e.event_type='energy_area.resolved' AND e.event_scope='tenant' AND e.source='ops_energy_resolver'
        AND e.customer_id IS NULL AND e.site_id IS NULL AND e.metering_point_id IS NULL AND e.quote_id IS NULL
        AND e.contract_id IS NULL AND e.payload_version='1' AND e.actor_type='system' AND e.actor_id IS NULL
        AND e.payload=jsonb_build_object(
          'price_area',r.price_area,'grid_area_code',r.grid_area_code,'grid_owner_id',r.grid_owner_id,
          'resolution_status',r.resolution_status,'confidence',r.result_snapshot->'confidence',
          'price_area_assurance',r.result_snapshot->'priceAreaAssurance',
          'automation_allowed',r.result_snapshot->'automationAllowed','resolver_version',r.resolver_version,
          'geodata_version',r.geodata_version,'conflict_code',r.conflict_code)
      FOR SHARE OF r,e;
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('resolutionId',found_row.id,'resolvedAt',found_row.resolved_at,
      'expiresAt',found_row.expires_at,'resolverVersion',found_row.resolver_version,'snapshot',found_row.result_snapshot);
END
$lookup$;
REVOKE ALL ON FUNCTION public.gridex_get_fresh_partner_address_resolution_v1(uuid,uuid,numeric,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_get_fresh_partner_address_resolution_v1(uuid,uuid,numeric,jsonb,jsonb,text) TO service_role;

RESET statement_timeout;
RESET lock_timeout;
