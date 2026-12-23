-- SV.11, IN.09: ett PRODAT till fel juridisk mottagare ska tas bort när avsändaren har fått svaret, men inte loggen.
--
-- Innehållet töms i originalet, mejlet, bilagorna, tolkningen och klartexten från ett krypterat mejl. Id, tider,
-- hash, parter i huvudet, svar, händelser och ärenden står kvar. Först därefter tas brevet bort ur brevlådan.
-- Allt väntar tills svaret är bekräftat sänt, för sändningen kontrolleras mot originalet.
-- Inställningen är AV tills en plattformsadministratör slår på den.
-- Ändringsloggen rörs inte. Den har fortfarande en kopia av innehållet.
SET lock_timeout = '5s';

DO $pin$
DECLARE expected record; actual text;
BEGIN
  FOR expected IN SELECT * FROM (VALUES
    ('gridex_unattributed_intake.guard_original_v1()', 'c81331d3c2547e3b12cccc137b9d4041', '75b08f7ad9e140b19efa18df2c94bd40'),
    ('public.ediel_is_qualified_retention_transition_v1(public.ediel_messages,public.ediel_messages)', 'c9e018c4b712ce1437af97287115069b', '3c05ef9d6233164edf68a65955a1abfa')
  ) v(routine, before_md5, after_md5) LOOP
    SELECT md5(prosrc) INTO actual FROM pg_catalog.pg_proc WHERE oid = expected.routine::regprocedure;
    IF actual IS DISTINCT FROM expected.before_md5 AND actual IS DISTINCT FROM expected.after_md5 THEN
      RAISE EXCEPTION 'ediel_wrong_recipient_erasure_prerequisite_changed:%:%', expected.routine, actual USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$pin$;

-- En enda rad. Bara spara-funktionen skriver, och varje ändring hamnar i ändringsloggen.
CREATE TABLE IF NOT EXISTS public.ediel_wrong_recipient_erasure_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz,
  reason text,
  CONSTRAINT ediel_wrong_recipient_erasure_enabled_logged_check CHECK (NOT enabled OR (updated_by IS NOT NULL AND updated_at IS NOT NULL AND reason IS NOT NULL))
);
ALTER TABLE public.ediel_wrong_recipient_erasure_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_wrong_recipient_erasure_settings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_wrong_recipient_erasure_settings TO service_role;
DROP POLICY IF EXISTS ediel_wrong_recipient_erasure_settings_service_role_read ON public.ediel_wrong_recipient_erasure_settings;
CREATE POLICY ediel_wrong_recipient_erasure_settings_service_role_read ON public.ediel_wrong_recipient_erasure_settings FOR SELECT TO service_role USING (true);
INSERT INTO public.ediel_wrong_recipient_erasure_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
CREATE OR REPLACE TRIGGER gridex_audit_ediel_wrong_recipient_erasure_settings AFTER INSERT OR DELETE OR UPDATE ON public.ediel_wrong_recipient_erasure_settings
  FOR EACH ROW EXECUTE FUNCTION public.gridex_audit_critical_row_change();
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_wrong_recipient_erasure_settings', 'platform_shared',
  'Om innehållet i ett PRODAT till fel mottagare ska tas bort när svaret är sänt. En enda rad. Bara spara-funktionen skriver, och bara tjänsterollen läser.',
  NULL, 'migration:20261227300000')
ON CONFLICT (table_name) DO NOTHING;

-- Kvittot på att innehållet är borta ur meddelandet och mejlet. Ändringsloggens kopia omfattas inte. Det bär originalets hash och vilket svar som var sänt.
CREATE TABLE IF NOT EXISTS gridex_unattributed_intake.wrong_recipient_erasures (
  source_message_id uuid PRIMARY KEY,
  inbound_email_message_id uuid NOT NULL UNIQUE,
  ack_message_id uuid NOT NULL,
  ack_sent_at timestamptz NOT NULL,
  payload_sha256 text NOT NULL,
  raw_message_sha256 text,
  erased_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  mailbox_removed_at timestamptz
);
ALTER TABLE gridex_unattributed_intake.wrong_recipient_erasures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_unattributed_intake.wrong_recipient_erasures FROM PUBLIC, anon, authenticated, service_role;

