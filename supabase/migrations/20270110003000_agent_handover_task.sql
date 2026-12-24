-- NY.58. Uppgiften avser bolaget, inte en enskild kund.
SET lock_timeout = '5s';

CREATE UNIQUE INDEX tenant_counterparty_relations_company_environment_id_uidx
  ON public.tenant_counterparty_relations(company_id,environment,id);

CREATE TABLE public.ediel_agent_handover_tasks (
  company_id uuid NOT NULL,
  relation_id uuid NOT NULL,
  environment text NOT NULL,
  valid_to timestamptz NOT NULL,
  assigned_to uuid REFERENCES public.user_profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  open_case_ids uuid[] NOT NULL,
  status text NOT NULL DEFAULT 'open',
  completed_by uuid REFERENCES public.user_profiles(id),
  completed_at timestamptz,
  PRIMARY KEY (company_id,relation_id),
  FOREIGN KEY (company_id,environment,relation_id)
    REFERENCES public.tenant_counterparty_relations(company_id,environment,id),
  CHECK ((status='open' AND completed_at IS NULL AND completed_by IS NULL)
    OR (status='done' AND completed_at IS NOT NULL AND completed_by IS NOT NULL))
);
ALTER TABLE public.ediel_agent_handover_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_agent_handover_tasks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_agent_handover_tasks FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ediel_agent_handover_tasks TO service_role;

CREATE FUNCTION public.gridex_agent_handover_task_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  handler uuid := NEW.agreement_updated_by;
BEGIN
  IF NEW.relation_type <> 'ediel_transport_agent' OR NEW.valid_to IS NULL
     OR (TG_OP='UPDATE' AND NEW.valid_to IS NOT DISTINCT FROM OLD.valid_to) THEN RETURN NULL; END IF;
  -- Den handläggare som registrerar avslutet följer upp det i plattformen.
  IF public.canonical_actor_is_platform_admin(handler) IS NOT TRUE THEN handler := NULL; END IF;
  INSERT INTO public.ediel_agent_handover_tasks(company_id,relation_id,environment,valid_to,assigned_to,open_case_ids)
  VALUES (NEW.company_id,NEW.id,NEW.environment,NEW.valid_to,handler,ARRAY(
    SELECT c.id FROM public.customer_cases c
    WHERE c.company_id=NEW.company_id AND c.status NOT IN ('closed','resolved','cancelled')
      AND (c.source_ediel_message_id IS NULL OR EXISTS (
        SELECT FROM public.ediel_messages m WHERE m.company_id=c.company_id
          AND m.id=c.source_ediel_message_id AND m.environment=NEW.environment))
    ORDER BY c.id
  ));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_agent_handover_task_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER tenant_counterparty_relations_agent_handover_task
AFTER INSERT OR UPDATE OF valid_to ON public.tenant_counterparty_relations
FOR EACH ROW EXECUTE FUNCTION public.gridex_agent_handover_task_v1();

-- Kvittera bara uppgiften. Ärendena har sina egna avslutsvillkor.
CREATE FUNCTION public.gridex_complete_agent_handover_v1(
  p_company_id uuid, p_relation_id uuid, p_actor_user_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_handover_forbidden';
  END IF;
  UPDATE public.ediel_agent_handover_tasks SET status='done', completed_at=now(), completed_by=p_actor_user_id
    WHERE company_id=p_company_id AND relation_id=p_relation_id AND status='open';
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_handover_not_found'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_complete_agent_handover_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_complete_agent_handover_v1(uuid,uuid,uuid) TO service_role;
