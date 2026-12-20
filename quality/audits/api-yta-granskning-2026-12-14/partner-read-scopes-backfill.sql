-- Runbook, inte en migration.
--
-- ============================================================================
-- KÖRS FÖRE DRIFTSÄTTNINGEN AV PR #1468, I VARJE MILJÖ. Driftsätt inte #1468
-- förrän filen har körts utan fel och COMMIT har gått igenom i miljön.
-- Kör den en gång till direkt efter driftsättningen (idempotent: en upprepad
-- körning ändrar ingenting och skriver ingen auditrad).
-- ============================================================================
--
-- Körs av ordinarie DB-ansvarig:
--   psql -v ON_ERROR_STOP=1 -f partner-read-scopes-backfill.sql
-- Hela filen är en transaktion. Steg 3 avbryter och rullar tillbaka allt om
-- verifieringen inte går igenom. Torrkörning: byt sista raden COMMIT mot ROLLBACK.
--
-- Varför före: från #1468 kräver partnervägarnas läsningar partner_*.read i stället
-- för kundportalens customer_*.read. Den gamla koden kontrollerar bara de scope den
-- själv kräver och databasen har ingen lista över scopenamn, så att lägga till de
-- nya scopen först ger inget avbrott för befintliga partnernycklar.
-- Varför inte en migration: en ny migrationssvans kräver en ny typfångst hos
-- DB-producenten, och kön står efter Ediels DB176.
--
-- Vilka nycklar omfattas: alla som kan bli aktiva igen, dvs. status active, paused
-- eller disabled, utan revoked_at och deleted_at. Återkallade och utgångna nycklar
-- rörs inte.
--
-- Vilka nycklar får scopen automatiskt: nycklar UTAN hemsidans eller Mina sidors
-- scope (se nedan) som antingen
--   A. har ett partner_*-skrivscope eller webhookscope, eller
--   B. de senaste 90 dagarna har gjort ett lyckat GET mot partnerns kundläsningsvägar
--      (kund, anläggning, avtal, faktura, fullmakt, mätvärden). Pris- och
--      platsvägarna räknas inte, eftersom hemsidans nycklar får använda dem.
-- Varje customer_*.read nyckeln hade ges som motsvarande partner_*.read.
--
-- Hemsidans eller Mina sidors scope: website_*, customer_portal.* och de scope som
-- bara Mina sidor använder (customer_legal.read, customer_events.read,
-- customer_documents.*, customer_notifications.*, customer_contact.write,
-- customer_facility_data.write, customer_power_of_attorney.write,
-- customer_sync.write, customer_support.*). Sådana nycklar får ALDRIG partner_*.read
-- härifrån, oavsett kriterium A eller B: steg 1b listar dem för ett manuellt beslut
-- med bolaget (ny nyckel med partnerprofil). Steg 1c listar läsnycklar utan
-- partnertrafik (t.ex. kvartalsjobb) att kontrollera manuellt.

begin;

create or replace function pg_temp.partner_backfill_mapping()
returns table (customer_scope text, partner_scope text)
language sql immutable as $$
  values
    ('customer_profile.read', 'partner_customers.read'),
    ('customer_sites.read', 'partner_sites.read'),
    ('customer_contracts.read', 'partner_contracts.read'),
    ('customer_power_of_attorney.read', 'partner_power_of_attorney.read'),
    ('customer_invoices.read', 'partner_invoices.read'),
    ('customer_metering.read', 'partner_metering.read')
$$;

-- Nyckeln hör till hemsidan eller Mina sidor.
create or replace function pg_temp.partner_backfill_website_or_portal(p_scopes text[])
returns boolean
language sql immutable as $$
  select exists (
    select 1 from unnest(p_scopes) s
    where s like 'website\_%' or s like 'customer\_portal.%'
       or s = any (array[
         'customer_legal.read', 'customer_events.read',
         'customer_documents.read', 'customer_documents.write',
         'customer_notifications.read', 'customer_notifications.write',
         'customer_contact.write', 'customer_facility_data.write',
         'customer_power_of_attorney.write', 'customer_sync.write',
         'customer_support.read', 'customer_support.write'
       ]::text[])
  )
$$;

-- Kriterium B: lyckad partnerläsning av kunddata de senaste 90 dagarna.
create or replace function pg_temp.partner_backfill_partner_customer_reads(p_client_id uuid)
returns boolean
language sql stable as $$
  select exists (
    select 1 from public.integration_api_requests r
    where r.api_client_id = p_client_id and r.method = 'GET'
      and r.route ~ '^/api/partner/v1/(customers?|sites?|contracts?|invoices?|powers-of-attorney|measurements)(/|$)'
      and r.status_code between 200 and 299
      and r.created_at > now() - interval '90 days'
  )
$$;

-- Kriterium A eller B, med ett partner_*-scope som sakgrund.
create or replace function pg_temp.partner_backfill_partner_signal(p_client_id uuid, p_scopes text[])
returns boolean
language sql stable as $$
  select p_scopes && array['partner_contracts.write', 'partner_customers.write', 'partner_sites.write',
                           'partner_power_of_attorney.write', 'partner_webhooks.manage']::text[]
      or pg_temp.partner_backfill_partner_customer_reads(p_client_id)
$$;

-- Partner_*.read som nyckeln ska ha men saknar.
create or replace function pg_temp.partner_backfill_missing(p_scopes text[])
returns text[]
language sql immutable as $$
  select coalesce(array_agg(m.partner_scope order by m.partner_scope), array[]::text[])
  from pg_temp.partner_backfill_mapping() m
  where m.customer_scope = any (p_scopes) and not (m.partner_scope = any (p_scopes))
$$;

create temp table partner_backfill_run on commit drop as
select gen_random_uuid()::text as run_id;

