-- r4456: 6.3, 25.17, TR.08
-- Filer som kom i samma körning besvaras i den ordning de kom.
-- PRODAT 27-A s. 15: meddelanden sänds i rätt ordning. T 24-A-7 s. 11-12: CONTRL normalt inom 3 minuter.
--
-- 1. Väntelistan ordnade filer från samma hämtning efter ett slumpat id. Nu gäller mottagningstiden.
-- 2. Utkorgen ordnade bolagen efter den CONTRL som skapades först. Flera filer behandlas samtidigt, så den kunde höra
--    till en senare fil, och ett annat bolag gick före den äldsta filen. Nu gäller bolagets närmaste mål, samma mål
--    som avgör vilken rad som sedan hämtas. Turordningen mellan bolagen är oförändrad.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)'::regprocedure) IS DISTINCT FROM 'a12e3d6fc6683c5761b13ba821952276'
    OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'::regprocedure) IS DISTINCT FROM '5bcfaa2c825359fc2ae53da748d63800'
  THEN RAISE EXCEPTION 'arrival_order_predecessor_changed'; END IF;
END $guard$;

DO $change$
DECLARE change record; body text;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)', $old$FOREACH is_receipt IN ARRAY ARRAY[true, false] LOOP$old$,
    $new$FOREACH is_receipt IN ARRAY ARRAY[true, false] LOOP
        IF is_receipt THEN
          -- Välj kvittensen och bolaget samtidigt. Bara köer med samma tur och prioritet jämförs på tid.
          WITH heads AS MATERIALIZED (
            SELECT e.environment, c.id AS company_id, f.*
            FROM unnest(ARRAY['production', 'test']) e(environment)
            CROSS JOIN (SELECT id FROM public.companies UNION ALL SELECT NULL) c
            CROSS JOIN LATERAL (
              SELECT o.id, o.priority, o.created_at, o.message_family FROM public.ediel_outbox o
              WHERE o.status IN ('prepared', 'queued') AND o.environment = e.environment
                AND (o.company_id = c.id OR (c.id IS NULL AND o.company_id IS NULL))
                AND ((o.message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR (o.message_family = 'UTILTS' AND o.message_code = 'ERR')) IS TRUE)
                AND (o.locked_at IS NULL OR o.locked_at < stale_threshold) AND o.id <> ALL (tried)
                AND CASE WHEN current_user IN ('postgres', 'service_role') THEN NOT gridex_ediel_outbox_claim.actorless_reserved_v1(o.id)
                  AND NOT gridex_ediel_outbox_claim.waiting_v1(o.id) ELSE true END
                AND (o.message_family = 'CONTRL' OR o.source_message_id IS NULL OR NOT EXISTS (SELECT FROM public.ediel_outbox prior
                  WHERE prior.source_message_id = o.source_message_id AND prior.company_id = o.company_id AND prior.environment = o.environment
                    AND prior.message_family = 'CONTRL' AND prior.status IN ('prepared', 'queued', 'sending')))
              ORDER BY o.priority, o.created_at, o.id LIMIT 1) f
            WHERE (p_environment IS NULL OR e.environment = p_environment) AND (p_company_id IS NULL OR c.id = p_company_id)
            ORDER BY array_position(turns, c.id) NULLS FIRST, gridex_ediel_outbox_claim.last_turn_v1(e.environment, c.id) NULLS FIRST, f.priority
            FETCH FIRST 1 ROW WITH TIES
          ), candidates AS MATERIALIZED (
            -- Som i next_v1 ersätts bara en CONTRL och bara av en av de 200 äldsta tillgängliga med samma prioritet.
            SELECT h.environment, h.company_id, x.id, x.created_at, (row_number() OVER () - 1) / 500 AS part
            FROM heads h CROSS JOIN LATERAL (
              SELECT o.id, o.created_at FROM public.ediel_outbox o
              WHERE o.status IN ('prepared', 'queued') AND o.environment = h.environment
                AND (o.company_id = h.company_id OR (h.company_id IS NULL AND o.company_id IS NULL))
                AND o.message_family = 'CONTRL' AND o.priority = h.priority
                AND ((o.message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR (o.message_family = 'UTILTS' AND o.message_code = 'ERR')) IS TRUE)
                AND (o.locked_at IS NULL OR o.locked_at < stale_threshold) AND o.id <> ALL (tried)
                AND CASE WHEN current_user IN ('postgres', 'service_role') THEN NOT gridex_ediel_outbox_claim.actorless_reserved_v1(o.id)
                  AND NOT gridex_ediel_outbox_claim.waiting_v1(o.id) ELSE true END
              ORDER BY o.created_at, o.id LIMIT 200) x
            WHERE h.message_family = 'CONTRL'
          ), grouped AS MATERIALIZED (
            -- Regeluppslagen görs tillsammans, högst 500 id per anrop till contrl_target_v1.
            SELECT t.* FROM (SELECT array_agg(id) AS ids FROM candidates GROUP BY part) b
            CROSS JOIN LATERAL gridex_ediel_outbox_claim.contrl_target_v1(b.ids) t
          ), targets AS (
            SELECT * FROM grouped
            UNION ALL
            -- Ett fel vid regelläsningen tömmer hela svaret. Pröva då återstående köer var för sig.
            SELECT t.* FROM (
              SELECT array_agg(c.id) AS ids FROM candidates c
              WHERE NOT EXISTS (SELECT FROM grouped g WHERE g.outbox_id = c.id)
              GROUP BY c.environment, c.company_id) b
            CROSS JOIN LATERAL gridex_ediel_outbox_claim.contrl_target_v1(b.ids) t
          )
          SELECT src.id, src.company_id INTO queue FROM (
            SELECT c.id, c.company_id, c.created_at, t.target_at FROM candidates c JOIN targets t ON t.outbox_id = c.id
            UNION ALL
            -- Behåll köns första rad också om inget mål kunde läsas.
            SELECT h.id, h.company_id, h.created_at, NULL::timestamptz FROM heads h
          ) src ORDER BY src.target_at NULLS LAST, src.created_at, src.id LIMIT 1;
          IF NOT FOUND THEN CONTINUE find; END IF;
          SELECT o.id INTO next_id FROM public.ediel_outbox o
            WHERE o.id = queue.id AND o.company_id IS NOT DISTINCT FROM queue.company_id
              AND o.status IN ('prepared', 'queued') AND (o.locked_at IS NULL OR o.locked_at < stale_threshold)
            FOR UPDATE SKIP LOCKED;
          EXIT find WHEN next_id IS NOT NULL;
          -- Låst i en annan transaktion. Välj om utan den raden, även mellan bolagen.
          tried := tried || queue.id;
          CONTINUE fill;
        END IF;$new$),
    ('gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)', $old$f.priority, (SELECT t.target_at FROM gridex_ediel_outbox_claim.contrl_target_v1(ARRAY[f.id]) t) NULLS LAST, f.created_at, f.id$old$, $new$f.priority, f.created_at, f.id$new$),
    ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)', $old$DECLARE token uuid:=gen_random_uuid(); picked uuid[];$old$, $new$DECLARE token uuid:=gen_random_uuid(); picked uuid[]; added constant timestamptz:=clock_timestamp();$new$),
    ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)', $old$waiting(ediel_message_id,environment)
    SELECT m.id,m.environment FROM$old$, $new$waiting(ediel_message_id,environment,queued_at)
    SELECT m.id,m.environment,added FROM$new$),
    ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)', $old$PARTITION BY m.company_id ORDER BY w.queued_at,w.ediel_message_id) AS turn,w.queued_at
