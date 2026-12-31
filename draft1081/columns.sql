begin read only;
select table_schema,table_name,string_agg(column_name,',') from information_schema.columns where ((table_schema='auth' and table_name in ('users','sessions')) or (table_schema='public' and table_name in ('admin_users','company_memberships','user_profiles','ediel_production_state'))) and not is_nullable='YES' and column_default is null group by 1,2;
select count(*) from auth.users;
select count(*) from public.ediel_production_state;
rollback;
