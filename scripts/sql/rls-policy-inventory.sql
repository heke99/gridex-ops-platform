-- BL-004 RLS policy inventory (read-only, single SELECT, one jsonb document).
-- Sources: pg_catalog.pg_class, pg_namespace, pg_policies only. No customer data is read.
-- Scope: schema public. Policy command ALL is expanded to SELECT/INSERT/UPDATE/DELETE
-- for the overlap ranking, because an ALL policy is evaluated for every command.
-- Unwrapped detection: occurrences of the helper calls that are NOT directly preceded by
-- "select" (the init-plan wrapper) in qual / with_check, as normalised by pg_get_expr.
with pol as (
  select
    p.schemaname,
    p.tablename,
    p.policyname,
    p.permissive,
    p.roles,
    p.cmd,
    coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') as expr
  from pg_catalog.pg_policies p
  where p.schemaname = 'public'
),
pol_flags as (
  select
    pol.*,
    regexp_replace(
      pol.expr,
      'select\s+\(?\s*((public\.)?(gridex_can_read_company|gridex_can_write_company|gridex_user_is_platform_admin)\(|auth\.uid\()',
      '',
      'gi'
    ) as stripped
  from pol
),
pol_unwrapped as (
  select
    f.schemaname,
    f.tablename,
    f.policyname,
    f.cmd,
    array(
      select distinct lower(m[1])
      from regexp_matches(
        f.stripped,
        '(auth\.uid\(|gridex_can_read_company\(|gridex_can_write_company\(|gridex_user_is_platform_admin\()',
        'gi'
      ) as m
      order by 1
    ) as unwrapped_calls,
    (
      select count(*)
      from regexp_matches(
        f.stripped,
        '(auth\.uid\(|gridex_can_read_company\(|gridex_can_write_company\(|gridex_user_is_platform_admin\()',
        'gi'
      ) as m2
    ) as unwrapped_call_sites
  from pol_flags f
),
pol_unwrapped_hit as (
  select * from pol_unwrapped where unwrapped_call_sites > 0
),
unwrapped_by_table as (
  select
    tablename,
    count(*) as policies_with_unwrapped_calls,
    sum(unwrapped_call_sites) as unwrapped_call_sites,
    jsonb_agg(
      jsonb_build_object('policy', policyname, 'cmd', cmd, 'calls', to_jsonb(unwrapped_calls))
      order by policyname
    ) as policies
  from pol_unwrapped_hit
  group by tablename
),
unwrapped_top as (
  select * from unwrapped_by_table
  order by policies_with_unwrapped_calls desc, unwrapped_call_sites desc, tablename
  limit 50
),
pol_expanded as (
  select
    p.tablename,
    r.role_name,
    c.eff_cmd,
    p.policyname
  from pol p
  cross join lateral unnest(p.roles) as r(role_name)
  cross join lateral (
    select unnest(
      case when p.cmd = 'ALL'
        then array['SELECT', 'INSERT', 'UPDATE', 'DELETE']
        else array[p.cmd]
      end
    ) as eff_cmd
  ) c
  where p.permissive = 'PERMISSIVE'
),
overlap_groups as (
  select
    tablename,
    role_name,
    eff_cmd,
    count(*) as permissive_policies,
    array_agg(policyname order by policyname) as policy_names
  from pol_expanded
  group by tablename, role_name, eff_cmd
  having count(*) > 1
),
overlap_by_table as (
  select
    tablename,
    max(permissive_policies) as max_permissive_per_role_cmd,
    sum(permissive_policies) as sum_permissive_over_groups,
    count(*) as overlapping_groups,
    jsonb_agg(
      jsonb_build_object(
        'role', role_name,
        'cmd', eff_cmd,
        'permissive_policies', permissive_policies,
        'policies', to_jsonb(policy_names)
      )
      order by permissive_policies desc, role_name, eff_cmd
    ) as groups
  from overlap_groups
  group by tablename
),
overlap_top as (
  select * from overlap_by_table
  order by max_permissive_per_role_cmd desc, sum_permissive_over_groups desc, tablename
  limit 50
),
mp_by_table as (
  select tablename, count(*) as mp_policies
  from pol
  where policyname like 'gridex\_mp\_%' escape '\'
  group by tablename
),
rels as (
  select c.relname as tablename, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p')
    and not c.relispartition
),
pol_counts as (
  select tablename, count(*) as policies from pol group by tablename
),
role_counts as (
  select r.role_name, count(*) as policies
  from pol p cross join lateral unnest(p.roles) as r(role_name)
  group by r.role_name
),
cmd_counts as (
  select cmd, count(*) as policies from pol group by cmd
)
select jsonb_build_object(
  'schema', 'public',
  'generated_at', now(),
  'totals', jsonb_build_object(
    'policies', (select count(*) from pol),
    'tables_in_public', (select count(*) from rels),
    'tables_with_rls', (select count(*) from rels where rls_enabled),
    'tables_with_policies', (select count(*) from pol_counts),
    'permissive', (select count(*) from pol where permissive = 'PERMISSIVE'),
    'restrictive', (select count(*) from pol where permissive = 'RESTRICTIVE'),
    'per_role', coalesce((select jsonb_object_agg(role_name, policies order by role_name) from role_counts), '{}'::jsonb),
    'per_cmd', coalesce((select jsonb_object_agg(cmd, policies order by cmd) from cmd_counts), '{}'::jsonb)
  ),
  'overlapping_permissive_top50', jsonb_build_object(
    'tables_with_overlap', (select count(*) from overlap_by_table),
    'top', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'table', tablename,
          'max_permissive_per_role_cmd', max_permissive_per_role_cmd,
          'sum_permissive_over_groups', sum_permissive_over_groups,
          'overlapping_groups', overlapping_groups,
          'groups', groups
        )
        order by max_permissive_per_role_cmd desc, sum_permissive_over_groups desc, tablename
      )
      from overlap_top
    ), '[]'::jsonb)
  ),
  'unwrapped_helper_calls', jsonb_build_object(
    'policies', (select count(*) from pol_unwrapped_hit),
    'call_sites', coalesce((select sum(unwrapped_call_sites) from pol_unwrapped_hit), 0),
    'tables', (select count(*) from unwrapped_by_table),
    'top50_tables', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'table', tablename,
          'policies_with_unwrapped_calls', policies_with_unwrapped_calls,
          'unwrapped_call_sites', unwrapped_call_sites,
          'policies', policies
        )
        order by policies_with_unwrapped_calls desc, unwrapped_call_sites desc, tablename
      )
      from unwrapped_top
    ), '[]'::jsonb)
  ),
  'gridex_mp_policies', jsonb_build_object(
    'total', coalesce((select sum(mp_policies) from mp_by_table), 0),
    'tables', (select count(*) from mp_by_table),
    'per_table', coalesce((select jsonb_object_agg(tablename, mp_policies order by tablename) from mp_by_table), '{}'::jsonb)
  ),
  'rls_enabled_without_policy', coalesce((
    select jsonb_agg(r.tablename order by r.tablename)
    from rels r
    where r.rls_enabled and not exists (select 1 from pol_counts pc where pc.tablename = r.tablename)
  ), '[]'::jsonb),
  'public_tables_without_rls', coalesce((
    select jsonb_agg(r.tablename order by r.tablename)
    from rels r
    where not r.rls_enabled
  ), '[]'::jsonb)
) as rls_policy_inventory;
