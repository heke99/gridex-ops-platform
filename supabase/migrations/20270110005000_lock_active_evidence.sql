-- NY.53. Bevara bevis även när andra uppdrag använder samma ombud.
SET lock_timeout = '5s';

CREATE FUNCTION public.gridex_protect_active_evidence_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  deadline date;
  field text;
  required_text text[];
  required_dates text[];
  old_values jsonb;
  new_values jsonb;
BEGIN
  IF TG_TABLE_NAME='ediel_agent_evidence' THEN
    -- Aktiveringen tar FOR SHARE på samma bevisrad innan den prövar bevisen.
    -- Inkludera även redan aktiverade uppdrag med kommande start.
    SELECT (least(min(r.valid_from),statement_timestamp()) AT TIME ZONE 'Europe/Stockholm')::date
      INTO deadline FROM public.tenant_counterparty_relations r
      WHERE r.counterparty_actor_id=OLD.actor_id AND r.relation_type='ediel_transport_agent'
        AND r.is_enabled AND (r.valid_to IS NULL OR r.valid_to>statement_timestamp())
      HAVING count(*)>0;
    IF NOT FOUND THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
    IF TG_OP='DELETE' OR NEW.actor_id IS DISTINCT FROM OLD.actor_id THEN
      RAISE EXCEPTION 'agent_active_evidence_required';
    END IF;
    required_text := ARRAY['agent_edi_reference','svk_approval_reference'];
    required_dates := ARRAY['agent_edi_signed_on','svk_approved_on'];
  ELSE
    IF OLD.relation_type<>'ediel_transport_agent' OR NOT OLD.is_enabled OR OLD.valid_to<=statement_timestamp() THEN
      RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
    END IF;
    IF TG_OP='DELETE' OR (NEW.company_id,NEW.environment,NEW.counterparty_actor_id,NEW.relation_type)
      IS DISTINCT FROM (OLD.company_id,OLD.environment,OLD.counterparty_actor_id,OLD.relation_type) THEN
      RAISE EXCEPTION 'agent_active_evidence_required';
    END IF;
    deadline := (least(NEW.valid_from,statement_timestamp()) AT TIME ZONE 'Europe/Stockholm')::date;
    IF OLD.mandate_roles IS DISTINCT FROM NEW.mandate_roles AND
       (coalesce(cardinality(NEW.mandate_roles),0)=0 OR EXISTS (
          SELECT FROM unnest(NEW.mandate_roles) role WHERE coalesce(role,'') !~ '[^[:space:]]'
       )) THEN RAISE EXCEPTION 'agent_active_evidence_required'; END IF;
    required_text := ARRAY['edi_agreement_reference','mandate_scope','mandate_functions','processing_reference',
                           'assignment_reference','notice_reference','svk_approval_reference'];
    required_dates := ARRAY['edi_agreement_signed_on','processing_signed_on','assignment_signed_on',
                            'agent_start_notice_on','svk_approved_on'];
  END IF;

  -- Pröva bara ändrade fält. Äldre rader som behöver kompletteras måste gå att
  -- rätta stegvis och får inte blockera avaktivering eller överlämning.
  old_values := to_jsonb(OLD);
  new_values := to_jsonb(NEW);
  FOREACH field IN ARRAY required_text LOOP
    IF old_values->field IS DISTINCT FROM new_values->field AND
      (coalesce(new_values->>field,'') !~ '[^[:space:]]' OR new_values->>field ~ '[[:cntrl:]]' AND field NOT IN ('mandate_scope','mandate_functions')) THEN
      RAISE EXCEPTION 'agent_active_evidence_required';
    END IF;
  END LOOP;
  FOREACH field IN ARRAY required_dates LOOP
    IF old_values->field IS DISTINCT FROM new_values->field AND
      (new_values->>field IS NULL OR NOT isfinite((new_values->>field)::date) OR (new_values->>field)::date>deadline) THEN
      RAISE EXCEPTION 'agent_active_evidence_required';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_protect_active_evidence_v1() FROM PUBLIC,anon,authenticated;

CREATE TRIGGER agent_protect_shared_evidence BEFORE UPDATE OR DELETE ON public.ediel_agent_evidence
FOR EACH ROW EXECUTE FUNCTION public.gridex_protect_active_evidence_v1();
CREATE TRIGGER agent_protect_local_evidence BEFORE UPDATE OR DELETE ON public.tenant_counterparty_relations
FOR EACH ROW EXECUTE FUNCTION public.gridex_protect_active_evidence_v1();

-- Behåll nuvarande Svk-underlag när handläggaren redigerar bolagets eget avtal.
-- Samma rollprövning och krav på omtest som före uppdelningen av formulären.
CREATE FUNCTION public.gridex_admin_set_ediel_transport_agent_agreement_v2(
  p_company_id uuid, p_relation_id uuid, p_edi_agreement_reference text, p_edi_agreement_signed_on date,
  p_mandate_roles text[], p_mandate_scope text, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  r public.tenant_counterparty_relations%ROWTYPE;
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_evidence_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT * INTO r FROM public.tenant_counterparty_relations
    WHERE company_id=p_company_id AND id=p_relation_id AND relation_type='ediel_transport_agent' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_mandate_not_found'; END IF;
  RETURN public.gridex_admin_set_ediel_transport_agent_agreement_v1(p_company_id,p_relation_id,
    p_edi_agreement_reference,p_edi_agreement_signed_on,p_mandate_roles,p_mandate_scope,
    r.svk_approved_on,r.svk_approval_reference,p_actor_user_id);
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_set_ediel_transport_agent_agreement_v2(uuid,uuid,text,date,text[],text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_ediel_transport_agent_agreement_v2(uuid,uuid,text,date,text[],text,uuid) TO service_role;
