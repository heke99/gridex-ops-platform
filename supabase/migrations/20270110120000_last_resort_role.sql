-- NY.48, NY.49. Publicering och bolagets eget beslut är separata uppgifter.
BEGIN;

CREATE TABLE public.last_resort_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies,
  environment text NOT NULL CHECK (environment IN ('test','production')),
  grid_owner_id uuid NOT NULL REFERENCES public.grid_owners,
  publication_id uuid REFERENCES public.last_resort_area_sources,
  grid_areas text[] NOT NULL CHECK (cardinality(grid_areas)>0),
  valid_from date NOT NULL CHECK (valid_from >= DATE '2027-07-01' AND isfinite(valid_from)),
  valid_until date CHECK (valid_until > valid_from AND isfinite(valid_until)),
  source_reference text NOT NULL CHECK (length(btrim(source_reference)) BETWEEN 1 AND 500),
  mode text NOT NULL DEFAULT 'disabled' CHECK (mode IN ('disabled','enabled','never')),
  channel text CHECK (channel IN ('written','z26')),
  agent_id uuid,
  mandate_reference text CHECK (length(btrim(mandate_reference)) BETWEEN 1 AND 500),
  actor_user_id uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  CHECK (mode <> 'enabled' OR (publication_id IS NOT NULL AND channel IS NOT NULL)),
  CHECK (mode <> 'never' OR publication_id IS NULL),
  CHECK (agent_id IS NULL OR mandate_reference IS NOT NULL)
);
CREATE INDEX last_resort_roles_scope_idx ON public.last_resort_roles(company_id,environment,grid_owner_id);
ALTER TABLE public.last_resort_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.last_resort_roles FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.last_resort_roles FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_last_resort_roles_v1(p_company_id uuid,p_actor_user_id uuid,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id,p_actor_user_id,false);
  RETURN jsonb_build_object(
    'roles', (SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'publicationId',r.publication_id,
      'gridOwnerId',r.grid_owner_id,'gridAreas',r.grid_areas,'validFrom',r.valid_from,'validUntil',r.valid_until,
      'mode',r.mode,'channel',r.channel,'actorUserId',r.actor_user_id,'sourceReference',r.source_reference,
      'mandateReference',r.mandate_reference) ORDER BY r.decided_at DESC,r.id),'[]')
      FROM public.last_resort_roles r JOIN public.grid_owners g ON g.id=r.grid_owner_id
      WHERE r.company_id=p_company_id AND r.environment=p_environment
        AND g.environment=p_environment AND (g.company_id IS NULL OR g.company_id=p_company_id)),
    'publications', (SELECT coalesce(jsonb_agg(public.gridex_last_resort_source_json_v1(s) ORDER BY s.valid_from DESC,s.id),'[]')
      FROM public.last_resort_area_sources s JOIN public.grid_owners g ON g.id=s.grid_owner_id
      WHERE s.company_id=p_company_id AND s.environment=p_environment
        AND g.environment=p_environment AND g.is_active AND (g.company_id IS NULL OR g.company_id=p_company_id) AND s.kind='publication' AND s.reviewed_at IS NOT NULL AND s.withdrawn_at IS NULL));
END
$$;

-- Ett utgånget uppdrag får inte tolkas som att bolaget bedriver egen handel.
-- Kontrollera samma ombud på nytt när ett meddelande kommer.
CREATE FUNCTION public.gridex_last_resort_agent_v1(c uuid,env text,at_time timestamptz)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  ids uuid[];
BEGIN
  SELECT array_agg(r.id) FILTER (WHERE r.is_enabled AND r.valid_from<=at_time AND (r.valid_to IS NULL OR r.valid_to>at_time)
    AND r.edi_agreement_reference IS NOT NULL AND r.edi_agreement_signed_on <= (at_time AT TIME ZONE 'Etc/GMT-1')::date
    AND r.svk_approved_on <= (at_time AT TIME ZONE 'Etc/GMT-1')::date
    AND EXISTS (SELECT FROM unnest(r.mandate_roles) m WHERE lower(btrim(m))='electricity_supplier'))
  INTO ids FROM public.tenant_counterparty_relations r
    WHERE r.company_id=c AND r.environment=env AND r.relation_type='ediel_transport_agent'
    HAVING count(*)>0;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF cardinality(ids) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'last_resort_role_mandate' USING ERRCODE='22023'; END IF;
  RETURN ids[1];
END
$$;

