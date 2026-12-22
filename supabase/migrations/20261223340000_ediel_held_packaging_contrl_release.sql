-- R44.3 rad 217 (PROV.A14, B.Q3): en kontrollerad väg från den hållna CONTRL-planen för ett
-- flerfaldigt UTILTS till exakt en köad CONTRL.
--
-- Planen sparas på det olänkade mejlet när utbytet hålls. En behörig persons beslut för exakt
-- planens och originalets bytes sparas här. Beslutet föder originalet som skyddat tekniskt
-- original (ingen juridisk part, ingen affärseffekt) genom den befintliga funktionen
-- ediel_admit_unattributed_technical_source_v1. Appen skapar sedan CONTRL och köposten genom
-- den befintliga kvittensmotorn, rutten och utkorgen med alla deras spärrar.
-- Exakt en gång: ett beslut per mejl (primärnyckel), ett tekniskt original per mejl och en
-- CONTRL per original finns redan som unika villkor. En omkörning fortsätter samma beslut.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.ediel_packaging_contrl_releases (
  inbound_email_message_id uuid PRIMARY KEY REFERENCES public.inbound_email_messages(id) ON DELETE CASCADE,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  source_message_id uuid UNIQUE REFERENCES public.ediel_messages(id) ON DELETE CASCADE,
  environment text NOT NULL,
  plan_sha256 text NOT NULL,
  source_sha256 text NOT NULL,
  outcome text NOT NULL,
  decision_note text NOT NULL,
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ediel_packaging_contrl_releases_environment_check CHECK (environment IN ('test','production')),
  CONSTRAINT ediel_packaging_contrl_releases_hash_check CHECK (plan_sha256 ~ '^[0-9a-f]{64}$' AND source_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ediel_packaging_contrl_releases_outcome_check CHECK (outcome IN ('positive','negative')),
  CONSTRAINT ediel_packaging_contrl_releases_note_check CHECK (decision_note = btrim(decision_note) AND length(decision_note) BETWEEN 5 AND 1000),
  CONSTRAINT ediel_packaging_contrl_releases_birth_check CHECK ((company_id IS NULL) = (source_message_id IS NULL))
);
CREATE INDEX ediel_packaging_contrl_releases_company_idx ON public.ediel_packaging_contrl_releases (company_id, decided_at DESC);

ALTER TABLE public.ediel_packaging_contrl_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_packaging_contrl_releases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_packaging_contrl_releases FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_packaging_contrl_releases TO authenticated, service_role;
CREATE POLICY ediel_packaging_contrl_releases_platform_read ON public.ediel_packaging_contrl_releases
  FOR SELECT TO authenticated USING ((SELECT public.gridex_user_is_platform_admin()));
CREATE POLICY ediel_packaging_contrl_releases_service_role_read ON public.ediel_packaging_contrl_releases
  FOR SELECT TO service_role USING (true);
CREATE POLICY tenant_lifecycle_select_guard ON public.ediel_packaging_contrl_releases AS RESTRICTIVE FOR SELECT TO authenticated
  USING (((SELECT public.gridex_is_current_session_allowed() AS gridex_is_current_session_allowed) AND ((SELECT public.gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR (company_id IN (SELECT public.gridex_user_company_ids() AS gridex_user_company_ids)))));
CREATE POLICY tenant_lifecycle_insert_guard ON public.ediel_packaging_contrl_releases AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.gridex_can_write_company(company_id));
CREATE POLICY tenant_lifecycle_update_guard ON public.ediel_packaging_contrl_releases AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.gridex_can_write_company(company_id)) WITH CHECK (public.gridex_can_write_company(company_id));
CREATE POLICY tenant_lifecycle_delete_guard ON public.ediel_packaging_contrl_releases AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.gridex_can_write_company(company_id));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_packaging_contrl_releases', 'mixed', 'PROV.A14: beslut att köa den hållna CONTRL-planen. company_id är bolaget som äger den tekniska mottagaradressen, inte originalets juridiska part. Bara beslutsfunktionen skriver.',
  'Förekommer bara inuti beslutets egen transaktion, innan det tekniska originalet är fött.', 'migration:20261223340000')
ON CONFLICT (table_name) DO NOTHING;

-- Ersätt bara den fångade kroppen eller kör om på denna migrerings resultat.
DO $pin$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc
    WHERE oid = 'gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)'::regprocedure AND prosecdef
      AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') IN ('b8b113b8cb037fdaf8db2c27ea69668b27ef330b67ddc99785e71e7846a64b36', '09f5698871efb3e3a9ff8afb0b0d557898357ccb28acb3e427c9be1244383334')) THEN
    RAISE EXCEPTION 'ediel_packaging_release_prerequisite_changed' USING ERRCODE = '55000';
  END IF;
