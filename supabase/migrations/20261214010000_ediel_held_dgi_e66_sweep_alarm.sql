-- Ägarbeslut M-06, hållbarhet: Ediel-driftcronens svep för hållna DGI-E66 larmar sina problem
-- (automationsaktör saknas, aktören saknar metering.write, läsfel) genom driftlarmen med slaget
-- held_dgi_e66_sweep (lib/ediel/services/heldDgiE66Sweep.ts). Larmet är alltid bolagsbundet, så
-- gridex_raise_ediel_drift_alarm_v1 och dess krav på bolag för bolagslarm är oförändrade.
-- Bara larmtypen läggs till; tabell, RLS och funktioner är oförändrade.
ALTER TABLE public.ediel_drift_alarms DROP CONSTRAINT ediel_drift_alarms_alarm_kind_check;
ALTER TABLE public.ediel_drift_alarms ADD CONSTRAINT ediel_drift_alarms_alarm_kind_check CHECK (alarm_kind IN (
  'cron_missed', 'poll_failed', 'queue_growing', 'ack_deadline_overdue', 'negative_ack_ratio', 'smtp_from_fallback',
  -- Krypterad sändning stoppad efter CRL-tidsgränsen (A-CRL-HAMTNING, TR-09).
  'crl_send_stopped',
  -- Meddelande hållet enligt reservplanen för en regel i läget logg (steg 7, 27A-GLOBAL).
  'rule_reserve_hold',
  -- Svepet för hållna DGI-E66 kunde inte bearbeta om bolagets meddelanden (M-06).
  'held_dgi_e66_sweep'
));
