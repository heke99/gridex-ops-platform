-- Ånger (B01-B03). En registrerad ånger stoppar avtalets byte i alla kanaler.
-- Osänt: meddelandet avbryts, även när det ligger i kön. Sänt eller osäkert: bytet står kvar
-- och får ett brådskande ärende om återtag. Bara det berörda avtalet påverkas.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_case_confirmation.switch_agreements_v1(s public.supplier_switch_requests)
RETURNS uuid[] LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
  SELECT coalesce(array_agg(DISTINCT k ORDER BY k),'{}') FROM unnest(ARRAY[(s).contract_id,(s).customer_contract_id,
    CASE WHEN pg_input_is_valid((s).metadata->>'contract_id','uuid') THEN ((s).metadata->>'contract_id')::uuid END]) k
  WHERE k IS NOT NULL
$fn$;

-- En begäran från Mina sidor gäller tills den är avslutad. Ett ärende som personalen har registrerat
-- gäller även när det är färdigbehandlat. Undantag: ärendet är makulerat, eller avslutat efter prövning
-- att ångerrätten hade gått ut.
CREATE FUNCTION gridex_case_confirmation.withdrawal_stops_agreement_v1(p_company uuid,p_agreement uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT EXISTS (SELECT FROM public.customer_legal_records r WHERE r.company_id=p_company AND r.contract_id=p_agreement
      AND r.kind='withdrawal_request' AND r.closed_at IS NULL)
    OR EXISTS (SELECT FROM public.customer_cases w WHERE w.company_id=p_company AND w.customer_contract_id=p_agreement
      AND w.case_type='withdrawal' AND w.source IS DISTINCT FROM 'customer_portal_withdrawal_v1' AND w.status<>'cancelled'
      AND NOT (w.status IN ('resolved','closed') AND w.withdrawal_possible IS FALSE))
$fn$;

CREATE FUNCTION gridex_case_confirmation.stop_switches_for_withdrawal_v1(
  p_company uuid,p_agreement uuid,p_switch uuid,p_case uuid,p_actor uuid,p_customer uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  s public.supplier_switch_requests%ROWTYPE;
  letter uuid;
  letters uuid[];
  gone boolean;
  start_on date;
  today date:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  stopped integer:=0;
  recall integer:=0;
  too_late integer:=0;
BEGIN
  IF p_agreement IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_company::text||':'||p_agreement::text,0));
  END IF;
  FOR s IN SELECT * FROM public.supplier_switch_requests r
    WHERE r.company_id=p_company AND r.status NOT IN ('rejected','failed','cancelled_before_start')
      AND (p_agreement=ANY(gridex_case_confirmation.switch_agreements_v1(r)) OR (p_agreement IS NULL AND r.id=p_switch))
    ORDER BY r.id FOR UPDATE
  LOOP
    letters:=ARRAY(SELECT m.id FROM public.ediel_messages m WHERE m.company_id=p_company AND m.direction='outbound'
      AND m.message_family='PRODAT' AND m.message_code='Z03' AND (m.switch_request_id=s.id OR m.id=s.outbound_z03_message_id)
      AND NOT EXISTS (SELECT FROM gridex_switch_cancellations.origins o WHERE o.company_id=p_company AND o.message_id=m.id)
      ORDER BY m.id);
    -- Ett byte utan sparat meddelande räknas som sänt när bytet självt säger det.
    gone:=s.status IN ('submitted','accepted','completed','cancellation_requested','cancellation_sent') OR s.confirmed_start_date IS NOT NULL
      OR EXISTS (SELECT FROM unnest(letters) l WHERE gridex_service_permission.message_may_have_left_v1(p_company,l)
        OR gridex_ediel_transport.uncertain_delivery_at_v1(p_company,l) IS NOT NULL);
    IF NOT gone THEN
      FOREACH letter IN ARRAY letters LOOP
        BEGIN
          PERFORM FROM public.ediel_messages WHERE id=letter FOR UPDATE NOWAIT;
          UPDATE public.ediel_messages SET status='cancelled',processing_status='cancelled',failure_reason='Kunden har ångrat avtalet.',
            updated_by=p_actor,updated_at=clock_timestamp() WHERE id=letter AND company_id=p_company AND status<>'cancelled';
          IF FOUND THEN
            INSERT INTO public.ediel_message_events(company_id,ediel_message_id,event_type,event_status,message,payload,created_by)
            VALUES(p_company,letter,'cancelled','warning','Stoppat före sändning: kunden har ångrat avtalet.',
              jsonb_build_object('customerCaseId',p_case,'contractId',p_agreement),p_actor);
          END IF;
        EXCEPTION WHEN lock_not_available THEN
          -- Sändaren håller raden men har inte börjat sända. Den nekas vid sändningens sista kontroll.
          NULL;
        END;
      END LOOP;
      UPDATE public.outbound_requests SET status='cancelled',updated_at=clock_timestamp(),updated_by=p_actor
        WHERE company_id=p_company AND source_type='supplier_switch_request' AND source_id=s.id
          AND request_type='supplier_switch' AND status IN ('queued','prepared') AND sent_at IS NULL;
      UPDATE public.supplier_switch_requests SET status='cancelled_before_start',failure_reason='Kunden har ångrat avtalet.',
        pause_reason='Kunden har ångrat avtalet.',paused_at=clock_timestamp(),paused_by=p_actor,lifecycle_blocked=true,
        lifecycle_block_source='customer_case',lifecycle_block_id=p_case,updated_by=p_actor,updated_at=clock_timestamp()
        WHERE id=s.id AND company_id=p_company;
      stopped:=stopped+1;
    ELSE
      start_on:=coalesce(s.confirmed_start_date,s.requested_start_date);
      IF s.status='completed' OR start_on<today THEN
        too_late:=too_late+1;
        CONTINUE;
      END IF;
      recall:=recall+1;
      CONTINUE WHEN s.status='cancellation_sent';
      INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,status,priority,
        title,description,due_at,metadata,created_by,updated_by)
      SELECT p_company,p_customer,s.site_id,s.metering_point_id,'confirmed_switch_customer_ended','open','critical',
        'Återta bytet i dag: kunden har ångrat avtalet',
        'Bytet är redan skickat till nätägaren och börjar '||coalesce(start_on::text,'ett datum som saknas')
          ||'. Öppna bytet och skicka återtaget innan det börjar. Annars börjar leveransen.',
        clock_timestamp(),jsonb_build_object('switchRequestId',s.id,'startDate',start_on,'contractId',p_agreement,
          'customerCaseId',p_case,'reason','Kunden har ångrat avtalet.'),p_actor,p_actor
      WHERE NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id=p_company
        AND t.task_type='confirmed_switch_customer_ended' AND t.metadata->>'switchRequestId'=s.id::text
        AND t.status IN ('open','in_progress','blocked','action_required'));
    END IF;
    INSERT INTO public.supplier_switch_events(switch_request_id,event_type,event_status,message,payload,company_id,created_by)
    VALUES(s.id,'customer_withdrawal',CASE WHEN gone THEN 'warning' ELSE 'cancelled_before_start' END,
      CASE WHEN gone THEN 'Kunden har ångrat avtalet. Bytet är redan skickat och ska återtas.'
        ELSE 'Kunden har ångrat avtalet. Bytet stoppades före sändning.' END,
      jsonb_build_object('customerCaseId',p_case,'contractId',p_agreement,'previous_status',s.status),p_company,p_actor);
  END LOOP;
  RETURN jsonb_build_object('stopped',stopped,'recall',recall,'started',too_late);
