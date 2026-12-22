-- R44.3 rad 141 (C07, T s. 45, 52, 54): ett sparat förnyelseärende per certifikat med
-- ansvarig, beställning, adress, installation och efterkontroll. Överlappande certifikat
-- har varsitt ärende. Ärendet sparar bara certifikatets publika uppgifter, aldrig nyckel,
-- P12, lösenord eller hemlighetsreferens.
--
-- customer_cases kräver en kund och ediel_certificate_events saknar ärendets tillstånd, så
-- uppgifterna har ingen befintlig plats. Varje steg skrivs också till audit_logs.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.ediel_certificate_renewal_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  certificate_id uuid NOT NULL REFERENCES public.ediel_certificates(id) ON DELETE CASCADE,
  environment text NOT NULL,
  fingerprint_sha256 text NOT NULL,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  handler_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  handler_email text NOT NULL,
  edition text NOT NULL,
  address text NOT NULL,
  next_address text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  review_status text NOT NULL,
  opened_at timestamptz NOT NULL,
  opened_by uuid NOT NULL,
  ordered_at timestamptz,
  order_reference text,
  installed_at timestamptz,
  installed_certificate_id uuid REFERENCES public.ediel_certificates(id) ON DELETE SET NULL,
  installed_fingerprint_sha256 text,
  follow_up_on date,
  followed_up_at timestamptz,
  follow_up_reference text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  CONSTRAINT ediel_certificate_renewal_cases_environment_check CHECK (environment IN ('test','production')),
  CONSTRAINT ediel_certificate_renewal_cases_fingerprint_check CHECK (fingerprint_sha256 ~ '^[0-9a-f]{64}$'
    AND (installed_fingerprint_sha256 IS NULL OR (installed_fingerprint_sha256 ~ '^[0-9a-f]{64}$' AND installed_fingerprint_sha256 <> fingerprint_sha256))),
  CONSTRAINT ediel_certificate_renewal_cases_validity_check CHECK (expires_at > issued_at AND opened_at >= issued_at),
  CONSTRAINT ediel_certificate_renewal_cases_text_check CHECK (length(edition) BETWEEN 1 AND 200 AND edition = btrim(edition)
    AND length(address) BETWEEN 3 AND 320 AND address = btrim(address) AND length(next_address) BETWEEN 3 AND 320 AND next_address = btrim(next_address)),
  CONSTRAINT ediel_certificate_renewal_cases_review_check CHECK (review_status IN ('order','install_promptly','new_address_required','escalate')),
  CONSTRAINT ediel_certificate_renewal_cases_steps_check CHECK (
    (ordered_at IS NULL) = (order_reference IS NULL) AND (installed_at IS NULL) = (installed_fingerprint_sha256 IS NULL)
    AND (installed_at IS NULL) = (follow_up_on IS NULL) AND (followed_up_at IS NULL) = (follow_up_reference IS NULL)
    AND (ordered_at IS NULL OR ordered_at >= opened_at) AND (installed_at IS NULL OR installed_at >= ordered_at) AND (followed_up_at IS NULL OR followed_up_at >= installed_at)
    AND status = CASE WHEN followed_up_at IS NOT NULL THEN 'closed' WHEN installed_at IS NOT NULL THEN 'installed' WHEN ordered_at IS NOT NULL THEN 'ordered' ELSE 'open' END)
);
-- Ett ärende per certifikat, också när det gamla och det nya gäller samtidigt.
CREATE UNIQUE INDEX ediel_certificate_renewal_cases_certificate_uidx ON public.ediel_certificate_renewal_cases (certificate_id, fingerprint_sha256);
CREATE INDEX ediel_certificate_renewal_cases_company_idx ON public.ediel_certificate_renewal_cases (company_id, status, expires_at);
CREATE INDEX ediel_certificate_renewal_cases_handler_idx ON public.ediel_certificate_renewal_cases (handler_user_id);
CREATE INDEX ediel_certificate_renewal_cases_installed_idx ON public.ediel_certificate_renewal_cases (installed_certificate_id);

ALTER TABLE public.ediel_certificate_renewal_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_certificate_renewal_cases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_certificate_renewal_cases FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_certificate_renewal_cases TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ediel_certificate_renewal_cases TO service_role;

-- Certifikatsidan är bara för plattformens superadministratör. Bolagsspärren gäller ändå.
CREATE POLICY ediel_certificate_renewal_cases_platform_read ON public.ediel_certificate_renewal_cases
  FOR SELECT TO authenticated USING ((SELECT public.gridex_user_is_platform_admin()));
CREATE POLICY ediel_certificate_renewal_cases_service_role_all ON public.ediel_certificate_renewal_cases
  TO service_role USING (true) WITH CHECK (true);
