-- NY.18. Samma bedömning används vid ny begäran, återbruk och läsning.
BEGIN;
CREATE FUNCTION gridex_service_permission.move_hold_v1(a public.ediel_service_assignments)
RETURNS text LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE
  started date;
  today date := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  prior gridex_service_permission.request_timing_receipts%rowtype;
BEGIN
  SELECT (r.proof->>'networkStart')::date INTO started
  FROM gridex_service_permission.request_timing_receipts r
  WHERE r.company_id=a.company_id AND r.assignment_id=a.id AND r.scope_basis_version=a.scope_basis_version;
  IF NOT FOUND THEN
    SELECT max(e.permission_network_contract_start) INTO started
    FROM public.ediel_service_evidence e
    WHERE e.company_id=a.company_id AND e.assignment_id=a.id AND e.kind='dso_contract'
      AND e.approved_assignment_version=a.scope_basis_version AND e.status='verified'
      AND gridex_ediel_services.review_current_v1(e);
  END IF;
  IF started>today THEN RETURN 'network_contract_not_started'; END IF;

  -- Spärra den tidigare begäran redan när ett nytt nätavtal styrkts.
  -- Det nya kvittot skrivs först efter sökningen efter återanvändbara rättigheter.
  IF EXISTS (
    SELECT FROM public.ediel_service_assignments b JOIN public.ediel_service_evidence d
      ON d.company_id=b.company_id AND d.assignment_id=b.id AND d.approved_assignment_version=b.scope_basis_version
    WHERE b.company_id=a.company_id AND b.environment=a.environment AND b.customer_id=a.customer_id
      AND b.provider_actor_id=a.provider_actor_id AND b.object_ids && a.object_ids AND b.id<>a.id
      AND d.kind='dso_contract' AND d.status='verified' AND d.permission_network_contract_start<=today
      AND d.permission_network_contract_start>coalesce(started,'-infinity'::date)
      AND gridex_ediel_services.review_current_v1(d)
  ) THEN RETURN 'previous_network_contract'; END IF;

  -- Oföränderliga kvitton hindrar att en avslutad rätt blir giltig igen
  -- när det senare uppdraget upphör. Andra anläggningar berörs inte.
  FOR prior IN SELECT r.* FROM gridex_service_permission.request_timing_receipts r
    WHERE r.company_id=a.company_id AND r.scope->>'environment'=a.environment
      AND r.scope->>'providerActorId'=a.provider_actor_id::text AND r.scope->>'customerId'=a.customer_id::text
      AND (r.scope->'objects') ?| a.object_ids
      AND (r.assignment_id,r.scope_basis_version)<>(a.id,a.scope_basis_version)
  LOOP
    IF (prior.proof->>'networkStart')::date>coalesce(started,'-infinity'::date)
      AND (prior.proof->>'networkStart')::date<=today THEN RETURN 'previous_network_contract'; END IF;
    IF coalesce((prior.proof->>'networkStart')::date,prior.request_day)<started AND EXISTS (
      SELECT FROM gridex_service_permission.origins o JOIN public.ediel_service_evidence e
        ON e.company_id=o.company_id AND e.source_sha256=o.basis->>'evidenceSha256'
      WHERE o.company_id=a.company_id AND o.permission_id=prior.permission_id AND o.message_code='Z13'
        AND e.assignment_id=a.id AND e.kind='end_user_contract' AND e.status='verified'
        AND e.approved_assignment_version=a.scope_basis_version
    ) THEN RETURN 'new_customer_consent_required'; END IF;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_service_permission.move_hold_v1(public.ediel_service_assignments)
FROM PUBLIC,anon,authenticated,service_role;

DO $change$
DECLARE
  body text := pg_get_functiondef('public.ediel_service_assignment_assessment_v1(uuid,uuid)'::regprocedure);
  anchor text := 'FOREACH k IN ARRAY';
BEGIN
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'service_assessment_predecessor_required'; END IF;
  EXECUTE replace(body,anchor,$guard$
  k:=gridex_service_permission.move_hold_v1(a);
  IF k IS NOT NULL THEN RETURN jsonb_build_object('status','held','missing',ARRAY[k]); END IF;
  $guard$||anchor);
END
$change$;
COMMIT;
