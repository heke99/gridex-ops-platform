begin read only;
with expected(procedure_name,expected_hash) as (values 
('gridex_ediel_transport.mutate_v1(jsonb)','a9e1ac4f4c8b2ba37c9f615e48f41e7b111989322acd84c124e27005044fefda'),
('gridex_outbound_dispatch.mutate_v1(jsonb)','2f22928266dab27a7da0666b19b1077156ff00727685bc84cec7600fc97a72c6'),
('public.gridex_apply_actor_auto_send_readiness(uuid)','2137e0c3e181a029bec5c85223b54e3debf148b6e1db040c0b4176a447970ac9'),
('public.ediel_verify_registry_grid_owner_v1(uuid,uuid)','adee532264fb5f8c82f178682c840a7328f82e423a75422f0f0e0d1f3097a35a'),
('public.ediel_verify_imported_grid_owners_v1(uuid,uuid,boolean,text)','40298dabbf129bf495907a49d3c8184e76a0363df32e3c033b62194d5252b3ae'))
select count(p.oid) present, count(*) filter (where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=e.expected_hash) matching, array_agg(e.procedure_name) filter(where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from e.expected_hash) differs,
(select count(*) from supabase_migrations.schema_migrations where name ~ '792(4[2-9]|5[0-46-9]|6[0-9])') later_names,
to_regclass('gridex_registry_import.publication_plans') is not null as plans,
to_regclass('gridex_certificate_trust.ca_root_decisions') is not null as roots, 
(select count(*) from public.ediel_outbox where sent_at is null) as unsent
from expected e left join pg_proc p on p.oid=to_regprocedure(e.procedure_name);
rollback;
