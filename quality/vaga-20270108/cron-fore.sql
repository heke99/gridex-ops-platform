-- Läsning före 680650. Alla tabeller ska finnas och alla indexnamn vara lediga.
WITH lista(namn,tabell) AS (VALUES
  ('cron43_timer_due','public.ediel_sla_timers'),
  ('cron43_timer_expired','public.ediel_sla_timers'),
  ('cron43_timer_pending','public.ediel_sla_timers'),
  ('cron43_timer_unbound','public.ediel_sla_timers'),
  ('cron43_not_sent','public.ediel_messages'),
  ('cron43_outbox_watch','public.ediel_outbox'),
  ('cron43_recent_answers','public.ediel_messages'),
  ('cron43_open_watch','public.customer_operation_tasks'),
  ('cron43_withdrawal','public.ediel_manual_review_items'),
  ('cron43_open_answers','public.customer_operation_tasks'),
  ('cron43_z04','public.ediel_inbound_cases'),
  ('cron43_ack_needed','public.outbound_requests')
)
SELECT namn, tabell, CASE WHEN to_regclass(tabell) IS NOT NULL AND to_regclass('public.'||namn) IS NULL
  THEN 'ok' ELSE 'kontrollera' END AS resultat
FROM lista ORDER BY namn;
