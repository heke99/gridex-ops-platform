-- r4456: NY.46, NY.42. Storage eligibility only, never a read permission.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout='5s';

-- Use the earliest documented local limit even if the network later
-- confirms a different time. An effective withdrawal can precede recording.
CREATE FUNCTION gridex_ediel_services.local_stop_v1(a public.ediel_service_assignments,g public.ediel_data_access_grants)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
 SELECT least(a.valid_to,g.valid_to,g.revoked_at,
  (SELECT b.effective_at FROM public.ediel_grant_revocation_bases b WHERE b.company_id=a.company_id AND b.grant_id=g.id),
  (SELECT min(e.permission_termination_at) FROM public.ediel_service_evidence e
   WHERE e.company_id=a.company_id AND e.assignment_id=a.id AND e.kind='service_contract' AND e.status='verified'
    AND e.approved_assignment_version=a.scope_basis_version AND e.permission_termination_reason IN ('B78','B79','B80','E37')),
  CASE WHEN a.status IN ('revoked','ended') THEN
   (SELECT min(h.recorded_at) FROM public.ediel_service_history h WHERE h.company_id=a.company_id
    AND h.entity_table='ediel_service_assignments' AND h.entity_id=a.id AND h.after_record->>'status' IN ('revoked','ended')
    AND h.after_record->>'scope_basis_version'=a.scope_basis_version::text)
  END)
 WHERE a.company_id=g.company_id AND a.id=g.assignment_id
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.local_stop_v1(public.ediel_service_assignments,public.ediel_data_access_grants)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_ediel_services.late_value_scope_v1(
 p_company_id uuid,p_permission_id uuid,p_site_id uuid,p_period_start timestamptz,p_period_end timestamptz,p_grant_id uuid
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
DECLARE
 g public.ediel_data_access_grants; a public.ediel_service_assignments; p public.metering_permissions;
 s public.metering_permission_sites; l public.ediel_assignment_permission_links; event record;
 local_stop timestamptz; live_assignment boolean; live_grant boolean;
BEGIN
 IF (isfinite(p_period_start) AND isfinite(p_period_end) AND p_period_start<p_period_end) IS NOT TRUE THEN RETURN false; END IF;
 SELECT * INTO g FROM public.ediel_data_access_grants WHERE company_id=p_company_id AND id=p_grant_id FOR SHARE;
 IF NOT FOUND OR g.status='held' OR g.valid_from>now() OR p_period_start<g.data_start OR p_period_end>g.data_end THEN RETURN false; END IF;
 SELECT * INTO a FROM public.ediel_service_assignments WHERE company_id=p_company_id AND id=g.assignment_id FOR SHARE;
 IF NOT FOUND OR a.status='held' OR a.valid_from>now() OR a.beneficiary_company_id<>g.beneficiary_company_id OR a.purpose<>g.purpose
  OR NOT(g.object_ids<@a.object_ids AND g.product_ids<@a.product_ids AND g.fields<@a.field_sets)
  OR g.data_start<a.data_start OR (a.data_end IS NOT NULL AND (g.data_end IS NULL OR g.data_end>a.data_end))
  OR g.valid_from<a.valid_from OR (a.valid_to IS NOT NULL AND (g.valid_to IS NULL OR g.valid_to>a.valid_to))
 THEN RETURN false; END IF;
 local_stop:=gridex_ediel_services.local_stop_v1(a,g);
 IF p_period_end>local_stop OR (a.mode='V' AND p_period_start<greatest(a.valid_from,g.valid_from)) THEN RETURN false; END IF;
 IF (a.status IN ('revoked','ended') OR g.status='expired') AND (local_stop IS NULL OR local_stop>now()) THEN RETURN false; END IF;
 SELECT * INTO l FROM public.ediel_assignment_permission_links WHERE company_id=p_company_id AND id=g.permission_link_id
  AND assignment_id=a.id AND permission_id=p_permission_id FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO p FROM public.metering_permissions WHERE company_id=p_company_id AND id=p_permission_id AND customer_id=a.customer_id FOR SHARE;
 IF NOT FOUND OR p.status NOT IN ('active','approved','partially_approved','ended') OR p.data_erased_at IS NOT NULL THEN RETURN false; END IF;
 SELECT * INTO s FROM public.metering_permission_sites x WHERE x.company_id=p_company_id AND x.id=p_site_id
  AND x.metering_permission_id=p.id AND x.customer_id=a.customer_id AND x.status IN ('active','approved','ended')
  AND x.metadata->>'source'='inbound_prodat_z14' AND x.metadata->>'edielMessageId'=coalesce(p.inbound_z14_message_id,p.source_z14_message_id)::text
  AND x.metadata->>'mode'=CASE a.mode WHEN 'V' THEN 'S17' WHEN 'VH' THEN 'S18' END
  AND x.facility_id=ANY(g.object_ids) AND x.metadata->>'product'=ANY(g.product_ids)
  AND x.start_at<=p_period_start AND (x.end_at IS NULL OR x.end_at>=p_period_end)
  AND (x.permission_end_at IS NULL OR x.permission_end_at>=p_period_end) FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.ediel_messages m WHERE m.company_id=p_company_id
  AND m.id=coalesce(p.inbound_z14_message_id,p.source_z14_message_id) AND m.environment=a.environment
  AND m.direction='inbound' AND m.message_family='PRODAT' AND m.message_code='Z14') THEN RETURN false; END IF;

 IF s.permission_end_at IS NULL THEN
  -- A local stop may already apply while the network permission is still open.
  IF (local_stop<=now() AND s.status IN ('active','approved') AND p.status<>'ended') IS NOT TRUE THEN RETURN false; END IF;
 ELSE
  -- Select by site before checking the object's reason. Never skip a later cancellation.
  SELECT tr.source_message_id,tr.payload_hash,x AS obj INTO event
  FROM gridex_received_sources.permission_effect_transitions_v1 tr
  CROSS JOIN LATERAL jsonb_array_elements(tr.resulting_state#>'{metadata,z15,objects}') x
  WHERE tr.company_id=p_company_id AND tr.permission_id=p.id AND tr.qualified_expected_message_code='Z15'
   AND x->>'point'=s.facility_id
  ORDER BY (tr.resulting_state->>'market_state_version')::bigint DESC LIMIT 1;
  IF NOT FOUND OR event.obj->>'reason' IS DISTINCT FROM s.metadata->>'mode'
   OR event.obj->>'permissionId' IS DISTINCT FROM s.metadata->>'permissionId'
   OR (gridex_received_sources.permission_time_v1(event.obj->>'permissionEnd')>=p_period_end) IS NOT TRUE
   OR NOT EXISTS(SELECT FROM public.ediel_messages m WHERE m.company_id=p_company_id AND m.id=event.source_message_id
    AND m.direction='inbound' AND m.message_family='PRODAT' AND m.message_code='Z15' AND m.environment=a.environment
    AND event.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'))
  THEN RETURN false; END IF;
 END IF;
 -- Includes the canonical Z14 assessment, original object and current transition checks.
 IF gridex_service_administration.permission_matches_assignment_v1(a,p) IS NOT TRUE THEN RETURN false; END IF;
 live_assignment:=a.status='active' AND (a.valid_to IS NULL OR a.valid_to>now());
 live_grant:=g.status='active' AND g.revoked_at IS NULL AND (g.valid_to IS NULL OR g.valid_to>now());
 IF live_assignment AND public.ediel_service_assignment_assessment_v1(p_company_id,a.id)->>'status' IS DISTINCT FROM 'authorized' THEN RETURN false; END IF;
 IF live_assignment AND live_grant THEN RETURN true; END IF;

 -- A successful publication proves the assignment passed the assessment.
 -- Bind both versions and the complete published scope. A held grant that
 -- was later revoked cannot qualify. Access validity never extends data_end.
 RETURN EXISTS(
  SELECT FROM gridex_service_administration.commands cmd
  JOIN public.ediel_service_history gh ON gh.company_id=cmd.company_id AND gh.entity_table='ediel_data_access_grants'
   AND gh.entity_id=g.id AND gh.recorded_at=cmd.recorded_at AND gh.after_record->>'status'='active'
   AND gh.after_record->>'version'=cmd.result->>'grantVersion'
  JOIN public.ediel_service_history ah ON ah.company_id=cmd.company_id AND ah.entity_table='ediel_service_assignments'
   AND ah.entity_id=a.id AND ah.recorded_at<=cmd.recorded_at AND ah.after_record->>'status'='active'
   AND ah.after_record->>'version'=cmd.result->>'assignmentVersion'
  JOIN gridex_service_administration.scope_versions sv ON sv.company_id=cmd.company_id AND sv.assignment_id=a.id
   AND sv.scope_basis_version=a.scope_basis_version AND sv.scope=gridex_service_administration.scope_v1(a)
   AND sv.recorded_at<=cmd.recorded_at
  WHERE cmd.company_id=p_company_id AND cmd.input->>'action'='publish_grant'
   AND cmd.input->>'assignmentId'=a.id::text AND cmd.input->>'grantId'=g.id::text
   AND cmd.result @> jsonb_build_object('status','active','accessGranted',true,'assignmentId',a.id,'grantId',g.id)
   AND cmd.recorded_at>=l.created_at AND cmd.recorded_at<=now()
   AND (to_jsonb(jsonb_populate_record(NULL::public.ediel_service_assignments,ah.after_record))-ARRAY['version','status','updated_at'])
       = (to_jsonb(a)-ARRAY['version','status','updated_at'])
   AND (to_jsonb(jsonb_populate_record(NULL::public.ediel_data_access_grants,gh.after_record))-ARRAY['version','status','updated_at','revoked_at'])
       = (to_jsonb(g)-ARRAY['version','status','updated_at','revoked_at'])
 );
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_services.late_value_scope_v1(uuid,uuid,uuid,timestamptz,timestamptz,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
