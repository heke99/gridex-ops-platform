-- NY.32, R5.25. Läsunderlag för BI-förhandsgranskning. Varken mottagningsbeslut
-- eller rätt att lagra en lista. AI har kvar sin separata leverantörsprövning.
BEGIN;
CREATE FUNCTION public.gridex_bi_reconciliation_role_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text,
  p_recipient_ediel_id text, p_network_ediel_id text, p_valid_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog
SET timezone TO 'UTC'
AS $$
DECLARE
  observed timestamptz := statement_timestamp();
  legal_actor uuid;
  legal_id text;
  role_codes text[];
  network jsonb;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
    RAISE EXCEPTION 'ai_bi_processing_service_required' USING ERRCODE='42501';
  END IF;
  IF (p_environment IN ('test','production') AND p_recipient_ediel_id ~ '^[0-9]{5}$'
      AND p_network_ediel_id ~ '^[0-9]{5}$' AND isfinite(p_valid_at)
      AND (p_valid_at AT TIME ZONE 'Europe/Stockholm')::time = time '00:00') IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
  PERFORM gridex_ai_processing.authorize_original_actor_v1(p_company_id,p_actor_user_id);
  IF gridex_bilateral_customer_sources.classified_scoped_permission_wallclock_v1(
       p_company_id,p_actor_user_id,'communication.read') IS NOT TRUE
     OR gridex_bilateral_customer_sources.classified_scoped_permission_wallclock_v1(
       p_company_id,p_actor_user_id,'customers.read') IS NOT TRUE THEN
    RAISE EXCEPTION 'ediel_tenant_actor_forbidden' USING ERRCODE='42501';
  END IF;

  -- Identiteten ska vara entydig både när jämförelsen görs och när ändringen gäller.
  SELECT min(actor_id::text)::uuid,min(identifier_value) INTO legal_actor,legal_id
  FROM public.tenant_actor_identifiers
  WHERE company_id=p_company_id AND environment=p_environment AND identifier_type='EdielId'
    AND ((valid_from<=observed AND (valid_to IS NULL OR observed<valid_to))
      OR (valid_from<=p_valid_at AND (valid_to IS NULL OR p_valid_at<valid_to)))
  HAVING count(DISTINCT actor_id)=1 AND count(DISTINCT identifier_value)=1
    AND bool_or(valid_from<=observed AND (valid_to IS NULL OR observed<valid_to))
    AND bool_or(valid_from<=p_valid_at AND (valid_to IS NULL OR p_valid_at<valid_to));
  IF legal_id IS DISTINCT FROM p_recipient_ediel_id OR NOT EXISTS (
    SELECT FROM public.tenant_ediel_profiles
    WHERE company_id=p_company_id AND environment=p_environment AND market='electricity' AND is_enabled
      AND valid_from<=least(p_valid_at,observed) AND (valid_to IS NULL OR greatest(p_valid_at,observed)<valid_to)
  ) THEN RETURN NULL; END IF;

  SELECT array_agg(DISTINCT role_code ORDER BY role_code) INTO role_codes
  FROM public.tenant_actor_roles
  WHERE company_id=p_company_id AND environment=p_environment AND actor_id=legal_actor
    AND role_code IN ('electricity_supplier','energy_service_company')
    AND valid_from<=least(p_valid_at,observed) AND (valid_to IS NULL OR greatest(p_valid_at,observed)<valid_to);
  IF role_codes IS NULL THEN RETURN NULL; END IF;

  network:=gridex_network_registry_sources.network_for_company_v1(p_company_id,p_network_ediel_id,p_environment);
  IF (network->>'status'='authorized' AND network#>>'{basis,companyId}'=p_company_id::text
      AND network#>>'{basis,environment}'=p_environment
      AND network#>>'{basis,networkEdielId}'=p_network_ediel_id
      AND (network#>>'{basis,validFrom}')::timestamptz<=p_valid_at
      AND p_valid_at<(network#>>'{basis,validUntil}')::timestamptz) IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('companyId',p_company_id,'environment',p_environment,
    'recipient',legal_id,'network',p_network_ediel_id,'validAt',p_valid_at,'actorId',legal_actor,'roles',role_codes);
END $$;
REVOKE ALL ON FUNCTION public.gridex_bi_reconciliation_role_v1(uuid,uuid,text,text,text,timestamptz)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_bi_reconciliation_role_v1(uuid,uuid,text,text,text,timestamptz)
  TO service_role;
COMMIT;
