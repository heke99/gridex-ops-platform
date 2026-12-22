// The checks of scripts/sql/tenant-isolation-invariants.sql that a single new
// migration can break, restricted to the named public tables ($1 text[]):
// F-6 (classified; row level security on; a client-reachable tenant/mixed table
// carries a restrictive company guard for every command), F-8/F-10 (unique
// keys include company_id) and F-14 (no policy for a role without privileges).
export const TENANT_INVARIANT_BREACHES_SQL = `
  select t.name || ':unclassified' as breach from unnest($1::text[]) as t(name)
  where not exists (select 1 from public.platform_table_classification k where k.table_name = t.name)
  union all
  select c.relname || ':rls_disabled' from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where c.relname = any($1) and c.relkind = 'r' and not c.relrowsecurity
  union all
  select c.relname || ':no_restrictive_company_guard:' || cmd
  from public.platform_table_classification k join pg_class c on c.relname = k.table_name
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  cross join unnest(array['r','a','w','d']) as cmd
  where c.relname = any($1) and k.kind in ('tenant', 'mixed') and c.relkind = 'r'
    and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'company_id' and a.attnum > 0 and not a.attisdropped)
    and exists (select 1 from pg_roles r where r.rolname in ('anon', 'authenticated') and (has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE')
      or has_any_column_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE')))
    and not exists (select 1 from pg_policy p where p.polrelid = c.oid and not p.polpermissive and p.polcmd in (cmd, '*')
      and coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') like '%company_id%')
  union all
  select c.relname || ':unique_without_company:' || i.relname
  from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class c on c.oid = x.indrelid
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  join public.platform_table_classification k on k.table_name = c.relname and k.kind in ('tenant', 'mixed')
  where c.relname = any($1) and x.indisunique and not x.indisprimary and pg_get_indexdef(x.indexrelid) not like '%company_id%'
  union all
  select c.relname || ':inert_policy:' || pol.polname
  from pg_policy pol join pg_class c on c.oid = pol.polrelid join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where c.relname = any($1) and pol.polroles <> '{0}'::oid[]
    and not exists (select 1 from unnest(pol.polroles) as role_oid join pg_roles r on r.oid = role_oid
      where has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE')
        or has_any_column_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE'))
  order by 1`
