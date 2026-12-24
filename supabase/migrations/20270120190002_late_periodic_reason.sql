-- r4456: NY.42, NY.46. Only an applicable market end can exclude a
-- period for an otherwise open assignment. Never turn a local withdrawal
-- into a negative market response.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_ediel_services.periodic_window_v1(
 a public.ediel_service_assignments,point text,product text,starts timestamptz,ends timestamptz)
RETURNS text LANGUAGE plpgsql VOLATILE SET search_path TO pg_catalog AS $$
DECLARE
 g public.ediel_data_access_grants; s public.metering_permission_sites;
 current_assignment boolean := a.status='active' AND a.valid_from<=now() AND (a.valid_to IS NULL OR now()<a.valid_to);
 found_end boolean:=false; local_end boolean:=false; covered boolean:=false;
 crossing boolean:=false; stop_at timestamptz; market_end timestamptz;
BEGIN
 FOR g IN SELECT x.* FROM public.ediel_data_access_grants x
   WHERE x.company_id=a.company_id AND x.assignment_id=a.id AND x.beneficiary_company_id=a.beneficiary_company_id
    AND x.purpose=a.purpose AND x.status<>'held' AND point=ANY(x.object_ids) AND product=ANY(x.product_ids)
    AND x.data_start<ends AND x.valid_from<=now()
 LOOP
  FOR s IN SELECT site.* FROM public.ediel_assignment_permission_links l
   JOIN public.metering_permissions p ON p.company_id=l.company_id AND p.id=l.permission_id AND p.customer_id=a.customer_id
   JOIN public.metering_permission_sites site ON site.company_id=p.company_id AND site.metering_permission_id=p.id
    AND site.customer_id=p.customer_id AND site.facility_id=point AND site.metadata->>'product'=product
    AND site.metadata->>'mode'=CASE a.mode WHEN 'V' THEN 'S17' WHEN 'VH' THEN 'S18' END
   JOIN public.ediel_messages m ON m.company_id=p.company_id AND m.id=coalesce(p.inbound_z14_message_id,p.source_z14_message_id)
    AND m.environment=a.environment AND m.direction='inbound' AND m.message_code='Z14'
    AND site.metadata->>'edielMessageId'=m.id::text
   WHERE l.company_id=a.company_id AND l.id=g.permission_link_id AND l.assignment_id=a.id
    AND site.start_at<ends AND site.status IN ('active','approved','ended')
    AND gridex_service_administration.permission_matches_assignment_v1(a,p)
  LOOP
   market_end:=least(s.permission_end_at,s.end_at);
   IF s.permission_end_at IS NOT NULL AND ends>market_end THEN
    found_end:=true;
    crossing:=crossing OR starts<market_end;
    CONTINUE;
   END IF;
   IF starts<s.start_at OR starts<g.data_start THEN CONTINUE; END IF;
   stop_at:=gridex_ediel_services.local_stop_v1(a,g);
   IF stop_at IS NOT NULL AND ends>stop_at THEN
    local_end:=true;
   ELSIF ends>g.data_end THEN CONTINUE;
   ELSIF s.permission_end_at IS NULL AND s.status IN ('approved','active') AND current_assignment
     AND g.status='active' AND g.revoked_at IS NULL AND (g.valid_to IS NULL OR now()<g.valid_to)
     AND (s.end_at IS NULL OR ends<=s.end_at) THEN
    covered:=true;
   ELSIF gridex_ediel_services.late_value_scope_v1(a.company_id,s.metering_permission_id,s.id,starts,ends,g.id) THEN
    covered:=true;
   END IF;
  END LOOP;
 END LOOP;
 IF covered AND found_end THEN RETURN 'review'; END IF;
 IF local_end OR crossing THEN RETURN 'review'; END IF;
 IF covered THEN RETURN 'eligible'; END IF;
 IF found_end THEN RETURN 'outside'; END IF;
 -- A pending assignment must still reach the original pending-approval
 -- branch. No missing agreement is qualified by this function.
 RETURN CASE WHEN current_assignment THEN 'eligible' ELSE 'inactive' END;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_services.periodic_window_v1(public.ediel_service_assignments,text,text,timestamptz,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
 target regprocedure:='gridex_ediel_services.periodic_reason_projection_v1(uuid,text,uuid)';
 original text; revised text; definition text; props jsonb;
 -- Body after 20261211000600 and 20261213420000.
 active constant text := $s$   AND x.status='active' AND x.valid_from<=now() AND (x.valid_to IS NULL OR now()<x.valid_to)
   AND point=ANY(x.object_ids)$s$;
 anchor constant text := '   agreement:=gridex_ediel_services.current_periodic_reason_agreement_v1(a,app,sender,receiver);';
BEGIN
 SELECT prosrc,pg_get_functiondef(oid),to_jsonb(p)-'prosrc' INTO STRICT original,definition,props FROM pg_proc p WHERE oid=target;
 IF encode(sha256(convert_to(original,'UTF8')),'hex')<>'f591505d733435a1fe8a523ac955eca0db8d4fe4b346d9597ca7aec977740cc4'
  OR cardinality(string_to_array(original,active))<>2 OR cardinality(string_to_array(original,anchor))<>2
 THEN RAISE EXCEPTION 'late_periodic_reason_predecessor_changed'; END IF;
 revised:=replace(original,'DECLARE ctx jsonb;', 'DECLARE window_state text; outside_window boolean; ctx jsonb;');
 revised:=replace(revised,'upstream:=NULL;', 'upstream:=NULL;outside_window:=false;');
 revised:=replace(revised,active,$s$   AND x.status IN ('active','ended','revoked') AND x.valid_from<=now()
   AND point=ANY(x.object_ids)$s$);
 revised:=replace(revised,anchor,$s$   window_state:=gridex_ediel_services.periodic_window_v1(a,point,product,v_start,v_end);
   IF window_state='review' OR (window_state='eligible' AND outside_window) OR (window_state='outside' AND reason IS NOT NULL) THEN
    PERFORM public.gridex_ediel_rule_review_record_v1(c,NULL,jsonb_build_object(
     'environment',env,'ruleId','NY.46','subjectType','late_metering','subjectKey',sourceid::text,
     'status','action_required','ruleEdition','R44.5.6',
     'inputRefs',jsonb_build_object('edielMessageId',sourceid,'segmentIndex',own_start),
     'outcome',jsonb_build_object('result','metering_period_review')));
    RETURN jsonb_build_object('version',1,'companyId',c,'environment',env,'sourceMessageId',sourceid,
     'sourcePayloadHash',encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex'),
     'status','held','expectedReasons','[]'::jsonb,'holdReason','ediel_periodic_reason_permission_review');
   END IF;
   IF window_state='outside' THEN outside_window:=true; END IF;
   IF window_state IS DISTINCT FROM 'eligible' THEN CONTINUE; END IF;
$s$||anchor);
 revised:=replace(revised,'  IF reason IS NULL THEN',$s$  IF reason IS NULL THEN
   IF outside_window THEN RAISE EXCEPTION 'ediel_periodic_reason_object_period_not_assigned' USING ERRCODE='42501'; END IF;$s$);
 EXECUTE replace(definition,original,revised);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=props)
 THEN RAISE EXCEPTION 'late_periodic_reason_catalog_changed'; END IF;
END $migration$;
COMMIT;