-- Undantaget i spärrarna. Det gäller bara original med kvitto, och bara att tömma. Allt annat i raden är oförändrat.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.is_wrong_recipient_erasure_v1(p_table text, p_old jsonb, p_new jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce(CASE p_table
    WHEN 'ediel_messages' THEN jsonb_typeof(p_old -> 'raw_payload') = 'string' AND p_new ->> 'raw_payload' IS NULL
      AND p_new -> 'parsed_payload' = '{}'::jsonb AND p_new -> 'validation_report' = '{}'::jsonb
      AND p_old - ARRAY['raw_payload','parsed_payload','validation_report','updated_at'] = p_new - ARRAY['raw_payload','parsed_payload','validation_report','updated_at']
      AND EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e WHERE e.source_message_id::text = p_old ->> 'id' AND p_old ->> 'company_id' IS NULL
        AND e.payload_sha256 = encode(sha256(convert_to(p_old ->> 'raw_payload', 'UTF8')), 'hex'))
    WHEN 'inbound_email_messages' THEN p_new ->> 'raw_email' IS NULL AND p_new ->> 'raw_edifact_payload' IS NULL AND p_new ->> 'body_text' IS NULL AND p_new ->> 'body_html' IS NULL
      AND p_old - ARRAY['raw_email','raw_edifact_payload','body_text','body_html','match_payload','match_status','processing_status','error_message','updated_at']
        = p_new - ARRAY['raw_email','raw_edifact_payload','body_text','body_html','match_payload','match_status','processing_status','error_message','updated_at']
      AND EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e WHERE e.inbound_email_message_id::text = p_old ->> 'id' AND p_old ->> 'company_id' IS NULL)
    WHEN 'inbound_email_attachments' THEN p_new ->> 'raw_text' IS NULL AND p_old - 'raw_text' = p_new - 'raw_text'
      AND EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e WHERE e.inbound_email_message_id::text = p_old ->> 'inbound_email_message_id' AND p_old ->> 'company_id' IS NULL)
    WHEN 'inbound_ediel_parse_results' THEN p_new ->> 'raw_payload' IS NULL AND p_new -> 'parsed_payload' = '{}'::jsonb AND p_new -> 'validation_report' = '{}'::jsonb
      AND p_old - ARRAY['raw_payload','parsed_payload','validation_report'] = p_new - ARRAY['raw_payload','parsed_payload','validation_report']
      AND EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e WHERE e.inbound_email_message_id::text = p_old ->> 'inbound_email_message_id' AND p_old ->> 'company_id' IS NULL)
  END, false)
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.is_wrong_recipient_erasure_v1(text, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE definition text; patched text; migration_role constant name := current_user; v_owner name; v_had_create boolean;
BEGIN
  definition := pg_get_functiondef('gridex_unattributed_intake.guard_original_v1()'::regprocedure);
  IF position('is_wrong_recipient_erasure_v1' IN definition) = 0 THEN
    patched := replace(definition, '   IF TG_TABLE_NAME=''inbound_email_messages'' AND TG_OP=''UPDATE'' AND NEW.company_id IS NULL',
      '   IF TG_OP=''UPDATE'' AND gridex_unattributed_intake.is_wrong_recipient_erasure_v1(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW;END IF;' || chr(10)
      || '   IF TG_TABLE_NAME=''inbound_email_messages'' AND TG_OP=''UPDATE'' AND NEW.company_id IS NULL');
    IF patched = definition THEN RAISE EXCEPTION 'ediel_wrong_recipient_erasure_patch_missing:guard_original_v1' USING ERRCODE = '55000'; END IF;
    EXECUTE patched;
  END IF;
  -- De andra spärrarna på originalet frågar redan den här funktionen.
  definition := pg_get_functiondef('public.ediel_is_qualified_retention_transition_v1(public.ediel_messages,public.ediel_messages)'::regprocedure);
  IF position('is_wrong_recipient_erasure_v1' IN definition) = 0 THEN
    patched := regexp_replace(definition, '\$function\$\s*$', ' OR gridex_unattributed_intake.is_wrong_recipient_erasure_v1(''ediel_messages'',to_jsonb(oldrow),to_jsonb(newrow))' || chr(10) || '$function$');
    IF patched = definition THEN RAISE EXCEPTION 'ediel_wrong_recipient_erasure_patch_missing:transition' USING ERRCODE = '55000'; END IF;
    -- Gallringsrollen äger funktionen och kör den. Den får fråga villkoret, som bara svarar ja eller nej.
    SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc p
      WHERE p.oid = 'public.ediel_is_qualified_retention_transition_v1(public.ediel_messages,public.ediel_messages)'::regprocedure;
    IF v_owner = migration_role THEN EXECUTE patched;
    ELSE
      v_had_create := pg_catalog.has_schema_privilege(v_owner, 'public', 'CREATE');
      EXECUTE format('GRANT USAGE ON SCHEMA gridex_unattributed_intake TO %I', v_owner);
      EXECUTE format('GRANT EXECUTE ON FUNCTION gridex_unattributed_intake.is_wrong_recipient_erasure_v1(text, jsonb, jsonb) TO %I', v_owner);
      IF NOT v_had_create THEN EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', v_owner); END IF;
      EXECUTE format('SET LOCAL ROLE %I', v_owner);
      EXECUTE patched;
      EXECUTE format('SET LOCAL ROLE %I', migration_role);
      IF NOT v_had_create THEN EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', v_owner); END IF;
    END IF;
  END IF;
END
$patch$;

-- Tömmer de original vars alla svar är bekräftat sända. Säker att köra om. Ett original som inte går att tömma
-- stoppar inte de andra och räknas i svaret.
CREATE OR REPLACE FUNCTION public.ediel_erase_wrong_recipient_content_v1(p_limit integer DEFAULT 25) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE due record; erased integer := 0; failures jsonb := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (SELECT FROM public.ediel_wrong_recipient_erasure_settings WHERE enabled) THEN RETURN jsonb_build_object('enabled', false, 'erased', 0, 'failures', failures); END IF;
  FOR due IN
    SELECT m.id, b.inbound_email_message_id mail_id, b.parse_result_id, b.payload_hash, a.id ack_id, a.message_sent_at ack_sent_at
      FROM gridex_ediel_common_header.sources s
      JOIN gridex_unattributed_intake.technical_births b ON b.source_message_id = s.source_message_id
      JOIN public.ediel_messages m ON m.id = s.source_message_id AND m.company_id IS NULL AND m.direction = 'inbound' AND m.raw_payload IS NOT NULL
      JOIN public.ediel_messages a ON a.related_message_id = m.id AND a.company_id = s.company_id AND a.direction = 'outbound' AND a.message_family = 'APERAK'
        AND a.ack_outcome = 'negative' AND a.message_sent_at IS NOT NULL
     WHERE s.status = 'ready' AND s.evidence ->> 'basis' = 'legal_receiver_unknown'
       AND NOT EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e WHERE e.source_message_id = m.id)
       -- Ett svar som ännu inte är sänt behöver originalet.
       AND NOT EXISTS (SELECT FROM public.ediel_messages r WHERE r.related_message_id = m.id AND r.direction = 'outbound' AND r.status <> 'cancelled' AND r.message_sent_at IS NULL)
       AND (NOT m.requires_contrl OR EXISTS (SELECT FROM public.ediel_messages c WHERE c.related_message_id = m.id AND c.direction = 'outbound' AND c.message_family = 'CONTRL' AND c.message_sent_at IS NOT NULL))
       -- Mejlet får inte bära något annat meddelande.
       AND NOT EXISTS (SELECT FROM public.ediel_messages o WHERE o.inbound_email_message_id = b.inbound_email_message_id AND o.id <> m.id AND o.direction = 'inbound')
       AND NOT EXISTS (SELECT FROM public.inbound_email_messages child WHERE child.split_parent_id = b.inbound_email_message_id)
     ORDER BY a.message_sent_at, m.id
     LIMIT least(greatest(coalesce(p_limit, 25), 1), 100)
  LOOP
    BEGIN
      PERFORM FROM public.ediel_messages WHERE id = due.id FOR UPDATE;
      INSERT INTO gridex_unattributed_intake.wrong_recipient_erasures (source_message_id, inbound_email_message_id, ack_message_id, ack_sent_at, payload_sha256, raw_message_sha256)
        SELECT due.id, due.mail_id, due.ack_id, due.ack_sent_at, due.payload_hash, i.raw_message_sha256 FROM public.inbound_email_messages i WHERE i.id = due.mail_id
        ON CONFLICT DO NOTHING;
      CONTINUE WHEN NOT FOUND;
      UPDATE public.ediel_message_payloads SET raw_payload = NULL, encrypted_payload = NULL, status = 'erased', updated_at = now()
       WHERE company_id IS NULL AND (inbound_email_message_id = due.mail_id OR ediel_message_id = due.id);
      UPDATE public.inbound_email_attachments SET raw_text = NULL WHERE inbound_email_message_id = due.mail_id;
      UPDATE public.inbound_ediel_parse_results SET raw_payload = NULL, parsed_payload = '{}'::jsonb, validation_report = '{}'::jsonb WHERE inbound_email_message_id = due.mail_id;
      UPDATE public.inbound_email_messages SET raw_email = NULL, raw_edifact_payload = NULL, body_text = NULL, body_html = NULL, error_message = NULL, match_status = 'wrong_recipient_erased',
        match_payload = jsonb_build_object('sourceMessageId', due.id, 'authorizesBusinessEffect', false), updated_at = now() WHERE id = due.mail_id;
      UPDATE public.ediel_messages SET raw_payload = NULL, parsed_payload = '{}'::jsonb, validation_report = '{}'::jsonb, updated_at = now() WHERE id = due.id;
      INSERT INTO public.ediel_message_events (ediel_message_id, company_id, event_type, event_status, message, payload)
        VALUES (due.id, NULL, 'manual_note', 'success', 'Innehållet är borttaget ur meddelandet och mejlet, för mottagaren var fel och svaret är sänt. Ändringsloggen har fortfarande en kopia av innehållet.',
          jsonb_build_object('rule', 'SV.11', 'payloadSha256', due.payload_hash, 'ackMessageId', due.ack_id, 'copyRemainsIn', 'ändringsloggen'));
      erased := erased + 1;
    EXCEPTION WHEN OTHERS THEN
      failures := failures || jsonb_build_object('sourceMessageId', due.id, 'reason', left(SQLERRM, 200));
    END;
  END LOOP;
  RETURN jsonb_build_object('enabled', true, 'erased', erased, 'failures', failures);
