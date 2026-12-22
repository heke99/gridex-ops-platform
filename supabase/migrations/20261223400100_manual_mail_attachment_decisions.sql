-- r443 rad 208 (PROV.A05): ett mejl med handlingar för flera bolag ligger kvar centralt
-- (company_id NULL), men det gick inte att besluta om och tilldela varje handling för sig.
-- Att sätta bolag på hela brevet är ingen lösning: policyn manual_inbound_messages_tenant_read
-- ger då bolaget hela raden med alla bilagor.
-- Framåtmigrering:
-- - manual_inbound_attachment_decisions: ett gällande beslut per MIME-del, bundet till delens
--   sha256. "assigned" ger ett bolag just den delen, "kept_central" betyder att ingen får den.
--   Ändrade beslut ersätter det förra och raden sparas. Bytes, filnamn och avsändare kopieras inte;
-- - beslut fattas bara av plattformens granskare via gridex_decide_manual_mail_attachment_v1
--   och loggas i audit_logs för varje berört bolag;
-- - bolaget läser bara sin egen del, via gridex_read_company_mail_attachment_v1, och varje
--   läsning loggas. Brevets text, ämne, avsändare och övriga delar lämnas aldrig ut;
-- - en spärr på manual_inbound_messages hindrar att hela brevet får ett bolag när någon del
--   är tilldelad ett annat bolag eller ska hållas centralt.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE IF NOT EXISTS public.manual_inbound_attachment_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid REFERENCES public.companies (id) ON DELETE CASCADE,
  manual_inbound_message_id uuid NOT NULL REFERENCES public.manual_inbound_messages (id) ON DELETE CASCADE,
  mime_part integer NOT NULL CHECK (mime_part BETWEEN 0 AND 99999),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  decision text NOT NULL CHECK (decision IN ('assigned', 'kept_central')),
  reason text NOT NULL CHECK (reason = btrim(reason) AND length(reason) BETWEEN 3 AND 500),
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz,
  superseded_by uuid,
  CONSTRAINT manual_inbound_attachment_decisions_company_check CHECK ((decision = 'assigned') = (company_id IS NOT NULL)),
  CONSTRAINT manual_inbound_attachment_decisions_superseded_check CHECK ((superseded_at IS NULL) = (superseded_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS manual_inbound_attachment_decisions_current_uidx
  ON public.manual_inbound_attachment_decisions (manual_inbound_message_id, mime_part) WHERE superseded_at IS NULL;
CREATE INDEX IF NOT EXISTS manual_inbound_attachment_decisions_message_idx
  ON public.manual_inbound_attachment_decisions (manual_inbound_message_id);
CREATE INDEX IF NOT EXISTS manual_inbound_attachment_decisions_company_idx
  ON public.manual_inbound_attachment_decisions (company_id, decided_at DESC);

COMMENT ON TABLE public.manual_inbound_attachment_decisions IS 'PROV.A05: one current decision per MIME part of a centrally held mail. A company gets only the part assigned to it, never the mail.';
COMMENT ON COLUMN public.manual_inbound_attachment_decisions.reason IS 'Platform reviewer basis. Not granted to tenant sessions.';

ALTER TABLE public.manual_inbound_attachment_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_inbound_attachment_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.manual_inbound_attachment_decisions FROM PUBLIC, anon, authenticated, service_role;
-- En bolagssession får se att en del är tilldelad, men inte skälet, beslutaren eller brevets id.
GRANT SELECT (id, company_id, sha256, decision, decided_at, superseded_at) ON TABLE public.manual_inbound_attachment_decisions TO authenticated;
GRANT SELECT ON TABLE public.manual_inbound_attachment_decisions TO service_role;
DROP POLICY IF EXISTS manual_inbound_attachment_decisions_company_read ON public.manual_inbound_attachment_decisions;
CREATE POLICY manual_inbound_attachment_decisions_company_read ON public.manual_inbound_attachment_decisions
  AS PERMISSIVE FOR SELECT TO authenticated USING (superseded_at IS NULL AND public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS manual_inbound_attachment_decisions_company_guard ON public.manual_inbound_attachment_decisions;
CREATE POLICY manual_inbound_attachment_decisions_company_guard ON public.manual_inbound_attachment_decisions
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS manual_inbound_attachment_decisions_service ON public.manual_inbound_attachment_decisions;
CREATE POLICY manual_inbound_attachment_decisions_service ON public.manual_inbound_attachment_decisions
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('manual_inbound_attachment_decisions', 'mixed',
  'Beslut per bilaga i ett centralt mejl (PROV.A05): company_id är bolaget som delen är tilldelad.',
  'NULL betyder att delen hålls centralt hos plattformen och inte lämnas till något bolag.',
  'migration:20261223400100')
ON CONFLICT (table_name) DO NOTHING;

-- Den enda delen med rätt nummer, vars bytes stämmer med den lagrade summan; annars fel.
CREATE OR REPLACE FUNCTION public.gridex_manual_mail_attachment_part_v1(p_attachments jsonb, p_mime_part integer)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog'
AS $body$
DECLARE
  v_parts jsonb;
  v_part jsonb;
  v_bytes bytea;
BEGIN
  SELECT jsonb_agg(a) INTO v_parts
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_attachments) = 'array' THEN p_attachments ELSE '[]'::jsonb END) a
    WHERE a->'mimePart' = to_jsonb(p_mime_part);
  IF v_parts IS NULL OR jsonb_array_length(v_parts) <> 1 THEN
    RAISE EXCEPTION 'mail_attachment_part_not_unique' USING ERRCODE = 'P0002';
  END IF;
  v_part := v_parts->0;
  BEGIN
    v_bytes := decode(v_part->>'contentBase64', 'base64');
  EXCEPTION WHEN others THEN v_bytes := NULL;
  END;
  IF v_bytes IS NULL OR octet_length(v_bytes) = 0
     OR encode(sha256(v_bytes), 'hex') IS DISTINCT FROM v_part->>'sha256'
     OR to_jsonb(octet_length(v_bytes)) IS DISTINCT FROM v_part->'sizeBytes' THEN
    RAISE EXCEPTION 'mail_attachment_original_incomplete' USING ERRCODE = '55000';
  END IF;
  RETURN v_part;
END;
$body$;

CREATE OR REPLACE FUNCTION public.gridex_decide_manual_mail_attachment_v1(
  p_actor_user_id uuid, p_message_id uuid, p_mime_part integer, p_sha256 text, p_decision text,
  p_company_id uuid, p_reason text, p_expected_decision_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
AS $body$
DECLARE
  v_reason text := btrim(coalesce(p_reason, ''));
  v_message public.manual_inbound_messages%ROWTYPE;
  v_current public.manual_inbound_attachment_decisions%ROWTYPE;
  v_new public.manual_inbound_attachment_decisions%ROWTYPE;
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'mail_attachment_decision_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_message_id IS NULL OR p_mime_part IS NULL OR (p_sha256 ~ '^[0-9a-f]{64}$') IS NOT TRUE
     OR (p_decision IN ('assigned', 'kept_central')) IS NOT TRUE
     OR (p_decision = 'assigned') <> (p_company_id IS NOT NULL)
     OR length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'mail_attachment_decision_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_message FROM public.manual_inbound_messages m WHERE m.id = p_message_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'mail_attachment_message_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- Ett bolag som redan äger brevet läser alla delar; då finns inget att dela upp.
  IF v_message.company_id IS NOT NULL THEN
    RAISE EXCEPTION 'mail_attachment_message_owned_by_company' USING ERRCODE = '55000';
  END IF;
  -- Beslutet gäller exakt den fil som granskaren såg.
  IF public.gridex_manual_mail_attachment_part_v1(v_message.attachments, p_mime_part)->>'sha256' IS DISTINCT FROM p_sha256 THEN
    RAISE EXCEPTION 'mail_attachment_content_changed' USING ERRCODE = '55000';
  END IF;
  IF p_company_id IS NOT NULL THEN
    PERFORM 1 FROM public.companies c WHERE c.id = p_company_id AND c.status IN ('active', 'onboarding', 'paused') FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'mail_attachment_company_not_available' USING ERRCODE = '23503';
    END IF;
  END IF;
  SELECT * INTO v_current FROM public.manual_inbound_attachment_decisions d
    WHERE d.manual_inbound_message_id = p_message_id AND d.mime_part = p_mime_part AND d.superseded_at IS NULL FOR UPDATE;
  IF v_current.id IS DISTINCT FROM p_expected_decision_id THEN
    RAISE EXCEPTION 'mail_attachment_decision_changed' USING ERRCODE = '55000';
  END IF;
  IF v_current.id IS NOT NULL THEN
    UPDATE public.manual_inbound_attachment_decisions SET superseded_at = now(), superseded_by = p_actor_user_id WHERE id = v_current.id;
    -- Bolaget som förlorar delen får en egen rad; det nya bolaget nämns inte i den.
    INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, metadata)
    VALUES (v_current.company_id, p_actor_user_id, 'user', 'manual_inbound_attachment_decision', v_current.id::text, 'mail_attachment_decision.superseded',
      jsonb_build_object('message_id', p_message_id, 'mime_part', p_mime_part, 'sha256', v_current.sha256, 'decision', v_current.decision));
  END IF;
  INSERT INTO public.manual_inbound_attachment_decisions (company_id, manual_inbound_message_id, mime_part, sha256, decision, reason, decided_by)
  VALUES (p_company_id, p_message_id, p_mime_part, p_sha256, p_decision, v_reason, p_actor_user_id) RETURNING * INTO v_new;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'user', 'manual_inbound_attachment_decision', v_new.id::text, 'mail_attachment_decision.' || p_decision,
    jsonb_build_object('message_id', p_message_id, 'mime_part', p_mime_part, 'sha256', p_sha256, 'decision', p_decision));
  RETURN jsonb_build_object('decisionId', v_new.id, 'decision', v_new.decision, 'companyId', v_new.company_id, 'decidedAt', v_new.decided_at);