END
$pin$;

-- Identisk med supabase/schema.sql utöver villkoret för flera UNH och ordningen för det första.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.selection_v1(p public.inbound_ediel_parse_results) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE m public.inbound_email_messages%rowtype;messages integer;env jsonb;tokens jsonb;family text;code text;
 wire text;raw_view text;prefix text;candidate text;n integer;choices text[]:='{}';
BEGIN
 SELECT * INTO m FROM public.inbound_email_messages WHERE id=p.inbound_email_message_id;
 IF m.id IS NULL OR p.company_id IS NOT NULL OR p.message_family NOT IN('PRODAT','UTILTS')
  OR m.received_at IS NULL OR m.environment NOT IN('test','production')
  OR nullif(m.raw_email,'') IS NULL OR nullif(p.raw_payload,'') IS NULL
  OR NOT EXISTS(SELECT FROM public.ediel_mailboxes box WHERE box.id=m.mailbox_id
    AND box.is_active AND box.environment=m.environment)
  OR octet_length(m.raw_email)>8388608 OR octet_length(p.raw_payload)>8388608
  OR m.raw_email ~* '(content-transfer-encoding:[ \t]*(base64|quoted-printable)|application/(x-)?pkcs7|multipart/(encrypted|signed))'
 THEN RETURN false;END IF;
 env:=gridex_ediel_technical_ack.envelope(p.raw_payload);
 tokens:=gridex_utilts_binding.wire_tokens_v1(p.raw_payload);
 IF env IS NULL OR tokens IS NULL OR env->>'environment' IS DISTINCT FROM m.environment
  THEN RETURN false;END IF;
 -- PROV.A14: a complete multi-message exchange is selected only after the recorded
 -- decision of an authorized person for exactly these bytes. One message is unchanged.
 SELECT count(*) INTO messages FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH';
 IF messages<1 OR messages>1 AND NOT EXISTS(SELECT FROM public.ediel_packaging_contrl_releases d
  WHERE d.inbound_email_message_id=m.id AND d.environment=m.environment
   AND d.source_sha256=gridex_unattributed_intake.sha_v1(p.raw_payload)) THEN RETURN false;END IF;
 SELECT x#>>'{elements,2,0}' INTO family FROM jsonb_array_elements(tokens)WITH ORDINALITY t(x,ord) WHERE x->>'tag'='UNH' ORDER BY ord LIMIT 1;
 SELECT x#>>'{elements,1,0}' INTO code FROM jsonb_array_elements(tokens)WITH ORDINALITY t(x,ord) WHERE x->>'tag'='BGM' ORDER BY ord LIMIT 1;
 IF family IS DISTINCT FROM p.message_family OR code IS DISTINCT FROM p.message_code
  OR p.sender_ediel_id IS DISTINCT FROM env#>>'{sender,0}' OR p.receiver_ediel_id IS DISTINCT FROM env#>>'{receiver,0}'
  OR coalesce(p.sender_sub_address,'') IS DISTINCT FROM coalesce(env#>>'{sender,2}','')
  OR coalesce(p.receiver_sub_address,'') IS DISTINCT FROM coalesce(env#>>'{receiver,2}','')
  OR p.interchange_reference IS DISTINCT FROM env->>'interchangeReference'
  OR coalesce(p.application_reference,'') IS DISTINCT FROM env->>'applicationReference'
  OR p.parsed_payload->>'rawPayload' IS DISTINCT FROM p.raw_payload THEN RETURN false;END IF;
 SELECT count(*) INTO n FROM public.inbound_email_attachments WHERE inbound_email_message_id=m.id;
 IF n>128 OR (m.has_attachments AND n=0) OR EXISTS(
  SELECT FROM public.inbound_email_attachments a LEFT JOIN gridex_unattributed_intake.attachment_births b ON b.attachment_id=a.id
  WHERE a.inbound_email_message_id=m.id AND (b.attachment_id IS NULL OR b.inbound_email_message_id IS DISTINCT FROM m.id
   OR b.snapshot_hash IS DISTINCT FROM gridex_unattributed_intake.attachment_hash_v1(a))) THEN RETURN false;END IF;
 wire:=gridex_unattributed_intake.wire_view_v1(p.raw_payload);
 raw_view:=gridex_unattributed_intake.wire_view_v1(m.raw_email);
 prefix:=CASE WHEN left(wire,3)='UNA' THEN substr(wire,10,4) ELSE left(wire,4) END;
 IF strpos(raw_view,wire)=0 OR length(prefix)<>4 OR left(prefix,3)<>'UNB'
  OR (length(raw_view)-length(replace(raw_view,prefix,'')))/4<>1 THEN RETURN false;END IF;
 FOR candidate IN SELECT unnest(ARRAY[m.raw_edifact_payload,m.body_text]) UNION ALL
  SELECT a.raw_text FROM public.inbound_email_attachments a WHERE a.inbound_email_message_id=m.id LOOP
  candidate:=gridex_unattributed_intake.wire_view_v1(candidate);
  IF left(candidate,3) IN('UNA','UNB') THEN
   IF gridex_ediel_technical_ack.envelope(candidate) IS NULL THEN RETURN false;END IF;
   IF NOT candidate=ANY(choices) THEN choices:=array_append(choices,candidate);END IF;
  END IF;
 END LOOP;
 -- Raw-only plaintext selection is still bound to the exact retained MIME.
 RETURN (cardinality(choices)=0 OR choices=ARRAY[wire]) AND nullif(m.body_html,'') IS NULL;
END $$;

CREATE OR REPLACE FUNCTION public.gridex_release_held_packaging_contrl_v1(
  p_inbound_email_message_id uuid, p_expected_plan_sha256 text, p_parse jsonb, p_decision_note text, p_actor_user_id uuid
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  m public.inbound_email_messages%ROWTYPE;
  r public.ediel_packaging_contrl_releases%ROWTYPE;
  p public.inbound_ediel_parse_results%ROWTYPE;
  plan jsonb;
  receipt jsonb;
  v_source text := p_parse ->> 'raw_payload';
BEGIN
  PERFORM gridex_unattributed_intake.require_service_v1();
  IF p_actor_user_id IS NULL OR length(btrim(coalesce(p_decision_note, ''))) NOT BETWEEN 5 AND 1000 OR jsonb_typeof(p_parse) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'packaging_release_invalid' USING ERRCODE = '22023';
  END IF;
  -- Mejlraden serialiserar samtidiga beslut.
  SELECT * INTO m FROM public.inbound_email_messages x WHERE x.id = p_inbound_email_message_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'packaging_release_mail_unknown' USING ERRCODE = 'P0002'; END IF;
  plan := m.match_payload #> '{interchangeService,ombudContrl}';
  IF m.company_id IS NOT NULL OR m.split_parent_id IS NOT NULL OR m.processing_status IS DISTINCT FROM 'manual_review' OR m.match_status IS DISTINCT FROM 'utilts_packaging_review'
     OR plan ->> 'status' IS DISTINCT FROM 'planned' OR plan -> 'sent' IS DISTINCT FROM 'false'::jsonb OR plan ->> 'dispatch' IS DISTINCT FROM 'technical_endpoint_contrl'
     OR plan ->> 'environment' IS DISTINCT FROM m.environment OR plan ->> 'mailboxId' IS DISTINCT FROM m.mailbox_id::text
     OR plan ->> 'rawPayloadSha256' IS DISTINCT FROM p_expected_plan_sha256
     OR gridex_unattributed_intake.sha_v1(plan ->> 'rawPayload') IS DISTINCT FROM p_expected_plan_sha256
     OR plan ->> 'sourceSha256' IS DISTINCT FROM gridex_unattributed_intake.sha_v1(v_source) THEN
    RAISE EXCEPTION 'packaging_release_plan_changed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO r FROM public.ediel_packaging_contrl_releases d WHERE d.inbound_email_message_id = m.id;
  IF FOUND THEN
    IF r.plan_sha256 IS DISTINCT FROM p_expected_plan_sha256 OR r.source_sha256 IS DISTINCT FROM gridex_unattributed_intake.sha_v1(v_source) THEN
      RAISE EXCEPTION 'packaging_release_plan_changed' USING ERRCODE = '55000';
    END IF;
    -- Omkörning: samma beslut gäller, men den som fortsätter måste själv vara behörig.
    PERFORM gridex_unattributed_intake.receipt_v1(r.source_message_id, p_actor_user_id);
    RETURN jsonb_build_object('result', 'existing', 'sourceMessageId', r.source_message_id, 'companyId', r.company_id, 'outcome', r.outcome);
  END IF;

  INSERT INTO public.ediel_packaging_contrl_releases (inbound_email_message_id, environment, plan_sha256, source_sha256, outcome, decision_note, decided_by)
  VALUES (m.id, m.environment, p_expected_plan_sha256, gridex_unattributed_intake.sha_v1(v_source), plan ->> 'outcome', btrim(p_decision_note), p_actor_user_id);
  INSERT INTO public.inbound_ediel_parse_results (company_id, inbound_email_message_id, message_family, message_code, interchange_reference, transaction_reference,
    sender_ediel_id, sender_sub_address, receiver_ediel_id, receiver_sub_address, application_reference, parse_status, parsed_payload, validation_report, raw_payload)
  SELECT NULL, m.id, x.message_family, x.message_code, x.interchange_reference, x.transaction_reference, x.sender_ediel_id, x.sender_sub_address,
    x.receiver_ediel_id, x.receiver_sub_address, x.application_reference, 'parsed', x.parsed_payload,
    jsonb_build_object('status', 'packaging_review_released', 'authorizesBusinessEffect', false), x.raw_payload
  FROM jsonb_populate_record(NULL::public.inbound_ediel_parse_results, p_parse) x
  RETURNING * INTO p;
  -- Prövar originalets obrutna förvar, en entydig teknisk mottagaradress och beslutsfattarens behörighet.
  receipt := public.ediel_admit_unattributed_technical_source_v1(m.id, p.id, p_actor_user_id, gridex_unattributed_intake.sha_v1(v_source), m.environment);
  UPDATE public.ediel_packaging_contrl_releases d
    SET source_message_id = (receipt ->> 'sourceMessageId')::uuid, company_id = (receipt ->> 'technicalCompanyId')::uuid
    WHERE d.inbound_email_message_id = m.id RETURNING * INTO r;
  UPDATE public.ediel_unresolved_items u SET status = 'resolved', resolved_by = p_actor_user_id, resolved_at = r.decided_at, updated_at = r.decided_at
    WHERE u.company_id IS NULL AND u.extracted_identifiers #>> '{responseRisk,eventKey}' = m.id::text AND u.status IN ('open','manual_review');
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (r.company_id, p_actor_user_id, 'inbound_email_message', m.id::text, 'ediel_packaging_contrl_released', to_jsonb(r),
    jsonb_build_object('authorizesBusinessEffect', false));
  RETURN jsonb_build_object('result', 'released', 'sourceMessageId', r.source_message_id, 'companyId', r.company_id, 'outcome', r.outcome);
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_release_held_packaging_contrl_v1(uuid,text,jsonb,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_release_held_packaging_contrl_v1(uuid,text,jsonb,text,uuid) TO service_role;

-- Läser bara olänkade original som hålls för meddelandepaketering. Innehållet lämnas bara ut
-- för ett enskilt original, till beslutet. Listan har teknisk adress, plan och köstatus.
CREATE OR REPLACE FUNCTION public.gridex_read_held_packaging_originals_v1(p_inbound_email_message_id uuid, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  PERFORM gridex_unattributed_intake.require_service_v1();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id, 'company_id', m.company_id, 'environment', m.environment, 'received_at', m.received_at, 'match_status', m.match_status,
      'interchange_reference', m.interchange_reference, 'plan', m.match_payload #> '{interchangeService,ombudContrl}',
      'release', (SELECT to_jsonb(d) FROM public.ediel_packaging_contrl_releases d WHERE d.inbound_email_message_id = m.id),
      'ack', (SELECT jsonb_build_object('id', a.id, 'outboxStatus', (SELECT o.status FROM public.ediel_outbox o WHERE o.ediel_message_id = a.id AND o.company_id = a.company_id ORDER BY o.created_at LIMIT 1))
        FROM public.ediel_packaging_contrl_releases d JOIN public.ediel_messages a ON a.related_message_id = d.source_message_id AND a.company_id = d.company_id
          AND a.direction = 'outbound' AND a.message_family = 'CONTRL' WHERE d.inbound_email_message_id = m.id ORDER BY a.created_at LIMIT 1))
      || CASE WHEN p_inbound_email_message_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
        'mailbox_id', m.mailbox_id, 'raw_edifact_payload', m.raw_edifact_payload, 'body_text', m.body_text, 'raw_email', m.raw_email,
        'imap_account_scope', m.imap_account_scope, 'imap_folder', m.imap_folder, 'imap_uid_validity', m.imap_uid_validity, 'imap_uid', m.imap_uid,
        'raw_mailbox_bytes_sha256', m.raw_mailbox_bytes_sha256, 'attachments', (SELECT coalesce(jsonb_agg(f.raw_text ORDER BY f.id), '[]'::jsonb)
          FROM public.inbound_email_attachments f WHERE f.inbound_email_message_id = m.id AND f.raw_text IS NOT NULL)) END
      ORDER BY m.received_at DESC, m.id), '[]'::jsonb)
    FROM (SELECT x.* FROM public.inbound_email_messages x
      WHERE x.company_id IS NULL AND x.match_status = 'utilts_packaging_review' AND x.processing_status = 'manual_review'
        AND (p_inbound_email_message_id IS NULL OR x.id = p_inbound_email_message_id)
      ORDER BY x.received_at DESC, x.id LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) m);
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_read_held_packaging_originals_v1(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_held_packaging_originals_v1(uuid,integer) TO service_role;
