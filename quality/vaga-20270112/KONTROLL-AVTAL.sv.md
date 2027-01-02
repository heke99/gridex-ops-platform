# Kontroll: bolagets ansvariga skapar och skickar avtal

Migrering: `20270120680760_company_admin_contract_authoring.sql`. Den lägger bara till rader och byter ut
rollprofilen. Kontrollsumman finns i `scripts/migration-history-manifest.additions.json`.

Båda frågorna läser bara.

## Före

```sql
with rader as (
  select coalesce(rp.role_key, r.key) role_key, coalesce(rp.permission_key, p.key) permission_key, rp.effect
  from public.role_permissions rp
  left join public.roles r on r.id = rp.role_id
  left join public.permissions p on p.id = rp.permission_id
)
select role_key, permission_key, effect
from rader
where role_key in ('owner', 'company_admin', 'pricing_manager', 'super_admin')
  and permission_key in ('contracts.read', 'contracts.write', 'contracts.create', 'contracts.create_version',
    'contracts.edit_draft', 'contracts.publish', 'pricing.read', 'pricing.write', 'pricing.publish')
order by 1, 2;
```

Spara svaret. En rad med `deny` för `owner` eller `company_admin` står kvar efter migreringen och ska i så fall
tas upp med ägaren, för då får rollen inte den rätten.

## Efter: ska ge noll rader

```sql
with rader as (
  select coalesce(rp.role_key, r.key) role_key, coalesce(rp.permission_key, p.key) permission_key, rp.effect
  from public.role_permissions rp
  left join public.roles r on r.id = rp.role_id
  left join public.permissions p on p.id = rp.permission_id
), wanted(role_key, permission_key) as (
  select r, p from unnest(array['owner', 'company_admin']) r,
    unnest(array['contracts.read', 'contracts.write', 'contracts.create', 'contracts.create_version',
      'contracts.edit_draft', 'contracts.publish', 'contracts.request_signature',
      'pricing.read', 'pricing.write', 'pricing.publish']) p
  union all
  select 'pricing_manager', p from unnest(array['contracts.create', 'contracts.create_version', 'contracts.edit_draft']) p
  union all select 'super_admin', 'contracts.create'
)
select 'saknas' as fel, w.role_key, w.permission_key from wanted w
where not exists (select from rader x
  where x.role_key = w.role_key and x.permission_key = w.permission_key and x.effect = 'allow')
union all
select 'ska inte finnas', x.role_key, x.permission_key from rader x
where x.effect = 'allow'
  and ((x.role_key in ('customer_service_agent', 'customer_service_manager')
      and x.permission_key in ('contracts.create', 'contracts.create_version', 'contracts.edit_draft', 'contracts.publish', 'pricing.write', 'pricing.publish'))
    or (x.role_key in ('owner', 'company_admin')
      and x.permission_key in ('contracts.publish.website', 'contracts.publish.api', 'contracts.permissions.manage')));
```

## Efter 680761: rätten prövas i det valda bolaget

`20270120680761_contract_permission_per_company.sql` byter kontrollen i alla funktioner som skapar, ändrar,
publicerar eller prissätter avtal. Migreringen avbryts utan ändring om en funktion ser annorlunda ut än väntat.

Ska ge noll rader:

```sql
select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosrc ~ 'gridex_assert_contract_permission\s*\(';
```

Ska ge `false`: bolagsansvarig får som förut inte dela ut rollen prisgodkännare.

```sql
select 'pricing.publish' = any(public.gridex_staff_role_profile_v1('company_admin'));
```

## Efter 680762: kundtjänst registrerar nya kunder

`20270120680762_customer_service_registers_customers.sql` lägger till rätten `customers.register`. Ska ge noll rader:

```sql
with rader as (
  select coalesce(rp.role_key, r.key) role_key, coalesce(rp.permission_key, p.key) permission_key, rp.effect
  from public.role_permissions rp
  left join public.roles r on r.id = rp.role_id
  left join public.permissions p on p.id = rp.permission_id
)
select 'saknas' as fel, r.key from public.roles r
where r.key in ('customer_service_agent', 'customer_service_manager', 'company_admin', 'owner') and r.is_active
  and not exists (select from rader x where x.role_key = r.key and x.permission_key = 'customers.register' and x.effect = 'allow')
union all
select 'ska inte finnas: ' || x.permission_key, x.role_key from rader x
where x.role_key = 'customer_service_agent' and x.effect = 'allow'
  and x.permission_key in ('customers.write', 'customers.erasure.execute', 'contracts.create', 'contracts.edit_draft', 'contracts.publish',
    'pricing.write', 'pricing.publish', 'users.write', 'partner_exports.write');
```

## I appen

1. Logga in som bolagsansvarig. Öppna Avtal. Skapa ett avtal och välj Kontrollera och ta i bruk.
2. Registrera en provkund. Avtalet ska gå att välja.
3. En person med olika roller i två bolag ska bara kunna skapa avtal i det bolag där rollen ger rätten.
4. Logga in som kundtjänst. Registrera en privatkund och ett företag med avtal från prislistan. Fälten för eget pris ska inte synas.
5. Öppna en webbansökan utan kund som kundtjänst. "Skapa kund från ansökan" ska ge en ny kund. Finns kunden eller anläggningen redan ska inget ändras.
6. Öppna Avtal som kundtjänst. Formuläret för nytt avtal ska inte synas.

Skicka inget till en riktig kund vid kontrollen.

## Tillbaka

En ny migrering tar bort raderna och lägger tillbaka den förra rollprofilen och den förra kontrollen. Avtal som redan har skapats påverkas inte.