END;
$body$;

-- Granskarens läsväg: alla beslut för ett brev, de senaste först. Kräver plattformsadministratör.
CREATE OR REPLACE FUNCTION public.gridex_list_manual_mail_attachment_decisions_v1(p_actor_user_id uuid, p_message_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
AS $body$
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'mail_attachment_decision_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'mimePart', d.mime_part, 'sha256', d.sha256, 'decision', d.decision,
      'companyId', d.company_id, 'reason', d.reason, 'decidedAt', d.decided_at, 'supersededAt', d.superseded_at)
      ORDER BY d.decided_at DESC, d.superseded_at DESC NULLS FIRST, d.id), '[]'::jsonb)
    FROM public.manual_inbound_attachment_decisions d WHERE d.manual_inbound_message_id = p_message_id);
END;
$body$;

CREATE OR REPLACE FUNCTION public.gridex_list_company_mail_attachments_v1(p_actor_user_id uuid, p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
AS $body$
BEGIN
  IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'documents.read') IS NOT TRUE THEN
    RAISE EXCEPTION 'mail_attachment_company_access_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('decisionId', d.id, 'filename', d.filename, 'contentType', d.content_type,
      'sizeBytes', d.size_bytes, 'assignedAt', d.decided_at) ORDER BY d.decided_at DESC, d.id), '[]'::jsonb)
    FROM (
      SELECT x.id, x.decided_at, a->>'filename' AS filename, a->>'contentType' AS content_type, a->'sizeBytes' AS size_bytes
      FROM public.manual_inbound_attachment_decisions x
      JOIN public.manual_inbound_messages m ON m.id = x.manual_inbound_message_id
      CROSS JOIN LATERAL jsonb_array_elements(m.attachments) a
      WHERE x.company_id = p_company_id AND x.superseded_at IS NULL
        AND a->'mimePart' = to_jsonb(x.mime_part) AND a->>'sha256' = x.sha256
      ORDER BY x.decided_at DESC, x.id LIMIT 200) d);
