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
    WHERE m.id = NEW.ediel_message_id AND m.company_id = NEW.company_id AND m.direction = 'outbound';
    IF NEW.status = 'blocked' THEN
      -- Det tidigare läsfelet är slutligt för försöket. Ingen andra läsning
      -- får släppa igenom svaret om kvittot hinner bli tillgängligt.
      reason := 'ediel_wrong_recipient_receipt_check_failed';
    ELSE
      IF NOT FOUND OR original_id IS NULL THEN RETURN NEW; END IF;

      -- Tömningen tar FOR UPDATE på originalet före utkorgen. En ny körad väntar
      -- på tömningen. En uppdatering håller redan köradens lås och får därför
      -- inte vänta i omvänd ordning. Vid låskonflikt hålls den för granskning.
      IF TG_OP = 'INSERT' THEN
        PERFORM FROM public.ediel_messages WHERE id = original_id AND company_id IS NULL FOR KEY SHARE;
      ELSE
        PERFORM FROM public.ediel_messages WHERE id = original_id AND company_id IS NULL FOR KEY SHARE NOWAIT;
      END IF;
      -- Ny sats efter låset för att se även ett kvitto som blev klart under väntan.
      IF NOT EXISTS (SELECT FROM gridex_unattributed_intake.wrong_recipient_erasures e
                     WHERE e.source_message_id = original_id) THEN RETURN NEW; END IF;
    END IF;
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

CREATE OR REPLACE TRIGGER ediel_wrong_recipient_answer_not_requeued
  BEFORE INSERT OR UPDATE OF status, ediel_message_id ON public.ediel_outbox FOR EACH ROW
  WHEN (NEW.status IN ('draft', 'prepared', 'queued', 'sending')
    OR (NEW.status = 'blocked' AND NEW.blocked_reason = 'ediel_wrong_recipient_receipt_check_failed'))
  EXECUTE FUNCTION gridex_unattributed_intake.refuse_erased_answer_queue_v1();

-- UPDATE RETURNING innehåller även rader som en BEFORE-trigger höll kvar.
-- Ändra bara urvalet av resultat. Låsordning, tidigare väntelägen, åtkomst
-- och återhämtning av inaktuella försök hör till befintliga funktioner.
DO $migration$
DECLARE
  many constant regprocedure := 'gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)'::regprocedure;
  one constant regprocedure := 'public.claim_ediel_outbox_item(uuid,text,uuid)'::regprocedure;
  basis constant regprocedure := 'public.gridex_require_outbound_reply_basis_v1(public.ediel_messages)'::regprocedure;
  snapshot constant regprocedure := 'public.gridex_validate_ediel_outbox_tenant_and_snapshot()'::regprocedure;
  body text;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=many)
      IS DISTINCT FROM 'a6683d94332c57cb81e98a7514076070bc2caaad900088c0dc95fe807e2e5f0c'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=one)
      IS DISTINCT FROM '38c765caf8b3de750f2a6970b404816ad483bfa0aeccc7294d40cd993e3ecef1'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=basis)
      IS DISTINCT FROM 'a9650d9781a63417146a15110b56803dc5a7a695edafcf05f405ef6af91ef434'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=snapshot)
      IS DISTINCT FROM '1f92c0652cec1c52c031880df2ae84c39276049b976a4b2c28657541c2a222f6'
  THEN RAISE EXCEPTION 'ediel_outbox_claim_prerequisite_changed' USING ERRCODE='55000'; END IF;

  -- Undantaget för redan sända svar kräver message_sent_at. Avgränsa
  -- läsfelet till exakt den prövningen. Om anroparen inte är utkorgens
  -- kontroll ska felet som tidigare avbryta anropet.
  body := replace(pg_get_functiondef(basis),
    'IF gridex_unattributed_intake.answered_before_erasure_v1(m) THEN RETURN; END IF;',
    $new$IF m.message_sent_at IS NOT NULL THEN
    BEGIN
      IF gridex_unattributed_intake.answered_before_erasure_v1(m) THEN RETURN; END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'ediel_wrong_recipient_receipt_check_failed' USING ERRCODE = '55000';
    END;
  END IF;$new$);
  -- Underlaget läser originalet med lås. Blir en samtidig tömning klar under
  -- väntan är originalet tomt och läsningen faller. Pröva då samma kvitto på
  -- nytt. Utan kvitto gäller det ursprungliga felet oförändrat.
  body := replace(body, 'IF m.message_family=''CONTRL'' THEN PERFORM', 'BEGIN
 IF m.message_family=''CONTRL'' THEN PERFORM');
  body := replace(body, $old$USING ERRCODE='23502';
 END IF;
END$old$, $new$USING ERRCODE='23502';
 END IF;
 EXCEPTION WHEN OTHERS THEN
  IF m.message_sent_at IS NOT NULL THEN
    BEGIN
      IF gridex_unattributed_intake.answered_before_erasure_v1(m) THEN RETURN; END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'ediel_wrong_recipient_receipt_check_failed' USING ERRCODE = '55000';
    END;
  END IF;
  RAISE;
 END;
END$new$);
  IF cardinality(string_to_array(body, 'answered_before_erasure_v1(m)')) <> 3 OR position('BEGIN
 IF m.message_family=''CONTRL''' IN body) = 0 THEN
    RAISE EXCEPTION 'ediel_outbox_claim_prerequisite_changed' USING ERRCODE='55000'; END IF;
  EXECUTE body;

  -- Följande anrop görs först efter kontroll av bolag och riktning.
  -- Håll svaret redan här. Spärrtriggern återställer räknare och lås och
  -- öppnar uppgiften. Alla andra fel och andra statusbyten lämnas orörda.
  EXECUTE replace(pg_get_functiondef(snapshot),
    'perform public.gridex_require_outbound_reply_basis_v1(m);',
    $new$begin
      perform public.gridex_require_outbound_reply_basis_v1(m);
    exception when sqlstate '55000' then
      if sqlerrm <> 'ediel_wrong_recipient_receipt_check_failed'
        or m.related_message_id is null or m.message_sent_at is null
        or (new.status in ('draft','prepared','queued','sending')) is not true then raise; end if;
      new.status := 'blocked';
      new.blocked_reason := 'ediel_wrong_recipient_receipt_check_failed';
    end;$new$);

  -- Körjournalen begär en rad åt gången och stannar vid tomt svar.
  -- Gå vidare om raden hölls. Begränsa arbetet till högst 100 rader liksom
  -- för den befintliga grupphämtningen, även när inga rader får lämnas ut.
  body := replace(pg_get_functiondef(many), 'stale record;', 'stale record; held boolean;');
  body := replace(body, 'WITH waiting AS MATERIALIZED (', 'FOR pass IN 1..100 LOOP
    WITH waiting AS MATERIALIZED (');
  body := replace(body, $old$(u.item).id)),
                    ARRAY[]::public.ediel_outbox[])
    INTO items FROM updated u;$old$, $new$(u.item).id))
                      FILTER (WHERE (u.item).status = 'sending'),
                    ARRAY[]::public.ediel_outbox[]), bool_and((u.item).status = 'blocked')
    INTO items, held FROM updated u;
    EXIT WHEN p_limit IS DISTINCT FROM 1 OR held IS NOT TRUE;
    END LOOP;$new$);
  EXECUTE body;
  EXECUTE replace(pg_get_functiondef(one), 'select * from claimed;', 'select * from claimed where status = ''sending'';');
END
$migration$;
COMMIT;