END
$fn$;

-- Alla kanaler skapar ett ångerärende. Utfallet skrivs på samma rad så att ärende och mejl säger samma sak.
CREATE FUNCTION gridex_case_confirmation.withdrawal_case_stop_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb;
BEGIN
  IF NEW.company_id IS NULL OR (NEW.customer_contract_id IS NULL AND NEW.supplier_switch_request_id IS NULL) THEN RETURN NEW; END IF;
  result:=gridex_case_confirmation.stop_switches_for_withdrawal_v1(NEW.company_id,NEW.customer_contract_id,
    NEW.supplier_switch_request_id,NEW.id,NEW.created_by,NEW.customer_id);
  NEW.metadata:=coalesce(NEW.metadata,'{}'::jsonb)||jsonb_build_object('switchStop',result);
  IF (result->>'recall')::int>0 THEN
    NEW.withdrawal_scenario:='after_prodat_before_start';
    NEW.switch_can_be_stopped:=true;
    NEW.cancellation_required:=true;
    IF NEW.cancellation_status IS NULL OR NEW.cancellation_status='not_required' THEN NEW.cancellation_status:='manual_review'; END IF;
    NEW.priority:='urgent';
    IF NEW.source IS DISTINCT FROM 'customer_portal_withdrawal_v1' THEN
      NEW.next_action:='Bytet är redan skickat. Öppna bytet och skicka återtaget i dag.';
    END IF;
  ELSIF (result->>'started')::int>0 THEN
    NEW.withdrawal_scenario:='cannot_stop_switch';
    NEW.switch_can_be_stopped:=false;
    NEW.cancellation_status:='not_possible';
    IF NEW.source IS DISTINCT FROM 'customer_portal_withdrawal_v1' THEN
      NEW.next_action:='Leveransen har redan börjat. Kontakta kunden och kom överens om hur den avslutas.';
    END IF;
  ELSIF (result->>'stopped')::int>0 THEN
    NEW.withdrawal_scenario:='before_prodat_sent';
    NEW.switch_can_be_stopped:=true;
  END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER zz_withdrawal_stops_switch BEFORE INSERT ON public.customer_cases FOR EACH ROW
  WHEN (NEW.case_type='withdrawal') EXECUTE FUNCTION gridex_case_confirmation.withdrawal_case_stop_v1();

