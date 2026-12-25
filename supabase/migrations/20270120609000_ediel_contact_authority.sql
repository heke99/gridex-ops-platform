-- 21.9. Check the responsible user before changing a company contact or its audit record.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

CREATE OR REPLACE FUNCTION public.gridex_admin_save_ediel_contact_v2(
  p_company_id uuid, p_recipient_type text, p_contact_name text, p_contact_email text,
  p_contact_phone text, p_actor_user_id uuid, p_return_email text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- The company permission helper also handles global super-administrators.
  -- Both paths require an active profile at the time of this command.
  IF NOT EXISTS (
    SELECT FROM public.user_profiles p WHERE p.id=p_actor_user_id AND p.user_status='active'
  ) OR (
    public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE
    AND public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.write') IS NOT TRUE
  ) THEN
    RAISE insufficient_privilege;
  END IF;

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

COMMIT;
