-- r4456: NY.45. Scope the repeat check to energy sharing, across the
-- V/S transition. Existing preparations keep their original state.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- A later addition to a case cannot extend its earlier request.
ALTER TABLE public.ediel_energy_sharing_s_requests ADD COLUMN request_points text[];
CREATE FUNCTION public.gridex_ediel_smode_capture_points_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  NEW.request_points:=public.gridex_ediel_smode_case_points_v1(NEW.company_id,NEW.case_id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_capture_points_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER capture_request_points BEFORE INSERT ON public.ediel_energy_sharing_s_requests
FOR EACH ROW EXECUTE FUNCTION public.gridex_ediel_smode_capture_points_v1();

-- A V request belongs to sharing only with its own assignment-to-case link.
-- The immutable timing receipt supplies the original point set. A draft can
-- precede the origin, but a denial needs a sent original with the same DSO.
CREATE FUNCTION public.gridex_ediel_sharing_prior_v1(
  c uuid,env text,dso text,customer uuid,exclude_s uuid,exclude_v uuid
) RETURNS TABLE(source text,source_id uuid,anchor_day date,kind text,points text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH previous AS (
    SELECT r.*,coalesce(r.request_points,public.gridex_ediel_smode_case_points_v1(c,r.case_id)) AS requested
    FROM public.ediel_energy_sharing_s_requests r
    WHERE (r.company_id,r.environment,r.customer_id,r.counterpart)=(c,env,customer,dso)
      AND r.id IS DISTINCT FROM exclude_s AND r.status IN ('ready','sent','approved','denied','held')
      AND (r.status<>'held' OR (exclude_s IS NULL AND r.hold_reason IS DISTINCT FROM 'repeat_answer_pending'))
  ), v AS (
    SELECT p.id,p.status,(m.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date AS sent,
      ARRAY(SELECT public.gridex_normalize_metering_point_id(x) FROM jsonb_array_elements_text(t.scope->'objects') x) AS requested
    FROM public.energy_sharing_service_links l
    JOIN public.ediel_service_assignments a ON (a.company_id,a.id)=(l.company_id,l.assignment_id)
    JOIN gridex_service_permission.request_timing_receipts t ON (t.company_id,t.assignment_id)=(a.company_id,a.id)
    JOIN public.metering_permissions p ON (p.company_id,p.id,p.customer_id)=(c,t.permission_id,customer)
    LEFT JOIN gridex_service_permission.origins o
      ON (o.company_id,o.permission_id,o.assignment_id,o.message_code)=(c,p.id,a.id,'Z13')
    LEFT JOIN public.ediel_messages m ON (m.company_id,m.id,m.environment,m.direction,m.message_family,m.message_code)
      =(c,o.message_id,env,'outbound','PRODAT','Z13')
    WHERE (l.company_id,a.environment,a.mode,a.customer_id)=(c,env,'V',customer)
      AND a.id IS DISTINCT FROM exclude_v
      AND (t.scope->>'customerId',t.scope->>'environment',t.scope->>'mode')=(customer::text,env,'V')
      AND p.status IN ('draft','z13_ready','z13_sent','waiting_for_customer_approval','approved','active',
                       'partially_approved','z14_received','rejected_active','rejected_passive_timeout')
      AND ((m.id IS NOT NULL AND m.receiver_ediel_id=dso AND m.status NOT IN ('failed','validation_failed','cancelled')
            AND o.basis->>'mode'='V' AND o.basis->>'legalReceiverId'=dso)
        OR (o.message_id IS NULL AND p.outbound_z13_message_id IS NULL AND p.status IN ('draft','z13_ready')
            AND EXISTS (SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=a.dso_actor_id
              AND i.is_verified AND lower(i.identifier_type) IN ('edielid','ediel_id') AND i.identifier_value=dso
              AND (i.valid_from IS NULL OR i.valid_from<=t.request_day) AND (i.valid_to IS NULL OR i.valid_to>=t.request_day))))
  )
  SELECT 's_request',r.id,(coalesce(r.sent_at,r.reserved_at) AT TIME ZONE 'Europe/Stockholm')::date,
    CASE WHEN r.status IN ('approved','denied') THEN r.status ELSE 'pending' END,
    CASE WHEN r.status='approved' AND EXISTS (SELECT FROM public.ediel_energy_sharing_s_relations z
        WHERE (z.company_id,z.environment,z.request_id)=(c,env,r.id))
      THEN ARRAY(SELECT public.gridex_normalize_metering_point_id(z.metering_point_id)
        FROM public.ediel_energy_sharing_s_relations z WHERE (z.company_id,z.environment,z.request_id)=(c,env,r.id)
          AND (z.end_at IS NULL OR z.end_at>public.gridex_ediel_smode_now_v1()))
      ELSE r.requested END
  FROM previous r
  UNION ALL
  SELECT 'metering_permission',v.id,v.sent,
    CASE WHEN v.status IN ('rejected_active','rejected_passive_timeout') THEN 'denied'
         WHEN v.status IN ('approved','active','partially_approved','z14_received') THEN 'approved' ELSE 'pending' END,
    CASE WHEN v.status IN ('approved','active','partially_approved','z14_received')
      THEN ARRAY(SELECT public.gridex_normalize_metering_point_id(s.facility_id)
        FROM public.metering_permission_sites s WHERE (s.company_id,s.customer_id,s.metering_permission_id)=(c,customer,v.id)
          AND s.status IN ('active','approved') AND (s.permission_end_at IS NULL OR s.permission_end_at>public.gridex_ediel_smode_now_v1())
          AND (s.end_at IS NULL OR s.end_at>public.gridex_ediel_smode_now_v1()))
      ELSE v.requested END
  FROM v
  UNION ALL
  -- Without a bound reply we cannot infer a denial or a duplicate. Preserve
  -- the existing review window for unattached messages and incomplete sharing
  -- evidence. A known non-sharing V or VH is never a sharing blocker.
  SELECT 'message',m.id,(m.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date,'unknown',NULL::text[]
  FROM public.ediel_messages m
  WHERE (m.company_id,m.environment,m.customer_id,m.receiver_ediel_id)=(c,env,customer,dso)
    AND (m.direction,m.message_family,m.message_code)=('outbound','PRODAT','Z13')
    AND m.message_sent_at IS NOT NULL
    AND NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id=c AND r.outbox_message_id=m.id)
    AND (
      (NOT EXISTS (SELECT FROM public.metering_permissions p WHERE p.company_id=c AND p.outbound_z13_message_id=m.id)
       AND NOT EXISTS (SELECT FROM gridex_service_permission.origins o WHERE o.company_id=c AND o.message_id=m.id))
      OR EXISTS (
        SELECT FROM gridex_service_permission.origins o
        JOIN public.energy_sharing_service_links l ON (l.company_id,l.assignment_id)=(o.company_id,o.assignment_id)
        JOIN public.ediel_service_assignments a ON (a.company_id,a.id)=(l.company_id,l.assignment_id)
        LEFT JOIN public.metering_permissions p ON (p.company_id,p.id)=(c,o.permission_id)
        WHERE (o.company_id,o.message_id,o.message_code,a.mode,a.environment,a.customer_id)=(c,m.id,'Z13','V',env,customer)
          AND a.id IS DISTINCT FROM exclude_v AND p.status IS DISTINCT FROM 'ended'
          AND NOT EXISTS (SELECT FROM v WHERE v.id=o.permission_id AND cardinality(v.requested)>0
            AND (v.status NOT IN ('approved','active','partially_approved','z14_received')
                 OR EXISTS (SELECT FROM public.metering_permission_sites s
                   WHERE (s.company_id,s.customer_id,s.metering_permission_id)=(c,customer,v.id)))))
    )
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_sharing_prior_v1(uuid,text,text,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_sharing_prior_v1(uuid,text,text,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.gridex_ediel_smode_duplicate_v1(p_row public.ediel_energy_sharing_s_requests)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  WITH wanted AS (
    SELECT unnest(coalesce(p_row.request_points,public.gridex_ediel_smode_case_points_v1(p_row.company_id,p_row.case_id))) point
  ), covered AS (
    SELECT unnest(b.points) point FROM public.gridex_ediel_sharing_prior_v1(
      p_row.company_id,p_row.environment,p_row.counterpart,p_row.customer_id,p_row.id,NULL) b
    WHERE b.kind IN ('approved','pending')
  )
  SELECT EXISTS (SELECT FROM wanted) AND NOT EXISTS (SELECT point FROM wanted EXCEPT SELECT point FROM covered)
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_duplicate_v1(public.ediel_energy_sharing_s_requests) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_duplicate_v1(public.ediel_energy_sharing_s_requests) TO service_role;

DO $replace$
DECLARE
  target regprocedure;
  signatures text[]:=ARRAY[
    'public.gridex_ediel_smode_repeat_blockers_v1(uuid,text,text,uuid,text[],uuid,date)',
    'public.gridex_ediel_smode_repeat_hold_v1(public.ediel_energy_sharing_s_requests,date)',
    'public.gridex_energy_sharing_request_gate_v1(uuid,uuid)'];
  before_hash text[]:=ARRAY[
    '34d89fbe2db5fcf2ada172ef7b342001cab0430c2a7aad33867f33f88b2199a0',
    '01a97a1baa239253e8849b78b7fcee617676e18c01c98d57f4ee2a06fabdb43e',
    '39dc6f5b760ad064dd2b32f02f2345d9c3b8b358c7ab5c3c943830c6fb76fd2b'];
  after_hash text[]:=ARRAY[
    '0ea941ca5b9c81687da9481089629b45b3debcf7c5cfa63061e0a0b23c6034a3',
    '4e3dee742520f8dda52ffa4ec4264a1a6865d60ce1b8e37fdb28013219c4d6f1',
    'e38a6c722866557b8ee1c0510cfea92cb6f76c35fe171630d1f43ff340c3720e'];
  bodies text[]:=ARRAY[$body$
  SELECT b.source,b.source_id,b.anchor_day,b.kind
  FROM public.gridex_ediel_sharing_prior_v1(p_company_id,p_environment,p_counterpart,p_customer_id,p_exclude,NULL) b
  WHERE (b.kind='unknown' OR b.points && p_points) AND (b.kind NOT IN ('unknown','denied') OR b.anchor_day+22>p_day)
$body$,$body$
  WITH blocked AS (
    SELECT max(b.anchor_day+22) AS until, bool_or(b.kind='unknown') AS unknown_answer
    FROM public.gridex_ediel_smode_repeat_blockers_v1(p_row.company_id,p_row.environment,p_row.counterpart,p_row.customer_id,
      coalesce(p_row.request_points,public.gridex_ediel_smode_case_points_v1(p_row.company_id,p_row.case_id)),p_row.id,p_day) b
    WHERE b.kind='denied' OR (b.kind='unknown' AND p_row.repeat_decision IS DISTINCT FROM 'release')
  ), decision AS (
    SELECT until,unknown_answer,public.gridex_ediel_smode_duplicate_v1(p_row) duplicate FROM blocked
  )
  SELECT CASE WHEN unknown_answer OR duplicate THEN 'repeat_answer_pending' WHEN until IS NOT NULL THEN 'repeat_21_days' END,
         CASE WHEN until IS NOT NULL THEN until WHEN duplicate THEN coalesce(p_row.hold_until,p_day) END
  FROM decision
$body$,$body$
  WITH original AS MATERIALIZED (
    SELECT CASE WHEN public.gridex_energy_sharing_requested_v1(l.company_id,l.assignment_id)
      THEN jsonb_build_object('status','requested','caseId',l.case_id)
      ELSE public.gridex_energy_sharing_request_state_v1(l.company_id,l.assignment_id) END AS state
    FROM public.energy_sharing_service_links l WHERE l.company_id=p_company_id AND l.assignment_id=p_assignment_id
  ), candidate AS (
    SELECT a.*,ARRAY(SELECT public.gridex_normalize_metering_point_id(x) FROM unnest(a.object_ids) x) points,
      (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date AS today
    FROM public.ediel_service_assignments a JOIN original o ON o.state->>'status'='authorized'
    WHERE a.company_id=p_company_id AND a.id=p_assignment_id AND a.mode='V'
  ), prior AS MATERIALIZED (
    SELECT b.*,a.today,a.points wanted FROM candidate a
    JOIN public.platform_actor_identifiers i ON i.actor_id=a.dso_actor_id AND lower(i.identifier_type) IN ('edielid','ediel_id')
      AND i.is_verified AND (i.valid_from IS NULL OR i.valid_from<=a.today) AND (i.valid_to IS NULL OR i.valid_to>=a.today)
    CROSS JOIN LATERAL public.gridex_ediel_sharing_prior_v1(a.company_id,a.environment,i.identifier_value,a.customer_id,NULL,a.id) b
  )
  SELECT CASE
    WHEN EXISTS (SELECT FROM prior WHERE kind='denied' AND anchor_day+22>today AND points && wanted)
      THEN state||jsonb_build_object('status','held','missing',ARRAY['z13_repeat_within_21_days'])
    WHEN EXISTS (SELECT FROM candidate a WHERE NOT EXISTS (
      SELECT unnest(a.points) EXCEPT SELECT unnest(points) FROM prior WHERE kind IN ('approved','pending')))
      THEN state||jsonb_build_object('status','held','missing',ARRAY['z13_same_sites_open_or_approved'])
    ELSE state END FROM original
$body$];
  original text;
  props jsonb;
BEGIN
  FOR i IN 1..array_length(signatures,1) LOOP
    target:=signatures[i]::regprocedure;
    SELECT prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,props FROM pg_proc p WHERE oid=target;
    IF encode(sha256(convert_to(original,'UTF8')),'hex')<>before_hash[i]
    THEN RAISE EXCEPTION 'sharing_repeat_predecessor_changed: %',target; END IF;
    EXECUTE replace(pg_get_functiondef(target),original,bodies[i]);
    IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=bodies[i] AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=after_hash[i] AND to_jsonb(p)-'prosrc'=props)
    THEN RAISE EXCEPTION 'sharing_repeat_properties_changed: %',target; END IF;
  END LOOP;
END $replace$;
COMMIT;
