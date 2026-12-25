-- PM.14, NY.61. Request coverage is a business decision. Technical reply
-- evidence and the IMAP reader continue to use their original functions.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_utilts_binding.production_quarter_v1(v public.metering_values, n public.normalized_metering_values)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT v.is_current AND v.revision_status='current' AND n.revision_status='current'
     AND v.reading_type='production' AND v.direction='production' AND n.direction='production'
     AND n.status IS DISTINCT FROM 'quarantined'
     AND (n.period_start,n.period_end)=(v.period_start,v.period_end)
     AND isfinite(v.period_start) AND isfinite(v.period_end)
     AND v.period_end - v.period_start = interval '15 minutes'
     AND mod(extract(epoch FROM v.period_start),900)=0
     AND v.value_kwh >= 0 AND v.value_kwh < 'Infinity'::numeric
     AND n.quantity_kwh >= 0 AND n.quantity_kwh < 'Infinity'::numeric
     AND btrim(v.quality_code) IS DISTINCT FROM '46'
     AND btrim(n.quality_status) IS DISTINCT FROM '46'
$$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.production_quarter_v1(public.metering_values,public.normalized_metering_values)
  FROM PUBLIC, anon, authenticated, service_role;

-- Copy the two protected branches (new and retained) with their exact
-- application receipts. Apply the extra predicate before unioning ranges.
DO $copy$
DECLARE
  target regprocedure := 'gridex_utilts_binding.e66_protected_request_coverage_v1(uuid,uuid,text,tstzrange)';
  anchor constant text := '(v.reading_type,v.direction)=(p.direction,p.direction)';
  body text;
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_catalog.pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM
     '70836406c3e179085813e5b83af6f0ccacaa9014769a95f5d00dc1a29316c95b'
     OR cardinality(string_to_array(body,anchor))<>3 THEN
    RAISE EXCEPTION 'production_request_coverage_predecessor_changed';
  END IF;
  EXECUTE format('CREATE FUNCTION gridex_utilts_binding.production_direct_coverage_v1(
    p_company_id uuid, p_request_id uuid, p_environment text, p_sent_range tstzrange)
    RETURNS tstzmultirange LANGUAGE sql STABLE SET search_path = pg_catalog AS %L',
    replace(body,anchor,anchor||' AND gridex_utilts_binding.production_quarter_v1(v,n)'));
END
$copy$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.production_direct_coverage_v1(uuid,uuid,text,tstzrange)
  FROM PUBLIC, anon, authenticated, service_role;

-- An IDE is usable only if the existing reviewer still reproduces its sealed
-- evidence. Keep valid quarters of the same IDE if another quarter is missing.
CREATE FUNCTION gridex_utilts_binding.e66_mixed_business_coverage_v1(
  p_company_id uuid,p_request_id uuid,p_environment text,p_sent_range tstzrange
) RETURNS tstzmultirange LANGUAGE plpgsql SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
  basis gridex_e66_intake.mixed_e73_request_basis;
  reviewed jsonb;
  pieces tstzmultirange;
  covered tstzmultirange := '{}';
BEGIN
  FOR basis IN SELECT b.* FROM gridex_e66_intake.mixed_e73_request_basis b
     WHERE (b.company_id,b.request_id,b.environment)=(p_company_id,p_request_id,p_environment)
     ORDER BY b.source_id,b.transaction_id
  LOOP
    reviewed := gridex_e66_intake.read_mixed_e73_evidence_v1(
      p_company_id,p_environment,basis.source_id,basis.actor_id,basis.transaction_id);
    IF reviewed IS DISTINCT FROM basis.evidence
       OR encode(sha256(convert_to(reviewed::text,'UTF8')),'hex') IS DISTINCT FROM basis.evidence_sha256
       OR (reviewed->>'requestId',reviewed->>'transactionId',reviewed->>'sentSourceId',
           (reviewed->>'requestedFrom')::timestamptz,(reviewed->>'requestedUntil')::timestamptz)
          IS DISTINCT FROM (p_request_id::text,basis.transaction_id,basis.sent_source_id::text,lower(p_sent_range),upper(p_sent_range))
    THEN CONTINUE; END IF;
    SELECT range_agg(p_sent_range * tstzrange(v.period_start,v.period_end,'[)')) INTO pieces
      FROM jsonb_array_elements(reviewed->'childEffects') AS x(effect)
      JOIN public.metering_values v ON (v.company_id,v.id)=(p_company_id,(effect->>'meteringId')::uuid)
      JOIN public.normalized_metering_values n ON (n.company_id,n.id,n.source_metering_value_id)
        =(p_company_id,(effect->>'normalizedId')::uuid,v.id)
      JOIN public.grid_owner_data_requests q ON (q.company_id,q.id,q.metering_point_id)=(v.company_id,p_request_id,v.metering_point_id)
        AND q.customer_id IS NOT DISTINCT FROM v.customer_id AND q.request_scope=reviewed->>'requestScope'
     WHERE v.source_request_id IS NULL AND gridex_utilts_binding.production_quarter_v1(v,n);
    covered := covered + coalesce(pieces,'{}'::tstzmultirange);
  END LOOP;
  RETURN covered;
END
$$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.e66_mixed_business_coverage_v1(uuid,uuid,text,tstzrange)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_utilts_binding.e66_business_coverage_v1(
  p_company_id uuid,p_request_id uuid,p_environment text,p_sent_range tstzrange
) RETURNS tstzmultirange LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public.grid_owner_data_requests q
    JOIN public.metering_points mp ON (mp.company_id,mp.id)=(q.company_id,q.metering_point_id)
    WHERE (q.company_id,q.id)=(p_company_id,p_request_id)
      AND coalesce(mp.product_direction,mp.measurement_type)='production'
  ) THEN
    RETURN gridex_utilts_binding.production_direct_coverage_v1(p_company_id,p_request_id,p_environment,p_sent_range)
         + gridex_utilts_binding.e66_mixed_business_coverage_v1(p_company_id,p_request_id,p_environment,p_sent_range);
  END IF;
  RETURN gridex_utilts_binding.e66_protected_request_coverage_v1(p_company_id,p_request_id,p_environment,p_sent_range);
END
$$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.e66_business_coverage_v1(uuid,uuid,text,tstzrange)
  FROM PUBLIC, anon, authenticated, service_role;

-- Patch only history and the writer's overflow path, keeping security metadata.
DO $install$
DECLARE
  target regprocedure;
  before_metadata jsonb;
  definition text;
  anchor constant text := 'gridex_utilts_binding.e66_protected_request_coverage_v1(';
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.gridex_read_e66_request_response_history_v1(uuid,uuid,text,integer)'::regprocedure,
    'public.gridex_sync_current_e66_request_v1(uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure]
  LOOP
    SELECT to_jsonb(p)-'prosrc',pg_get_functiondef(p.oid) INTO STRICT before_metadata,definition
      FROM pg_catalog.pg_proc p WHERE p.oid=target;
    IF cardinality(string_to_array(definition,anchor))<>2 THEN
      RAISE EXCEPTION 'production_request_coverage_caller_changed: %',target;
    END IF;
    EXECUTE replace(definition,anchor,'gridex_utilts_binding.e66_business_coverage_v1(');
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target AND to_jsonb(p)-'prosrc'=before_metadata)
      THEN RAISE EXCEPTION 'production_request_coverage_metadata_changed: %',target; END IF;
  END LOOP;
END
$install$;
COMMIT;
