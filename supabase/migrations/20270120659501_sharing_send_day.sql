-- r4456 25.21, NY.43, D26, D43.5: Z13S och Z18S vid sändningen.
-- 1. Ett avslut (Z18S) bär sändningsdagen. Ligger det kvar i kön till nästa dag sänds det inte. Handläggaren får en
--    uppgift, och nästa tryck annullerar det gamla meddelandet och ger ett nytt med dagens datum. Kan det gamla ha
--    gått ut skapas inget nytt.
-- 2. Z13S och Z18S lämnas och sänds tidigast den 1 april 2027 00:00 normaltid (UTC+1), samma tid som meddelandets fält.
-- 3. Två samtidiga tryck: det överblivna meddelandet annulleras och svaret är att begäran redan är lämnad.
-- Migreringen skapar och sänder inget.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION public.gridex_ediel_smode_send_open_v1(p_at timestamptz) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ SELECT coalesce(p_at >= TIMESTAMPTZ '2027-04-01 00:00:00+01', false) $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_send_open_v1(timestamptz) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_ediel_smode_send_require_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text)
    RETURNS public.ediel_energy_sharing_s_activations
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF NOT public.gridex_ediel_smode_send_open_v1(public.gridex_ediel_smode_now_v1()) THEN
    RAISE EXCEPTION 'ediel_smode_before_effective_date' USING ERRCODE = '55000';
  END IF;
  RETURN v_activation;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_send_require_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Meddelandet och de som det har köats om från.
CREATE FUNCTION gridex_ediel_services.sharing_message_origins_v1(p_company_id uuid, p_message_id uuid) RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  WITH RECURSIVE chain AS (
    SELECT m.id, m.requeue_of_message_id AS prior FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.id = p_message_id
    UNION
    SELECT m.id, m.requeue_of_message_id FROM chain c JOIN public.ediel_messages m ON m.company_id = p_company_id AND m.id = c.prior
  )
  SELECT coalesce(array_agg(chain.id), '{}') FROM chain
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_message_origins_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Meddelandet och de som har köats om från det.
CREATE FUNCTION gridex_ediel_services.sharing_message_copies_v1(p_company_id uuid, p_message_id uuid) RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  WITH RECURSIVE chain AS (
    SELECT m.id FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.id = p_message_id
    UNION
    SELECT m.id FROM chain c JOIN public.ediel_messages m ON m.company_id = p_company_id AND m.requeue_of_message_id = c.id
  )
  SELECT coalesce(array_agg(chain.id), '{}') FROM chain
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_message_copies_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_ediel_services.sharing_message_may_have_left_v1(p_company_id uuid, p_message_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS (SELECT FROM unnest(gridex_ediel_services.sharing_message_copies_v1(p_company_id, p_message_id)) c(id)
    WHERE gridex_service_permission.message_may_have_left_v1(p_company_id, c.id))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_message_may_have_left_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Prövas när försöket förbereds och när det börjar. Sändkontrollen håller redan låset på meddelandena.
CREATE FUNCTION gridex_ediel_services.sharing_s_send_current_v1(p_company_id uuid, p_message_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_message public.ediel_messages%ROWTYPE;
  v_rel public.ediel_energy_sharing_s_relations%ROWTYPE;
  v_origins uuid[];
BEGIN
  SELECT * INTO v_message FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.id = p_message_id
     AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code IN ('Z13', 'Z18');
  IF NOT FOUND THEN RETURN; END IF;
  v_origins := gridex_ediel_services.sharing_message_origins_v1(p_company_id, p_message_id);
  IF v_message.message_code = 'Z13' THEN
    IF v_message.parsed_payload ? 'sModeRequestId' OR EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests r
        WHERE r.company_id = p_company_id AND r.outbox_message_id = ANY (v_origins)) THEN
      IF NOT public.gridex_ediel_smode_send_open_v1(v_now) THEN RAISE EXCEPTION 'ediel_smode_before_effective_date' USING ERRCODE = '55000'; END IF;
      IF NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.outbox_message_id = ANY (v_origins)) THEN
        RAISE EXCEPTION 'ediel_smode_message_replaced' USING ERRCODE = '55000';
      END IF;
    END IF;
    RETURN;
  END IF;
  SELECT * INTO v_rel FROM public.ediel_energy_sharing_s_relations x WHERE x.company_id = p_company_id AND x.end_outbox_message_id = ANY (v_origins);
  IF NOT FOUND THEN
    IF v_message.parsed_payload ? 'sModeRelationId' THEN RAISE EXCEPTION 'ediel_smode_message_replaced' USING ERRCODE = '55000'; END IF;
    RETURN;
  END IF;
  IF NOT public.gridex_ediel_smode_send_open_v1(v_now) THEN RAISE EXCEPTION 'ediel_smode_before_effective_date' USING ERRCODE = '55000'; END IF;
  IF v_rel.end_source IS DISTINCT FROM 'Z18S' OR v_rel.end_confirmed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_smode_end_not_pending' USING ERRCODE = '55000';
  END IF;
  IF substr(v_rel.end_time, 1, 8) IS DISTINCT FROM to_char(v_now AT TIME ZONE 'Europe/Stockholm', 'YYYYMMDD')
     AND NOT gridex_ediel_services.sharing_message_may_have_left_v1(p_company_id, v_rel.end_outbox_message_id) THEN
    RAISE EXCEPTION 'ediel_smode_end_date_not_today' USING ERRCODE = '55000';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_s_send_current_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Annullerar osända meddelanden. Den som anropar har prövat att inget av dem kan ha gått ut.
