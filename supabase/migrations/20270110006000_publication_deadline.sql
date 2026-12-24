-- NY.58. Lägg upp bevakningen vid registrering. Den blir en öppen uppgift
-- på angiven svensk dag om bolaget fortfarande saknar godkännande.
CREATE TABLE public.ediel_agent_publication_tasks (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id),
  published_on date NOT NULL CHECK (isfinite(published_on)),
  opens_on date GENERATED ALWAYS AS (published_on + 90 - 14) STORED,
  deadline date GENERATED ALWAYS AS (published_on + 90) STORED,
  assigned_to uuid NOT NULL REFERENCES public.user_profiles(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ediel_agent_publication_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_agent_publication_tasks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_agent_publication_tasks FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_admin_set_agent_publication_v1(
  p_company_id uuid, p_published_on date, p_actor_user_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_publication_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_published_on IS NULL OR NOT isfinite(p_published_on)
      OR p_published_on > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'agent_publication_invalid';
  END IF;
  INSERT INTO public.ediel_agent_publication_tasks AS t (company_id,published_on,assigned_to)
    VALUES (p_company_id,p_published_on,p_actor_user_id)
  ON CONFLICT (company_id) DO UPDATE SET published_on=excluded.published_on,
    assigned_to=excluded.assigned_to, updated_at=now()
    WHERE t.published_on IS DISTINCT FROM excluded.published_on;
  IF FOUND THEN
    INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
      VALUES (p_company_id,p_actor_user_id,'ediel_agent_publication_tasks',p_company_id::text,
        'ediel_agent_publication_saved',jsonb_build_object('publishedOn',p_published_on));
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_set_agent_publication_v1(uuid,date,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_agent_publication_v1(uuid,date,uuid) TO service_role;

CREATE FUNCTION public.gridex_agent_publication_v1(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  task public.ediel_agent_publication_tasks%ROWTYPE;
  today date := (now() AT TIME ZONE 'Europe/Stockholm')::date;
  approved boolean;
BEGIN
  SELECT * INTO task FROM public.ediel_agent_publication_tasks WHERE company_id=p_company_id;
  -- Använd aktörstestets faktiska status även när affärsspärren är av.
  approved := coalesce(gridex_ediel_readiness.new_business_status_v1(
    p_company_id,'supplier','PRODAT')->>'status'='approved',false);
  RETURN jsonb_build_object(
    'publishedOn',task.published_on, 'deadline',task.deadline, 'daysLeft',task.deadline - today,
    'approved',approved, 'assignedTo',task.assigned_to,
    'taskOpen',coalesce(today >= task.opens_on AND NOT approved,false));
END $$;
REVOKE ALL ON FUNCTION public.gridex_agent_publication_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_agent_publication_v1(uuid) TO service_role;