CREATE FUNCTION public.gridex_last_resort_set_role_v1(p_company_id uuid,p_actor_user_id uuid,p_environment text,p_role jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  r public.last_resort_roles;
  previous public.last_resort_roles;
  s public.last_resort_area_sources;
  c public.companies;
  dso text;
  area text;
  starts timestamptz;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id,p_actor_user_id,true);
  IF NOT public.gridex_last_resort_may_be_responsible_v1(p_company_id,p_actor_user_id) THEN
    RAISE EXCEPTION 'last_resort_forbidden' USING ERRCODE='42501';
  END IF;
  -- Serialisera beslut för även den första posten i ett område.
  SELECT * INTO c FROM public.companies WHERE id=p_company_id FOR UPDATE;
  r.id := nullif(p_role->>'id','')::uuid;
  r.company_id := p_company_id;
  r.environment := p_environment;
  r.grid_owner_id := (p_role->>'gridOwnerId')::uuid;
  r.publication_id := nullif(p_role->>'publicationId','')::uuid;
  r.valid_from := (p_role->>'validFrom')::date;
  r.valid_until := nullif(p_role->>'validUntil','')::date;
  r.mode := p_role->>'mode';
  r.channel := nullif(p_role->>'channel','');
  r.source_reference := nullif(btrim(p_role->>'sourceReference'),'');
  r.actor_user_id := p_actor_user_id;
  r.decided_at := clock_timestamp();
  SELECT array_agg(DISTINCT btrim(a) ORDER BY btrim(a)) INTO r.grid_areas FROM jsonb_array_elements_text(p_role->'gridAreas') a;
  SELECT ediel_id INTO dso FROM public.grid_owners WHERE id=r.grid_owner_id AND is_active AND environment=p_environment
    AND (company_id=p_company_id OR company_id IS NULL);
  IF dso IS NULL OR dso !~ '^[0-9]{5}$' OR r.environment IS NULL OR r.environment NOT IN ('test','production')
    OR r.mode IS NULL OR r.mode NOT IN ('enabled','disabled','never') OR r.channel NOT IN ('written','z26')
    OR r.valid_from IS NULL OR NOT isfinite(r.valid_from) OR r.valid_from<DATE '2027-07-01'
    OR r.valid_until<=r.valid_from OR NOT isfinite(r.valid_until) OR r.source_reference IS NULL OR length(r.source_reference)>500
    OR r.grid_areas IS NULL OR EXISTS (SELECT FROM unnest(r.grid_areas) a WHERE a IS NULL OR length(a) NOT BETWEEN 1 AND 35 OR a ~ '[[:space:],]')
    OR (r.mode='enabled' AND (r.publication_id IS NULL OR r.channel IS NULL))
    OR (r.mode='never' AND r.publication_id IS NOT NULL) THEN
    RAISE EXCEPTION 'last_resort_role_invalid' USING ERRCODE='22023';
  END IF;
  IF r.id IS NOT NULL THEN
    SELECT * INTO previous FROM public.last_resort_roles WHERE id=r.id AND company_id=p_company_id
      AND environment=p_environment FOR UPDATE;
    IF NOT FOUND OR previous.grid_owner_id<>r.grid_owner_id OR previous.publication_id IS DISTINCT FROM r.publication_id THEN
      RAISE EXCEPTION 'last_resort_forbidden' USING ERRCODE='42501';
    END IF;
  END IF;
  -- En tidigare granskad källa kan ha återtagits. Tillåt fortfarande att
  -- stänga av exakt det tidigare beslutet, utan att byta område eller period.
  IF r.publication_id IS NOT NULL AND NOT (previous.id IS NOT NULL AND r.mode='disabled'
    AND previous.publication_id IS NOT DISTINCT FROM r.publication_id
    AND previous.grid_owner_id=r.grid_owner_id AND previous.grid_areas=r.grid_areas
    AND previous.valid_from=r.valid_from AND previous.valid_until IS NOT DISTINCT FROM r.valid_until) THEN
    SELECT * INTO s FROM public.last_resort_area_sources WHERE id=r.publication_id AND company_id=p_company_id
      AND environment=p_environment AND grid_owner_id=r.grid_owner_id AND kind='publication'
      AND reviewed_at IS NOT NULL AND withdrawn_at IS NULL AND valid_from<=r.valid_from
      AND (valid_until IS NULL OR valid_until>=coalesce(r.valid_until,'infinity'::date)) FOR SHARE;
    IF NOT FOUND OR (r.mode='enabled' AND (
      s.supplier_org_number IS DISTINCT FROM coalesce(c.normalized_org_number,public.gridex_normalize_org_number(c.organization_number))
      OR s.supplier_ediel_id IS DISTINCT FROM coalesce(nullif(btrim(CASE WHEN p_environment='test' THEN c.test_ediel_id
        ELSE c.production_ediel_id END),''),btrim(c.ediel_id)))) THEN
      RAISE EXCEPTION 'last_resort_role_publication' USING ERRCODE='22023';
    END IF;
  END IF;
  IF r.mode='enabled' AND EXISTS (
    SELECT FROM public.last_resort_area_sources conflict
    WHERE conflict.company_id=p_company_id AND conflict.environment=p_environment
      AND conflict.grid_owner_id=r.grid_owner_id AND conflict.kind='publication'
      AND conflict.reviewed_at IS NOT NULL AND conflict.withdrawn_at IS NULL
      AND conflict.area_code=s.area_code AND conflict.area_version=s.area_version
      AND daterange(conflict.valid_from,conflict.valid_until) && daterange(r.valid_from,r.valid_until)
      AND (conflict.supplier_ediel_id,conflict.supplier_org_number)<>(s.supplier_ediel_id,s.supplier_org_number)
  ) THEN RAISE EXCEPTION 'last_resort_role_publication' USING ERRCODE='22023'; END IF;
  IF EXISTS (SELECT FROM public.last_resort_roles x WHERE x.company_id=p_company_id AND x.environment=p_environment
    AND x.id IS DISTINCT FROM r.id AND x.grid_areas && r.grid_areas
    AND daterange(x.valid_from,x.valid_until) && daterange(r.valid_from,r.valid_until)
    AND (x.mode='never' OR EXISTS (SELECT FROM public.last_resort_area_sources src
      WHERE src.id=x.publication_id AND src.reviewed_at IS NOT NULL AND src.withdrawn_at IS NULL))
    AND (r.mode='never' OR s.id IS NOT NULL)) THEN
    RAISE EXCEPTION 'last_resort_role_overlap' USING ERRCODE='22023';
  END IF;
  IF r.mode='enabled' THEN
    starts := r.valid_from::timestamp AT TIME ZONE 'Etc/GMT-1';
    r.agent_id := public.gridex_last_resort_agent_v1(p_company_id,p_environment,starts);
    IF r.agent_id IS NOT NULL THEN
      r.mandate_reference := nullif(btrim(p_role->>'mandateReference'),'');
      IF r.mandate_reference IS NULL OR length(r.mandate_reference)>500 THEN
        RAISE EXCEPTION 'last_resort_role_mandate' USING ERRCODE='22023';
      END IF;
    END IF;
    FOREACH area IN ARRAY r.grid_areas LOOP
      IF gridex_brp_changes.registered_brp_v1(p_company_id,p_environment,dso,area,'consumption',starts)->>'status'
        IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'last_resort_role_brp' USING ERRCODE='22023'; END IF;
    END LOOP;
  END IF;
  IF previous.id IS NULL THEN
    r.id := gen_random_uuid();
    INSERT INTO public.last_resort_roles SELECT r.*;
  ELSE
    UPDATE public.last_resort_roles SET grid_owner_id=r.grid_owner_id, publication_id=r.publication_id,
      grid_areas=r.grid_areas,valid_from=r.valid_from,valid_until=r.valid_until,mode=r.mode,channel=r.channel,
      agent_id=r.agent_id,mandate_reference=r.mandate_reference,source_reference=r.source_reference,
      actor_user_id=r.actor_user_id,decided_at=r.decided_at WHERE id=r.id AND company_id=p_company_id;
  END IF;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values)
    VALUES(p_company_id,p_actor_user_id,'last_resort_role',r.id::text,'last_resort.role_'||r.mode,to_jsonb(previous),to_jsonb(r));
  RETURN jsonb_build_object('id',r.id);
