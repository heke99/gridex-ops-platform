-- NY.53, NY.58. Historiska uppdrag ligger kvar på samma relation.
SET lock_timeout = '5s';

ALTER TABLE public.tenant_counterparty_relations
  ADD COLUMN processing_reference text,
  ADD COLUMN mandate_functions text;

CREATE FUNCTION public.gridex_guard_agent_mandate_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.relation_type <> 'ediel_transport_agent' THEN RETURN NEW; END IF;
  IF NEW.valid_to <= NEW.valid_from OR NOT isfinite(NEW.valid_from)
    OR NOT isfinite(NEW.valid_to) THEN
    RAISE EXCEPTION 'agent_mandate_invalid_end';
  END IF;

  IF TG_OP='INSERT' OR (NEW.company_id,NEW.environment,NEW.counterparty_actor_id,NEW.valid_from,NEW.valid_to,NEW.relation_type)
    IS DISTINCT FROM (OLD.company_id,OLD.environment,OLD.counterparty_actor_id,OLD.valid_from,OLD.valid_to,OLD.relation_type) THEN
    -- Serialisera även när bolaget saknar tidigare uppdrag.
    PERFORM 1 FROM public.companies WHERE id=NEW.company_id FOR UPDATE;
    IF EXISTS (SELECT FROM public.tenant_actor_identifiers i
      WHERE i.company_id=NEW.company_id AND i.environment=NEW.environment
        AND i.identifier_type='EdielId' AND i.actor_id=NEW.counterparty_actor_id) THEN
      RAISE EXCEPTION 'ediel_transport_agent_not_distinct';
    END IF;
    IF EXISTS (SELECT FROM public.tenant_counterparty_relations r
      WHERE r.company_id=NEW.company_id AND r.environment=NEW.environment AND r.id<>NEW.id
        AND r.relation_type=NEW.relation_type
        AND (r.valid_to IS NULL OR NEW.valid_from<r.valid_to)
        AND (NEW.valid_to IS NULL OR r.valid_from<NEW.valid_to)) THEN
      RAISE EXCEPTION 'agent_mandate_overlap';
    END IF;
  END IF;

  IF NEW.is_enabled AND (TG_OP='INSERT' OR NOT OLD.is_enabled OR OLD.relation_type<>NEW.relation_type
      OR OLD.company_id<>NEW.company_id OR OLD.environment<>NEW.environment OR OLD.counterparty_actor_id<>NEW.counterparty_actor_id) THEN
    IF nullif(btrim(NEW.processing_reference),'') IS NULL OR nullif(btrim(NEW.mandate_functions),'') IS NULL THEN
      RAISE EXCEPTION 'agent_mandate_incomplete';
    END IF;
    -- Tas bort först efter samordnad leverans av 2.2.
    RAISE EXCEPTION 'agent_shared_ack_pending';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_guard_agent_mandate_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER tenant_counterparty_relations_transport_agent_mandate
BEFORE INSERT OR UPDATE ON public.tenant_counterparty_relations
FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_agent_mandate_v1();

CREATE FUNCTION public.gridex_admin_set_agent_mandate_v1(
  p_company_id uuid, p_relation_id uuid, p_processing_reference text, p_functions text,
  p_valid_to timestamptz, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.tenant_counterparty_relations%ROWTYPE;
  ref text := nullif(btrim(p_processing_reference),'');
  funcs text := nullif(btrim(p_functions),'');
BEGIN
  IF p_actor_user_id IS NULL THEN RAISE EXCEPTION 'agent_mandate_actor_required'; END IF;
  SELECT * INTO r FROM public.tenant_counterparty_relations
    WHERE company_id=p_company_id AND id=p_relation_id AND relation_type='ediel_transport_agent' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_mandate_not_found'; END IF;
  IF r.valid_to<=now() THEN RAISE EXCEPTION 'agent_mandate_ended'; END IF;
  IF r.is_enabled AND (ref IS NULL OR funcs IS NULL) THEN RAISE EXCEPTION 'agent_mandate_incomplete'; END IF;
  IF (r.processing_reference,r.mandate_functions,r.valid_to) IS NOT DISTINCT FROM (ref,funcs,p_valid_to) THEN RETURN r.id; END IF;
  UPDATE public.tenant_counterparty_relations SET processing_reference=ref, mandate_functions=funcs,
    valid_to=p_valid_to, agreement_updated_by=p_actor_user_id, agreement_updated_at=now()
    WHERE company_id=p_company_id AND id=p_relation_id;
  IF r.is_enabled THEN
    PERFORM public.gridex_require_ediel_agt_for_ombud_change_v1(p_company_id,r.id,'Ändrat ombudsuppdrag',p_actor_user_id);
  END IF;
  RETURN r.id;
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_set_agent_mandate_v1(uuid,uuid,text,text,timestamptz,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_agent_mandate_v1(uuid,uuid,text,text,timestamptz,uuid) TO service_role;
