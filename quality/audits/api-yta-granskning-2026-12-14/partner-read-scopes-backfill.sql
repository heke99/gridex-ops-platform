-- Runbook, inte en migration. Körs en gång per miljö av ordinarie DB-ansvarig
-- FÖRE driftsättningen av PR #1468, och en gång till direkt efter (idempotent).
--
-- Varför före: från #1468 kräver partnervägarnas läsningar partner_*.read i stället
-- för kundportalens customer_*.read. Den gamla koden bryr sig inte om de nya
-- scopen och databasen kontrollerar inte scopenamn, så att lägga till dem först
-- är ofarligt och ger inget avbrott för befintliga partnernycklar.
-- Varför inte en migration: en ny migrationssvans kräver en ny typfångst hos
-- DB-producenten, och kön står efter Ediels DB176.
--
-- Vilka nycklar: partnerklienter är nycklar som har ett partner_*-skrivscope eller
-- webhookscope, ELLER som har gjort ett lyckat anrop mot /api/partner/ de senaste
-- 90 dagarna (nycklar som bara läser). Varje customer_*.read de hade ges som
-- motsvarande partner_*.read. Hemsidans och kundportalens scope ändras inte.
-- Återkallade och borttagna nycklar rörs inte.

-- Steg 1 (torrkörning): visa vilka nycklar som får nya scope. Inget ändras.
with mapping(customer_scope, partner_scope) as (
  values
    ('customer_profile.read', 'partner_customers.read'),
    ('customer_sites.read', 'partner_sites.read'),
    ('customer_contracts.read', 'partner_contracts.read'),
    ('customer_power_of_attorney.read', 'partner_power_of_attorney.read'),
    ('customer_invoices.read', 'partner_invoices.read'),
    ('customer_metering.read', 'partner_metering.read')
),
partner_clients as (
  select c.id, c.company_id, c.name, c.scopes
  from public.integration_api_clients c
  where c.deleted_at is null and c.revoked_at is null
    and (
      c.scopes && array[
        'partner_contracts.write', 'partner_customers.write', 'partner_sites.write',
        'partner_power_of_attorney.write', 'partner_webhooks.manage'
      ]::text[]
      or exists (
        select 1 from public.integration_api_requests r
        where r.api_client_id = c.id
          and r.route like '/api/partner/%'
          and r.status_code between 200 and 299
          and r.created_at > now() - interval '90 days'
      )
    )
)
select pc.company_id, pc.id, pc.name,
  array(
    select m.partner_scope from mapping m
    where (m.customer_scope = any(pc.scopes) or 'customer_portal.read' = any(pc.scopes))
      and not (m.partner_scope = any(pc.scopes))
    order by 1
  ) as scopes_to_add
from partner_clients pc
order by pc.company_id, pc.name;

-- Steg 2: ge scopen. Kör i en transaktion och jämför antalet rader med steg 1.
with mapping(customer_scope, partner_scope) as (
  values
    ('customer_profile.read', 'partner_customers.read'),
    ('customer_sites.read', 'partner_sites.read'),
    ('customer_contracts.read', 'partner_contracts.read'),
    ('customer_power_of_attorney.read', 'partner_power_of_attorney.read'),
    ('customer_invoices.read', 'partner_invoices.read'),
    ('customer_metering.read', 'partner_metering.read')
),
partner_clients as (
  select c.id, c.scopes
  from public.integration_api_clients c
  where c.deleted_at is null and c.revoked_at is null
    and (
      c.scopes && array[
        'partner_contracts.write', 'partner_customers.write', 'partner_sites.write',
        'partner_power_of_attorney.write', 'partner_webhooks.manage'
      ]::text[]
      or exists (
        select 1 from public.integration_api_requests r
        where r.api_client_id = c.id
          and r.route like '/api/partner/%'
          and r.status_code between 200 and 299
          and r.created_at > now() - interval '90 days'
      )
    )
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
