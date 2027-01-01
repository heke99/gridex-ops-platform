-- Läs med befintlig läsbehörighet. Två separata ögonblicksbilder kring ett normalt jobb.
-- Starta inga jobb. Behåll aggregerade resultat. Ändra aldrig statistikräknarna.
begin transaction read only;
set local statement_timeout = '4s';
set local lock_timeout = '300ms';
select now() as observed_at, stats_reset as database_reset
from pg_stat_database where datname = current_database();
select now() as observed_at, stats_reset, wal_records, wal_bytes
from pg_stat_wal;
select relname, seq_scan, seq_tup_read, idx_scan, n_tup_ins, n_tup_upd, n_tup_del, n_live_tup
from pg_stat_user_tables where schemaname = 'public'
  and relname ~ '^(ediel_|energy_|platform_actor|platform_market|portfolio_|spot_price|billing_|customer_operation_|metering_|webhook_|contracts$|companies$)'
order by relname;
select relname, indexrelname, idx_scan, idx_tup_read, idx_tup_fetch
from pg_stat_user_indexes where schemaname = 'public'
  and relname in ('ediel_messages','ediel_message_events','ediel_sla_timers','contracts','companies',
    'platform_market_actors','portfolio_monthly_settlements','webhook_deliveries',
    'customer_operation_events','spot_price_intervals')
order by relname,indexrelname;
select date_trunc('day', started_at at time zone 'UTC') as day_utc, status,
       count(*) as versions, sum(feature_count) as features
from public.energy_geodata_versions where started_at >= now() - interval '14 days'
group by 1,2 order by 1,2;
select date_trunc('day', started_at at time zone 'UTC') as day_utc, status,
       count(*) as runs, sum(records_seen) as seen, sum(records_upserted) as saved,
       sum(records_failed) as failed, count(completed_at) as finished,
       sum(extract(epoch from completed_at-started_at)) as finished_seconds
from public.platform_actor_import_runs where started_at >= now() - interval '14 days'
group by 1,2 order by 1,2;
select extnamespace::regnamespace as statistics_schema
from pg_extension where extname = 'pg_stat_statements';
rollback;
