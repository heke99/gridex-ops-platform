-- Direct delivery can regain the exact same dependency hash after an agent
-- is disabled. Keep the affected production roles at the time of the change,
-- independent of editable readiness flags and later edits to the mandate.
CREATE FUNCTION gridex_ediel_readiness.record_agent_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 previous public.tenant_counterparty_relations%rowtype;
 following public.tenant_counterparty_relations%rowtype;
 observed timestamptz := clock_timestamp();
BEGIN
 IF TG_OP <> 'INSERT' THEN previous := OLD; END IF;
 IF TG_OP <> 'DELETE' THEN following := NEW; END IF;

 -- Preserve an elapsed scheduled boundary before edits or removal hide it.
 -- A late cleanup must not invalidate a fresh test made after the actual end.
 IF previous.environment='production' AND previous.relation_type='ediel_transport_agent'
    AND previous.is_enabled AND previous.valid_from<=observed THEN
  INSERT INTO public.ediel_retest_invalidations(company_id,source_id,actor_role,source_type,reason,created_at)
  SELECT DISTINCT previous.company_id,previous.id,lower(btrim(r.val)),
    'production_transport_agent_change','Tidigare giltighetsgräns för Ediel-ombud.',b.boundary
  FROM unnest(previous.mandate_roles) r(val)
  CROSS JOIN LATERAL (SELECT CASE WHEN previous.valid_to<=observed THEN previous.valid_to
                                ELSE previous.valid_from END AS boundary) b
  WHERE nullif(btrim(r.val),'') IS NOT NULL
   AND (previous.valid_to<=observed OR previous.valid_from IS DISTINCT FROM following.valid_from)
   AND NOT EXISTS (
    SELECT FROM public.ediel_retest_invalidations e
    WHERE e.company_id=previous.company_id AND e.source_id=previous.id
     AND e.actor_role=lower(btrim(r.val)) AND e.source_type='production_transport_agent_change'
     AND e.created_at>=b.boundary AND e.message_family IS NULL
   );
 END IF;

 -- An unchanged role with the same agent is unaffected by a different role
 -- being added or removed. Only compare currently effective relationships.
 WITH sides AS (
  SELECT * FROM (VALUES (1,previous), (2,following)) AS snapshots(side,item)
 ), roles AS (
  SELECT DISTINCT side,(item).company_id AS company_id, (item).id AS relation_id,
         (item).counterparty_actor_id AS agent, lower(btrim(r.val)) AS actor_role
  FROM sides CROSS JOIN LATERAL unnest((item).mandate_roles) r(val)
  WHERE (item).relation_type='ediel_transport_agent' AND (item).environment='production'
   AND (item).is_enabled AND (item).valid_from<=observed
   AND ((item).valid_to IS NULL OR (item).valid_to>observed)
   AND nullif(btrim(r.val),'') IS NOT NULL
 )
 INSERT INTO public.ediel_retest_invalidations(company_id,source_id,actor_role,source_type,reason,created_at)
 SELECT company_id,relation_id,actor_role,'production_transport_agent_change',
        'Ändrad ombudsroll för Ediel i produktion. Ny AGT krävs.',observed
 FROM roles GROUP BY company_id,relation_id,actor_role,agent HAVING count(*)=1;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.record_agent_change() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER ediel_record_agent_change
 AFTER INSERT OR UPDATE OR DELETE ON public.tenant_counterparty_relations
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.record_agent_change();

-- The local boundary determines evidence freshness only. It does not date a
-- loss of approval in the external portal or calculate any external deadline.
CREATE FUNCTION gridex_ediel_readiness.agt_current_for_agent_change(
 p_company uuid, p_role text, p_family text, p_tested timestamptz
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
 SELECT p_tested IS NOT NULL AND isfinite(p_tested) AND NOT EXISTS (
  SELECT FROM public.ediel_retest_invalidations e
  WHERE e.company_id=p_company AND e.created_at>=p_tested
   AND e.source_type='production_transport_agent_change' AND e.actor_role=p_role
   AND (e.message_family IS NULL OR e.message_family=p_family)
 ) AND NOT EXISTS (
  -- Scheduled starts and ends can take effect without a write at the boundary.
  SELECT FROM public.tenant_counterparty_relations r
  WHERE r.company_id=p_company AND r.environment='production'
   AND r.relation_type='ediel_transport_agent' AND r.is_enabled
   AND EXISTS (SELECT FROM unnest(r.mandate_roles) x(role_name) WHERE lower(btrim(x.role_name))=p_role)
   AND ((r.valid_from>=p_tested AND r.valid_from<=now())
     OR (r.valid_to>=p_tested AND r.valid_to<=now()))
 )
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.agt_current_for_agent_change(uuid,text,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

DO $upgrade$
DECLARE
 target regprocedure;
 body text;
 before_clause text;
 after_clause text;
BEGIN
 FOR target,before_clause,after_clause IN SELECT * FROM (VALUES
  ('public.ediel_record_scoped_capability_evidence_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,uuid[],timestamptz)'::regprocedure,
   $a$AND e.approved_at BETWEEN e.tested_at AND clock_timestamp()$a$,
   $b$AND (e.evidence_type<>'AGT' OR gridex_ediel_readiness.agt_current_for_agent_change(p_company_id,p_actor_role,p_family,e.tested_at))
   AND e.approved_at BETWEEN e.tested_at AND clock_timestamp()$b$),
  ('public.ediel_scoped_capability_readiness_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text)'::regprocedure,
   $a$OR (live.approved_at BETWEEN live.tested_at AND clock_timestamp()) IS NOT TRUE$a$,
   $b$OR (live.evidence_type='AGT' AND gridex_ediel_readiness.agt_current_for_agent_change(p_company_id,p_actor_role,p_family,live.tested_at) IS NOT TRUE)
      OR (live.approved_at BETWEEN live.tested_at AND clock_timestamp()) IS NOT TRUE$b$)
 ) AS patches(fn,prior,updated)
 LOOP
  body := pg_catalog.pg_get_functiondef(target);
  IF length(body)-length(replace(body,before_clause,''))<>length(before_clause)
     OR position(after_clause IN body)>0 THEN
   RAISE EXCEPTION 'Unexpected Ediel AGT predecessor %',target;
  END IF;
  EXECUTE replace(body,before_clause,after_clause);
 END LOOP;
END $upgrade$;
