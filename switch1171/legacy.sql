update communication_routes set auth_config=auth_config-'sender_settings_id'-'sourceSha256' where route_scope='customer_masterdata';
update company_market_party_routes set metadata=metadata-'platform_market_actor_id'-'sourceSha256' where message_code='Z01';
insert into ediel_route_history(route_version,company_id,route_profile_id,snapshot)
select p.route_version-1,p.company_id,p.id,
 to_jsonb(p)||jsonb_build_object('production_mode','shadow','route_version',p.route_version-1,'metadata',
 (p.metadata||jsonb_build_object('preparedForApproval',true,'verifiedGridOwnerProof',
  p.metadata||jsonb_build_object('owner',cr.grid_owner_id,'environment','production','scope',cr.route_scope))))
from ediel_route_profiles p join communication_routes cr on cr.id=p.communication_route_id where p.message_code='Z01';
insert into audit_logs(company_id,entity_type,entity_id,action,metadata)
select al.company_id,al.entity_type,al.entity_id,'verified_grid_owner_route_prepared',al.metadata||jsonb_build_object(
 'preparation',h.snapshot#>'{metadata,verifiedGridOwnerProof}','preparedVersion',h.route_version,
 'relatedEvidence',encode(sha256(convert_to(jsonb_build_array(cr.auth_config,m.metadata)::text,'UTF8')),'hex'))
from audit_logs al join ediel_route_history h on h.route_profile_id::text=al.entity_id
join communication_routes cr on cr.id::text=h.snapshot->>'communication_route_id'
join company_market_party_routes m on m.route_profile_id=h.route_profile_id;
