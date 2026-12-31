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

-- Föregångarna måste vara exakt de versioner som ändringarna nedan bygger på.
DO $guard$
DECLARE wrong text;
BEGIN
  SELECT string_agg(e.target,', ') INTO wrong FROM (VALUES
    ('gridex_case_confirmation.withdrawal_impact_v1(uuid,uuid,uuid)','86e47ba78fb360a35078399e323dd5183c42d9403fc28c6b12e925d180f3f66a'),
    ('gridex_ediel_transport.require_prodat_not_cancelled_v1(uuid,uuid)','5d0f9592af3e78a2dd8edc974fb7518da07c9787d1fefbf474d01c2087e842ae'),
    ('public.gridex_archive_customer_v1(uuid,uuid,uuid,text)','de98cb51dace368df5f2daf99a2dbe61d094937a47cf7c0e1afab2deab67d590'),
    ('public.gridex_open_confirmed_switch_case_v1(uuid,uuid,uuid,jsonb)','62bbe62388d4a103bee12968638359915bec33b95dacdfaf1a82323a66c41ec2'),
    ('public.gridex_close_confirmed_switch_case_v1()','7010c01ef1163dee746529d1d9566d8a7349bc70d75c7ec5ef7f15966752a161')
  ) e(target,sum) WHERE NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(e.target)
    AND encode(sha256(convert_to(replace(p.prosrc,E'\r',''),'UTF8')),'hex')=e.sum);
  IF wrong IS NOT NULL THEN RAISE EXCEPTION 'withdrawal_stop_predecessor_changed' USING DETAIL=wrong; END IF;
END
$guard$;

-- Kundkortet och de kort som det har slagits ihop med. Ångern står alltid på huvudkortet.
CREATE FUNCTION gridex_case_confirmation.customer_cards_v1(p_company uuid,p_customer uuid)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  WITH RECURSIVE card(id) AS (SELECT p_customer UNION
    SELECT c.merged_into_customer_id FROM card JOIN public.customers c ON c.company_id=p_company AND c.id=card.id
      WHERE c.merged_into_customer_id IS NOT NULL)
  SELECT array_agg(id ORDER BY id) FROM card WHERE id IS NOT NULL
$fn$;

-- En begäran från Mina sidor gäller tills den är avslutad. Ett ärende som personalen har registrerat
-- gäller även när det är färdigbehandlat. Undantag: ärendet är makulerat, eller avslutat efter prövning
-- att ångerrätten hade gått ut.
CREATE FUNCTION gridex_case_confirmation.withdrawal_active_v1(w public.customer_cases)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT (w).case_type='withdrawal' AND CASE WHEN (w).source IS NOT DISTINCT FROM 'customer_portal_withdrawal_v1'
    THEN EXISTS (SELECT FROM public.customer_legal_records r WHERE r.company_id=(w).company_id
      AND r.contract_id=(w).customer_contract_id AND r.kind='withdrawal_request' AND r.closed_at IS NULL)
    ELSE (w).status<>'cancelled' AND NOT ((w).status IN ('resolved','closed') AND (w).withdrawal_possible IS FALSE) END
$fn$;

