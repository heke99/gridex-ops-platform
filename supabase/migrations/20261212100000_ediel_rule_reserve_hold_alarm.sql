-- Steg 7 (PRODAT 27.A), reservplanen: en felaktig 27.A-regel sätts i läget logg via utgåvan
-- (periodens parameter reserv = 'hall'), och ett meddelande som regeln underkänner hålls för
-- manuell granskning med larmet rule_reserve_hold för bolaget (lib/ediel/ruleReserveHoldAlarm.ts).
-- Bara larmtypen läggs till; tabell, RLS och funktion är oförändrade.
ALTER TABLE public.ediel_drift_alarms DROP CONSTRAINT ediel_drift_alarms_alarm_kind_check;
ALTER TABLE public.ediel_drift_alarms ADD CONSTRAINT ediel_drift_alarms_alarm_kind_check CHECK (alarm_kind IN (
  'cron_missed', 'poll_failed', 'queue_growing', 'ack_deadline_overdue', 'negative_ack_ratio', 'smtp_from_fallback',
  -- Krypterad sändning stoppad efter CRL-tidsgränsen (A-CRL-HAMTNING, TR-09).
  'crl_send_stopped',
  -- Meddelande hållet enligt reservplanen för en regel i läget logg (steg 7, 27A-GLOBAL).
  'rule_reserve_hold'
));
