-- Only used on the disposable schema behind cronHarness.
-- Keep the three original crash cases. Give all 20 companies 250 customers.
BEGIN;
SET LOCAL session_replication_role=replica;
CREATE TEMP TABLE owners67 AS
 SELECT n, gen_random_uuid() id, (70000+n)::text code FROM generate_series(1,150) n;
INSERT INTO grid_owners(id,name,ediel_id,environment,is_active,lifecycle_status,owner_code)
 SELECT id,'Prov '||n,code,'production',true,'active',code FROM owners67;
INSERT INTO companies(id,name,status,lifecycle_status,is_active,created_at,billing_automation_enabled,
  invoice_export_enabled,billing_provider_environment,invoice_export_target_system)
 SELECT gen_random_uuid(),'Extra '||n,'active','active',true,'2026-01-01',true,true,'test','file_export'
 FROM generate_series(4,20) n;
INSERT INTO billing_provider_connections(company_id,provider,environment,status)
 SELECT id,'file_export','test','active' FROM companies WHERE name LIKE 'Extra %';
INSERT INTO tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from)
 SELECT id,'production','electricity',true,'2026-01-01' FROM companies WHERE name LIKE 'Extra %';
INSERT INTO company_memberships(company_id,user_id,status,is_active,accepted_at,role_key)
 SELECT id,(SELECT user_id FROM admin_users LIMIT 1),'active',true,'2026-01-01','operations'
 FROM companies WHERE name LIKE 'Extra %';
INSERT INTO user_permissions(company_id,user_id,permission_id,permission_key,effect,status,is_active)
 SELECT c.id,(SELECT user_id FROM admin_users LIMIT 1),p.id,p.key,'allow','active',true
 FROM companies c CROSS JOIN permissions p WHERE c.name LIKE 'Extra %';
INSERT INTO company_capabilities(company_id,capability_code,enabled,readiness_status)
 SELECT id,'email_outbound',true,'ready' FROM companies WHERE name LIKE 'Extra %';
INSERT INTO customers(id,company_id,customer_type,full_name,customer_number,status)
 SELECT gen_random_uuid(),c.id,'private','Prov','LAST-'||n,'active' FROM companies c
 CROSS JOIN LATERAL generate_series(1,250-(select count(*)::int from customers k where k.company_id=c.id)) n;
CREATE TEMP TABLE points67 AS
 WITH numbered AS (SELECT id,company_id,row_number() over(order by id) n FROM customers)
 SELECT k.id customer,k.company_id,gen_random_uuid() site,gen_random_uuid() point,
        (735123450000000000+k.n)::text facility,g.id owner_id,g.code
 FROM numbered k JOIN owners67 g ON g.n=1+(k.n-1)%150;
INSERT INTO customer_sites(id,company_id,customer_id,site_name,facility_id,site_type,status,grid_owner_id)
 SELECT site,company_id,customer,'Prov',facility,'consumption','active',owner_id FROM points67;
INSERT INTO metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id,site_facility_id,
 ediel_metering_point_id,status,measurement_type,product_direction,grid_area_code,grid_owner_ediel_id,grid_owner_id)
 SELECT point,company_id,customer,site,facility,facility,facility,facility,'active','consumption','consumption','TES',code,owner_id FROM points67;
INSERT INTO customer_supply_periods(id,company_id,customer_id,metering_point_id,status,start_date,source)
 SELECT gen_random_uuid(),company_id,customer,point,'active','2026-01-01','synthetic' FROM points67;
COMMIT;
ANALYZE;