END
$$;

-- Matcha de juridiska aktörerna och den dag leveransen avser. Oklara eller
-- motstridiga underlag är aldrig i sig ett skäl att avvisa en anmälan.
CREATE FUNCTION public.gridex_last_resort_lookup_v1(p_company_id uuid,p_environment text,p_grid_area text,
  p_day date,p_dso_ediel_id text,p_supplier_ediel_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  org text;
  result jsonb := jsonb_build_object('companyId',p_company_id,'environment',p_environment,'gridArea',p_grid_area,
    'day',p_day,'decision','unknown','enabled',false);
  r public.last_resort_roles;
  own boolean;
  other_supplier boolean;
  inconsistent boolean;
  active boolean := false;
  starts timestamptz := p_day::timestamp AT TIME ZONE 'Etc/GMT-1';
BEGIN
  SELECT coalesce(c.normalized_org_number,public.gridex_normalize_org_number(c.organization_number)) INTO org
    FROM public.companies c WHERE c.id=p_company_id AND p_environment IN ('test','production')
    AND p_day>=DATE '2027-07-01' AND isfinite(p_day) AND p_dso_ediel_id ~ '^[0-9]{5}$'
    AND p_supplier_ediel_id ~ '^[0-9]{5}$' AND p_supplier_ediel_id=coalesce(nullif(btrim(
      CASE WHEN p_environment='test' THEN c.test_ediel_id ELSE c.production_ediel_id END),''),btrim(c.ediel_id));
  IF org IS NULL THEN RETURN result; END IF;
  SELECT x.* INTO r FROM public.last_resort_roles x JOIN public.grid_owners g ON g.id=x.grid_owner_id
    WHERE x.company_id=p_company_id AND x.environment=p_environment AND p_grid_area=ANY(x.grid_areas)
      AND g.ediel_id=p_dso_ediel_id AND g.environment=p_environment AND g.is_active AND (g.company_id IS NULL OR g.company_id=p_company_id)
      AND daterange(x.valid_from,x.valid_until) @> p_day AND (x.mode='never' OR EXISTS (SELECT FROM public.last_resort_area_sources src
      WHERE src.id=x.publication_id AND src.reviewed_at IS NOT NULL AND src.withdrawn_at IS NULL));
  -- Även befintliga granskade punktkopplingar bär nätområdes-id.
  WITH sources AS (
    SELECT s.* FROM public.last_resort_area_sources s JOIN public.grid_owners g ON g.id=s.grid_owner_id
    WHERE s.company_id=p_company_id AND s.environment=p_environment AND g.ediel_id=p_dso_ediel_id
      AND g.environment=p_environment AND g.is_active AND (g.company_id IS NULL OR g.company_id=p_company_id)
      AND s.reviewed_at IS NOT NULL AND s.withdrawn_at IS NULL AND daterange(s.valid_from,s.valid_until) @> p_day
  ), areas AS (
    SELECT grid_owner_id,area_code,area_version FROM sources
      WHERE (kind='area_link' AND grid_area_code=p_grid_area) OR id=r.publication_id
  )
  SELECT bool_or(s.supplier_ediel_id=p_supplier_ediel_id AND s.supplier_org_number=org),
    bool_or(s.supplier_ediel_id<>p_supplier_ediel_id AND s.supplier_org_number<>org),
    bool_or((s.supplier_ediel_id=p_supplier_ediel_id)<>(s.supplier_org_number=org))
    INTO own,other_supplier,inconsistent FROM sources s JOIN areas USING(grid_owner_id,area_code,area_version)
    WHERE s.kind='publication';
  IF inconsistent OR (own AND other_supplier) THEN RETURN result; END IF;
  IF own THEN
    IF r.mode='enabled' AND EXISTS (SELECT FROM public.last_resort_area_sources s WHERE s.id=r.publication_id
      AND s.reviewed_at IS NOT NULL AND s.withdrawn_at IS NULL AND s.supplier_ediel_id=p_supplier_ediel_id
      AND s.supplier_org_number=org AND daterange(s.valid_from,s.valid_until) @> p_day) THEN
      BEGIN
        active := public.gridex_last_resort_agent_v1(p_company_id,p_environment,starts) IS NOT DISTINCT FROM r.agent_id
          AND gridex_brp_changes.registered_brp_v1(p_company_id,p_environment,p_dso_ediel_id,p_grid_area,
            'consumption',starts)->>'status'='authorized';
      EXCEPTION WHEN invalid_parameter_value THEN active := false;
      END;
    END IF;
    RETURN result || jsonb_build_object('decision','own','enabled',coalesce(active,false));
  END IF;
  IF other_supplier THEN RETURN result || jsonb_build_object('decision','other'); END IF;
  IF r.mode='never' THEN RETURN result || jsonb_build_object('decision','never'); END IF;
  RETURN result;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_last_resort_agent_v1(uuid,text,timestamptz),
  public.gridex_last_resort_roles_v1(uuid,uuid,text),public.gridex_last_resort_set_role_v1(uuid,uuid,text,jsonb),
  public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_last_resort_roles_v1(uuid,uuid,text),
  public.gridex_last_resort_set_role_v1(uuid,uuid,text,jsonb),public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text)
  TO service_role;
COMMIT;
