-- r4456: NY.42, R5.15. A delivery receipt proves completion for one site.
-- Publication can precede a grant. Reading still requires a current grant.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_ediel_services.vh_history_usable_v1(p_company_id uuid,p_permission_id uuid,p_site_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
 SELECT EXISTS(
  SELECT FROM public.metering_permissions p
  JOIN public.metering_permission_sites s ON s.company_id=p.company_id AND s.metering_permission_id=p.id
   AND s.id=p_site_id AND s.customer_id=p.customer_id
  JOIN gridex_vh_history.deliveries d ON d.company_id=p.company_id AND d.permission_id=p.id AND d.customer_id=p.customer_id
  JOIN gridex_vh_history.objects h ON h.company_id=p.company_id AND h.permission_id=p.id AND h.site_id=s.id
   AND h.point=s.facility_id AND h.product=s.metadata->>'product' AND h.permission_reference=s.metadata->>'permissionId'
   AND h.approved_site->>'status' IN ('approved','active') AND h.period_start=s.start_at AND s.end_at<=h.period_end
  -- Pick the latest applied event before testing its reason. A later Z15C
  -- invalidates the exception even when the site could not be reopened.
  JOIN LATERAL (
   SELECT tr.source_message_id,tr.payload_hash,x AS obj
   FROM gridex_received_sources.permission_effect_transitions_v1 tr
   CROSS JOIN LATERAL jsonb_array_elements(tr.resulting_state#>'{metadata,z15,objects}') x
   WHERE tr.company_id=p.company_id AND tr.permission_id=p.id AND tr.qualified_expected_message_code='Z15'
    AND x->>'point'=s.facility_id
   ORDER BY (tr.resulting_state->>'market_state_version')::bigint DESC LIMIT 1
  ) last_event ON true
  JOIN public.ediel_messages m ON m.company_id=p.company_id AND m.id=last_event.source_message_id
   AND m.direction='inbound' AND m.message_code='Z15' AND m.message_family='PRODAT' AND m.environment=d.environment
   AND last_event.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
  JOIN gridex_vh_history.closures k ON k.company_id=p.company_id AND k.permission_id=p.id AND k.site_id=s.id
   AND k.source_message_id=m.id AND k.source_payload_hash=last_event.payload_hash
  WHERE p.company_id=p_company_id AND p.id=p_permission_id
   AND s.metadata->>'mode'='S18' AND s.metadata->>'edielMessageId'=d.opening_source_message_id::text
   AND s.permission_end_at IS NOT NULL AND s.status IN ('active','approved','ended')
   AND p.status IN ('active','approved','partially_approved','ended')
   AND p.data_erased_at IS NULL AND (p.data_erase_at IS NULL OR p.data_erase_at>statement_timestamp())
   AND last_event.obj->>'reason'='S18' AND last_event.obj->>'endReason'='B77'
   AND last_event.obj->>'permissionId'=h.permission_reference
   AND NOT EXISTS(SELECT FROM gridex_vh_history.restorations r WHERE r.company_id=p.company_id AND r.permission_id=p.id
     AND r.site_id=s.id AND r.closure_source_message_id=k.source_message_id)
   AND EXISTS(SELECT FROM public.ediel_assignment_permission_links l
     JOIN public.ediel_service_assignments a ON a.company_id=l.company_id AND a.id=l.assignment_id
     WHERE l.company_id=p.company_id AND l.permission_id=p.id AND a.customer_id=p.customer_id
      AND a.environment=d.environment AND a.mode='VH' AND a.status='active'
      AND a.valid_from<=statement_timestamp() AND (a.valid_to IS NULL OR a.valid_to>statement_timestamp())
      AND h.point=ANY(a.object_ids) AND h.product=ANY(a.product_ids))
   AND public.ediel_permission_source_is_current_v1(p.company_id,p.id,coalesce(p.inbound_z14_message_id,p.source_z14_message_id))
   AND gridex_received_sources.z15c_keep_closed_reason_v1(p.company_id,p.id,s.facility_id,'S18',jsonb_build_array(to_jsonb(s)),to_jsonb(p)) IS NULL
 )
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.vh_history_usable_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing grant, deadline and lock journal checks.
DO $migration$
DECLARE
 body text:=pg_get_functiondef('gridex_ediel_ack_replay.refresh_permission_site_v1(uuid,uuid)'::regprocedure);
 needle text:='history:=coalesce(history,false);';
 target record;
BEGIN
 IF cardinality(string_to_array(body,needle)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'unexpected_permission_site_refresh_definition'; END IF;
 EXECUTE replace(body,needle,'history:=coalesce(history,false) AND gridex_ediel_services.vh_history_usable_v1(c,p.id,s.id);');
 FOR target IN SELECT company_id,id FROM public.metering_permission_sites
  WHERE metadata->>'mode'='S18' AND permission_end_at IS NOT NULL ORDER BY company_id,id LOOP
  PERFORM gridex_ediel_ack_replay.refresh_permission_site_v1(target.company_id,target.id);
 END LOOP;
END $migration$;
COMMIT;
