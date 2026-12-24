-- r4456: SV.11, IN.09. Ett tömt original kan aldrig prövas på nytt inför sändning.
-- Behåll spärren på raden utan att rulla tillbaka andra rader i samma körning.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION gridex_unattributed_intake.refuse_erased_answer_queue_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  original_id uuid;
  answer_environment text;
  answer_family text;
  reason text := 'ediel_wrong_recipient_answer_already_sent';
BEGIN
  -- ediel_outbox_tenant_snapshot_trg har redan krävt samma bolag och utgående riktning.
  -- Läs kopplingen från bolagets eget svar. Utkorgens miljö och käll-id får inte styra spärren.
  BEGIN
    SELECT m.related_message_id, m.environment, m.message_family INTO original_id, answer_environment, answer_family
    FROM public.ediel_messages m
    WHERE m.id = NEW.ediel_message_id AND m.company_id = NEW.company_id AND m.direction = 'outbound'
      AND EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e
                  WHERE e.source_message_id = m.related_message_id);
    IF NOT FOUND THEN RETURN NEW; END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Inte heller ett läsfel får släppa igenom ett svar.
    reason := 'ediel_wrong_recipient_receipt_check_failed';
    RAISE WARNING 'ediel_wrong_recipient_receipt_check_failed %', SQLSTATE;
  END;

  NEW.status := 'blocked';
  NEW.blocked_reason := reason;
  NEW.blocked_at := clock_timestamp();
  NEW.locked_at := NULL;
  NEW.locked_by := NULL;
  IF TG_OP = 'UPDATE' AND OLD.ediel_message_id = NEW.ediel_message_id THEN
    NEW.attempts := OLD.attempts;
    NEW.send_attempt_count := OLD.send_attempt_count;
    NEW.current_send_attempt_id := OLD.current_send_attempt_id;
    NEW.sent_at := OLD.sent_at;
  ELSE
    NEW.current_send_attempt_id := NULL;
  END IF;

  BEGIN
    INSERT INTO public.ediel_manual_review_items (company_id, ediel_message_id, issue_type, title, description, status, payload)
    VALUES (NEW.company_id, NEW.ediel_message_id, reason, 'Ny sändning av svaret stoppades',
      CASE WHEN reason = 'ediel_wrong_recipient_answer_already_sent'
        THEN 'Svaret är redan sänt och originalet är tömt. Utred varför svaret köades igen. Skicka inte om det.'
        ELSE 'Det gick inte att kontrollera om originalet är tömt. Kontrollera kvittot innan ärendet avslutas.' END,
      'open', jsonb_build_object('outboxId', NEW.id, 'originalMessageId', original_id,
                                'environment', answer_environment, 'messageFamily', answer_family))
    ON CONFLICT (ediel_message_id, issue_type) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    -- Spärren måste bestå även om uppgiften inte kan sparas.
    RAISE WARNING 'ediel_wrong_recipient_review_not_opened %', SQLSTATE;
  END;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.refuse_erased_answer_queue_v1() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
