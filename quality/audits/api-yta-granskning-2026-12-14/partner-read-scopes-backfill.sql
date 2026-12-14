-- Runbook, inte en migration: körs en gång per miljö av ordinarie DB-ansvarig efter att
-- PR #1468 är driftsatt. Ger befintliga partnernycklar de nya partner_*.read-scopen.
-- Idempotent. Lades inte som migration eftersom en ny migrationssvans kräver en ny
-- typfångst som hör till DB-producenten.
-- Partner reads now require dedicated partner_*.read scopes instead of the
-- customer portal customer_*.read scopes. Partner clients (any partner_* write
-- or webhook scope) keep the read access they had: each customer_*.read they
-- held is granted as the matching partner_*.read. Customer portal scopes are
-- left unchanged, so portal access is not affected. Forward-only, idempotent.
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
  where c.scopes && array[
    'partner_contracts.write', 'partner_customers.write', 'partner_sites.write',
    'partner_power_of_attorney.write', 'partner_webhooks.manage'
  ]::text[]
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
set scopes = g.scopes
from granted g
where c.id = g.id
  and not (c.scopes @> g.scopes and g.scopes @> c.scopes);
