-- NY.58. Endast listan som handläggaren har granskat får kvitteras.
SET lock_timeout = '5s';

-- Förhindra läsning av den gamla ögonblicksbilden och kvittering utan lista.
REVOKE SELECT ON public.ediel_agent_handover_tasks FROM service_role;
REVOKE ALL ON FUNCTION public.gridex_complete_agent_handover_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_current_agent_handover_v1(
  p_company_id uuid, p_relation_id uuid
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'can_complete', t.valid_to <= statement_timestamp(),
    'open_case_ids', ARRAY(
      SELECT c.id FROM public.customer_cases c
      WHERE c.company_id=t.company_id AND c.status NOT IN ('closed','resolved','cancelled')
        AND (c.source_ediel_message_id IS NULL OR EXISTS (
          SELECT FROM public.ediel_messages m WHERE m.company_id=c.company_id
            AND m.id=c.source_ediel_message_id AND m.environment=t.environment))
      ORDER BY c.id
    ))
    FROM public.ediel_agent_handover_tasks t
    JOIN public.tenant_counterparty_relations r ON r.company_id=t.company_id AND r.id=t.relation_id
      AND r.environment=t.environment AND r.valid_to=t.valid_to AND r.relation_type='ediel_transport_agent'
    WHERE t.company_id=p_company_id AND t.relation_id=p_relation_id AND t.status='open'
$$;
REVOKE ALL ON FUNCTION public.gridex_current_agent_handover_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_current_agent_handover_v1(uuid,uuid) TO service_role;

CREATE FUNCTION public.gridex_complete_agent_handover_v2(
  p_company_id uuid, p_relation_id uuid, p_actor_user_id uuid, p_open_case_ids uuid[]
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  task public.ediel_agent_handover_tasks%ROWTYPE;
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_handover_forbidden';
  END IF;
  SELECT * INTO task FROM public.ediel_agent_handover_tasks
    WHERE company_id=p_company_id AND relation_id=p_relation_id AND status='open' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_handover_not_found'; END IF;
  IF task.valid_to > statement_timestamp() THEN RAISE EXCEPTION 'agent_handover_too_early'; END IF;

  -- Ny läsning i samma sats som kvitteringen. Även utbytta ärenden med
  -- oförändrat antal kräver en ny granskning.
  UPDATE public.ediel_agent_handover_tasks SET status='done', completed_at=statement_timestamp(),
    completed_by=p_actor_user_id, open_case_ids=p_open_case_ids
    WHERE company_id=p_company_id AND relation_id=p_relation_id AND status='open'
      AND public.gridex_current_agent_handover_v1(p_company_id,p_relation_id)->'open_case_ids'=to_jsonb(p_open_case_ids);
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_handover_changed'; END IF;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
    VALUES(p_company_id,p_actor_user_id,'ediel_agent_handover_tasks',p_relation_id::text,'ediel_agent_handover_completed',
      jsonb_build_object('status',task.status),jsonb_build_object('status','done'),
      jsonb_build_object('environment',task.environment,'valid_to',task.valid_to,'open_case_ids',p_open_case_ids));
END $$;
REVOKE ALL ON FUNCTION public.gridex_complete_agent_handover_v2(uuid,uuid,uuid,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_complete_agent_handover_v2(uuid,uuid,uuid,uuid[]) TO service_role;
