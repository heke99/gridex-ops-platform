-- T25 / J02 (R44.3 rad 26 och 120): fristen för Z04L räknas från nätföretagets styrkta
-- mottagning av Z03L, inte från vår egen sändtid.
--
-- Källa: BR24 ("inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns"),
-- J02 ("Bevara även T05 och granska båda", "KQ7 och T05 är självständiga") och EIFS 2025:1
-- 11 kap. 6 § (T05, tredje dagen efter mottagen fullständig anmälan).
--
-- Nätföretagets egen CONTRL eller APERAK på samma Z03L styrker att den var mottagen senast
-- när kvittensen skickades. Saknas en sådan kvittens faller larmet tillbaka på sändtiden och
-- märks fortfarande som uppskattat (R181/R182).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Kvittenser och Z04 för ett bytes Z03L i samma bolag. Tiderna tolkas i
-- lib/ediel/operations/z03lDeadlineWatch.ts, som också läser UNB-tiden ur kvittensen.
CREATE FUNCTION public.gridex_z03l_reception_v1(p_company_id uuid, p_request_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  WITH request AS (
    SELECT r.id, r.company_id, r.sent_at, r.metering_point_id, r.status, r.receiver_ediel_id,
           EXISTS (SELECT FROM public.supplier_switch_requests s
             WHERE r.source_type = 'supplier_switch_request' AND s.company_id = r.company_id AND s.id = r.source_id
               AND s.status IN ('cancellation_requested','cancellation_sent','cancelled','cancelled_before_start')) AS withdrawn
      FROM public.outbound_requests r
     WHERE r.company_id = p_company_id AND r.id = p_request_id AND r.message_code = 'Z03'
       AND r.request_type = 'supplier_switch'
  ), original AS (
    SELECT o.id, o.environment, o.transaction_reference, o.message_sent_at, o.receiver_ediel_id
      FROM request JOIN public.ediel_messages o
        ON o.company_id = request.company_id AND o.outbound_request_id = request.id
       AND o.direction = 'outbound' AND o.message_code = 'Z03'
     ORDER BY o.message_sent_at DESC NULLS LAST, o.id LIMIT 1
  ), inbound AS (
    SELECT m.id, m.message_family, m.message_code, m.ack_outcome, m.message_received_at, m.raw_payload,
           m.transaction_reference, m.sender_ediel_id
      FROM request JOIN public.ediel_messages m
        ON m.company_id = request.company_id AND m.direction = 'inbound'
       AND (m.outbound_request_id = request.id OR m.related_message_id = (SELECT original.id FROM original))
     WHERE m.message_received_at IS NOT NULL
       AND (m.message_family IN ('CONTRL', 'APERAK') OR (m.message_family = 'PRODAT' AND m.message_code = 'Z04'))
       AND m.environment = (SELECT original.environment FROM original)
  )
  SELECT jsonb_build_object('sentAt', request.sent_at, 'status', request.status, 'withdrawn', request.withdrawn,
           'meteringPointId', request.metering_point_id, 'environment', original.environment,
           'originalMessageId', original.id, 'transactionReference', original.transaction_reference,
           'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'family', i.message_family, 'outcome', i.ack_outcome,
               'receivedAt', i.message_received_at, 'rawPayload', i.raw_payload) ORDER BY i.message_received_at, i.id)
             FROM inbound i WHERE i.message_family <> 'PRODAT'), '[]'::jsonb),
           -- Bara Z04 med samma ärendereferens (LI) som Z03L hör till ärendet.
           'confirmations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'receivedAt', i.message_received_at,
               'rawPayload', i.raw_payload) ORDER BY i.message_received_at, i.id)
             FROM inbound i WHERE i.message_family = 'PRODAT' AND original.transaction_reference IS NOT NULL
               AND i.transaction_reference = original.transaction_reference), '[]'::jsonb))
    FROM request LEFT JOIN original ON true
$$;

