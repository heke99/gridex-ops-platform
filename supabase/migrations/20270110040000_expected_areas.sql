-- NY.53. Bolagets förväntade områden och de faktiska områdena redovisas åtskilda.
SET lock_timeout = '5s';

CREATE TABLE public.ediel_supplier_areas (
  company_id uuid NOT NULL REFERENCES public.companies(id),
  environment text NOT NULL CHECK(environment IN ('production','test')),
  codes text[] NOT NULL CHECK(cardinality(codes)>0 AND array_position(codes,NULL) IS NULL),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES auth.users(id),
  PRIMARY KEY(company_id,environment)
);
ALTER TABLE public.ediel_supplier_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_supplier_areas FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_supplier_areas FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_admin_set_supplier_areas_v1(
  p_company_id uuid, p_environment text, p_actor_user_id uuid, p_codes jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  selected text[];
BEGIN
  IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN
    RAISE EXCEPTION 'supplier_areas_forbidden' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_codes) IS DISTINCT FROM 'array' OR p_codes='[]'::jsonb
    OR p_company_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test','production') THEN
    RAISE EXCEPTION 'supplier_areas_invalid';
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(p_codes) v WHERE jsonb_typeof(v)<>'string'
    OR length(btrim(v#>>'{}')) NOT BETWEEN 1 AND 35 OR v#>>'{}' ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'supplier_areas_invalid';
  END IF;
  SELECT array_agg(DISTINCT btrim(code) ORDER BY btrim(code)) INTO selected FROM jsonb_array_elements_text(p_codes) code;
  INSERT INTO public.ediel_supplier_areas(company_id,environment,codes,updated_by)
    VALUES(p_company_id,p_environment,selected,p_actor_user_id)
    ON CONFLICT(company_id,environment) DO UPDATE SET codes=excluded.codes,updated_by=excluded.updated_by,updated_at=now();
END $$;

CREATE FUNCTION public.gridex_admin_supplier_areas_v1(p_company_id uuid,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  selected text[];
  result jsonb := '[]';
  ready boolean;
  area record;
  dir text;
  evidence jsonb;
  ids jsonb;
  owner_id text;
  ground gridex_brp_changes.registry_grounds%ROWTYPE;
  checked_at timestamptz := statement_timestamp();
BEGIN
  IF p_company_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test','production') THEN
    RAISE EXCEPTION 'supplier_areas_invalid';
  END IF;
  SELECT codes INTO selected FROM public.ediel_supplier_areas WHERE company_id=p_company_id AND environment=p_environment;
  selected := coalesce(selected,'{}');
  ready := cardinality(selected)>0;
  FOR area IN
    WITH sources AS (
      SELECT unnest(selected) AS code,NULL::text AS owner
      UNION ALL
      SELECT nullif(btrim(m.grid_area_code),''),nullif(btrim(m.grid_owner_ediel_id),'')
      FROM public.metering_points m
      WHERE m.company_id=p_company_id AND m.is_test_data=(p_environment='test')
        AND m.archived_at IS NULL AND m.closed_at IS NULL AND m.status NOT IN ('inactive','closed','ended')
        AND (m.end_date IS NULL OR m.end_date>=(checked_at AT TIME ZONE 'Europe/Stockholm')::date)
      UNION ALL
      SELECT coalesce(nullif(btrim(c.grid_area_code_used),''),nullif(btrim(m.grid_area_code),''),nullif(btrim(s.grid_area_code),'')),NULL::text
      FROM public.customer_contracts c
      LEFT JOIN public.metering_points m ON m.company_id=c.company_id AND m.id=c.metering_point_id
      LEFT JOIN public.customer_sites s ON s.company_id=c.company_id AND s.id=coalesce(c.customer_site_id,c.site_id)
      WHERE c.company_id=p_company_id AND c.status IN ('signed','active')
        AND (coalesce(m.is_test_data,s.is_test_data) IS NULL OR coalesce(m.is_test_data,s.is_test_data)=(p_environment='test'))
    )
    SELECT code,min(owner) AS owner,count(DISTINCT owner) AS owners FROM sources GROUP BY code ORDER BY code
  LOOP
    ids := '{}'::jsonb;
    owner_id := area.owner;
    IF NOT coalesce(area.code=ANY(selected),false) THEN ready := false; END IF;
    FOREACH dir IN ARRAY ARRAY['consumption','production'] LOOP
      evidence := NULL;
      IF area.code IS NOT NULL AND area.owners<=1 THEN
        ground := gridex_brp_changes.registered_ground_v1(p_company_id,p_environment,area.code,dir,checked_at);
        IF ground.id IS NOT NULL THEN
          owner_id := coalesce(owner_id,ground.dso_ediel_id);
          evidence := gridex_brp_changes.registered_brp_v1(p_company_id,p_environment,owner_id,area.code,dir,checked_at);
        END IF;
      END IF;
      IF evidence->>'status' IS DISTINCT FROM 'authorized' OR evidence->>'brpEdielId' IS NULL THEN
        ready := false;
        ids := ids || jsonb_build_object(dir,NULL);
      ELSE
        ids := ids || jsonb_build_object(dir,evidence->>'brpEdielId');
      END IF;
    END LOOP;
    result := result || jsonb_build_array(ids || jsonb_build_object('code',area.code,'expected',coalesce(area.code=ANY(selected),false)));
  END LOOP;
  RETURN jsonb_build_object('expected',selected,'ready',ready,'areas',result);
END $$;

CREATE FUNCTION public.gridex_guard_supplier_areas_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.relation_type='ediel_transport_agent' AND NEW.is_enabled
    AND (TG_OP='INSERT' OR NOT OLD.is_enabled OR NEW.relation_type<>OLD.relation_type) THEN
    PERFORM 1 FROM public.ediel_supplier_areas WHERE company_id=NEW.company_id AND environment=NEW.environment FOR SHARE;
    IF (public.gridex_admin_supplier_areas_v1(NEW.company_id,NEW.environment)->'ready') IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'supplier_areas_incomplete';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_areas_before_activation BEFORE INSERT OR UPDATE ON public.tenant_counterparty_relations
FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_supplier_areas_v1();

REVOKE ALL ON FUNCTION public.gridex_guard_supplier_areas_v1() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.gridex_admin_supplier_areas_v1(uuid,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.gridex_admin_set_supplier_areas_v1(uuid,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_supplier_areas_v1(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_supplier_areas_v1(uuid,text,uuid,jsonb) TO service_role;