CREATE POLICY tenant_lifecycle_select_guard ON public.ediel_certificate_renewal_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING (((SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND ((SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN (SELECT public.gridex_user_company_ids() AS gridex_user_company_ids)))));
CREATE POLICY tenant_lifecycle_insert_guard ON public.ediel_certificate_renewal_cases AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.gridex_can_write_company(company_id));
CREATE POLICY tenant_lifecycle_update_guard ON public.ediel_certificate_renewal_cases AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.gridex_can_write_company(company_id)) WITH CHECK (public.gridex_can_write_company(company_id));
CREATE POLICY tenant_lifecycle_delete_guard ON public.ediel_certificate_renewal_cases AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.gridex_can_write_company(company_id));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_certificate_renewal_cases', 'mixed', 'C07: förnyelseärende per eget Ediel-certifikat. company_id följer certifikatet; bara plattformsadministratör läser och bara ärendefunktionerna skriver.',
  'Ärendet gäller ett plattformsgemensamt certifikat (ediel_certificates.company_id är NULL).', 'migration:20261223330000')
ON CONFLICT (table_name) DO NOTHING;

-- Den ansvariga anges med e-post och måste vara exakt en aktiv plattformsadministratör eller
-- aktiv medlem i certifikatets bolag.
CREATE OR REPLACE FUNCTION public.gridex_certificate_renewal_handler_v1(p_company_id uuid, p_email text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_ids uuid[];
BEGIN
  SELECT array_agg(p.id) INTO v_ids FROM public.user_profiles p JOIN auth.users u ON u.id = p.id
   WHERE nullif(btrim(p_email), '') IS NOT NULL AND lower(btrim(p.email)) = lower(btrim(p_email)) AND p.user_status = 'active'
     AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
     AND (public.canonical_actor_is_platform_admin(p.id) OR EXISTS (SELECT 1 FROM public.company_memberships cm
       WHERE cm.user_id = p.id AND cm.company_id = p_company_id AND cm.status = 'active' AND cm.is_active));
  IF cardinality(v_ids) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'certificate_renewal_handler_unknown' USING ERRCODE = '22023'; END IF;
  RETURN v_ids[1];
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_certificate_renewal_handler_v1(uuid,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gridex_open_ediel_certificate_renewal_v1(
  p_company_id uuid, p_case_id uuid, p_certificate_id uuid, p_fingerprint text, p_issued_at timestamptz, p_expires_at timestamptz,
  p_handler_email text, p_edition text, p_address text, p_next_address text, p_opened_at timestamptz, p_review_status text, p_actor_user_id uuid
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cert public.ediel_certificates%ROWTYPE;
  opened public.ediel_certificate_renewal_cases%ROWTYPE;
BEGIN
  IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'certificate_renewal_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO cert FROM public.ediel_certificates c
    WHERE c.id = p_certificate_id AND (c.company_id = p_company_id OR c.company_id IS NULL) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'certificate_renewal_certificate_unknown' USING ERRCODE = 'P0002'; END IF;
  IF p_opened_at > clock_timestamp() THEN RAISE EXCEPTION 'certificate_renewal_invalid' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.ediel_certificate_renewal_cases (id, company_id, certificate_id, environment, fingerprint_sha256, issued_at, expires_at,
    handler_user_id, handler_email, edition, address, next_address, review_status, opened_at, opened_by, updated_by)
  VALUES (p_case_id, cert.company_id, cert.id, cert.environment, p_fingerprint, p_issued_at, p_expires_at,
    public.gridex_certificate_renewal_handler_v1(cert.company_id, p_handler_email), lower(btrim(p_handler_email)), p_edition, p_address, p_next_address,
    p_review_status, p_opened_at, p_actor_user_id, p_actor_user_id)
  ON CONFLICT (certificate_id, fingerprint_sha256) DO NOTHING RETURNING * INTO opened;
  IF opened.id IS NULL THEN RAISE EXCEPTION 'certificate_renewal_already_open' USING ERRCODE = '23505'; END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (opened.company_id, p_actor_user_id, 'ediel_certificate_renewal_case', opened.id::text, 'ediel_certificate_renewal_opened', to_jsonb(opened),
    jsonb_build_object('certificate_id', opened.certificate_id));
  RETURN to_jsonb(opened);
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_open_ediel_certificate_renewal_v1(uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,timestamptz,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_open_ediel_certificate_renewal_v1(uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,timestamptz,text,uuid) TO service_role;

-- Stegen är beställning, installation och efterkontroll, i den ordningen, samt byte av ansvarig.
CREATE OR REPLACE FUNCTION public.gridex_advance_ediel_certificate_renewal_v1(
  p_company_id uuid, p_case_id uuid, p_step text, p_facts jsonb, p_review_status text, p_actor_user_id uuid
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_now constant timestamptz := clock_timestamp();
  v_at constant timestamptz := (p_facts ->> 'at')::timestamptz;
  before_row public.ediel_certificate_renewal_cases%ROWTYPE;
  r public.ediel_certificate_renewal_cases%ROWTYPE;
  replacement public.ediel_certificates%ROWTYPE;
BEGIN
  IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'certificate_renewal_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO before_row FROM public.ediel_certificate_renewal_cases c
    WHERE c.id = p_case_id AND (c.company_id = p_company_id OR c.company_id IS NULL) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'certificate_renewal_case_unknown' USING ERRCODE = 'P0002'; END IF;
  r := before_row;
  IF p_step = 'handler' THEN
    IF r.status = 'closed' THEN RAISE EXCEPTION 'certificate_renewal_step_not_available' USING ERRCODE = '55000'; END IF;
    r.handler_user_id := public.gridex_certificate_renewal_handler_v1(r.company_id, p_facts ->> 'handlerEmail');
    r.handler_email := lower(btrim(p_facts ->> 'handlerEmail'));
  ELSE
    IF p_step IS NULL OR p_step NOT IN ('order','install','follow_up') OR r.status IS DISTINCT FROM
       (CASE p_step WHEN 'order' THEN 'open' WHEN 'install' THEN 'ordered' ELSE 'installed' END) THEN
      RAISE EXCEPTION 'certificate_renewal_step_not_available' USING ERRCODE = '55000';
    END IF;
    IF r.handler_user_id IS NULL THEN RAISE EXCEPTION 'certificate_renewal_handler_unknown' USING ERRCODE = '22023'; END IF;
    IF v_at IS NULL OR v_at > v_now OR v_at < (CASE p_step WHEN 'order' THEN r.opened_at WHEN 'install' THEN r.ordered_at ELSE r.installed_at END)
       OR (p_step <> 'install' AND (nullif(btrim(p_facts ->> 'reference'), '') IS NULL OR length(p_facts ->> 'reference') > 200)) THEN
      RAISE EXCEPTION 'certificate_renewal_invalid' USING ERRCODE = '22023';
    END IF;
    IF p_step = 'order' THEN
      r.ordered_at := v_at; r.order_reference := btrim(p_facts ->> 'reference'); r.status := 'ordered';
    ELSIF p_step = 'install' THEN
      -- Det nya certifikatet ska redan vara lagrat, i samma bolag och miljö.
      SELECT * INTO replacement FROM public.ediel_certificates c
        WHERE c.id = (p_facts ->> 'certificateId')::uuid AND c.company_id IS NOT DISTINCT FROM r.company_id AND c.environment = r.environment FOR SHARE;
      IF NOT FOUND OR (p_facts ->> 'followUpOn')::date IS NULL OR (p_facts ->> 'followUpOn')::date < (v_at AT TIME ZONE 'Europe/Stockholm')::date THEN
        RAISE EXCEPTION 'certificate_renewal_invalid' USING ERRCODE = '22023';
      END IF;
      r.installed_at := v_at; r.installed_certificate_id := replacement.id; r.installed_fingerprint_sha256 := p_facts ->> 'fingerprint';
      r.follow_up_on := (p_facts ->> 'followUpOn')::date; r.status := 'installed';
    ELSE
      r.followed_up_at := v_at; r.follow_up_reference := btrim(p_facts ->> 'reference'); r.status := 'closed';
    END IF;
  END IF;
  UPDATE public.ediel_certificate_renewal_cases c SET handler_user_id = r.handler_user_id, handler_email = r.handler_email, status = r.status, review_status = coalesce(p_review_status, c.review_status),
      ordered_at = r.ordered_at, order_reference = r.order_reference, installed_at = r.installed_at, installed_certificate_id = r.installed_certificate_id,
      installed_fingerprint_sha256 = r.installed_fingerprint_sha256, follow_up_on = r.follow_up_on, followed_up_at = r.followed_up_at,
      follow_up_reference = r.follow_up_reference, updated_at = v_now, updated_by = p_actor_user_id
    WHERE c.id = r.id RETURNING * INTO r;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (r.company_id, p_actor_user_id, 'ediel_certificate_renewal_case', r.id::text, 'ediel_certificate_renewal_' || p_step, to_jsonb(before_row), to_jsonb(r),
    jsonb_build_object('certificate_id', r.certificate_id));
  RETURN to_jsonb(r);
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_advance_ediel_certificate_renewal_v1(uuid,uuid,text,jsonb,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_advance_ediel_certificate_renewal_v1(uuid,uuid,text,jsonb,text,uuid) TO service_role;
