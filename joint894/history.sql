do $$
declare
 actor uuid:=gen_random_uuid(); plan uuid:=gen_random_uuid(); decision uuid:=gen_random_uuid();
 proposal uuid:=gen_random_uuid(); preview uuid:=gen_random_uuid(); ui uuid:=gen_random_uuid(); run_id uuid:=gen_random_uuid();
 source_hash text:=repeat('1',64); snapshot_hash text:=repeat('2',64); plan_hash text:=repeat('3',64); records_hash text:=repeat('4',64);
 effects jsonb:=jsonb_build_array(jsonb_build_object('version',4,'previousElectricityHolds',
   jsonb_build_object('newSha256',source_hash,'stops','[{"address":"old@example.invalid"}]'::jsonb),
   'legacyAutoHolds','[{"address":"legacy@example.invalid","reason":"legacy_market_unverified","before":{"status":"active"},"after":{"status":"needs_review","autoSend":false}}]'::jsonb));
 h text:=encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',actor,preview,source_hash,snapshot_hash,plan_hash,records_hash,effects)::text,'UTF8')),'hex');
begin
 insert into gridex_registry_import.electricity_sources values(plan,actor,now()-interval '4 days',now());
 insert into gridex_registry_import.publication_plans values(plan,decision);
 insert into gridex_registry_import.xml_file_decisions values(decision,actor,now()-interval '4 days',now()-interval '3 days',preview,source_hash,snapshot_hash,plan_hash);
 insert into gridex_registry_import.write_decisions values(decision,actor,proposal,now()-interval '2 days');
 insert into gridex_registry_import.write_previews values(proposal,preview,records_hash,effects,h,now()-interval '3 days');
 insert into gridex_registry_import.batches values(source_hash,records_hash,actor,'companies_xml',now()-interval '1 day',ui,run_id);
 insert into public.audit_logs values(null,actor,'platform_actor_import_run',ui::text,'registry_electricity_source_committed',
   jsonb_build_object('previewId',preview,'decisionId',decision,'planId',plan,'bindingSha256',h,'sourceSha256',source_hash,'recordsSha256',records_hash,'importRunId',run_id));
end $$;
