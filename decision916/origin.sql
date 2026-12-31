insert into public.supplier_switch_requests(company_id,id,customer_id,customer_contract_id,contract_id,lifecycle_blocked,site_id,metering_point_id,grid_owner_id,grid_owner_ediel_id,requested_start_date,customer_site_id,request_type)
 select r.company_id,'00000000-0000-4000-8000-000000000501',r.customer_id,r.id,r.id,false,r.site_id,p.id,p.grid_owner_id,p.grid_owner_ediel_id,r.starts_at,r.site_id,'switch'
 from public.customer_contracts r join public.metering_points p on p.id=r.metering_point_id where r.signed_at is not null;
insert into public.ediel_message_intents(company_id,id,supplier_switch_request_id,created_by,environment,direction,message_family,message_code,customer_id,customer_site_id,validation_status,business_process,created_at)
 select company_id,'00000000-0000-4000-8000-000000000502',id,'00000000-0000-4000-8000-000000000001','production','outbound','PRODAT','Z03',customer_id,site_id,'validated','supplier_switch',clock_timestamp()
 from public.supplier_switch_requests;
set local role service_role;
select public.gridex_register_z03_origin_v1(
 '00000000-0000-4000-8000-000000000100','00000000-0000-4000-8000-000000000104',
 '00000000-0000-4000-8000-000000000501','00000000-0000-4000-8000-000000000502',
 '00000000-0000-4000-8000-000000000001',false);
reset role;
insert into public.ediel_messages(id,company_id,environment,message_family,message_code,switch_request_id,intent_id,direction,customer_id,site_id,metering_point_id,grid_owner_id,receiver_ediel_id,raw_payload,immutable_payload_hash,immutable_rendered_at)
 select '00000000-0000-4000-8000-000000000503',w.company_id,'production','PRODAT','Z03',w.id,i.id,'outbound',w.customer_id,w.site_id,w.metering_point_id,w.grid_owner_id,w.grid_owner_ediel_id,
 'NOT AN EDIEL MESSAGE',encode(sha256(convert_to('NOT AN EDIEL MESSAGE','UTF8')),'hex'),clock_timestamp()
 from public.supplier_switch_requests w join public.ediel_message_intents i on i.supplier_switch_request_id=w.id;
