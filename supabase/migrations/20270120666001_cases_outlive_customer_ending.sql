-- r4456 25.27: ärenden som inte får försvinna när kunden avslutas.
-- Avslutet avbryter kundens öppna ärenden. Några ärendetyper skapas bara en gång per händelse, så ett avbrutet ärende öppnas aldrig igen,
-- fast motparten fortfarande väntar, begäran är obesvarad eller pengar är oreglerade. De ligger kvar tills de är lösta.
-- Ärendet om ett bekräftat byte för en avslutad kund stängs när bytet inte längre kan börja.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

-- Varje typ här har ett unikt index eller en egen kontroll som även räknar avbrutna ärenden.
-- Aktörstestet hör till bolaget och stod kvar redan förut.
CREATE FUNCTION public.gridex_case_outlives_customer_v1(p_task_type text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT coalesce(p_task_type IN (
    'ediel_actor_test_watch',
    'energy_sharing_request_unanswered', 'energy_sharing_request_again', 'energy_sharing_end_unanswered', 'energy_sharing_end_not_sent',
    'ediel_answer_review', 'ediel_response_risk', 'ediel_z04_overdue', 'ediel_z04l_anchor_missing', 'ediel_z14_reminder',
    'ediel_production_reference', 'ediel_outbox_unsent', 'ediel_contrl_after_resend', 'ediel_supply_reception',
    'grid_termination_notice', 'assigned_supply_quarterly_info', 'final_invoice_pending',
    'production_credit_review', 'production_specification')
    OR p_task_type LIKE 'last\_resort\_%', false)
$$;
REVOKE ALL ON FUNCTION public.gridex_case_outlives_customer_v1(text) FROM PUBLIC, anon, authenticated, service_role;

DO $edit$
DECLARE
  target CONSTANT regprocedure := 'public.gridex_close_customer_lifecycle_v1(uuid,uuid,uuid,text,date,text,text,boolean)';
  place CONSTANT text := 'and task_type is distinct from ''ediel_actor_test_watch''';
  original text;
  body text;
  attributes jsonb;
BEGIN
  SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT original, attributes FROM pg_proc p WHERE p.oid = target;
  IF encode(sha256(convert_to(original, 'UTF8')), 'hex') <> 'c18f2517c4904e88aaf82e0e7094717524fa181e27e71f42894ddf5f8f5c8e12'
     OR cardinality(string_to_array(original, place)) <> 2 THEN
    RAISE EXCEPTION 'customer_ending_cases_predecessor_changed';
  END IF;
  body := replace(original, place, 'and not public.gridex_case_outlives_customer_v1(task_type)');
  EXECUTE replace(pg_get_functiondef(target), original, body);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = target AND p.prosrc = body AND to_jsonb(p) - 'prosrc' = attributes) THEN
    RAISE EXCEPTION 'customer_ending_cases_attributes_changed';
  END IF;
END
$edit$;

-- Bytet är återtaget, avvisat eller misslyckat och kan inte börja. En begäran om återtagande räcker inte: nätägaren kan säga nej.
CREATE FUNCTION public.gridex_close_confirmed_switch_case_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = now(), updated_at = now(),
      metadata = t.metadata || jsonb_build_object('closedBy', 'supplier_switch_' || NEW.status)
    WHERE t.company_id = NEW.company_id AND t.task_type = 'confirmed_switch_customer_ended' AND t.metadata ->> 'switchRequestId' = NEW.id::text
      AND t.status IN ('open', 'in_progress', 'blocked', 'action_required');
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_close_confirmed_switch_case_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER confirmed_switch_case_done AFTER UPDATE OF status ON public.supplier_switch_requests
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('cancelled_before_start', 'rejected', 'failed'))
  EXECUTE FUNCTION public.gridex_close_confirmed_switch_case_v1();

-- Samma mejl sparat en gång till: det först sparade mejlet har filens enda svar. Kopian har ingen egen mottagning
-- och låg därför kvar oläst i brevlådan. Den är klar när det första mejlet med samma innehåll finns kvar.
DO $edit$
DECLARE
  target CONSTANT regprocedure := 'public.gridex_can_acknowledge_verified_imap_source_v1(uuid,text,timestamptz,uuid,text,text,bigint,bigint,text)';
  place CONSTANT text := ' SELECT r.* INTO reception FROM gridex_ediel_inbound_receptions.receptions r';
  original text;
  body text;
  attributes jsonb;
BEGIN
  SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT original, attributes FROM pg_proc p WHERE p.oid = target;
  IF encode(sha256(convert_to(original, 'UTF8')), 'hex') <> 'acee2bdde0070ceabf64626c73860d281282b634600c1ca7b826f60779fb70d6'
     OR cardinality(string_to_array(original, place)) <> 2 THEN
    RAISE EXCEPTION 'imap_seen_same_mail_predecessor_changed';
  END IF;
  body := replace(original, place, $new$ IF (mail.processing_status,mail.match_status)=('processed','same_mail_again') THEN
  RETURN EXISTS(SELECT FROM public.inbound_email_messages o
   WHERE o.environment=mail.environment AND o.id<>mail.id AND o.match_status IS DISTINCT FROM 'same_mail_again'
    AND CASE WHEN mail.internet_message_id IS NULL
     THEN o.internet_message_id IS NULL AND o.raw_mailbox_bytes_sha256=mail.raw_mailbox_bytes_sha256
     ELSE o.internet_message_id=mail.internet_message_id AND (o.raw_edifact_payload=mail.raw_edifact_payload
      -- Är innehållet i det första mejlet tömt (SV.11) finns bara dess hash kvar.
      OR (o.match_status='wrong_recipient_erased' AND o.match_payload->>'payloadSha256'=encode(sha256(convert_to(mail.raw_edifact_payload,'UTF8')),'hex'))) END);
 END IF;

$new$ || place);
  EXECUTE replace(pg_get_functiondef(target), original, body);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = target AND p.prosrc = body AND to_jsonb(p) - 'prosrc' = attributes) THEN
    RAISE EXCEPTION 'imap_seen_same_mail_attributes_changed';
  END IF;
END
$edit$;
COMMIT;