CREATE FUNCTION gridex_ediel_services.sharing_cancel_messages_v1(p_company_id uuid, p_actor_user_id uuid, p_message_ids uuid[], p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN SELECT m.id FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.id = ANY (p_message_ids) ORDER BY m.id LOOP
    UPDATE public.ediel_messages SET status = 'cancelled', processing_status = 'cancelled', failure_reason = p_reason, updated_by = p_actor_user_id, updated_at = now()
      WHERE company_id = p_company_id AND id = v_id AND status <> 'cancelled';
    IF FOUND THEN
      INSERT INTO public.ediel_message_events (company_id, ediel_message_id, event_type, event_status, message, payload, created_by)
      VALUES (p_company_id, v_id, 'cancelled', 'warning', 'Status uppdaterad till cancelled.', jsonb_build_object('failureReason', p_reason), p_actor_user_id);
    END IF;
    UPDATE public.ediel_outbox SET status = 'superseded', last_error = p_reason, locked_at = NULL, locked_by = NULL, updated_by = p_actor_user_id, updated_at = now()
      WHERE company_id = p_company_id AND ediel_message_id = v_id AND status <> 'superseded';
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_cancel_messages_v1(uuid, uuid, uuid[], text) FROM PUBLIC, anon, authenticated, service_role;

-- Dubbelt tryck: är meddelandet ett överblivet för samma begäran eller avslut annulleras det. Falskt för alla andra.
CREATE FUNCTION gridex_ediel_services.sharing_cancel_leftover_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_code text, p_key text, p_row_id uuid, p_message_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_status text;
BEGIN
  SELECT m.status INTO v_status FROM public.ediel_messages m
    WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.environment = p_environment AND m.direction = 'outbound'
      AND m.message_family = 'PRODAT' AND m.message_code = p_code AND m.parsed_payload ->> p_key = p_row_id::text
      AND m.status IN ('draft', 'prepared', 'cancelled')
    FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_status = 'cancelled' THEN RETURN true; END IF;
  IF EXISTS (SELECT FROM public.ediel_outbox o WHERE o.ediel_message_id = p_message_id)
     OR gridex_service_permission.message_may_have_left_v1(p_company_id, p_message_id) THEN RETURN false; END IF;
  PERFORM gridex_ediel_services.sharing_cancel_messages_v1(p_company_id, p_actor_user_id, ARRAY[p_message_id], 'ediel_smode_duplicate_message');
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_cancel_leftover_v1(uuid, uuid, text, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Ett avslut som bär en tidigare dag och säkert inte har gått ut: meddelandet annulleras och avslutet får dagens datum
-- och en ny ärendereferens. Utkorgens nyckel följer referensen, så den gamla raden kan aldrig återanvändas.
CREATE FUNCTION gridex_ediel_services.sharing_renew_end_v1(p_company_id uuid, p_actor_user_id uuid, p_relation_id uuid, p_today text)
    RETURNS public.ediel_energy_sharing_s_relations
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_rel public.ediel_energy_sharing_s_relations%ROWTYPE;
  v_ids uuid[];
  v_reference text;
BEGIN
  SELECT * INTO STRICT v_rel FROM public.ediel_energy_sharing_s_relations x WHERE x.company_id = p_company_id AND x.id = p_relation_id FOR UPDATE;
  IF v_rel.end_outbox_message_id IS NULL OR v_rel.end_confirmed_at IS NOT NULL OR v_rel.end_time >= p_today THEN RETURN v_rel; END IF;
  -- Väntar ut en pågående sändkontroll innan det prövas om meddelandet kan ha gått ut.
  LOCK TABLE public.ediel_messages IN ROW EXCLUSIVE MODE;
  v_ids := gridex_ediel_services.sharing_message_copies_v1(p_company_id, v_rel.end_outbox_message_id);
  PERFORM m.id FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.id = ANY (v_ids) ORDER BY m.id FOR UPDATE;
  IF gridex_ediel_services.sharing_message_may_have_left_v1(p_company_id, v_rel.end_outbox_message_id) THEN RETURN v_rel; END IF;
  PERFORM gridex_ediel_services.sharing_cancel_messages_v1(p_company_id, p_actor_user_id, v_ids, 'ediel_smode_end_replaced');
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id
    WHERE t.company_id = p_company_id AND t.task_type = 'energy_sharing_end_not_sent' AND t.metadata ->> 'relationId' = v_rel.id::text
      AND t.status IN ('open', 'in_progress', 'blocked', 'action_required');
  v_reference := 'ZE' || upper(left(encode(sha256(convert_to(p_company_id::text || '|' || v_rel.id::text || '|' || v_rel.end_reference || '|' || p_today, 'UTF8')), 'hex'), 32));
  UPDATE public.ediel_energy_sharing_s_relations x SET end_outbox_message_id = NULL, end_outbox_item_id = NULL, end_handed_off_at = NULL, end_reference = v_reference,
      end_queue_key = 'smode-z18s-' || encode(sha256(convert_to(p_company_id::text || '|' || v_rel.environment || '|' || v_reference, 'UTF8')), 'hex')
    WHERE x.company_id = p_company_id AND x.id = v_rel.id RETURNING * INTO v_rel;
  RETURN v_rel;
END;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_renew_end_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Ett avslut som inte hann sändas samma dag ger en uppgift. Det syns åter på sidan för energidelning och kan lämnas på nytt.
CREATE UNIQUE INDEX customer_operation_tasks_energy_sharing_end_not_sent_uidx ON public.customer_operation_tasks (company_id, (metadata ->> 'edielMessageId'))
  WHERE task_type = 'energy_sharing_end_not_sent';
CREATE FUNCTION gridex_ediel_services.sharing_end_not_sent_task_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_rel public.ediel_energy_sharing_s_relations%ROWTYPE;
BEGIN
  SELECT * INTO v_rel FROM public.ediel_energy_sharing_s_relations x WHERE x.company_id = NEW.company_id AND x.end_confirmed_at IS NULL
     AND x.end_outbox_message_id = ANY (gridex_ediel_services.sharing_message_origins_v1(NEW.company_id, NEW.ediel_message_id));
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.ediel_energy_sharing_s_relations x SET end_outbox_item_id = NULL, end_handed_off_at = NULL WHERE x.company_id = v_rel.company_id AND x.id = v_rel.id;
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, metadata)
    SELECT v_rel.company_id, r.customer_id, 'energy_sharing_end_not_sent', 'open', 'high', 'Avslutet av energidelningen skickades inte',
        'Avslutet (Z18S) hann inte skickas samma dag som det lämnades och bär därför fel datum. Öppna sidan för energidelning och lämna avslutet på nytt, så skapas ett nytt med dagens datum. Det gamla annulleras.',
        jsonb_build_object('source', 'energy_sharing_end', 'relationId', v_rel.id, 'edielMessageId', NEW.ediel_message_id, 'environment', v_rel.environment)
      FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = v_rel.company_id AND r.id = v_rel.request_id
    ON CONFLICT (company_id, (metadata ->> 'edielMessageId')) WHERE task_type = 'energy_sharing_end_not_sent' DO NOTHING;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_end_not_sent_task_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ediel_sharing_end_not_sent_task AFTER UPDATE OF status ON public.ediel_outbox FOR EACH ROW
  WHEN (NEW.status = 'failed' AND OLD.status IS DISTINCT FROM NEW.status AND NEW.last_error LIKE '%ediel_smode_end_date_not_today%')
  EXECUTE FUNCTION gridex_ediel_services.sharing_end_not_sent_task_v1();

-- Nätägarens bekräftelse (Z15S) på ett eget avslut som har skickats. Meddelandet får vara kvar på raden.
ALTER TABLE public.ediel_energy_sharing_s_relations DROP CONSTRAINT ediel_energy_sharing_s_relations_end_outbox,
  ADD CONSTRAINT ediel_energy_sharing_s_relations_end_outbox CHECK ((end_outbox_item_id IS NULL) = (end_handed_off_at IS NULL)
    AND (end_outbox_item_id IS NULL OR end_outbox_message_id IS NOT NULL)
    AND (end_outbox_message_id IS NULL OR end_source = 'Z18S' OR end_confirmed_at IS NOT NULL));

-- Befintliga funktioner: bara en känd föregångare ändras, stället finns en gång och inget annat än kroppen ändras.
DO $edit$
DECLARE
  target regprocedure;
  original text;
  body text;
  attributes jsonb;
  edit record;
  open_old CONSTANT text := 'gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment)';
  open_new CONSTANT text := 'gridex_ediel_smode_send_require_v1(p_company_id, p_actor_user_id, p_environment)';
  i integer;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('public.gridex_energy_sharing_z13s_handoff_v1(uuid,uuid,text,uuid)', 'db24479ccca1ecf428727237981c971578ca9efe55ee934ccf11fcf1127d7dfe', ARRAY[open_old, open_new]),
    ('public.gridex_energy_sharing_z18s_draft_v1(uuid,uuid,text,uuid,text)', 'd799e367210da006aa35b64fc2e4071bf0ca898f9960973167f8aa1d16b57ac9', ARRAY[open_old, open_new,
      E'    v_reason := v_rel.end_reason; v_reference := v_rel.end_reference;\n',
      E'    v_rel := gridex_ediel_services.sharing_renew_end_v1(p_company_id, p_actor_user_id, v_rel.id, v_today);\n    v_reason := v_rel.end_reason; v_reference := v_rel.end_reference;\n']),
    ('public.gridex_ediel_smode_outbox_claim_v1(uuid,uuid,text,uuid,uuid)', '2f6f6b147e1eb59eb23bed51e643b0862b1e741c8bf8a6d3563daa3367668008', ARRAY[open_old, open_new,
      E'  IF v_row.outbox_message_id IS NOT NULL AND v_row.outbox_message_id IS DISTINCT FROM p_message_id THEN\n',
      E'  IF v_row.outbox_message_id IS NOT NULL AND v_row.outbox_message_id IS DISTINCT FROM p_message_id THEN\n'
      || E'    IF gridex_ediel_services.sharing_cancel_leftover_v1(p_company_id, p_actor_user_id, p_environment, ''Z13'', ''sModeRequestId'', v_row.id, p_message_id) THEN\n'
      || E'      RETURN jsonb_build_object(''result'', ''existing'', ''request'', to_jsonb(v_row), ''activation'', to_jsonb(v_activation));\n    END IF;\n']),
    ('public.gridex_ediel_smode_z18s_outbox_claim_v1(uuid,uuid,text,uuid,uuid)', '7c846211a4a0523e2c5bad00bd278087366f9eb9e600884dd36b4d38de3264da', ARRAY[open_old, open_new,
      E'  IF v_rel.end_outbox_message_id IS NOT NULL AND v_rel.end_outbox_message_id IS DISTINCT FROM p_message_id THEN\n',
      E'  IF v_rel.end_outbox_message_id IS NOT NULL AND v_rel.end_outbox_message_id IS DISTINCT FROM p_message_id THEN\n'
      || E'    IF gridex_ediel_services.sharing_cancel_leftover_v1(p_company_id, p_actor_user_id, p_environment, ''Z18'', ''sModeRelationId'', v_rel.id, p_message_id) THEN\n'
      || E'      RETURN jsonb_build_object(''result'', ''existing'', ''relation'', to_jsonb(v_rel), ''activation'', to_jsonb(v_activation));\n    END IF;\n']),
    ('public.gridex_energy_sharing_require_send_v1(uuid,uuid)', '7a00a1a851f83aa19ddd5be507c5e1cb6278bdce924cc2085d8d4440ca214a13', ARRAY[
      E'  -- En rättad sändning bär ursprungets uppdrag.\n',
      E'  PERFORM gridex_ediel_services.sharing_s_send_current_v1(p_company_id, p_message_id);\n  -- En rättad sändning bär ursprungets uppdrag.\n']),
    -- De här felen har redan ett eget ärende, eller kräver ingen åtgärd: avslutet är bekräftat eller ersatt.
    ('gridex_ediel_transport.unsent_case_tg_v1()', '57186d6f555ba84a8e4db2a4416c370524b3c61e94628a53ace954d9632050a8', ARRAY[
      '|ediel_permission_(termination|correction)_date_not_today''',
      '|ediel_permission_(termination|correction)_date_not_today|ediel_smode_(end_date_not_today|end_not_pending|message_replaced)''']),
    -- Nätägaren kan inte bekräfta ett avslut som aldrig har skickats.
    ('public.gridex_energy_sharing_watch_tasks_v1(text)', '8b207901c184c736b90536321b7180bf681a65c7f22e5a0c43dbe00e0e724a06', ARRAY[
      E'       AND (x.end_at AT TIME ZONE ''Europe/Stockholm'')::date < v_day\n',
      E'       AND (x.end_at AT TIME ZONE ''Europe/Stockholm'')::date < v_day\n'
      || E'       AND (x.end_outbox_message_id IS NULL OR gridex_ediel_services.sharing_message_may_have_left_v1(x.company_id, x.end_outbox_message_id))\n'])
  ) AS e(signature, predecessor, edits) LOOP
    target := edit.signature::regprocedure;
    SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT original, attributes FROM pg_proc p WHERE p.oid = target;
    IF encode(sha256(convert_to(original, 'UTF8')), 'hex') <> edit.predecessor THEN
      RAISE EXCEPTION 'sharing_send_day_predecessor_changed:%', edit.signature;
    END IF;
    body := original;
    FOR i IN 1 .. cardinality(edit.edits) BY 2 LOOP
      IF cardinality(string_to_array(body, edit.edits[i])) <> 2 THEN RAISE EXCEPTION 'sharing_send_day_place_changed:%:%', edit.signature, i; END IF;
      body := replace(body, edit.edits[i], edit.edits[i + 1]);
    END LOOP;
    EXECUTE replace(pg_get_functiondef(target), original, body);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = target AND p.prosrc = body AND to_jsonb(p) - 'prosrc' = attributes) THEN
      RAISE EXCEPTION 'sharing_send_day_attributes_changed:%', edit.signature;
    END IF;
  END LOOP;
END
$edit$;
COMMIT;
