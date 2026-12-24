-- NY.24. Läsning för handläggning. Ingen kvittens eller förändring av originalet.
BEGIN;
CREATE FUNCTION gridex_received_sources.review_lines_v1(raw text)
RETURNS TABLE (idx integer,doc text,fn text,sender text,recipient text,point text,agency text,
  area text,li text,consumption text,permission text,brp text,reason text)
LANGUAGE plpgsql IMMUTABLE SET search_path TO pg_catalog AS $$
DECLARE t jsonb; e jsonb; tag text; q text; characteristic text;
BEGIN
  idx := -1;
  FOR t IN SELECT value FROM jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(raw)) LOOP
    tag:=t->>'tag'; e:=t->'elements'; q:=e#>>'{1,0}';
    IF tag='BGM' THEN doc:=q; fn:=e#>>'{3,0}';
    ELSIF tag='NAD' AND idx=-1 THEN
      IF q='FR' THEN sender:=e#>>'{2,0}'; ELSIF q='DO' THEN recipient:=e#>>'{2,0}'; END IF;
    ELSIF tag='LIN' THEN
      IF idx>=0 THEN RETURN NEXT; END IF;
      idx:=idx+1; point:=nullif(e#>>'{3,0}',''); agency:=e#>>'{3,3}';
      area:=NULL;li:=NULL;consumption:=NULL;permission:=NULL;brp:=NULL;reason:=NULL;characteristic:=NULL;
    ELSIF idx>=0 AND tag='RFF' THEN
      IF q='LI' THEN li:=e#>>'{1,1}';
      ELSIF q='Z05' THEN area:=e#>>'{1,1}';
      ELSIF q='Z07' THEN consumption:=e#>>'{1,1}';
      ELSIF q='Z09' THEN permission:=e#>>'{1,1}'; END IF;
    ELSIF idx>=0 AND tag='NAD' AND q='Z02' THEN brp:=e#>>'{2,0}';
    ELSIF tag='CCI' THEN characteristic:=e#>>'{2,0}';
    ELSIF tag='CAV' AND characteristic='Z13' THEN reason:=q;
    END IF;
  END LOOP;
  IF idx>=0 THEN RETURN NEXT; END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_received_sources.review_lines_v1(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_prodat_received_value_reviews_v1(
  p_company_id uuid,p_actor_user_id uuid,p_environment text,p_message_ids uuid[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
DECLARE result jsonb;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
    RAISE EXCEPTION 'ediel_tenant_actor_forbidden' USING ERRCODE='42501';
  END IF;
  IF (p_environment IN ('test','production') AND cardinality(p_message_ids)<=50) IS NOT TRUE THEN
    RAISE EXCEPTION 'prodat_review_scope_required' USING ERRCODE='22023';
  END IF;
  PERFORM gridex_ai_processing.authorize_original_actor_v1(p_company_id,p_actor_user_id);
  IF gridex_bilateral_customer_sources.classified_scoped_permission_wallclock_v1(
      p_company_id,p_actor_user_id,'communication.read') IS NOT TRUE
    OR gridex_bilateral_customer_sources.classified_scoped_permission_wallclock_v1(
      p_company_id,p_actor_user_id,'customers.read') IS NOT TRUE THEN
    RAISE EXCEPTION 'ediel_tenant_actor_forbidden' USING ERRCODE='42501';
  END IF;

  WITH incoming AS MATERIALIZED (
    SELECT m.id,m.message_received_at AS arrived,l.*,
      encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') AS digest,
      CASE WHEN l.fn='1' OR l.reason='Z24' THEN l.doc WHEN l.doc='Z02' THEN 'Z01'
        WHEN l.doc='Z04' AND l.reason IN ('Z22','Z23') THEN 'Z03'
        WHEN l.doc='Z05' AND l.reason='Z22' THEN 'Z08'
        WHEN l.doc='Z14' THEN 'Z13' WHEN l.doc='Z15' THEN 'Z18' END AS original
    FROM public.ediel_messages m CROSS JOIN LATERAL gridex_received_sources.review_lines_v1(m.raw_payload) l
    WHERE m.company_id=p_company_id AND m.environment=p_environment AND m.id=ANY(p_message_ids)
      AND m.direction='inbound' AND m.message_family='PRODAT' AND m.message_standard='edifact'
      AND m.message_received_at IS NOT NULL AND m.message_code=l.doc
  ), candidates AS MATERIALIZED (
    SELECT m.raw_payload,m.message_code,m.direction,
      CASE WHEN m.direction='outbound' THEN m.message_sent_at ELSE m.message_received_at END AS observed
    FROM public.ediel_messages m
    WHERE m.company_id=p_company_id AND m.environment=p_environment
      AND m.message_family='PRODAT' AND m.message_standard='edifact'
      AND (CASE WHEN m.direction='outbound' THEN m.message_sent_at ELSE m.message_received_at END)
        <(SELECT max(arrived) FROM incoming)
      AND (m.message_code IN (SELECT original FROM incoming)
        OR m.message_code='Z14' AND EXISTS(SELECT FROM incoming WHERE doc IN ('Z15','Z18'))
        OR m.message_code IN ('Z03','Z04','Z09') AND EXISTS(SELECT FROM incoming WHERE brp IS NOT NULL OR consumption IS NOT NULL))
      AND EXISTS(SELECT FROM incoming i WHERE strpos(m.raw_payload,i.point)>0 OR strpos(m.raw_payload,i.consumption)>0
        OR left(m.raw_payload,3)='UNA' AND substring(m.raw_payload,7,1)<>'?' OR strpos(m.raw_payload,'?')>0)
      AND (m.immutable_payload_hash IS NULL OR m.immutable_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'))
  ), history AS MATERIALIZED (
    SELECT c.observed,c.direction,l.*
    FROM candidates c CROSS JOIN LATERAL gridex_received_sources.review_lines_v1(c.raw_payload) l
    WHERE l.doc=c.message_code AND l.fn IS DISTINCT FROM '1' AND l.reason IS DISTINCT FROM 'Z24'
  ), pairs AS MATERIALIZED (
    SELECT i.id,i.idx,h.doc,h.li,h.permission,h.brp,h.direction,h.observed,h.reason
    FROM incoming i JOIN history h ON h.point=i.point AND h.agency IS NOT DISTINCT FROM i.agency
      AND (h.area IS NULL OR i.area IS NULL OR h.area=i.area) AND h.observed<i.arrived
      AND (h.direction='inbound' AND h.sender=i.sender AND h.recipient=i.recipient
        OR h.direction='outbound' AND h.sender=i.recipient AND h.recipient=i.sender)
  ), issues AS (
    SELECT i.id,i.idx,i.doc,i.arrived,v.field FROM incoming i
    LEFT JOIN LATERAL (
      SELECT h.li,h.doc FROM pairs h WHERE h.id=i.id AND h.idx=i.idx AND h.doc=i.original
        AND h.direction=CASE WHEN i.original=i.doc THEN 'inbound' ELSE 'outbound' END
        AND (h.doc<>'Z08' OR h.reason='Z25')
        AND (h.doc<>'Z18' OR h.permission IS NOT DISTINCT FROM i.permission)
        AND (h.doc<>'Z13' OR i.reason NOT IN ('S17','S18') OR h.reason IS NULL OR h.reason=i.reason)
        AND (h.doc<>'Z03' OR i.reason NOT IN ('Z22','Z23') OR h.reason IS NULL OR h.reason=i.reason)
      ORDER BY (h.li=i.li) DESC NULLS LAST,h.observed DESC LIMIT 1
    ) ref ON true
    LEFT JOIN LATERAL (
      SELECT NOT (obj->'reasonCodes' ? 'PRODAT_CONSUMPTION_REFERENCE_UNKNOWN') AS known
      FROM gridex_received_sources.prodat_application_facets f
      JOIN gridex_received_sources.validation_assessments a ON a.id=f.assessment_id AND a.company_id=f.company_id
      CROSS JOIN LATERAL jsonb_array_elements(f.application_facts_text::jsonb->'objects') obj
      WHERE i.doc='Z04' AND i.reason='Z70' AND f.source_message_id=i.id AND f.company_id=p_company_id
        AND f.environment=p_environment AND f.source_payload_hash=i.digest
        AND obj#>>'{registers,0,lineIndex}'=i.idx::text
      ORDER BY a.assessed_at DESC,a.id DESC LIMIT 1
    ) saved ON true
    CROSS JOIN LATERAL (VALUES
      ('226',i.original IS NOT NULL AND (i.original NOT IN ('Z08','Z18') OR ref.doc IS NOT NULL)
        AND (nullif(i.li,'') IS NULL OR ref.li IS DISTINCT FROM i.li)),
      ('319',i.doc='Z04' AND i.reason='Z70' AND NOT coalesce(saved.known,
        EXISTS(SELECT FROM history h WHERE h.direction='outbound' AND h.doc='Z03' AND h.observed<i.arrived
          AND h.sender=i.recipient AND h.recipient=i.sender AND h.point=i.consumption)
        OR EXISTS(SELECT FROM public.metering_points p WHERE p.company_id=p_company_id AND p.created_at<=i.arrived
          AND public.gridex_normalize_metering_point_id(i.consumption) IN (p.normalized_metering_point_id,
            public.gridex_normalize_metering_point_id(p.ediel_metering_point_id)))
        OR EXISTS(SELECT FROM public.customer_sites s WHERE s.company_id=p_company_id AND s.created_at<=i.arrived
          AND s.normalized_facility_id=public.gridex_normalize_metering_point_id(i.consumption)))),
      ('325',i.doc IN ('Z15','Z18') AND i.permission IS NOT NULL AND NOT EXISTS(
        SELECT FROM pairs h WHERE h.id=i.id AND h.idx=i.idx AND h.doc='Z14' AND h.permission=i.permission
          AND h.direction=CASE WHEN i.doc='Z15' THEN 'inbound' ELSE 'outbound' END)),
      ('262',i.doc='Z05' AND i.brp IS NOT NULL AND i.brp IS DISTINCT FROM (
        SELECT h.brp FROM pairs h WHERE h.id=i.id AND h.idx=i.idx AND ((h.doc IN ('Z03','Z09') AND h.direction='outbound') OR (h.doc='Z04' AND h.direction='inbound'))
          AND h.brp IS NOT NULL ORDER BY h.observed DESC LIMIT 1))
    ) v(field,discrepancy) WHERE v.discrepancy
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('messageId',id,'environment',p_environment,'messageCode',doc,
    'receivedAt',arrived,'lineIndex',idx,'field',field) ORDER BY arrived DESC,id,idx,field),'[]'::jsonb)
  INTO result FROM issues;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.gridex_prodat_received_value_reviews_v1(uuid,uuid,text,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_prodat_received_value_reviews_v1(uuid,uuid,text,uuid[]) TO service_role;
COMMIT;
