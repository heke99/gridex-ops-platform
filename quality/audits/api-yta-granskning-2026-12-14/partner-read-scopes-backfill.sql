-- Runbook, inte en migration. Körs per miljö av ordinarie DB-ansvarig FÖRE
-- driftsättningen av PR #1468, och steg 2 en gång till direkt efter (idempotent).
-- Kör steg 1–3 i samma transaktion och jämför antalet rader mellan steg 1 och 3.
--
-- Varför före: från #1468 kräver partnervägarnas läsningar partner_*.read i stället
-- för kundportalens customer_*.read. Den gamla koden kontrollerar bara de scope den
-- själv kräver och databasen har ingen lista över scopenamn, så att lägga till de
-- nya scopen först ger inget avbrott för befintliga partnernycklar.
-- Varför inte en migration: en ny migrationssvans kräver en ny typfångst hos
-- DB-producenten, och kön står efter Ediels DB176.
--
-- Vilka nycklar får scopen automatiskt (bara aktiva, ej återkallade eller borttagna):
--   A. nycklar med ett partner_*-skrivscope eller webhookscope, och
--   B. nycklar UTAN website_*- och customer_portal.*-scope som de senaste 90 dagarna
--      har gjort ett lyckat GET mot partnerns kundläsningsvägar (kund, anläggning,
--      avtal, faktura, fullmakt, mätvärden). Pris- och platsvägarna räknas inte,
--      eftersom hemsidans nycklar får använda dem.
-- Varje customer_*.read nyckeln hade ges som motsvarande partner_*.read.
-- Nycklar med hemsidans eller portalens scope som har läst kunder via partnervägarna
-- ges INGET automatiskt: steg 1b listar dem för ett manuellt beslut med bolaget.
-- Steg 1c listar aktiva läsnycklar utan sådan trafik (t.ex. kvartalsjobb) att
-- kontrollera manuellt, eftersom de inte kan skiljas från hemsidans nycklar.

-- Steg 1a (torrkörning): nycklar som får scope automatiskt, och vilka.
with mapping(customer_scope, partner_scope) as (
  values
    ('customer_profile.read', 'partner_customers.read'),
    ('customer_sites.read', 'partner_sites.read'),
    ('customer_contracts.read', 'partner_contracts.read'),
    ('customer_power_of_attorney.read', 'partner_power_of_attorney.read'),
    ('customer_invoices.read', 'partner_invoices.read'),
    ('customer_metering.read', 'partner_metering.read')
),
active as (
  select c.* from public.integration_api_clients c
  where c.status = 'active' and c.deleted_at is null and c.revoked_at is null
),
partner_reads as (
  select distinct r.api_client_id from public.integration_api_requests r
  where r.method = 'GET'
    and r.route ~ '^/api/partner/v1/(customers?|sites?|contracts?|invoices?|powers-of-attorney|measurements)(/|$)'
    and r.status_code between 200 and 299
    and r.created_at > now() - interval '90 days'
),
partner_clients as (
  select a.id, a.company_id, a.name, a.scopes from active a
  where a.scopes && array['partner_contracts.write','partner_customers.write','partner_sites.write',
                          'partner_power_of_attorney.write','partner_webhooks.manage']::text[]
     or (a.id in (select api_client_id from partner_reads)
         and not exists (select 1 from unnest(a.scopes) s where s like 'website\_%' or s like 'customer\_portal.%'))
)
select pc.company_id, pc.id, pc.name,
  array(select m.partner_scope from mapping m
        where (m.customer_scope = any(pc.scopes) or 'customer_portal.read' = any(pc.scopes))
          and not (m.partner_scope = any(pc.scopes)) order by 1) as scopes_to_add
from partner_clients pc
order by pc.company_id, pc.name;