-- Z03L från och med 2026-12-31 (svensk tid) vars T25, T05 och KQ7 inte alla är slutprövade.
CREATE FUNCTION public.gridex_z03l_deadline_candidates_v1(p_checked_at timestamp with time zone, p_limit integer)
    RETURNS TABLE(company_id uuid, request_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT r.company_id, r.id
    FROM public.outbound_requests r
    LEFT JOIN LATERAL (
      SELECT max(v.last_reviewed_at) AS reviewed_at,
             count(*) FILTER (WHERE v.outcome -> 'final' = 'true'::jsonb OR v.status = 'resolved') AS finished
        FROM public.ediel_rule_reviews v
       WHERE v.company_id = r.company_id AND v.rule_id IN ('T25', 'T05', 'KQ7')
         AND v.subject_type = 'outbound_request' AND v.subject_key = r.id::text
    ) reviews ON true
   WHERE r.company_id IS NOT NULL AND r.message_code = 'Z03' AND r.request_type = 'supplier_switch'
     AND r.sent_at >= timestamp '2026-12-31 00:00:00' AT TIME ZONE 'Europe/Stockholm' AND r.sent_at <= p_checked_at
     AND reviews.finished < 3
   ORDER BY reviews.reviewed_at NULLS FIRST, r.sent_at, r.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

CREATE FUNCTION public.gridex_record_z04l_overdue_task_v2(p_company_id uuid, p_request_id uuid, p_checked_at timestamp with time zone, p_due_at timestamp with time zone, p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text, p_anchor_at timestamp with time zone, p_anchor_message_id uuid) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
  request public.outbound_requests%ROWTYPE;
  inserted integer;
  proven boolean := p_anchor_at IS NOT NULL;
  estimated boolean := p_period_from = DATE '2026-12-31' AND p_anchor_at IS NULL;
  task_title text;
  task_description text;
  estimate_metadata jsonb := '{}'::jsonb;
BEGIN
  IF p_company_id IS NULL OR p_request_id IS NULL OR p_checked_at IS NULL OR p_due_at IS NULL
     OR p_rule_id IS DISTINCT FROM 'Z04L-FRIST' OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$'
     OR p_period_from IS NULL OR p_period_mode IS NULL OR p_period_mode NOT IN ('logg','aktiv','manuell')
     OR (p_anchor_at IS NULL) <> (p_anchor_message_id IS NULL) THEN
    RAISE EXCEPTION 'z04l_overdue_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO request FROM public.outbound_requests r
    WHERE r.company_id = p_company_id AND r.id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'skipped'; END IF;
  -- Bara Z03L, och bara en Z03L som nätet har tagit emot och inte avvisat.
  IF request.message_code IS DISTINCT FROM 'Z03' OR request.request_type IS DISTINCT FROM 'supplier_switch'
     OR request.status NOT IN ('syntax_accepted','application_accepted','acknowledged')
     OR request.sent_at IS NULL THEN
    RETURN 'skipped';
  END IF;
  -- Mottagningen måste vara styrkt av nätföretagets egen kvittens på samma Z03L i samma
  -- bolag, och kan varken ligga före sändningen eller efter att kvittensen kom hit.
  IF proven AND NOT EXISTS (
    SELECT FROM public.ediel_messages receipt
    WHERE receipt.company_id = request.company_id AND receipt.id = p_anchor_message_id
      AND receipt.direction = 'inbound' AND receipt.message_family IN ('CONTRL','APERAK')
      AND p_anchor_at >= request.sent_at AND p_anchor_at <= receipt.message_received_at
      AND (receipt.outbound_request_id = request.id OR EXISTS (
        SELECT FROM public.ediel_messages original
        WHERE original.company_id = request.company_id AND original.id = receipt.related_message_id
          AND original.direction = 'outbound' AND original.message_code = 'Z03' AND original.outbound_request_id = request.id))
  ) THEN
    RAISE EXCEPTION 'z04l_overdue_anchor_unproven' USING ERRCODE = '22023';
  END IF;
  -- Kontrollera den beräknade fristen mot ankaret.
  IF p_due_at <= coalesce(p_anchor_at, request.sent_at) OR p_checked_at <= p_due_at THEN
    RETURN 'skipped';
  END IF;
  -- En återtagen Z03L bevakas inte.
  IF request.source_type = 'supplier_switch_request' AND EXISTS (
    SELECT FROM public.supplier_switch_requests s
    WHERE s.company_id = request.company_id AND s.id = request.source_id
      AND s.status IN ('cancellation_requested','cancellation_sent','cancelled','cancelled_before_start')
  ) THEN
    RETURN 'skipped';
  END IF;

  -- R181/R182. Egen sändtid bevisar inte nätföretagets mottagning.
  IF estimated THEN
    task_title := CASE WHEN p_period_mode = 'logg' THEN 'Z04L-bevakning (logg, uppskattad frist)'
                       ELSE 'Z04L saknas efter uppskattad frist' END;
    task_description := format('Leverantörsbyte %s. Z03L skickades %s. Z04L saknas efter uppskattad frist %s. Kontrollera mottagningstiden med nätföretaget.',request.id,request.sent_at,p_due_at);
    estimate_metadata := jsonb_build_object('estimated',true,'anchorSource','outbound_requests.sent_at');
  ELSIF proven THEN
    task_title := CASE WHEN p_period_mode = 'logg' THEN 'Z04L-bevakning (logg)' ELSE 'Z04L saknas efter fristen' END;
    task_description := format('Leverantörsbyte %s. Nätföretaget hade tagit emot Z03L senast %s enligt sin egen kvittens. Z04L saknas efter fristen %s. Kontakta nätföretaget.',request.id,p_anchor_at,p_due_at);
  ELSE
    task_title := CASE WHEN p_period_mode = 'logg' THEN 'Z04L-bevakning (logg)' ELSE 'Z04L saknas efter fristen' END;
    task_description := format('Leverantörsbyte %s (Z03L levererad %s) har inte fått Z04L inom fristen %s. Kontakta nätföretaget.',request.id,request.sent_at,p_due_at);
  END IF;

  INSERT INTO public.customer_operation_tasks (
    company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,due_at,metadata
  ) VALUES (
    request.company_id,request.customer_id,request.site_id,request.metering_point_id,'ediel_z04_overdue','open',
    CASE WHEN p_period_mode = 'logg' THEN 'low' ELSE 'high' END,
    task_title, task_description,
    p_due_at,
    estimate_metadata || jsonb_build_object('monitor','z04_overdue','checkedAt',p_checked_at,'sourceId',request.id,
      'ruleId',p_rule_id,'editionHash',p_edition_hash,'dueAt',p_due_at,'periodFrom',p_period_from,'lage',p_period_mode,
      'anchor',CASE WHEN proven THEN 'Z03L_MOTTAGEN' ELSE 'Z03L_LEVERANSTID' END,'anchorAt',coalesce(p_anchor_at,request.sent_at),
      'anchorMessageId',p_anchor_message_id,
      'createdBy','ediel_z04l_registry_monitor','outboundRequest',jsonb_build_object(
        'id',request.id,'company_id',request.company_id,'customer_id',request.customer_id,'site_id',request.site_id,
        'metering_point_id',request.metering_point_id,'grid_owner_id',request.grid_owner_id,'request_type',request.request_type,
        'message_family',request.message_family,'message_code',request.message_code,'sent_at',request.sent_at,
        'status',request.status,'external_reference',request.external_reference))
  ) ON CONFLICT (company_id, task_type, ((metadata->>'sourceId')))
    WHERE task_type IN ('ediel_z04_overdue','ediel_z04l_anchor_missing') AND metadata->>'createdBy' = 'ediel_z04l_registry_monitor'
    DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  -- En loggad uppgift lyfts när perioden är aktiv eller manuell. Den kan inte sänkas igen.
  IF inserted = 0 AND p_period_mode <> 'logg' THEN
    UPDATE public.customer_operation_tasks t
      SET priority = 'high', title = task_title, description = CASE WHEN estimated OR proven THEN task_description ELSE t.description END,
          due_at = p_due_at, updated_at = p_checked_at,
          metadata = t.metadata || estimate_metadata || jsonb_build_object('lage',p_period_mode,'checkedAt',p_checked_at,'ruleId',p_rule_id,
            'editionHash',p_edition_hash,'dueAt',p_due_at,'periodFrom',p_period_from,'raisedFrom','logg')
      WHERE t.company_id = request.company_id AND t.task_type = 'ediel_z04_overdue'
        AND t.metadata->>'createdBy' = 'ediel_z04l_registry_monitor'
        AND t.metadata->>'sourceId' = request.id::text AND t.metadata->>'lage' = 'logg';
  END IF;

  -- Bara en aktiv regel styr utskicket. I 'logg' och 'manuell' är uppgiften hela effekten.
  IF p_period_mode = 'aktiv' THEN
    UPDATE public.outbound_requests r SET status = 'waiting_attention', updated_at = p_checked_at, failure_reason = task_title
      WHERE r.company_id = request.company_id AND r.id = request.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'z04l_overdue_request_update_rejected'; END IF;
  END IF;
  RETURN CASE WHEN inserted = 1 THEN 'created' ELSE 'existing' END;
END;
$_$;

-- Den tidigare funktionen utan styrkt ankare behåller sitt beteende och sina behörigheter.
CREATE OR REPLACE FUNCTION public.gridex_record_z04l_overdue_task_v1(p_company_id uuid, p_request_id uuid, p_checked_at timestamp with time zone, p_due_at timestamp with time zone, p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text) RETURNS text
    LANGUAGE sql
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT public.gridex_record_z04l_overdue_task_v2(p_company_id, p_request_id, p_checked_at, p_due_at, p_rule_id, p_edition_hash,
    p_period_from, p_period_mode, NULL, NULL)
$$;

REVOKE ALL ON FUNCTION public.gridex_z03l_reception_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_z03l_deadline_candidates_v1(timestamp with time zone, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_record_z04l_overdue_task_v2(uuid, uuid, timestamp with time zone, timestamp with time zone, text, text, date, text, timestamp with time zone, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_z03l_reception_v1(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_z03l_deadline_candidates_v1(timestamp with time zone, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_record_z04l_overdue_task_v2(uuid, uuid, timestamp with time zone, timestamp with time zone, text, text, date, text, timestamp with time zone, uuid) TO service_role;
