-- NY.56. Inga gemensamma standardvärden för kontaktuppgifter.
CREATE TABLE public.ediel_contact_profiles (
  company_id uuid NOT NULL REFERENCES public.companies(id),
  recipient_type text NOT NULL CHECK (recipient_type <> '' AND recipient_type !~ '[[:cntrl:]]'),
  contact_name text NOT NULL CHECK (contact_name <> '' AND contact_name !~ '[[:cntrl:]]'),
  contact_email text NOT NULL CHECK (contact_email ~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+\.[^[:space:][:cntrl:]@]+$'),
  updated_by uuid NOT NULL REFERENCES auth.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, recipient_type)
);
ALTER TABLE public.ediel_contact_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_contact_profiles FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_contact_profiles FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ediel_contact_profiles TO service_role;

CREATE FUNCTION public.gridex_admin_save_ediel_contact_v1(
  p_company_id uuid, p_recipient_type text, p_contact_name text, p_contact_email text, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.ediel_contact_profiles (company_id, recipient_type, contact_name, contact_email, updated_by)
  VALUES (p_company_id, btrim(p_recipient_type), btrim(p_contact_name), btrim(p_contact_email), p_actor_user_id)
  ON CONFLICT (company_id, recipient_type) DO UPDATE
    SET contact_name = excluded.contact_name, contact_email = excluded.contact_email,
        updated_by = excluded.updated_by, updated_at = now();

  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_contact_profile', p_company_id::text,
          'ediel_contact_profile_saved', jsonb_build_object('recipientType', btrim(p_recipient_type)));
  RETURN p_company_id;
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_save_ediel_contact_v1(uuid,text,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_save_ediel_contact_v1(uuid,text,text,text,uuid) TO service_role;
