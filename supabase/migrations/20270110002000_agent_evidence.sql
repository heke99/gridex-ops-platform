-- NY.53. Bevis för aktören är gemensamma. Bolagets bevis stannar på uppdraget.
SET lock_timeout = '5s';

CREATE TABLE public.ediel_agent_evidence (
  actor_id uuid PRIMARY KEY REFERENCES public.platform_market_actors(id),
  agent_edi_reference text,
  agent_edi_signed_on date,
  svk_approval_reference text,
  svk_approved_on date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES auth.users(id)
);
ALTER TABLE public.ediel_agent_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_agent_evidence FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_agent_evidence FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.tenant_counterparty_relations
  ADD COLUMN notice_reference text,
  ADD COLUMN assignment_reference text,
  ADD COLUMN assignment_signed_on date,
  ADD COLUMN processing_signed_on date;

CREATE FUNCTION public.gridex_admin_agent_evidence_v1(p_company_id uuid, p_relation_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.tenant_counterparty_relations%ROWTYPE;
  e public.ediel_agent_evidence%ROWTYPE;
  gaps text[] := '{}';
  check_at timestamptz;
  evidence_day date;
  area record;
  dir text;
  any_area boolean := false;
BEGIN
  SELECT * INTO r FROM public.tenant_counterparty_relations
    WHERE company_id=p_company_id AND id=p_relation_id AND relation_type='ediel_transport_agent';
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_mandate_not_found'; END IF;
  SELECT * INTO e FROM public.ediel_agent_evidence WHERE actor_id=r.counterparty_actor_id;
  check_at := greatest(r.valid_from,statement_timestamp());
  evidence_day := (least(r.valid_from,statement_timestamp()) AT TIME ZONE 'Europe/Stockholm')::date;

  IF r.edi_agreement_reference IS NULL OR r.edi_agreement_signed_on IS NULL OR r.edi_agreement_signed_on>evidence_day THEN
    gaps := array_append(gaps,'Bolagets EDI-avtal och datum');
  END IF;
  IF e.agent_edi_reference IS NULL OR e.agent_edi_signed_on IS NULL OR e.agent_edi_signed_on>evidence_day THEN
    gaps := array_append(gaps,'Ombudets EDI-avtal och datum');
  END IF;
  IF e.svk_approval_reference IS NULL OR e.svk_approved_on IS NULL OR e.svk_approved_on>evidence_day THEN
    gaps := array_append(gaps,'Svenska kraftnäts godkännande och datum');
  END IF;
  IF r.notice_reference IS NULL OR r.agent_start_notice_on IS NULL OR r.mandate_scope IS NULL THEN
    gaps := array_append(gaps,'Anmälan av ombud, datum och ansvarsområde');
  END IF;
  IF r.assignment_reference IS NULL OR r.assignment_signed_on IS NULL OR r.assignment_signed_on>evidence_day THEN
    gaps := array_append(gaps,'Uppdragsavtal och datum');
  END IF;
  IF r.processing_reference IS NULL OR r.processing_signed_on IS NULL OR r.processing_signed_on>evidence_day THEN
    gaps := array_append(gaps,'Biträdesavtal och datum');
  END IF;
  IF cardinality(r.mandate_roles)=0 OR nullif(btrim(r.mandate_functions),'') IS NULL THEN
    gaps := array_append(gaps,'Roller och funktioner');
  END IF;

  -- Beakta även områden under anslutning utan första mätpunkt.
  FOR area IN
    SELECT DISTINCT nullif(btrim(p.grid_area_code),'') AS code, nullif(btrim(p.grid_owner_ediel_id),'') AS dso
    FROM public.metering_points p
    WHERE p.company_id=p_company_id AND p.is_test_data=(r.environment='test')
      AND p.archived_at IS NULL AND p.closed_at IS NULL AND p.status NOT IN ('closed','ended','inactive')
      AND (p.end_date IS NULL OR p.end_date >= (check_at AT TIME ZONE 'Europe/Stockholm')::date)
    UNION
    SELECT x.grid_area_code,x.dso_ediel_id FROM gridex_brp_changes.registry_registrations x
    WHERE x.company_id=p_company_id AND x.environment=r.environment AND x.valid_from<=check_at
      AND (x.valid_to IS NULL OR check_at<x.valid_to)
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.registry_registration_reviews v
        WHERE v.company_id=x.company_id AND v.registration_id=x.id AND v.decision IN ('withdrawn','rejected'))
    ORDER BY 1,2
  LOOP
    any_area := true;
    IF area.code IS NULL OR area.dso IS NULL THEN
      gaps := array_append(gaps,'Nätområde eller nätägarens Ediel-id på mätpunkt');
      CONTINUE;
    END IF;
    FOREACH dir IN ARRAY ARRAY['consumption','production'] LOOP
      IF (gridex_brp_changes.registered_brp_v1(p_company_id,r.environment,area.dso,area.code,dir,check_at)->>'status') IS DISTINCT FROM 'authorized' THEN
        gaps := array_append(gaps,format('Godkänd balansansvarig i %s för %s',area.code,
          CASE WHEN dir='consumption' THEN 'förbrukning' ELSE 'produktion' END));
      END IF;
    END LOOP;
  END LOOP;
  IF NOT any_area THEN gaps := array_append(gaps,'Nätområde och godkänd balansansvarig för förbrukning och produktion'); END IF;
  RETURN jsonb_build_object('agent_edi_reference',e.agent_edi_reference,'agent_edi_signed_on',e.agent_edi_signed_on,
    'svk_approval_reference',e.svk_approval_reference,'svk_approved_on',e.svk_approved_on,
    'notice_reference',r.notice_reference,'notice_on',r.agent_start_notice_on,'assignment_reference',r.assignment_reference,
    'assignment_signed_on',r.assignment_signed_on,'processing_signed_on',r.processing_signed_on,'gaps',gaps);
