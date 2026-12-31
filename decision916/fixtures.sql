-- Supporting columns of the memory-only fixture. Never install externally.
create schema gridex_contract_source_intake;
alter table public.customer_contracts
 alter column contract_version type text using contract_version::text,
 alter column signed_version type text using signed_version::text,
 add column starts_at date, add column ends_at date,add column requested_start_mode text,
 add column withdrawal_requested_at timestamptz,add column ended_at timestamptz;
alter table public.customers add column archived_at timestamptz,add column anonymized_at timestamptz;
alter table public.customer_sites add column grid_area_code text,add column closed_at timestamptz;
alter table public.metering_points add column grid_owner_ediel_id text,add column grid_area_code text,
 add column archived_at timestamptz,add column closed_at timestamptz,
 add column metering_point_id text,add column meter_point_id text,add column ediel_metering_point_id text;
create table public.grid_owners(id uuid primary key,company_id uuid,ediel_id text,is_active boolean);
create table public.customer_addresses(customer_id uuid,company_id uuid,type text,is_active boolean,
 moved_in_at date,moved_out_at date,street_1 text,street_2 text,postal_code text,city text,country text);
alter table public.supplier_switch_requests add column grid_owner_id uuid,add column grid_owner_ediel_id text,
 add column requested_start_date date,add column customer_site_id uuid;
alter table public.ediel_message_intents add column business_process text,add column created_at timestamptz;
alter table public.ediel_messages add column receiver_ediel_id text,add column grid_owner_id uuid,
 add column raw_payload text,add column immutable_rendered_at timestamptz;
update public.customers set customer_type='company',company_name='Syntetiskt prov',org_number=repeat('9',10);
insert into public.customer_addresses select id,company_id,'registered',true,null,null,'Testgatan 1',null,'00000','Prov','SE' from public.customers;
update public.customer_sites set grid_owner_ediel_id='99988',grid_area_code='TST';
update public.metering_points set grid_owner_ediel_id='99988',grid_area_code='TST',
 metering_point_id=normalized_metering_point_id,ediel_metering_point_id=normalized_metering_point_id;
insert into public.grid_owners select distinct grid_owner_id,null::uuid,grid_owner_ediel_id,true from public.metering_points;
update public.customer_contracts set starts_at='2099-11-01',requested_start_date='2099-11-01',requested_start_mode='specific_date';