-- Nycklarna i omfånget, som de såg ut före steg 2 (för auditraden).
create temp table partner_backfill_before on commit drop as
select c.id, c.company_id, c.name, c.status, c.scopes, c.last_used_at,
       pg_temp.partner_backfill_website_or_portal(c.scopes) as website_or_portal,
       pg_temp.partner_backfill_partner_signal(c.id, c.scopes) as partner_signal
from public.integration_api_clients c
where c.status in ('active', 'paused', 'disabled') and c.deleted_at is null and c.revoked_at is null;

-- Steg 1a: nycklar som får scope automatiskt, och vilka.
select b.company_id, b.id, b.name, b.status, pg_temp.partner_backfill_missing(b.scopes) as scopes_to_add
from partner_backfill_before b
where not b.website_or_portal and b.partner_signal
  and cardinality(pg_temp.partner_backfill_missing(b.scopes)) > 0
order by b.company_id, b.name;

-- Steg 1b (manuellt beslut): hemsidans eller Mina sidors nycklar med partnerskrivscope
-- eller partnerläsning. De får inget här och förlorar partnerläsningen vid
-- driftsättningen. Bolaget avgör om en ny nyckel med partnerprofil ska skapas.
select b.company_id, b.id, b.name, b.status, b.scopes
from partner_backfill_before b
where b.website_or_portal and b.partner_signal
order by b.company_id, b.name;

-- Steg 1c (kontrollera manuellt): nycklar med customer_*.read, utan hemsidans,
-- Mina sidors eller partnerns scope och utan partnerläsning de senaste 90 dagarna.
select b.company_id, b.id, b.name, b.status, b.scopes, b.last_used_at
from partner_backfill_before b
where not b.website_or_portal and not b.partner_signal
  and exists (select 1 from unnest(b.scopes) s where s like 'customer\_%.read')
  and not exists (select 1 from unnest(b.scopes) s where s like 'partner\_%')
order by b.company_id, b.name;

-- Steg 2: ge scopen till nycklarna i steg 1a och skriv en auditrad per nyckel.
-- Lägger bara till, tar aldrig bort. En nyckel som ändrats sedan ögonblicksbilden
-- hoppas över och fångas av steg 3.
with targets as (
  select b.id, b.company_id, b.scopes as old_scopes, pg_temp.partner_backfill_missing(b.scopes) as added
  from partner_backfill_before b
  where not b.website_or_portal and b.partner_signal
    and cardinality(pg_temp.partner_backfill_missing(b.scopes)) > 0
),
updated as (
  update public.integration_api_clients c
  set scopes = array(select distinct s from unnest(c.scopes || t.added) s order by s),
      updated_at = now()
  from targets t
  where c.id = t.id and c.scopes = t.old_scopes
  returning c.id, c.company_id, c.name, t.old_scopes, t.added, c.scopes as new_scopes
)
insert into public.audit_logs (
  company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
  old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id
)
select u.company_id, null, 'system', 'partner_read_scopes_backfill_runbook',
       'integration_api_client', u.id::text, 'api_client.permissions_updated',
       jsonb_build_object('scopes', to_jsonb(u.old_scopes)),
       jsonb_build_object('scopes', to_jsonb(u.new_scopes)),
       jsonb_build_object(
         'reason', 'partner_read_scopes_backfill_pr_1468',
         'added_scopes', to_jsonb(u.added),
         'runbook', 'quality/audits/api-yta-granskning-2026-12-14/partner-read-scopes-backfill.sql',
         'request_id', r.run_id
       ),
       r.run_id, r.run_id, 'integration_api_client', u.id::text
from updated u cross join partner_backfill_run r
returning company_id, entity_id, new_values;

-- Steg 3 (verifiering), räknat på tabellens aktuella innehåll:
--   partner_keys_missing_reads: partnernycklar som fortfarande saknar partner_*.read (ska vara 0)
--   website_or_portal_keys_with_partner_reads: hemsidans eller Mina sidors nycklar
--     med något partner_*.read (ska vara 0)
--   audited_changes: auditrader från denna körning (ska vara lika många som raderna i steg 2)
create temp table partner_backfill_verification on commit drop as
select
  (select count(*)::int from public.integration_api_clients c
   where c.status in ('active', 'paused', 'disabled') and c.deleted_at is null and c.revoked_at is null
     and not pg_temp.partner_backfill_website_or_portal(c.scopes)
     and pg_temp.partner_backfill_partner_signal(c.id, c.scopes)
     and cardinality(pg_temp.partner_backfill_missing(c.scopes)) > 0) as partner_keys_missing_reads,
  (select count(*)::int from public.integration_api_clients c
   where c.status in ('active', 'paused', 'disabled') and c.deleted_at is null and c.revoked_at is null
     and pg_temp.partner_backfill_website_or_portal(c.scopes)
     and exists (select 1 from unnest(c.scopes) s where s like 'partner\_%.read')) as website_or_portal_keys_with_partner_reads,
  (select count(*)::int from public.audit_logs a, partner_backfill_run r
   where a.request_id = r.run_id and a.system_actor = 'partner_read_scopes_backfill_runbook') as audited_changes;

select * from partner_backfill_verification;

do $$
declare
  v partner_backfill_verification%rowtype;
begin
  select * into v from partner_backfill_verification;
  if v.partner_keys_missing_reads <> 0 or v.website_or_portal_keys_with_partner_reads <> 0 then
    raise exception 'partner read-scope backfill verification failed: missing=%, website_or_portal_with_partner_reads=%',
      v.partner_keys_missing_reads, v.website_or_portal_keys_with_partner_reads
      using hint = 'Allt rullas tillbaka. Rätta nycklarna i steg 1b eller kör om filen.';
  end if;
end
$$;

commit;