END;
$body$;

CREATE OR REPLACE FUNCTION public.gridex_read_company_mail_attachment_v1(p_actor_user_id uuid, p_company_id uuid, p_decision_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
AS $body$
DECLARE
  v_decision public.manual_inbound_attachment_decisions%ROWTYPE;
  v_part jsonb;
BEGIN
  IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'documents.read') IS NOT TRUE THEN
    RAISE EXCEPTION 'mail_attachment_company_access_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_decision FROM public.manual_inbound_attachment_decisions d
    WHERE d.id = p_decision_id AND d.company_id = p_company_id AND d.superseded_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'mail_attachment_not_assigned' USING ERRCODE = '42501';
  END IF;
  SELECT public.gridex_manual_mail_attachment_part_v1(m.attachments, v_decision.mime_part) INTO v_part
    FROM public.manual_inbound_messages m WHERE m.id = v_decision.manual_inbound_message_id;
  IF v_part->>'sha256' IS DISTINCT FROM v_decision.sha256 THEN
    RAISE EXCEPTION 'mail_attachment_content_changed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'user', 'manual_inbound_attachment_decision', v_decision.id::text, 'mail_attachment_company_access_authorized',
    jsonb_build_object('sha256', v_decision.sha256));
  RETURN jsonb_build_object('filename', v_part->>'filename', 'contentType', v_part->>'contentType', 'sizeBytes', v_part->'sizeBytes',
    'sha256', v_decision.sha256, 'contentBase64', v_part->>'contentBase64');
END;
$body$;

-- Hela brevet får inte ett bolag när en del är tilldelad någon annan eller ska hållas centralt.
CREATE OR REPLACE FUNCTION public.gridex_guard_manual_mail_part_custody_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
AS $body$
BEGIN
  IF EXISTS (SELECT 1 FROM public.manual_inbound_attachment_decisions d
      WHERE d.manual_inbound_message_id = NEW.id AND d.superseded_at IS NULL AND d.company_id IS DISTINCT FROM NEW.company_id) THEN
    RAISE EXCEPTION 'manual_mail_part_belongs_elsewhere' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$body$;
DROP TRIGGER IF EXISTS manual_inbound_part_custody_guard ON public.manual_inbound_messages;
CREATE TRIGGER manual_inbound_part_custody_guard BEFORE UPDATE OF company_id ON public.manual_inbound_messages
  FOR EACH ROW WHEN (NEW.company_id IS NOT NULL AND NEW.company_id IS DISTINCT FROM OLD.company_id)
  EXECUTE FUNCTION public.gridex_guard_manual_mail_part_custody_v1();

REVOKE ALL ON FUNCTION public.gridex_manual_mail_attachment_part_v1(jsonb, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_decide_manual_mail_attachment_v1(uuid, uuid, integer, text, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_list_manual_mail_attachment_decisions_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_list_company_mail_attachments_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_read_company_mail_attachment_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_guard_manual_mail_part_custody_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_decide_manual_mail_attachment_v1(uuid, uuid, integer, text, text, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_list_manual_mail_attachment_decisions_v1(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_list_company_mail_attachments_v1(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_read_company_mail_attachment_v1(uuid, uuid, uuid) TO service_role;
