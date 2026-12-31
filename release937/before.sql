begin read only;
with expected(procedure_name,expected_hash) as (values 
('gridex_ediel_transport.mutate_v1(jsonb)','7269362fbc307010126ca3fd52149bca45609b73f5912042d5268f4a2b9d7d25'),
('gridex_outbound_dispatch.mutate_v1(jsonb)','e83326283dbc8e9e9d76bb38bf52214fb2d787022e7b42bf9173e05ad16083e6'),
('public.gridex_apply_actor_auto_send_readiness(uuid)','a101ed0563d423c661b2d94f3c21a0d7dd34c3554c8c62285bb5406b0e94e841'),
('public.ediel_verify_registry_grid_owner_v1(uuid,uuid)','8dcb62d8af0fc25076bbabf92bd849148b4e7d6d935df3fc3b71ceba071befb6'),
('public.ediel_verify_imported_grid_owners_v1(uuid,uuid,boolean,text)','f971ff051cf7d07e881288d26c51df1229a760e121b99d5ebf26764032139eb5'))
select count(p.oid) present, count(*) filter (where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=e.expected_hash) matching, array_agg(e.procedure_name) filter(where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from e.expected_hash) differs,
(select count(*) from supabase_migrations.schema_migrations where name ~ '792(4[2-9]|5[0-46-9]|6[0-9])') later_names,
to_regclass('gridex_registry_import.publication_plans') is not null as plans,
to_regclass('gridex_certificate_trust.ca_root_decisions') is not null as roots, 
(select count(*) from public.ediel_outbox where sent_at is null) as unsent
from expected e left join pg_proc p on p.oid=to_regprocedure(e.procedure_name);
rollback;
