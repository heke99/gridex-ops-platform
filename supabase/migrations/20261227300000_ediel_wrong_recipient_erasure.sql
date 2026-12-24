-- SV.11, IN.09: ett PRODAT till fel juridisk mottagare ska tas bort när avsändaren har fått svaret, men inte loggen.
--
-- Innehållet töms i originalet, mejlet, bilagorna, tolkningen och klartexten från ett krypterat mejl. Id, tider,
-- hash, parter i huvudet, svar, händelser och ärenden står kvar. Först därefter tas brevet bort ur brevlådan.
-- Allt väntar tills svaret är bekräftat sänt, för sändningen kontrolleras mot originalet.
-- Inställningen är AV tills en plattformsadministratör slår på den.
-- Bär mejlet något annat än meddelandet, eller är mottagaren numera vår, tas inget bort. Då blir det ett ärende.
-- Själva tömningen ligger i 20261231500000, tillsammans med ändringsloggen.
SET lock_timeout = '5s';

DO $pin$
DECLARE expected record; actual text;
BEGIN
  FOR expected IN SELECT * FROM (VALUES
    ('gridex_unattributed_intake.guard_original_v1()', 'c81331d3c2547e3b12cccc137b9d4041', '75b08f7ad9e140b19efa18df2c94bd40'),
    ('public.gridex_require_outbound_reply_basis_v1(public.ediel_messages)', 'e53f0edcd41a01809569a0cc22657630', '53158174e73270c7383104d4028021f7'),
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

-- Kvittot på att innehållet är borta, ett per mejl. Det bär originalets hash och vilket svar som var sänt.
-- is_copy: mejlet är en omsänd kopia av samma utväxling och har inget eget original.
CREATE TABLE IF NOT EXISTS gridex_unattributed_intake.wrong_recipient_erasures (
  inbound_email_message_id uuid PRIMARY KEY,
  source_message_id uuid NOT NULL,
  is_copy boolean NOT NULL DEFAULT false,
  ack_message_id uuid NOT NULL,
  ack_sent_at timestamptz NOT NULL,
  payload_sha256 text NOT NULL,
  raw_message_sha256 text,
  erased_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  mailbox_removed_at timestamptz,
  log_redacted_at timestamptz,
  log_rows integer
);
CREATE UNIQUE INDEX IF NOT EXISTS wrong_recipient_erasures_original_uidx ON gridex_unattributed_intake.wrong_recipient_erasures USING btree (source_message_id) WHERE (NOT is_copy);
CREATE INDEX IF NOT EXISTS wrong_recipient_erasures_source_idx ON gridex_unattributed_intake.wrong_recipient_erasures USING btree (source_message_id);
-- Misslyckade försök. De som har försökts prövas efter de andra, så att återkommande fel inte stoppar kön.
CREATE TABLE IF NOT EXISTS gridex_unattributed_intake.wrong_recipient_erasure_failures (
  inbound_email_message_id uuid PRIMARY KEY,
  failed_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 1
);
ALTER TABLE gridex_unattributed_intake.wrong_recipient_erasure_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_unattributed_intake.wrong_recipient_erasure_failures FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE gridex_unattributed_intake.wrong_recipient_erasures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_unattributed_intake.wrong_recipient_erasures FROM PUBLIC, anon, authenticated, service_role;

-- Kvittot får aldrig ändras eller tas bort. Bara de två senare stegen får fyllas i: brevet och ändringsloggen.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.guard_wrong_recipient_erasure_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(OLD) - ARRAY['mailbox_removed_at','log_redacted_at','log_rows'] = to_jsonb(NEW) - ARRAY['mailbox_removed_at','log_redacted_at','log_rows']
      AND (OLD.mailbox_removed_at IS NULL OR NEW.mailbox_removed_at IS NOT DISTINCT FROM OLD.mailbox_removed_at)
      AND (OLD.log_redacted_at IS NULL OR NEW.log_redacted_at IS NOT DISTINCT FROM OLD.log_redacted_at)
      AND (OLD.log_rows IS NULL OR NEW.log_rows >= OLD.log_rows) THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'ediel_wrong_recipient_receipt_immutable' USING ERRCODE = '23514';
END
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.guard_wrong_recipient_erasure_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER immutable_receipt BEFORE DELETE OR UPDATE ON gridex_unattributed_intake.wrong_recipient_erasures FOR EACH ROW EXECUTE FUNCTION gridex_unattributed_intake.guard_wrong_recipient_erasure_v1();
CREATE OR REPLACE TRIGGER immutable_receipt_truncate BEFORE TRUNCATE ON gridex_unattributed_intake.wrong_recipient_erasures FOR EACH STATEMENT EXECUTE FUNCTION gridex_unattributed_intake.guard_wrong_recipient_erasure_v1();

-- Undantaget i spärrarna. Det gäller bara original med kvitto, och bara att tömma. Allt annat i raden är oförändrat.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.is_wrong_recipient_erasure_v1(p_table text, p_old jsonb, p_new jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce(CASE p_table
    WHEN 'ediel_messages' THEN jsonb_typeof(p_old -> 'raw_payload') = 'string' AND p_new ->> 'raw_payload' IS NULL
      AND p_new -> 'parsed_payload' = '{}'::jsonb AND p_new -> 'validation_report' = '{}'::jsonb
      AND p_old - ARRAY['raw_payload','parsed_payload','validation_report','updated_at'] = p_new - ARRAY['raw_payload','parsed_payload','validation_report','updated_at']
      AND EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e WHERE e.source_message_id::text = p_old ->> 'id' AND NOT e.is_copy AND p_old ->> 'company_id' IS NULL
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

-- Svaret sändes och prövades mot originalet innan det tömdes. Kvittot har samma hash som svarets underlag, och i svaret
-- får bara status och tider ändras. Innehåll, parter, rutt och koppling måste vara de som redan är sparade.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.answered_before_erasure_v1(m public.ediel_messages) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce(m.direction = 'outbound' AND m.message_family IN ('CONTRL', 'APERAK') AND m.message_sent_at IS NOT NULL
    AND m.immutable_payload_hash = encode(sha256(convert_to(m.raw_payload, 'UTF8')), 'hex')
    AND EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e
      JOIN public.ediel_messages s ON s.id = e.source_message_id AND s.company_id IS NULL AND s.raw_payload IS NULL AND s.environment = m.environment
      JOIN gridex_unattributed_intake.technical_births b ON b.source_message_id = s.id AND b.inbound_email_message_id = e.inbound_email_message_id AND b.payload_hash = e.payload_sha256
      JOIN gridex_ediel_technical_ack.sources t ON t.source_message_id = s.id AND t.status = 'ready' AND t.company_id = m.company_id AND t.environment = m.environment AND t.payload_sha256 = e.payload_sha256
      JOIN public.ediel_messages own ON own.id = m.id AND own.message_sent_at <= e.erased_at
        AND to_jsonb(own) - f.free = to_jsonb(m) - f.free
     WHERE e.source_message_id = m.related_message_id AND NOT e.is_copy), false)
    FROM (SELECT ARRAY['status','contrl_status','aperak_status','utilts_err_status','syntax_check_status','functional_check_status','failure_reason','acknowledged_at','failed_at',
      'ack_due_at','updated_at','updated_by','business_match_status','ack_status','processing_status','backend_automation_status','backend_automation_reason','contrl_due_at',
      'business_response_due_at','response_overdue_at'] free) f
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.answered_before_erasure_v1(public.ediel_messages) FROM PUBLIC, anon, authenticated, service_role;

-- Ett svar vars original är tömt kan inte prövas inför en ny sändning. Det får därför aldrig köas igen.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.refuse_erased_answer_queue_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF EXISTS (SELECT FROM public.ediel_messages m JOIN gridex_unattributed_intake.wrong_recipient_erasures e ON e.source_message_id = m.related_message_id
    WHERE m.id = NEW.ediel_message_id AND m.direction = 'outbound') THEN RAISE EXCEPTION 'ediel_wrong_recipient_answer_already_sent' USING ERRCODE = '55000'; END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.refuse_erased_answer_queue_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER ediel_wrong_recipient_answer_not_requeued BEFORE INSERT OR UPDATE OF status, ediel_message_id ON public.ediel_outbox FOR EACH ROW
  WHEN (NEW.status IN ('draft', 'prepared', 'queued', 'sending')) EXECUTE FUNCTION gridex_unattributed_intake.refuse_erased_answer_queue_v1();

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
  -- Svarets underlag prövas mot originalet vid varje statusändring. Det enda undantaget är ett original med kvitto.
  definition := pg_get_functiondef('public.gridex_require_outbound_reply_basis_v1(public.ediel_messages)'::regprocedure);
  IF position('answered_before_erasure_v1' IN definition) = 0 THEN
    patched := replace(definition, ' IF m.message_family=''CONTRL'' THEN PERFORM', ' IF gridex_unattributed_intake.answered_before_erasure_v1(m) THEN RETURN; END IF;' || chr(10) || ' IF m.message_family=''CONTRL'' THEN PERFORM');
    IF patched = definition THEN RAISE EXCEPTION 'ediel_wrong_recipient_erasure_patch_missing:reply_basis' USING ERRCODE = '55000'; END IF;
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
        JOIN gridex_ediel_common_header.sources s ON s.source_message_id = e.source_message_id
       WHERE (i.mailbox_id, i.imap_account_scope, i.imap_folder, i.imap_uid_validity) = (p_mailbox, p_scope, p_folder, p_validity)
         AND i.raw_mailbox_bytes_sha256 IS NOT NULL
         AND ((e.mailbox_removed_at IS NULL AND EXISTS (SELECT FROM public.ediel_wrong_recipient_erasure_settings WHERE enabled)
           -- Är mottagaren numera vår ligger brevet kvar.
           AND NOT gridex_unattributed_intake.own_party_v1(s.evidence #>> '{identities,legalReceiver,id}')) OR (e.mailbox_removed_at IS NOT NULL AND i.imap_uid = ANY (p_known)))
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

REVOKE ALL ON FUNCTION public.ediel_wrong_recipient_mail_due_v1(uuid, text, timestamptz, text, text, bigint, bigint[]),
  public.ediel_confirm_wrong_recipient_mail_removed_v1(uuid, text, timestamptz, uuid), public.ediel_set_wrong_recipient_erasure_v1(uuid, boolean, text), public.ediel_read_wrong_recipient_erasure_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_wrong_recipient_mail_due_v1(uuid, text, timestamptz, text, text, bigint, bigint[]),
  public.ediel_confirm_wrong_recipient_mail_removed_v1(uuid, text, timestamptz, uuid), public.ediel_set_wrong_recipient_erasure_v1(uuid, boolean, text), public.ediel_read_wrong_recipient_erasure_v1() TO service_role;
