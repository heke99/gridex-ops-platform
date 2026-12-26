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
    ('gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)', $old$SELECT o.priority, o.created_at, o.id FROM public.ediel_outbox o$old$, $new$SELECT o.priority, o.created_at, o.id, o.message_family FROM public.ediel_outbox o$new$),
    ('gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)', $old$f.priority, (SELECT t.target_at FROM gridex_ediel_outbox_claim.contrl_target_v1(ARRAY[f.id]) t) NULLS LAST, f.created_at, f.id$old$, $new$f.priority, CASE WHEN f.message_family = 'CONTRL' THEN (SELECT min(t.target_at) FROM gridex_ediel_outbox_claim.contrl_target_v1(ARRAY(
              SELECT o.id FROM public.ediel_outbox o
              WHERE o.status IN ('prepared', 'queued') AND o.environment = e.environment AND o.company_id = c.id AND o.message_family = 'CONTRL'
                AND ((o.message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR (o.message_family = 'UTILTS' AND o.message_code = 'ERR')) IS TRUE) = true
                AND o.priority = f.priority
              ORDER BY o.created_at, o.id LIMIT 20)) t) END NULLS LAST, f.created_at, f.id$new$),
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
