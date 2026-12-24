-- NY.56, NY.57. Befintliga profiler får inte påhittade kontaktuppgifter.
ALTER TABLE public.ediel_contact_profiles
  ADD COLUMN contact_phone text,
  ADD COLUMN return_email text,
  ADD CONSTRAINT network_contact_shared CHECK (lower(btrim(recipient_type)) <> 'nätföretag') NOT VALID,
  ADD CONSTRAINT ediel_contact_phone_required CHECK (
    contact_phone IS NOT NULL AND contact_phone ~ '[0-9]' AND contact_phone !~ '[[:cntrl:]]'
  ) NOT VALID,
  ADD CONSTRAINT ediel_return_email_required CHECK (
    (lower(btrim(recipient_type)) <> 'kund' OR return_email IS NOT NULL) AND
    return_email ~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+\.[^[:space:][:cntrl:]@]+$'
  ) NOT VALID;

-- Den äldre funktionen saknar telefon och får inte spara ofullständiga uppgifter.
CREATE OR REPLACE FUNCTION public.gridex_admin_save_ediel_contact_v1(
  p_company_id uuid, p_recipient_type text, p_contact_name text, p_contact_email text, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF lower(btrim(p_recipient_type))='nätföretag' THEN RAISE EXCEPTION 'network_contact_shared'; END IF;
  RAISE EXCEPTION 'ediel_contact_phone_required';
END $$;

CREATE FUNCTION public.gridex_admin_save_ediel_contact_v2(
  p_company_id uuid, p_recipient_type text, p_contact_name text, p_contact_email text,
  p_contact_phone text, p_actor_user_id uuid, p_return_email text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF lower(btrim(p_recipient_type))='nätföretag' THEN RAISE EXCEPTION 'network_contact_shared'; END IF;
  INSERT INTO public.ediel_contact_profiles (
    company_id, recipient_type, contact_name, contact_email, contact_phone, updated_by, return_email
  ) VALUES (
    p_company_id, btrim(p_recipient_type), btrim(p_contact_name), btrim(p_contact_email), btrim(p_contact_phone),
    p_actor_user_id, nullif(btrim(p_return_email),'')
  )
  ON CONFLICT (company_id, recipient_type) DO UPDATE
    SET contact_name = excluded.contact_name, contact_email = excluded.contact_email,
        contact_phone = excluded.contact_phone, return_email = excluded.return_email,
        updated_by = excluded.updated_by, updated_at = now();

  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_contact_profile', p_company_id::text,
          'ediel_contact_profile_saved', jsonb_build_object('recipientType', btrim(p_recipient_type)));
  RETURN p_company_id;
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_save_ediel_contact_v2(uuid,text,text,text,text,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_save_ediel_contact_v2(uuid,text,text,text,text,uuid,text) TO service_role;

CREATE TABLE public.ediel_network_contacts (
  environment text PRIMARY KEY REFERENCES public.ediel_platform_agent_settings(environment),
  actor_id uuid NOT NULL,
  contact_name text NOT NULL CHECK (contact_name <> '' AND contact_name !~ '[[:cntrl:]]'),
  contact_email text NOT NULL CHECK (contact_email ~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+\.[^[:space:][:cntrl:]@]+$'),
  contact_phone text NOT NULL CHECK (contact_phone ~ '[0-9]' AND contact_phone !~ '[[:cntrl:]]'),
  updated_by uuid NOT NULL REFERENCES auth.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ediel_network_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_network_contacts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_network_contacts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_network_contact_v1(p_environment text)
RETURNS TABLE(actor_id uuid, contact_name text, contact_email text, contact_phone text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.actor_id, c.contact_name, c.contact_email, c.contact_phone
  FROM public.gridex_platform_agent_v1(p_environment,(now() AT TIME ZONE 'Europe/Stockholm')::date) a
  JOIN public.ediel_network_contacts c ON c.environment=p_environment AND c.actor_id=a.actor_id
$$;
REVOKE ALL ON FUNCTION public.gridex_network_contact_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_network_contact_v1(text) TO service_role;

CREATE FUNCTION public.gridex_admin_save_network_contact_v1(
  p_environment text, p_actor_id uuid, p_contact_name text, p_contact_email text, p_contact_phone text, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  agent uuid;
BEGIN
  IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'network_contact_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT a.actor_id INTO STRICT agent FROM public.gridex_platform_agent_v1(
    p_environment,(now() AT TIME ZONE 'Europe/Stockholm')::date
  ) a;
  IF p_actor_id IS DISTINCT FROM agent THEN RAISE EXCEPTION 'platform_agent_mismatch'; END IF;
  INSERT INTO public.ediel_network_contacts (environment,actor_id,contact_name,contact_email,contact_phone,updated_by)
  VALUES (p_environment,agent,btrim(p_contact_name),btrim(p_contact_email),btrim(p_contact_phone),p_actor_user_id)
  ON CONFLICT (environment) DO UPDATE
    SET actor_id=excluded.actor_id, contact_name=excluded.contact_name, contact_email=excluded.contact_email,
        contact_phone=excluded.contact_phone, updated_by=excluded.updated_by, updated_at=now();
  INSERT INTO public.audit_logs (actor_user_id,entity_type,entity_id,action,metadata)
  VALUES (p_actor_user_id,'ediel_network_contacts',p_environment,'ediel_network_contact_saved',jsonb_build_object('actorId',agent));
  RETURN agent;
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_save_network_contact_v1(text,uuid,text,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_save_network_contact_v1(text,uuid,text,text,text,uuid) TO service_role;