-- Förberedelse och köläggning nekas i alla kanaler, inte bara för Mina sidor.
CREATE OR REPLACE FUNCTION gridex_case_confirmation.portal_hold_switch_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  agreement uuid;
BEGIN
  FOREACH agreement IN ARRAY gridex_case_confirmation.switch_agreements_v1(NEW) LOOP
    IF TG_OP='INSERT' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text||':'||agreement::text,0));
    ELSIF NOT pg_try_advisory_xact_lock(hashtextextended(NEW.company_id::text||':'||agreement::text,0)) THEN
      -- Bytets rad är redan låst. Vänta aldrig på avtalet i omvänd ordning.
      RAISE EXCEPTION 'switch_agreement_busy' USING ERRCODE='55P03';
    END IF;
    IF gridex_case_confirmation.withdrawal_stops_agreement_v1(NEW.company_id,agreement) THEN
      RAISE EXCEPTION 'portal_withdrawal_switch_on_hold' USING ERRCODE='23514';
    END IF;
  END LOOP;
  RETURN NEW;
END
$fn$;

-- Sista kontrollen före sändning. Avtalets lås gör att ånger och sändning aldrig passerar varandra:
-- den som kommer först gäller. Är låset upptaget försöker kön igen; inget har då sänts.
CREATE OR REPLACE FUNCTION gridex_ediel_transport.require_prodat_not_cancelled_v1(c uuid, mid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE current_status text; code text; agreement uuid;
BEGIN
  SELECT m.message_code INTO code FROM public.ediel_messages m
    WHERE m.company_id=c AND m.id=mid AND m.direction='outbound' AND m.message_family='PRODAT';
  IF code='Z03' AND NOT EXISTS (SELECT FROM gridex_switch_cancellations.origins o WHERE o.company_id=c AND o.message_id=mid) THEN
    FOR agreement IN SELECT DISTINCT k FROM public.supplier_switch_requests s
        CROSS JOIN LATERAL unnest(gridex_case_confirmation.switch_agreements_v1(s)) k
      WHERE s.company_id=c AND (s.outbound_z03_message_id=mid
        OR s.id=(SELECT m.switch_request_id FROM public.ediel_messages m WHERE m.company_id=c AND m.id=mid)) ORDER BY k
    LOOP
      IF NOT pg_try_advisory_xact_lock(hashtextextended(c::text||':'||agreement::text,0)) THEN
        RAISE EXCEPTION 'switch_agreement_busy' USING ERRCODE='55P03';
      END IF;
      IF gridex_case_confirmation.withdrawal_stops_agreement_v1(c,agreement) THEN
        RAISE EXCEPTION 'ediel_transport_prodat_cancelled' USING ERRCODE='23514';
      END IF;
    END LOOP;
  END IF;
  SELECT m.status INTO current_status FROM public.ediel_messages m
    WHERE m.company_id=c AND m.id=mid AND m.direction='outbound' AND m.message_family='PRODAT'
      AND m.message_code NOT IN ('Z13','Z18') FOR SHARE;
  IF current_status='cancelled' THEN
    RAISE EXCEPTION 'ediel_transport_prodat_cancelled' USING ERRCODE='23514';
  END IF;
END
$fn$;

-- Ett kopplat byte hindrar inte längre att ångern registreras. Bara en leverans som har börjat,
-- eller ett avtal som redan är avslutat, kräver egen handläggning.
DO $patch$
DECLARE
  target regprocedure:='gridex_case_confirmation.withdrawal_impact_v1(uuid,uuid,uuid)'::regprocedure;
  definition text:=replace(pg_get_functiondef(target),E'\r','');
  first_part constant text:=$a$'requiresFollowUp',c.status NOT IN ('draft','pending_signature','signature_failed','signed')$a$;
  last_part constant text:=$a$    'underlays',coalesce(rows.result$a$;
  from_at integer:=strpos(definition,first_part);
  to_at integer:=strpos(definition,last_part);
BEGIN
  IF from_at=0 OR to_at<from_at OR strpos(substr(definition,from_at,to_at-from_at),'public.supplier_switch_requests request')=0 THEN
    RAISE EXCEPTION 'withdrawal_impact_predecessor_changed';
  END IF;
  EXECUTE substr(definition,1,from_at-1)||$code$'requiresFollowUp',c.status NOT IN ('draft','pending_signature','signature_failed','signed','active')
      OR coalesce(coalesce(c.actual_start_date,c.actual_start_at)<=(statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date,false),
$code$||substr(definition,to_at);
END
$patch$;

REVOKE ALL ON FUNCTION gridex_case_confirmation.switch_agreements_v1(public.supplier_switch_requests),
  gridex_case_confirmation.withdrawal_stops_agreement_v1(uuid,uuid),
  gridex_case_confirmation.stop_switches_for_withdrawal_v1(uuid,uuid,uuid,uuid,uuid,uuid),
  gridex_case_confirmation.withdrawal_case_stop_v1()
  FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
