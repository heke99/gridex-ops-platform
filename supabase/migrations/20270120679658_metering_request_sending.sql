-- Får månadsjobbet själv skicka begäran om mätvärden till nätägaren? Avstängt för alla bolag
-- tills en superadmin slår på det. Avstängt ger en uppgift till personalen i stället.
-- Personalens egen begäran påverkas inte. Mejlvägen har samma form i metering_mail_settings.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE public.metering_request_settings (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  sending_enabled boolean NOT NULL DEFAULT false,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.metering_request_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.metering_request_settings FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.metering_request_settings TO service_role;
CREATE POLICY metering_request_settings_service ON public.metering_request_settings FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) VALUES
 ('metering_request_settings', 'tenant', 'Whether the monthly job may send metering value requests for the company.', NULL, 'migration:20270120679658')
ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION public.gridex_metering_request_set_sending_v1(p_company_id uuid, p_actor_user_id uuid, p_enabled boolean) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_old boolean;
BEGIN
  IF p_enabled IS NULL OR p_actor_user_id IS NULL OR NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id)
    OR NOT (EXISTS (SELECT FROM public.admin_users au WHERE au.user_id = p_actor_user_id AND coalesce(au.is_active, true)
        AND public.gridex_normalize_platform_role(au.role) = 'super_admin')
      OR EXISTS (SELECT FROM public.user_roles ur LEFT JOIN public.roles r ON r.id = ur.role_id
        WHERE ur.user_id = p_actor_user_id AND ur.company_id IS NULL AND coalesce(ur.is_active, true) AND coalesce(ur.status, 'active') = 'active'
          AND public.gridex_normalize_platform_role(coalesce(ur.role, r.key, r.name)) = 'super_admin')) THEN
    RAISE EXCEPTION 'metering_request_sending_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT s.sending_enabled INTO v_old FROM public.metering_request_settings s WHERE s.company_id = p_company_id FOR UPDATE;
  INSERT INTO public.metering_request_settings(company_id, sending_enabled, changed_by) VALUES (p_company_id, p_enabled, p_actor_user_id)
    ON CONFLICT (company_id) DO UPDATE SET sending_enabled = excluded.sending_enabled, changed_by = excluded.changed_by, changed_at = now();
  INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values)
    VALUES (p_company_id, p_actor_user_id, 'metering_request_settings', p_company_id::text, 'metering_request_sending_changed',
      jsonb_build_object('sending_enabled', coalesce(v_old, false)), jsonb_build_object('sending_enabled', p_enabled));
  RETURN p_enabled;
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_metering_request_set_sending_v1(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_metering_request_set_sending_v1(uuid,uuid,boolean) TO service_role;
COMMIT;