END
$$;

-- Breven som ska bort ur den brevlåda som jobbet har låst: innehållet är tömt men brevet ligger kvar.
-- p_known är de brev som hämtningen fortfarande bevakar. De som redan är borttagna kommer också tillbaka.
CREATE OR REPLACE FUNCTION public.ediel_wrong_recipient_mail_due_v1(p_mailbox uuid, p_worker text, p_claimed_at timestamptz, p_scope text, p_folder text, p_validity bigint, p_known bigint[]) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.ediel_mailboxes b WHERE (b.id, b.locked_by, b.locked_at) = (p_mailbox, p_worker, p_claimed_at)) THEN
    RAISE EXCEPTION 'imap_removal_mailbox_claim_required' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('mailId', x.id, 'uid', x.imap_uid, 'sha256', x.raw_mailbox_bytes_sha256, 'removed', x.removed)), '[]'::jsonb)
    FROM (SELECT i.id, i.imap_uid, i.raw_mailbox_bytes_sha256, e.mailbox_removed_at IS NOT NULL removed
        FROM gridex_unattributed_intake.wrong_recipient_erasures e JOIN public.inbound_email_messages i ON i.id = e.inbound_email_message_id
       WHERE (i.mailbox_id, i.imap_account_scope, i.imap_folder, i.imap_uid_validity) = (p_mailbox, p_scope, p_folder, p_validity)
         AND i.raw_mailbox_bytes_sha256 IS NOT NULL
         AND ((e.mailbox_removed_at IS NULL AND EXISTS (SELECT FROM public.ediel_wrong_recipient_erasure_settings WHERE enabled)) OR (e.mailbox_removed_at IS NOT NULL AND i.imap_uid = ANY (p_known)))
       ORDER BY e.mailbox_removed_at IS NOT NULL DESC, e.erased_at, i.id LIMIT 100) x);