END $$;

CREATE FUNCTION public.gridex_admin_set_agent_evidence_v1(
  p_company_id uuid, p_relation_id uuid, p_actor_user_id uuid, p_evidence jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.tenant_counterparty_relations%ROWTYPE;
  item record;
  d date;
  patch jsonb := p_evidence;
  e public.ediel_agent_evidence%ROWTYPE;
BEGIN
  IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN
    RAISE EXCEPTION 'agent_evidence_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT * INTO r FROM public.tenant_counterparty_relations
    WHERE company_id=p_company_id AND id=p_relation_id AND relation_type='ediel_transport_agent' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_mandate_not_found'; END IF;
  IF r.valid_to<=now() THEN RAISE EXCEPTION 'agent_mandate_ended'; END IF;
  IF jsonb_typeof(patch) IS DISTINCT FROM 'object' OR patch='{}' THEN RAISE EXCEPTION 'agent_evidence_invalid'; END IF;
  FOR item IN SELECT * FROM jsonb_each(patch) LOOP
    IF item.key NOT IN ('agent_edi_reference','agent_edi_signed_on','svk_approval_reference','svk_approved_on',
        'notice_reference','assignment_reference','assignment_signed_on','processing_signed_on')
       OR jsonb_typeof(item.value) NOT IN ('null','string') THEN RAISE EXCEPTION 'agent_evidence_invalid'; END IF;
    IF item.value='null'::jsonb THEN CONTINUE; END IF;
    IF right(item.key,3)='_on' THEN
      IF patch->>item.key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'agent_evidence_invalid'; END IF;
      d := (patch->>item.key)::date;
      IF d>(now() AT TIME ZONE 'Europe/Stockholm')::date THEN RAISE EXCEPTION 'agent_evidence_invalid'; END IF;
    ELSE
      patch := jsonb_set(patch,ARRAY[item.key],coalesce(to_jsonb(nullif(btrim(patch->>item.key),'')),'null'::jsonb));
    END IF;
  END LOOP;
  IF patch ?| ARRAY['agent_edi_reference','agent_edi_signed_on','svk_approved_on','svk_approval_reference'] THEN
    INSERT INTO public.ediel_agent_evidence(actor_id,updated_by) VALUES(r.counterparty_actor_id,p_actor_user_id)
      ON CONFLICT (actor_id) DO NOTHING;
    SELECT * INTO e FROM public.ediel_agent_evidence WHERE actor_id=r.counterparty_actor_id FOR UPDATE;
    e := jsonb_populate_record(e,patch);
    UPDATE public.ediel_agent_evidence SET agent_edi_reference=e.agent_edi_reference,agent_edi_signed_on=e.agent_edi_signed_on,
      svk_approval_reference=e.svk_approval_reference,svk_approved_on=e.svk_approved_on,updated_by=p_actor_user_id,updated_at=now()
      WHERE actor_id=r.counterparty_actor_id;
  END IF;
  IF patch ?| ARRAY['notice_reference','assignment_reference','assignment_signed_on','processing_signed_on'] THEN
    r := jsonb_populate_record(r,patch-'svk_approval_reference'-'svk_approved_on');
    UPDATE public.tenant_counterparty_relations SET notice_reference=r.notice_reference,assignment_reference=r.assignment_reference,
      assignment_signed_on=r.assignment_signed_on,processing_signed_on=r.processing_signed_on,
      agreement_updated_by=p_actor_user_id,agreement_updated_at=now() WHERE company_id=p_company_id AND id=p_relation_id;
  END IF;
  RETURN public.gridex_admin_agent_evidence_v1(p_company_id,p_relation_id);
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'agent_evidence_invalid';
END $$;

-- Kontroll före befintliga avtals- och aktiveringsspärrar. Äldre läsare behöver godkännandet på den aktiva raden.
CREATE FUNCTION public.gridex_guard_agent_evidence_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  proof jsonb;
BEGIN
  IF NEW.relation_type='ediel_transport_agent' AND NEW.is_enabled
    AND (TG_OP='INSERT' OR NOT OLD.is_enabled OR NEW.relation_type<>OLD.relation_type) THEN
    IF TG_OP='INSERT' OR (to_jsonb(NEW)-ARRAY['is_enabled','agreement_updated_at','agreement_updated_by'])
      IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['is_enabled','agreement_updated_at','agreement_updated_by']) THEN
      RAISE EXCEPTION 'agent_evidence_incomplete';
    END IF;
    PERFORM 1 FROM public.ediel_agent_evidence WHERE actor_id=NEW.counterparty_actor_id FOR SHARE;
    proof := public.gridex_admin_agent_evidence_v1(NEW.company_id,NEW.id);
    IF proof->'gaps' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'agent_evidence_incomplete'; END IF;
    NEW.svk_approved_on := (proof->>'svk_approved_on')::date;
    NEW.svk_approval_reference := proof->>'svk_approval_reference';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_evidence_before_activation BEFORE INSERT OR UPDATE ON public.tenant_counterparty_relations
FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_agent_evidence_v1();

REVOKE ALL ON FUNCTION public.gridex_guard_agent_evidence_v1() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.gridex_admin_agent_evidence_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.gridex_admin_set_agent_evidence_v1(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_agent_evidence_v1(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_agent_evidence_v1(uuid,uuid,uuid,jsonb) TO service_role;
