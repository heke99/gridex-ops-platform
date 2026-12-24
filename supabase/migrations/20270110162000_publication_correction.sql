-- NY.58. Lås bolaget före bevakningen så att även första registreringen får rätt tidigare värde.
CREATE OR REPLACE FUNCTION public.gridex_admin_set_agent_publication_v1(
  p_company_id uuid, p_published_on date, p_actor_user_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE previous_day date;
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_publication_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_published_on IS NULL OR NOT isfinite(p_published_on)
      OR p_published_on > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'agent_publication_invalid';
  END IF;
  PERFORM id FROM public.companies WHERE id=p_company_id FOR UPDATE;
  SELECT published_on INTO previous_day FROM public.ediel_agent_publication_tasks
    WHERE company_id=p_company_id FOR UPDATE;
  INSERT INTO public.ediel_agent_publication_tasks AS t (company_id,published_on,assigned_to)
    VALUES (p_company_id,p_published_on,p_actor_user_id)
  ON CONFLICT (company_id) DO UPDATE SET published_on=excluded.published_on,
    assigned_to=excluded.assigned_to, updated_at=now()
    WHERE t.published_on IS DISTINCT FROM excluded.published_on;
  IF FOUND THEN
    INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
      VALUES (p_company_id,p_actor_user_id,'ediel_agent_publication_tasks',p_company_id::text,
        'ediel_agent_publication_saved',jsonb_build_object('previousPublishedOn',previous_day,'publishedOn',p_published_on));
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_set_agent_publication_v1(uuid,date,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_agent_publication_v1(uuid,date,uuid) TO service_role;