END
$$;

CREATE OR REPLACE FUNCTION public.ediel_confirm_wrong_recipient_mail_removed_v1(p_mailbox uuid, p_worker text, p_claimed_at timestamptz, p_mail uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE source_id uuid;
BEGIN
  IF NOT EXISTS (SELECT FROM public.ediel_mailboxes b WHERE (b.id, b.locked_by, b.locked_at) = (p_mailbox, p_worker, p_claimed_at)) THEN
    RAISE EXCEPTION 'imap_removal_mailbox_claim_required' USING ERRCODE = '42501';
  END IF;
  UPDATE gridex_unattributed_intake.wrong_recipient_erasures e SET mailbox_removed_at = clock_timestamp()
    FROM public.inbound_email_messages i WHERE i.id = e.inbound_email_message_id AND i.id = p_mail AND i.mailbox_id = p_mailbox AND e.mailbox_removed_at IS NULL
    RETURNING e.source_message_id INTO source_id;
  IF source_id IS NULL THEN RETURN false; END IF;
  INSERT INTO public.ediel_message_events (ediel_message_id, company_id, event_type, event_status, message, payload)
    VALUES (source_id, NULL, 'manual_note', 'success', 'Brevet är borttaget ur brevlådan.', jsonb_build_object('rule', 'SV.11', 'inboundEmailMessageId', p_mail));
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION public.ediel_read_wrong_recipient_erasure_v1() RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$ SELECT jsonb_build_object('enabled', s.enabled, 'changedAt', s.updated_at, 'reason', s.reason) FROM public.ediel_wrong_recipient_erasure_settings s WHERE s.id $$;

CREATE OR REPLACE FUNCTION public.ediel_set_wrong_recipient_erasure_v1(p_actor_user_id uuid, p_enabled boolean, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_reason text := nullif(btrim(p_reason), '');
BEGIN
  IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) THEN RAISE EXCEPTION 'ediel_wrong_recipient_erasure_forbidden' USING ERRCODE = '42501'; END IF;
  IF p_enabled IS NULL OR v_reason IS NULL OR length(v_reason) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'ediel_wrong_recipient_erasure_reason_required' USING ERRCODE = '22023'; END IF;
  UPDATE public.ediel_wrong_recipient_erasure_settings SET enabled = p_enabled, updated_by = p_actor_user_id, updated_at = clock_timestamp(), reason = v_reason WHERE id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_wrong_recipient_erasure_setting_missing' USING ERRCODE = '55000'; END IF;
END
$$;

REVOKE ALL ON FUNCTION public.ediel_erase_wrong_recipient_content_v1(integer), public.ediel_wrong_recipient_mail_due_v1(uuid, text, timestamptz, text, text, bigint, bigint[]),
  public.ediel_confirm_wrong_recipient_mail_removed_v1(uuid, text, timestamptz, uuid), public.ediel_set_wrong_recipient_erasure_v1(uuid, boolean, text), public.ediel_read_wrong_recipient_erasure_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_erase_wrong_recipient_content_v1(integer), public.ediel_wrong_recipient_mail_due_v1(uuid, text, timestamptz, text, text, bigint, bigint[]),
  public.ediel_confirm_wrong_recipient_mail_removed_v1(uuid, text, timestamptz, uuid), public.ediel_set_wrong_recipient_erasure_v1(uuid, boolean, text), public.ediel_read_wrong_recipient_erasure_v1() TO service_role;
