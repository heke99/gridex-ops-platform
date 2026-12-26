-- r4456: 6.3, NY.54, SV.04, TR.08
-- Utkorgens tur. T 24-A-7 s. 11-12: CONTRL normalt inom 3 minuter, CONTRL och APERAK i retur inom 30 minuter.
-- UTILTS 25-A-5 s. 101: APERAK och UTILTS-ERR inom 30 minuter. PRODAT 27-A s. 15: meddelanden sänds i rätt ordning.
--
-- 1. Kvittenser hämtas före egna affärsmeddelanden, oavsett radens prioritet.
-- 2. Bolagen turas om. Den som väntat längst sedan sin senaste rad är näst på tur.
-- 3. Bolagets egna affärsmeddelanden till en motpart går i köordning. Är en rad på väg ut eller väntar på nytt försök
--    står de senare kvar. APERAK och UTILTS-ERR väntar på CONTRL för samma fil.
-- 4. Bara början av varje bolags kö läses, så hämtningen är lika snabb med tiotusentals väntande rader.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid = 'gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)'::regprocedure)
    IS DISTINCT FROM '9d0e8f97afd7c2f54e7a1b3819107b42' THEN RAISE EXCEPTION 'ediel_outbox_turn_predecessor_changed'; END IF;
END $guard$;

CREATE INDEX ediel_outbox_turn_idx ON public.ediel_outbox (environment, company_id,
  (((message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR (message_family = 'UTILTS' AND message_code = 'ERR')) IS TRUE)), priority, created_at, id)
  WHERE status IN ('prepared', 'queued');
CREATE INDEX items_company_turn_idx ON gridex_ediel_outbox_batches.items (environment, company_id, started_at DESC);