-- Från när ärendet är en ånger. Avtal som kunden tecknar senare berörs inte.
CREATE FUNCTION gridex_case_confirmation.withdrawal_since_v1(w public.customer_cases)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT coalesce(CASE WHEN pg_input_is_valid((w).metadata#>>'{switchStop,at}','timestamptz')
    THEN ((w).metadata#>>'{switchStop,at}')::timestamptz END,(w).created_at,now())
$fn$;

-- Gäller ett ärende utan avtal den här platsen? Saknas uppgift om omfattningen gäller ångern hela kunden.
CREATE FUNCTION gridex_case_confirmation.withdrawal_at_place_v1(w public.customer_cases,p_site uuid,p_site_other uuid,p_meter uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT CASE (w).metadata->>'scopeType'
    WHEN 'site' THEN coalesce(k.place IN (p_site,p_site_other),false)
      OR EXISTS (SELECT FROM public.metering_points m WHERE m.company_id=(w).company_id AND m.id=p_meter
        AND k.place IN (m.site_id,m.customer_site_id))
    WHEN 'metering_point' THEN coalesce(k.point=p_meter,false)
      OR (p_meter IS NULL AND EXISTS (SELECT FROM public.metering_points m WHERE m.company_id=(w).company_id AND m.id=k.point
        AND (m.site_id IN (p_site,p_site_other) OR m.customer_site_id IN (p_site,p_site_other))))
    ELSE true END
  FROM (SELECT coalesce(x.id,(w).site_id) AS place,coalesce(x.id,(w).metering_point_id) AS point FROM (SELECT
    CASE WHEN pg_input_is_valid((w).metadata->>'scopeId','uuid') THEN ((w).metadata->>'scopeId')::uuid END) x(id)) k
$fn$;

CREATE FUNCTION gridex_case_confirmation.withdrawal_covers_agreement_v1(w public.customer_cases,p_agreement uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT CASE WHEN (w).customer_contract_id IS NOT NULL THEN (w).customer_contract_id=p_agreement
    ELSE EXISTS (SELECT FROM public.customer_contracts k WHERE k.company_id=(w).company_id AND k.id=p_agreement
      AND k.created_at<=gridex_case_confirmation.withdrawal_since_v1(w)
      AND (w).customer_id=ANY(gridex_case_confirmation.customer_cards_v1(k.company_id,k.customer_id))
      AND gridex_case_confirmation.withdrawal_at_place_v1(w,k.site_id,k.customer_site_id,k.metering_point_id)) END
$fn$;

-- Ett byte utan avtal hör till ångern när det gäller samma plats och kunden inte har tecknat ett nyare avtal där.
CREATE FUNCTION gridex_case_confirmation.withdrawal_covers_switch_v1(w public.customer_cases,s public.supplier_switch_requests)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  agreements uuid[]:=gridex_case_confirmation.switch_agreements_v1(s);
  since timestamptz:=gridex_case_confirmation.withdrawal_since_v1(w);
  place uuid; place_other uuid; point uuid;
BEGIN
  IF w.company_id IS DISTINCT FROM s.company_id THEN RETURN false; END IF;
  IF cardinality(agreements)>0 THEN
    IF EXISTS (SELECT FROM unnest(agreements) a WHERE gridex_case_confirmation.withdrawal_covers_agreement_v1(w,a)) THEN RETURN true; END IF;
    -- Avtalet kan sakna plats som bytet har.
    RETURN w.customer_contract_id IS NULL AND w.customer_id=ANY(gridex_case_confirmation.customer_cards_v1(s.company_id,s.customer_id))
      AND gridex_case_confirmation.withdrawal_at_place_v1(w,s.site_id,s.customer_site_id,s.metering_point_id)
      AND NOT EXISTS (SELECT FROM public.customer_contracts k WHERE k.company_id=s.company_id AND k.id=ANY(agreements) AND k.created_at>since);
  END IF;
  IF NOT w.customer_id=ANY(gridex_case_confirmation.customer_cards_v1(s.company_id,s.customer_id)) THEN RETURN false; END IF;
  IF w.supplier_switch_request_id=s.id THEN RETURN true; END IF;
  IF w.customer_contract_id IS NULL THEN
    IF NOT gridex_case_confirmation.withdrawal_at_place_v1(w,s.site_id,s.customer_site_id,s.metering_point_id) THEN RETURN false; END IF;
  ELSE
    SELECT k.site_id,k.customer_site_id,k.metering_point_id INTO place,place_other,point FROM public.customer_contracts k
      WHERE k.company_id=w.company_id AND k.id=w.customer_contract_id;
    IF NOT coalesce(CASE WHEN point IS NOT NULL AND s.metering_point_id IS NOT NULL THEN point=s.metering_point_id
      ELSE coalesce(place,place_other)=coalesce(s.site_id,s.customer_site_id) END,true) THEN RETURN false; END IF;
  END IF;
  RETURN s.created_at<=since OR NOT EXISTS (SELECT FROM public.customer_contracts k WHERE k.company_id=s.company_id
    AND k.customer_id=s.customer_id AND k.created_at>since AND k.id IS DISTINCT FROM w.customer_contract_id
    AND (k.metering_point_id IS NULL OR s.metering_point_id IS NULL OR k.metering_point_id=s.metering_point_id));
END
$fn$;

CREATE FUNCTION gridex_case_confirmation.withdrawal_stops_agreement_v1(p_company uuid,p_agreement uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT EXISTS (SELECT FROM public.customer_legal_records r WHERE r.company_id=p_company AND r.contract_id=p_agreement
      AND r.kind='withdrawal_request' AND r.closed_at IS NULL)
    OR EXISTS (SELECT FROM public.customer_cases w WHERE w.company_id=p_company AND w.case_type='withdrawal'
      AND (w.customer_contract_id=p_agreement OR w.customer_contract_id IS NULL)
      AND gridex_case_confirmation.withdrawal_active_v1(w) AND gridex_case_confirmation.withdrawal_covers_agreement_v1(w,p_agreement))
$fn$;

CREATE FUNCTION gridex_case_confirmation.withdrawal_stops_switch_v1(s public.supplier_switch_requests)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT EXISTS (SELECT FROM unnest(gridex_case_confirmation.switch_agreements_v1(s)) a
      WHERE gridex_case_confirmation.withdrawal_stops_agreement_v1((s).company_id,a))
    OR EXISTS (SELECT FROM public.customer_cases w WHERE w.company_id=(s).company_id AND w.case_type='withdrawal'
      AND w.customer_id=ANY(gridex_case_confirmation.customer_cards_v1((s).company_id,(s).customer_id))
      AND gridex_case_confirmation.withdrawal_active_v1(w) AND gridex_case_confirmation.withdrawal_covers_switch_v1(w,s))
$fn$;

-- Låsordning överallt: avtal, sedan kund. Den som redan håller bytets rad väntar aldrig, utan försöker igen senare.
CREATE FUNCTION gridex_case_confirmation.lock_switch_scope_v1(s public.supplier_switch_requests,p_wait boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE agreement uuid; free boolean:=true;
BEGIN
  FOREACH agreement IN ARRAY gridex_case_confirmation.switch_agreements_v1(s) LOOP
    IF p_wait THEN PERFORM pg_advisory_xact_lock(hashtextextended(s.company_id::text||':'||agreement::text,0));
    ELSE free:=free AND pg_try_advisory_xact_lock(hashtextextended(s.company_id::text||':'||agreement::text,0)); END IF;
  END LOOP;
  IF p_wait THEN PERFORM pg_advisory_xact_lock_shared(hashtextextended('withdrawal:'||s.company_id::text||':'||s.customer_id::text,0));
  ELSE free:=free AND pg_try_advisory_xact_lock_shared(hashtextextended('withdrawal:'||s.company_id::text||':'||s.customer_id::text,0)); END IF;
  IF NOT free THEN RAISE EXCEPTION 'switch_agreement_busy' USING ERRCODE='55P03'; END IF;
END
$fn$;

CREATE FUNCTION gridex_case_confirmation.stop_switches_for_withdrawal_v1(w public.customer_cases)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  p_company uuid:=w.company_id;
  p_case uuid:=w.id;
  p_actor uuid:=coalesce(w.updated_by,w.created_by);
  cards uuid[]:=public.gridex_merged_read_ids_v1(w.company_id,ARRAY[w.customer_id]);
  card uuid;
  p_agreement uuid;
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
  IF w.customer_contract_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_company::text||':'||w.customer_contract_id::text,0));
  END IF;
  -- Kundens lås gör att ingen anmälan för någon av kundens byten kan börja sändas samtidigt.
  FOREACH card IN ARRAY cards LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('withdrawal:'||p_company::text||':'||card::text,0));
  END LOOP;
  FOR s IN SELECT * FROM public.supplier_switch_requests r
    WHERE r.company_id=p_company AND r.status NOT IN ('rejected','cancelled_before_start')
      AND (r.customer_id=ANY(cards) OR w.customer_contract_id=ANY(gridex_case_confirmation.switch_agreements_v1(r)))
      AND gridex_case_confirmation.withdrawal_covers_switch_v1(w,r)
    ORDER BY r.id FOR UPDATE
  LOOP
    p_agreement:=coalesce(w.customer_contract_id,(gridex_case_confirmation.switch_agreements_v1(s))[1]);
    letters:=ARRAY(SELECT m.id FROM public.ediel_messages m WHERE m.company_id=p_company AND m.direction='outbound'
      AND m.message_family='PRODAT' AND m.message_code='Z03' AND (m.switch_request_id=s.id OR m.id=s.outbound_z03_message_id)
      AND NOT EXISTS (SELECT FROM gridex_switch_cancellations.origins o WHERE o.company_id=p_company AND o.message_id=m.id)
      ORDER BY m.id);
    -- Ett byte utan sparat meddelande räknas som sänt när bytet självt säger det. Ett misslyckat byte
    -- räknas som sänt när anmälan kan ha nått nätägaren och inte har nekats.
    gone:=s.status IN ('submitted','accepted','completed','cancellation_sent')
      OR (s.status='cancellation_requested' AND cardinality(letters)=0)
      OR (s.status<>'failed' AND s.confirmed_start_date IS NOT NULL)
      OR EXISTS (SELECT FROM unnest(letters) l WHERE (gridex_service_permission.message_may_have_left_v1(p_company,l)
          OR gridex_ediel_transport.uncertain_delivery_at_v1(p_company,l) IS NOT NULL)
        AND (s.status<>'failed' OR NOT EXISTS (SELECT FROM public.ediel_messages m WHERE m.id=l
          AND 'rejected' IN (m.aperak_status,m.contrl_status))));
    start_on:=coalesce(s.confirmed_start_date,s.requested_start_date);
    -- Ett gammalt misslyckat byte utan något kvar i kön eller hos nätägaren lämnas orört.
    CONTINUE WHEN s.status='failed' AND (CASE WHEN gone THEN start_on<today
      ELSE NOT EXISTS (SELECT FROM public.ediel_messages m WHERE m.id=ANY(letters) AND m.status<>'cancelled') END);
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
      UPDATE public.supplier_switch_requests SET status=CASE WHEN status='failed' THEN status ELSE 'cancelled_before_start' END,failure_reason='Kunden har ångrat avtalet.',
        pause_reason='Kunden har ångrat avtalet.',paused_at=clock_timestamp(),paused_by=p_actor,lifecycle_blocked=true,
        lifecycle_block_source='customer_case',lifecycle_block_id=p_case,updated_by=p_actor,updated_at=clock_timestamp()
        WHERE id=s.id AND company_id=p_company;
      stopped:=stopped+1;
    ELSE
      IF s.status='completed' OR start_on<today THEN
        too_late:=too_late+1;
        CONTINUE;
      END IF;
      recall:=recall+1;
      -- Bytet kan ha nått nätägaren. Utan rätt status går återtaget inte att skicka.
      IF s.status='failed' THEN
        UPDATE public.supplier_switch_requests SET status='cancellation_requested',lifecycle_blocked=false,
          updated_by=p_actor,updated_at=clock_timestamp() WHERE id=s.id AND company_id=p_company;
      END IF;
      INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,status,priority,
        title,description,due_at,metadata,created_by,updated_by)
      SELECT p_company,w.customer_id,s.site_id,s.metering_point_id,'confirmed_switch_customer_ended','open','critical',
        'Återta bytet i dag: kunden har ångrat avtalet',
        'Bytet är redan skickat till nätägaren och börjar '||coalesce(start_on::text,'ett datum som saknas')
          ||CASE WHEN s.status='cancellation_sent' THEN '. Återtaget är skickat. Kontrollera att nätägaren bekräftar det innan bytet börjar.'
            ELSE '. Öppna bytet och skicka återtaget innan det börjar. Annars börjar leveransen.' END,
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
  -- Ett ärende som blir ånger i efterhand räknas från nu, annars missas avtal som har tillkommit under tiden.
  NEW.metadata:=coalesce(NEW.metadata,'{}'::jsonb)||jsonb_build_object('switchStop',jsonb_build_object('at',clock_timestamp()));
  result:=gridex_case_confirmation.stop_switches_for_withdrawal_v1(NEW);
  NEW.metadata:=jsonb_set(NEW.metadata,'{switchStop}',(NEW.metadata->'switchStop')||result);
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
-- Ett ärende som i efterhand blir en ånger, eller får en annan omfattning, ger samma stopp.
CREATE TRIGGER zz_withdrawal_stops_switch_later BEFORE UPDATE ON public.customer_cases FOR EACH ROW
  WHEN (NEW.case_type='withdrawal' AND (OLD.case_type IS DISTINCT FROM NEW.case_type
    OR OLD.customer_contract_id IS DISTINCT FROM NEW.customer_contract_id
    OR OLD.metadata->>'scopeType' IS DISTINCT FROM NEW.metadata->>'scopeType'
    OR OLD.metadata->>'scopeId' IS DISTINCT FROM NEW.metadata->>'scopeId'
    OR (OLD.status='cancelled' AND NEW.status<>'cancelled')))
  EXECUTE FUNCTION gridex_case_confirmation.withdrawal_case_stop_v1();

-- Förberedelse och köläggning nekas i alla kanaler, inte bara för Mina sidor.
CREATE OR REPLACE FUNCTION gridex_case_confirmation.portal_hold_switch_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  -- Vid ändring är bytets rad redan låst. Vänta då aldrig på avtalet eller kunden i omvänd ordning.
  PERFORM gridex_case_confirmation.lock_switch_scope_v1(NEW,TG_OP='INSERT');
  IF gridex_case_confirmation.withdrawal_stops_switch_v1(NEW) THEN
    RAISE EXCEPTION 'portal_withdrawal_switch_on_hold' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$fn$;

-- Sista kontrollen före sändning. Avtalets och kundens lås gör att ånger och sändning aldrig passerar varandra:
-- den som kommer först gäller. Är låset upptaget försöker kön igen; inget har då sänts.
CREATE OR REPLACE FUNCTION gridex_ediel_transport.require_prodat_not_cancelled_v1(c uuid, mid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE current_status text; code text; s public.supplier_switch_requests%ROWTYPE;
BEGIN
  SELECT m.message_code INTO code FROM public.ediel_messages m
    WHERE m.company_id=c AND m.id=mid AND m.direction='outbound' AND m.message_family='PRODAT';
  IF code='Z03' AND NOT EXISTS (SELECT FROM gridex_switch_cancellations.origins o WHERE o.company_id=c AND o.message_id=mid) THEN
    FOR s IN SELECT * FROM public.supplier_switch_requests r WHERE r.company_id=c AND (r.outbound_z03_message_id=mid
        OR r.id=(SELECT m.switch_request_id FROM public.ediel_messages m WHERE m.company_id=c AND m.id=mid)) ORDER BY r.id
    LOOP
      PERFORM gridex_case_confirmation.lock_switch_scope_v1(s,false);
      -- Läs bytet på nytt under låset. Ett stoppat byte sänds aldrig, oavsett varför det stoppades.
      SELECT * INTO s FROM public.supplier_switch_requests r WHERE r.company_id=c AND r.id=s.id;
      IF s.lifecycle_blocked OR s.status IN ('cancelled_before_start','cancellation_requested','cancellation_sent')
          OR gridex_case_confirmation.withdrawal_stops_switch_v1(s) THEN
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

-- När kunden avslutas får ett skickat byte med ett öppet ärende om återtag aldrig bli misslyckat,
-- och ärendet stängs först när bytet är återtaget eller nekat.
DO $patch$
DECLARE
  item record;
  definition text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.gridex_archive_customer_v1(uuid,uuid,uuid,text)',
     $a$      and not (status in ('cancellation_requested', 'cancellation_sent') and confirmed_start_date is not null)$a$,
     $a$      and not (status in ('cancellation_requested', 'cancellation_sent') and confirmed_start_date is not null)
      -- Ett skickat byte som ska återtas står kvar tills återtaget är klart.
      and not exists (select from public.customer_operation_tasks t where t.company_id = p_company_id
        and t.task_type = 'confirmed_switch_customer_ended' and t.metadata ->> 'switchRequestId' = supplier_switch_requests.id::text
        and t.status in ('open', 'in_progress', 'blocked', 'action_required'))$a$),
    ('public.gridex_open_confirmed_switch_case_v1(uuid,uuid,uuid,jsonb)',
     $a$  FROM jsonb_array_elements(p_switches) s$a$,
     $a$  FROM jsonb_array_elements(p_switches) s
  WHERE NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id=p_company_id
    AND t.task_type='confirmed_switch_customer_ended' AND t.metadata->>'switchRequestId'=s->>'id'
    AND t.status IN ('open','in_progress','blocked','action_required'))$a$),
    ('public.gridex_close_confirmed_switch_case_v1()',
     $a$      AND t.status IN ('open', 'in_progress', 'blocked', 'action_required');$a$,
     $a$      AND t.status IN ('open', 'in_progress', 'blocked', 'action_required')
      -- Kundens ånger: ett misslyckat byte kan fortfarande gälla hos nätägaren.
      AND NOT (NEW.status = 'failed' AND t.metadata ? 'customerCaseId');$a$)
  ) v(target,old_text,new_text) LOOP
    definition:=replace(pg_get_functiondef(item.target::regprocedure),E'\r','');
    IF strpos(definition,item.old_text)=0 THEN RAISE EXCEPTION 'withdrawal_archive_predecessor_changed'; END IF;
    EXECUTE replace(definition,item.old_text,item.new_text);
  END LOOP;
END
$patch$;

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
  gridex_case_confirmation.customer_cards_v1(uuid,uuid),
  gridex_case_confirmation.withdrawal_active_v1(public.customer_cases),
  gridex_case_confirmation.withdrawal_since_v1(public.customer_cases),
  gridex_case_confirmation.withdrawal_at_place_v1(public.customer_cases,uuid,uuid,uuid),
  gridex_case_confirmation.withdrawal_covers_agreement_v1(public.customer_cases,uuid),
  gridex_case_confirmation.withdrawal_covers_switch_v1(public.customer_cases,public.supplier_switch_requests),
  gridex_case_confirmation.withdrawal_stops_agreement_v1(uuid,uuid),
  gridex_case_confirmation.withdrawal_stops_switch_v1(public.supplier_switch_requests),
  gridex_case_confirmation.lock_switch_scope_v1(public.supplier_switch_requests,boolean),
  gridex_case_confirmation.stop_switches_for_withdrawal_v1(public.customer_cases),
  gridex_case_confirmation.withdrawal_case_stop_v1()
  FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