$old$, $new$PARTITION BY m.company_id
        ORDER BY w.queued_at,coalesce(m.message_received_at,m.created_at),m.created_at,w.ediel_message_id) AS turn,w.queued_at,
      coalesce(m.message_received_at,m.created_at) AS received_at,m.created_at
$new$),
    ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)', $old$SELECT w.ediel_message_id AS id,r.turn,r.queued_at FROM$old$, $new$SELECT w.ediel_message_id AS id,r.turn,r.queued_at,r.received_at,r.created_at FROM$new$),
    ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)', $old$ORDER BY r.turn,r.queued_at,r.id LIMIT$old$, $new$ORDER BY r.turn,r.queued_at,r.received_at,r.created_at,r.id LIMIT$new$),
    ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)', $old$RETURNING c.id,c.turn,c.queued_at
$old$, $new$RETURNING c.id,c.turn,c.queued_at,c.received_at,c.created_at
$new$),
    ('public.gridex_claim_inbound_answers_v1(text,uuid[],integer)', $old$array_agg(t.id ORDER BY t.turn,t.queued_at,t.id)$old$, $new$array_agg(t.id ORDER BY t.turn,t.queued_at,t.received_at,t.created_at,t.id)$new$)
  ) c(target, anchor, replacement) LOOP
    body := pg_get_functiondef(change.target::regprocedure);
    IF cardinality(string_to_array(body, change.anchor)) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'arrival_order_text_missing' USING DETAIL = change.anchor;
    END IF;
    EXECUTE replace(body, change.anchor, change.replacement);
  END LOOP;
END $change$;
COMMIT;
