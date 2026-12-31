-- Role evidence uses the export's two synthetic attestation identifiers only. No expected values are read from events.
insert into gridex_ediel_readiness.production_attestations(id,company_id,actor_role,message_family,attested_by,identity,attested_at)
 select (split_part(a#>>array['expected',k,'evidenceReference'],':',2))::uuid,sid(1),k,'PRODAT',sid(78),
 '{"approvalFormVersion":2,"legalEdielId":"88881"}'::jsonb,(a#>>array['expected',k,'approvedAt'])::timestamptz
 from run cross join unnest(array['supplier','esco']) x(k);
insert into public.ediel_actor_settings values (sid(10),sid(1),'production',true,'88881','88881','supplier'),
 (sid(11),sid(1),'production',true,'88881','88881','energy_service_company');
insert into public.ediel_mailboxes values(sid(82),null,'production',true,true,'sender@example.invalid');
insert into public.ediel_certificates values(sid(81),sid(1),now()-interval '1 day',now()+interval '1 day');
insert into public.platform_actor_routes(id,actor_id,environment,is_verified,status,auto_send_allowed,message_family,communication_address,party_id,interchange_party_id,subaddress,registry_market)
 select sid(90),sid(91),'production',true,'active',true,'PRODAT','owner@example.invalid','54321','54321',sub,'EL' from run;
insert into gridex_registry_import.route_market_current values(sid(90),repeat('a',64));
insert into gridex_registry_import.route_market_sources select r.id,r.actor_id,'EL',repeat('a',64),gridex_registry_import.route_tuple_v1(r) from public.platform_actor_routes r;
insert into public.communication_routes select sid(i),sid(1),case when i<22 then 'production' end,case when i<22 then 'owner@example.invalid' end,
 true,'{"materialized_from":"platform_actor_routes"}',case when i<22 then sid(92) end,
 case when i=20 then 'customer_masterdata' when i=21 then 'metering_access' else 'supplier_switch' end
 from generate_series(20,23)i;
with draft as (
 select i,case when i=1 then 'esco' else 'supplier' end role,case when i=0 then 'Z01' end code,
 sid(case when i=1 then 11 else 10 end) setting from generate_series(0,3)i
), proofs as (
 select d.*,cr.route_scope,cr.target_email,jsonb_build_object('platform_actor_route_id',sid(90),'platform_market_actor_id',sid(91),
 'sender_settings_id',setting,'message_code',code,'sourceSha256',repeat('a',64),'owner',sid(92),'scope',cr.route_scope,
 'attestation','intyg:'||att.id::text,'senderProof','{"synthetic":true}'::jsonb,'receiverScope',repeat('e',64),'receiverFingerprint',repeat('c',64))proof
 from draft d join public.communication_routes cr on cr.id=sid(20+i)
 join gridex_ediel_readiness.production_attestations att on att.actor_role=d.role
)
insert into public.ediel_route_profiles select sid(case when i<2 then 30+i else 43+i end),sid(1),sid(20+i),i::text,7,
 'production',true,true,false,true,'shadow',false,
 case when i=0 then (proof-'attestation')||jsonb_build_object('verifiedGridOwnerProof',proof,'preparedForApproval',true)
  when i=1 then proof||'{"preparedForApproval":true}' else '{}'::jsonb end,
 '88881',case when i<2 then '54321' end,null,case when i<2 then sid(81) end,
 case when i=1 then '23-DGI-PRODAT' else '23-DDQ-PRODAT' end,'PRODAT',setting,
 case when i<2 then 'fixed_counterparty' else 'selected_metering_point_grid_owner' end,true,true,'smime','required_encrypted',false,'approved',
 target_email,target_email,case when i<2 then sub end,code,sid(82),'sender@example.invalid','88881',null,null,case when i<2 then sub end,null,null
 from proofs cross join run;
insert into public.audit_logs select company_id,sid(78),'ediel_route_profile',id::text,'verified_grid_owner_route_prepared',
 jsonb_build_object('preparedVersion',route_version,'preparation',coalesce(metadata->'verifiedGridOwnerProof',metadata-'preparedForApproval'))
 from public.ediel_route_profiles where metadata->'preparedForApproval'='true';
insert into public.synthetic_candidates select actor_role,jsonb_build_object('company',sid(1),'approver',sid(78),'live',false,'role',actor_role,
 'family','PRODAT','setting',sid(10+i),'prepared',sid(30+i),'version',7,'registry',sid(90),'owner',sid(92),'actor',sid(91),
 'senderProof','{"synthetic":true}'::jsonb,'attestation','intyg:'||id::text,'sender','88881','receiver','54321','mailbox','sender@example.invalid',
 'address','owner@example.invalid','senderSubaddress',null,'subaddress',sub,'code',case when i=0 then 'Z01' end,
 'codes',case when i=0 then '["Z01","Z03"]'::jsonb else '["Z13","Z18"]'::jsonb end,'receiverScopes',jsonb_build_object(sid(81)::text,repeat('e',64)))
 from (select *,case when actor_role='supplier' then 0 else 1 end i from gridex_ediel_readiness.production_attestations) x cross join run;