-- En rad som bara väntade på brevlådan räknas inte som bolagets tur.
CREATE FUNCTION gridex_ediel_outbox_claim.last_turn_v1(p_environment text, p_company_id uuid) RETURNS timestamptz
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT i.started_at FROM gridex_ediel_outbox_batches.items i JOIN gridex_ediel_outbox_batches.runs r ON r.id = i.run_id
  WHERE i.environment = p_environment AND i.company_id = p_company_id AND r.stop_code IS DISTINCT FROM 'smtp_unavailable'
  ORDER BY i.started_at DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION gridex_ediel_outbox_claim.last_turn_v1(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_ediel_outbox_claim.last_turn_v1(text, uuid) TO service_role;

-- Bolagets nästa rad, låst. Null när inget kan hämtas nu.
CREATE FUNCTION gridex_ediel_outbox_claim.next_v1(p_environment text, p_company_id uuid, p_receipt boolean, p_tried uuid[], p_stale timestamptz) RETURNS uuid
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  candidate record; oldest uuid; busy text[]; chosen uuid;
  trusted constant boolean := current_user IN ('postgres', 'service_role');
BEGIN
  IF NOT p_receipt THEN
    SELECT array_agg(DISTINCT m.receiver_ediel_id) INTO busy FROM public.ediel_outbox o
    JOIN public.ediel_messages m ON m.id = o.ediel_message_id AND m.company_id = o.company_id
    WHERE o.company_id = p_company_id AND o.environment = p_environment AND m.receiver_ediel_id IS NOT NULL
      AND (o.message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR (o.message_family = 'UTILTS' AND o.message_code = 'ERR')) IS NOT TRUE
      AND (o.status = 'sending' OR (o.status IN ('prepared', 'queued')
        AND o.id IN (SELECT w.outbox_id FROM public.ediel_smtp_throttle_waits w WHERE w.company_id = p_company_id AND w.not_before > clock_timestamp())));
  END IF;
  FOR candidate IN
    SELECT o.id, o.priority, o.message_family FROM public.ediel_outbox o
    WHERE o.status IN ('prepared', 'queued') AND o.environment = p_environment
      AND (o.company_id = p_company_id OR (p_company_id IS NULL AND o.company_id IS NULL))
      AND ((o.message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR (o.message_family = 'UTILTS' AND o.message_code = 'ERR')) IS TRUE) = p_receipt
      AND (o.locked_at IS NULL OR o.locked_at < p_stale) AND o.id <> ALL (p_tried)
      AND CASE WHEN trusted THEN NOT gridex_ediel_outbox_claim.actorless_reserved_v1(o.id) AND NOT gridex_ediel_outbox_claim.waiting_v1(o.id) ELSE true END
      AND (busy IS NULL OR NOT EXISTS (SELECT FROM public.ediel_messages m
        WHERE m.id = o.ediel_message_id AND m.company_id = o.company_id AND m.receiver_ediel_id = ANY (busy)))
      AND (NOT p_receipt OR o.message_family = 'CONTRL' OR o.source_message_id IS NULL OR NOT EXISTS (SELECT FROM public.ediel_outbox c
        WHERE c.source_message_id = o.source_message_id AND c.company_id = o.company_id AND c.environment = o.environment
          AND c.message_family = 'CONTRL' AND c.status IN ('prepared', 'queued', 'sending')))
    ORDER BY o.priority, o.created_at, o.id
  LOOP
    oldest := candidate.id;
    -- På en CONTRL:s plats går den vars mål ligger närmast. De 200 äldsta jämförs.
    IF candidate.message_family = 'CONTRL' THEN
      SELECT t.outbox_id INTO oldest FROM (SELECT array_agg(x.id) AS ids FROM (
          SELECT o.id FROM public.ediel_outbox o
          WHERE o.status IN ('prepared', 'queued') AND o.environment = p_environment AND o.company_id = p_company_id AND o.message_family = 'CONTRL'
            AND ((o.message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR (o.message_family = 'UTILTS' AND o.message_code = 'ERR')) IS TRUE) = true
            AND o.priority = candidate.priority AND (o.locked_at IS NULL OR o.locked_at < p_stale) AND o.id <> ALL (p_tried)
            AND CASE WHEN trusted THEN NOT gridex_ediel_outbox_claim.actorless_reserved_v1(o.id) AND NOT gridex_ediel_outbox_claim.waiting_v1(o.id) ELSE true END
          ORDER BY o.created_at, o.id LIMIT 200) x) w
      CROSS JOIN LATERAL gridex_ediel_outbox_claim.contrl_target_v1(w.ids) t JOIN public.ediel_outbox o ON o.id = t.outbox_id
      ORDER BY t.target_at NULLS LAST, o.created_at, o.id LIMIT 1;
      oldest := coalesce(oldest, candidate.id);
    END IF;
    SELECT o.id INTO chosen FROM public.ediel_outbox o WHERE o.id = oldest AND o.status IN ('prepared', 'queued') FOR UPDATE SKIP LOCKED;
    IF chosen IS NULL AND oldest <> candidate.id THEN
      SELECT o.id INTO chosen FROM public.ediel_outbox o WHERE o.id = candidate.id AND o.status IN ('prepared', 'queued') FOR UPDATE SKIP LOCKED;
    END IF;
    IF chosen IS NOT NULL THEN RETURN chosen; END IF;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_outbox_claim.next_v1(text, uuid, boolean, uuid[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_ediel_outbox_claim.next_v1(text, uuid, boolean, uuid[], timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION gridex_ediel_outbox_claim.claim_v1(p_environment text, p_company_id uuid, p_limit integer, p_worker_id text, p_stale_after interval)
 RETURNS TABLE(items ediel_outbox[], stale_transition_count bigint)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
  DECLARE
    stale record; queue record; next_id uuid; taken public.ediel_outbox[]; tried uuid[] := ARRAY[]::uuid[];
    turns uuid[] := ARRAY[]::uuid[]; missed integer := 0; is_receipt boolean;
    final_status text;
    failure_message text;
    archive_error constant text := 'ediel_reconciliation_archive_binding_not_qualified';
    stale_threshold timestamptz := now() - p_stale_after;
  BEGIN
    stale_transition_count := 0;
    FOR stale IN
      SELECT o.id, o.company_id, o.environment, o.locked_at, o.locked_by, o.current_send_attempt_id
      FROM public.ediel_outbox o
      WHERE o.status = 'sending' AND o.locked_at < stale_threshold
        AND (p_environment IS NULL OR o.environment = p_environment)
        AND (p_company_id IS NULL OR o.company_id = p_company_id)
      ORDER BY o.updated_at, o.locked_at, o.id
      LIMIT 100
      FOR UPDATE SKIP LOCKED
    LOOP
      CONTINUE WHEN gridex_ediel_outbox_claim.retry_stale_unsent_v1(stale.id) IN ('queued', 'failed', 'blocked', 'busy');
      BEGIN
        UPDATE public.ediel_outbox o
        SET status = 'delivery_uncertain',
            last_error = coalesce(o.last_error, 'stale_sending_lock_requires_transport_reconciliation'),
            blocked_reason = CASE WHEN o.blocked_reason = archive_error THEN NULL ELSE o.blocked_reason END,
            locked_at = NULL,
            locked_by = NULL,
            updated_at = now()
        WHERE o.id = stale.id
          AND o.company_id IS NOT DISTINCT FROM stale.company_id
          AND o.environment = stale.environment
          AND o.status = 'sending'
          AND o.locked_at = stale.locked_at
          AND o.locked_by IS NOT DISTINCT FROM stale.locked_by
          AND o.current_send_attempt_id IS NOT DISTINCT FROM stale.current_send_attempt_id
        RETURNING o.status INTO final_status;
        IF final_status = 'delivery_uncertain' THEN
          stale_transition_count := stale_transition_count + 1;
        END IF;
      EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS failure_message = MESSAGE_TEXT;
        IF failure_message IS DISTINCT FROM archive_error THEN
          RAISE;
        END IF;

        -- Keep the old lease and attempt intact. Advancing the observation
        -- time keeps a held archive from starving independent stale work.
        UPDATE public.ediel_outbox o
        SET blocked_reason = coalesce(o.blocked_reason, archive_error),
            updated_at = clock_timestamp()
        WHERE o.id = stale.id
          AND o.company_id IS NOT DISTINCT FROM stale.company_id
          AND o.environment = stale.environment
          AND o.status = 'sending'
          AND o.locked_at = stale.locked_at
          AND o.locked_by IS NOT DISTINCT FROM stale.locked_by
          AND o.current_send_attempt_id IS NOT DISTINCT FROM stale.current_send_attempt_id;
      END;
    END LOOP;

    items := ARRAY[]::public.ediel_outbox[];
    -- Hela brevlådan väntar. Ett okänt id väntar bara då.
    IF gridex_ediel_outbox_claim.waiting_v1(gen_random_uuid()) THEN RETURN NEXT; RETURN; END IF;
    -- En hämtning i taget, så att ingen annan körning tar en senare rad till samma motpart.
    PERFORM pg_advisory_xact_lock(hashtextextended('gridex_ediel_outbox_claim', 0));

    <<fill>>
    WHILE cardinality(items) < greatest(1, least(coalesce(p_limit, 25), 100)) AND missed < 100 LOOP
      next_id := NULL;
      <<find>>
      FOREACH is_receipt IN ARRAY ARRAY[true, false] LOOP
        FOR queue IN
          SELECT e.environment, c.id AS company_id FROM unnest(ARRAY['production', 'test']) e(environment)
          CROSS JOIN (SELECT id FROM public.companies UNION ALL SELECT NULL) c
          CROSS JOIN LATERAL (
            SELECT o.priority, o.created_at, o.id FROM public.ediel_outbox o
            WHERE o.status IN ('prepared', 'queued') AND o.environment = e.environment
              AND (o.company_id = c.id OR (c.id IS NULL AND o.company_id IS NULL))
              AND ((o.message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR (o.message_family = 'UTILTS' AND o.message_code = 'ERR')) IS TRUE) = is_receipt
            ORDER BY o.priority, o.created_at, o.id LIMIT 1) f
          WHERE (p_environment IS NULL OR e.environment = p_environment) AND (p_company_id IS NULL OR c.id = p_company_id)
          ORDER BY array_position(turns, c.id) NULLS FIRST, gridex_ediel_outbox_claim.last_turn_v1(e.environment, c.id) NULLS FIRST,
            f.priority, (SELECT t.target_at FROM gridex_ediel_outbox_claim.contrl_target_v1(ARRAY[f.id]) t) NULLS LAST, f.created_at, f.id
        LOOP
          next_id := gridex_ediel_outbox_claim.next_v1(queue.environment, queue.company_id, is_receipt, tried, stale_threshold);
          EXIT find WHEN next_id IS NOT NULL;
        END LOOP;
      END LOOP find;
      EXIT fill WHEN next_id IS NULL;
      tried := tried || next_id;
      taken := gridex_ediel_outbox_claim.take_v1(ARRAY[next_id], p_worker_id);
      IF cardinality(taken) = 0 THEN missed := missed + 1; CONTINUE; END IF;
      items := items || taken;
      turns := array_remove(turns, queue.company_id) || queue.company_id;
    END LOOP fill;
    RETURN NEXT;
  END
  $function$;

-- 5. Schemat avgör hur ofta de gemensamma brevlådorna läses. Med fem minuter i raden hoppades varannan körning över.
UPDATE public.ediel_mailboxes SET poll_interval_minutes = 1, updated_at = now()
  WHERE (is_shared_platform_mailbox IS TRUE OR metadata ->> 'scope' = 'platform_shared') AND company_id IS NULL AND poll_interval_minutes > 1;

-- 6. Fördelningen av mottagna E66 provade tidigare varje fil, även färdiga och även de som aldrig delas upp per serie.
--    Med 10 000 filer tog en läsning över en minut. Nu läses äldsta väntande fil per bolag, och alla bolag med arbete får en tur.
DO $$ BEGIN
  IF (SELECT md5(pg_get_functiondef('public.gridex_prepare_e66_scheduler_v1(text,uuid[],uuid,uuid,uuid[],integer)'::regprocedure))) <> 'a9a42367ece311699b997d7821d43781'
  THEN RAISE EXCEPTION 'e66_scheduler_predecessor_changed'; END IF; END $$;
CREATE INDEX work_company_phase_idx ON gridex_e66_intake.work (company_id, environment, mailbox_id, phase, ready_at, source_id);
CREATE INDEX ediel_ack_transaction_results_open_positive_idx ON public.ediel_ack_transaction_results (company_id, environment, source_message_id)
  WHERE planned_response_type = 'positive_aperak' AND finalized_at IS NULL;
CREATE OR REPLACE FUNCTION public.gridex_prepare_e66_scheduler_v1(p_environment text, p_mailboxes uuid[], p_company uuid, p_actor uuid, p_sources uuid[], p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE scopes jsonb; owned jsonb; at timestamptz := clock_timestamp();
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role'
 THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_actor IS NULL
   OR p_mailboxes IS NULL OR cardinality(p_mailboxes)>100 OR p_sources IS NULL OR cardinality(p_sources)>500
   OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
 THEN RAISE EXCEPTION 'e66_scheduler_scope_required' USING ERRCODE='22023'; END IF;
 WITH permitted AS MATERIALIZED (
   SELECT c.id AS company_id,m.id AS mailbox_id
   FROM public.companies c JOIN public.ediel_mailboxes m ON m.environment=p_environment AND m.id=ANY(p_mailboxes)
     AND (m.company_id=c.id OR m.is_shared_platform_mailbox IS TRUE)
   WHERE (p_company IS NULL OR p_company=c.id)
    AND EXISTS(SELECT FROM gridex_e66_intake.work w WHERE (w.company_id,w.environment,w.mailbox_id)=(c.id,p_environment,m.id))
    AND public.gridex_actor_has_company_permission(p_actor,c.id,'communication.write')
    AND public.gridex_actor_has_company_permission(p_actor,c.id,'metering.write')
 ), due AS (
   SELECT p.company_id,p.mailbox_id,first.first_at FROM permitted p CROSS JOIN LATERAL (
     SELECT min(x.first_at) AS first_at FROM (
       (SELECT w.ready_at AS first_at FROM gridex_e66_intake.work w
         WHERE (w.company_id,w.environment,w.mailbox_id)=(p.company_id,p_environment,p.mailbox_id) AND w.phase='qualification'
           AND w.ready_at<=at AND (w.lease_until IS NULL OR w.lease_until<=at)
           AND gridex_e66_intake.request_upgrade_state_v1(w.source_id)='qualify_normally'
         ORDER BY w.ready_at,w.source_id LIMIT 1)
       UNION ALL
       (SELECT w.ready_at FROM gridex_e66_intake.work w
         WHERE (w.company_id,w.environment,w.mailbox_id)=(p.company_id,p_environment,p.mailbox_id) AND w.phase='normalization'
           AND w.ready_at<=at AND (w.lease_until IS NULL OR w.lease_until<=at)
           AND gridex_e66_intake.request_upgrade_state_v1(w.source_id) IN ('matched_basis','unmatched')
         ORDER BY w.ready_at,w.source_id LIMIT 1)
       UNION ALL
       (SELECT w.ready_at FROM gridex_e66_intake.work w
         WHERE (w.company_id,w.environment,w.mailbox_id)=(p.company_id,p_environment,p.mailbox_id) AND w.phase='readiness'
           AND w.ready_at<=at AND (w.lease_until IS NULL OR w.lease_until<=at)
           AND gridex_e66_intake.request_upgrade_state_v1(w.source_id) IN ('matched_basis','unmatched')
         ORDER BY w.ready_at,w.source_id LIMIT 1)
       UNION ALL
       SELECT mixed.due_at FROM gridex_e66_intake.work w
         CROSS JOIN LATERAL gridex_e66_intake.due_mixed_worker_members_v1(w,p_actor,statement_timestamp()) mixed
         WHERE (w.company_id,w.environment,w.mailbox_id)=(p.company_id,p_environment,p.mailbox_id) AND w.phase='mixed_qualified'
           AND w.ready_at<=at AND (w.lease_until IS NULL OR w.lease_until<=at)
       UNION ALL
       SELECT w.ready_at FROM public.ediel_ack_transaction_results r
         JOIN gridex_e66_intake.work w ON w.source_id=r.source_message_id
         JOIN gridex_e66_intake.qualified q ON (q.source_id,q.transaction_id,q.series_id)=(w.source_id,r.source_transaction_id,r.persisted_series_id)
         WHERE (r.company_id,r.environment)=(p.company_id,p_environment) AND r.planned_response_type='positive_aperak' AND r.finalized_at IS NULL
           AND r.response_message_id IS NULL AND r.final_response_type IS NULL
           AND (w.company_id,w.environment,w.mailbox_id)=(p.company_id,p_environment,p.mailbox_id) AND w.phase='complete'
           AND w.ready_at<=at AND (w.lease_until IS NULL OR w.lease_until<=at)
           AND gridex_e66_intake.matched_request_ack_eligible_v1(w.source_id)
       UNION ALL
       SELECT w.ready_at FROM gridex_e66_request_retry.commands c
         JOIN gridex_e66_intake.matched_request_basis b ON (b.source_id,b.company_id,b.request_id)=(c.source_id,c.company_id,c.request_id)
         JOIN gridex_e66_intake.work w ON (w.source_id,w.company_id,w.environment,w.mailbox_id)=(c.source_id,c.company_id,c.environment,c.mailbox_id)
         WHERE (c.company_id,c.environment,c.mailbox_id,c.actor_id)=(p.company_id,p_environment,p.mailbox_id,p_actor)
           AND c.outcome IS NULL AND b.response_base IS NULL AND w.phase='complete'
           AND w.ready_at<=at AND (w.lease_until IS NULL OR w.lease_until<=at)
           AND gridex_e66_intake.request_upgrade_state_v1(w.source_id)='matched_basis'
           AND public.gridex_actor_has_company_permission(p_actor,p.company_id,'communication.send')
     ) x) first
   WHERE first.first_at IS NOT NULL
   ORDER BY first.first_at,p.company_id,p.mailbox_id LIMIT p_limit
 )
 SELECT
  (SELECT coalesce(jsonb_agg(jsonb_build_object('companyId',d.company_id,'mailboxId',d.mailbox_id)
    ORDER BY d.first_at,d.company_id,d.mailbox_id),'[]'::jsonb) FROM due d),
  (SELECT coalesce(jsonb_agg(w.source_id ORDER BY w.source_id),'[]'::jsonb) FROM gridex_e66_intake.work w
    JOIN permitted p ON (p.company_id,p.mailbox_id)=(w.company_id,w.mailbox_id) WHERE w.environment=p_environment AND w.source_id=ANY(p_sources))
 INTO scopes,owned;
 RETURN jsonb_build_object('scopes',scopes,'ownedSources',owned);
END $function$;

-- 7. En fil med många serier lämnar plats åt nästa fil när dess tid är slut och fortsätter från det sparade läget.
--    Låset förlängs bara av nytt arbete, så en fil som står still kan inte lämna tillbaka sig själv i det oändliga.
CREATE FUNCTION public.gridex_yield_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w gridex_e66_intake.work;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF NOT EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
    WHERE (d.source_id,d.source_sha256)=(p_source,w.payload_sha256) AND d.completed_at IS NULL)
  THEN RAISE EXCEPTION 'e66_point_delivery_receipt_required'; END IF;
  UPDATE gridex_e66_intake.work SET lease_actor=NULL,lease_token=NULL,lease_until=NULL,ready_at=clock_timestamp()
    WHERE source_id=p_source;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gridex_yield_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_yield_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid) TO service_role;

COMMIT;
