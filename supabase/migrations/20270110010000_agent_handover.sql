-- NY.53, NY.58. Avslutet hör till samma bolag och relation som uppdraget.
SET lock_timeout = '5s';

ALTER TABLE public.tenant_counterparty_relations
  ADD COLUMN agent_notice_on date,
  ADD COLUMN agent_handover text,
  ADD COLUMN agent_closed_by uuid,
  ADD COLUMN agent_closed_at timestamptz;

-- Skydda avslutet även vid ändring från den tidigare avtalsfunktionen.
CREATE FUNCTION public.gridex_guard_agent_handover_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.relation_type <> 'ediel_transport_agent' THEN RETURN NEW; END IF;
  IF (OLD.valid_to,OLD.agent_notice_on,OLD.agent_handover,OLD.agent_closed_by,OLD.agent_closed_at)
    IS NOT DISTINCT FROM (NEW.valid_to,NEW.agent_notice_on,NEW.agent_handover,NEW.agent_closed_by,NEW.agent_closed_at)
    THEN RETURN NEW;
  END IF;
  IF OLD.agent_closed_at IS NOT NULL OR OLD.valid_to <= now() THEN RAISE EXCEPTION 'agent_mandate_ended'; END IF;
  IF NEW.agent_closed_by IS NULL OR NEW.agent_closed_at IS NULL OR nullif(btrim(NEW.agent_handover),'') IS NULL
    THEN RAISE EXCEPTION 'agent_handover_required';
  END IF;
  IF NEW.agent_notice_on IS NULL OR NOT isfinite(NEW.agent_notice_on) OR NEW.valid_to IS NULL
     OR NEW.agent_notice_on >= (NEW.valid_to AT TIME ZONE 'Europe/Stockholm')::date
     OR NEW.agent_notice_on > (now() AT TIME ZONE 'Europe/Stockholm')::date
    THEN RAISE EXCEPTION 'agent_invalid_notice';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_guard_agent_handover_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER tenant_counterparty_relations_agent_handover
BEFORE UPDATE ON public.tenant_counterparty_relations
FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_agent_handover_v1();

CREATE FUNCTION public.gridex_admin_close_agent_mandate_v1(
  p_company_id uuid, p_relation_id uuid, p_notice_on date, p_last_day date,
  p_handover text, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.tenant_counterparty_relations%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.tenant_counterparty_relations
    WHERE company_id=p_company_id AND id=p_relation_id AND relation_type='ediel_transport_agent' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_mandate_not_found'; END IF;
  IF r.agent_closed_at IS NOT NULL OR r.valid_to<=now() THEN RAISE EXCEPTION 'agent_mandate_ended'; END IF;
  IF p_last_day IS NULL OR NOT isfinite(p_last_day) THEN RAISE EXCEPTION 'agent_mandate_invalid_end'; END IF;
  UPDATE public.tenant_counterparty_relations
     SET valid_to=(p_last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm',
         agent_notice_on=p_notice_on, agent_handover=btrim(p_handover),
         agent_closed_by=p_actor_user_id, agent_closed_at=now(),
         agreement_updated_by=p_actor_user_id, agreement_updated_at=now()
   WHERE company_id=p_company_id AND id=p_relation_id;
  IF r.is_enabled THEN
    PERFORM public.gridex_require_ediel_agt_for_ombud_change_v1(p_company_id,r.id,'Avslut av ombudsuppdrag',p_actor_user_id);
  END IF;
  RETURN r.id;
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_close_agent_mandate_v1(uuid,uuid,date,date,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_close_agent_mandate_v1(uuid,uuid,date,date,text,uuid) TO service_role;