-- Steg 1b (manuellt beslut): nycklar med hemsidans eller portalens scope som har
-- läst kunder via partnervägarna. De förlorar den läsningen vid driftsättningen.
-- Bolaget avgör om nyckeln ska bli en partnernyckel (ny nyckel med partnerprofil).
select c.company_id, c.id, c.name, c.scopes
from public.integration_api_clients c
where c.status = 'active' and c.deleted_at is null and c.revoked_at is null
  and exists (select 1 from unnest(c.scopes) s where s like 'website\_%' or s like 'customer\_portal.%')
  and exists (
    select 1 from public.integration_api_requests r
    where r.api_client_id = c.id and r.method = 'GET'
      and r.route ~ '^/api/partner/v1/(customers?|sites?|contracts?|invoices?|powers-of-attorney|measurements)(/|$)'
      and r.status_code between 200 and 299
      and r.created_at > now() - interval '90 days'
  )
order by c.company_id, c.name;

-- Steg 1c (kontrollera manuellt): aktiva nycklar med customer_*.read, utan hemsidans,
-- portalens eller partnerns skrivscope, och utan partnerläsning de senaste 90 dagarna.
select c.company_id, c.id, c.name, c.scopes, c.last_used_at
from public.integration_api_clients c
where c.status = 'active' and c.deleted_at is null and c.revoked_at is null
  and exists (select 1 from unnest(c.scopes) s where s like 'customer\_%.read')
  and not exists (select 1 from unnest(c.scopes) s
                  where s like 'website\_%' or s like 'customer\_portal.%' or s like 'partner\_%')
  and not exists (
    select 1 from public.integration_api_requests r
    where r.api_client_id = c.id and r.method = 'GET'
      and r.route ~ '^/api/partner/v1/(customers?|sites?|contracts?|invoices?|powers-of-attorney|measurements)(/|$)'
      and r.status_code between 200 and 299
      and r.created_at > now() - interval '90 days'
  )
order by c.company_id, c.name;

-- Steg 2: ge scopen till nycklarna i steg 1a. Lägger bara till, tar aldrig bort.
with mapping(customer_scope, partner_scope) as (
  values
    ('customer_profile.read', 'partner_customers.read'),
    ('customer_sites.read', 'partner_sites.read'),
    ('customer_contracts.read', 'partner_contracts.read'),
    ('customer_power_of_attorney.read', 'partner_power_of_attorney.read'),
    ('customer_invoices.read', 'partner_invoices.read'),
    ('customer_metering.read', 'partner_metering.read')
),
active as (
  select c.* from public.integration_api_clients c
  where c.status = 'active' and c.deleted_at is null and c.revoked_at is null
),
partner_reads as (
  select distinct r.api_client_id from public.integration_api_requests r
  where r.method = 'GET'
    and r.route ~ '^/api/partner/v1/(customers?|sites?|contracts?|invoices?|powers-of-attorney|measurements)(/|$)'
    and r.status_code between 200 and 299
    and r.created_at > now() - interval '90 days'
),
partner_clients as (
  select a.id, a.scopes from active a
  where a.scopes && array['partner_contracts.write','partner_customers.write','partner_sites.write',
                          'partner_power_of_attorney.write','partner_webhooks.manage']::text[]
     or (a.id in (select api_client_id from partner_reads)
         and not exists (select 1 from unnest(a.scopes) s where s like 'website\_%' or s like 'customer\_portal.%'))
),
granted as (
  select pc.id,
    array(
      select distinct s from unnest(
        pc.scopes || coalesce(array(
          select m.partner_scope from mapping m
          where m.customer_scope = any(pc.scopes)
             or 'customer_portal.read' = any(pc.scopes)
        ), array[]::text[])
      ) s order by s
    ) as scopes
  from partner_clients pc
)
update public.integration_api_clients c
set scopes = g.scopes, updated_at = now()
from granted g
where c.id = g.id
  and not (c.scopes @> g.scopes and g.scopes @> c.scopes)
returning c.company_id, c.id, c.name;
