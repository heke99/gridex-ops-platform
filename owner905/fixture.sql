-- Only for the disposable, network-isolated synthetic database.
create or replace function auth.role() returns text language sql as $$select current_setting('fixture.claim')$$;
create or replace function public.gridex_is_current_session_allowed() returns boolean language sql as $$select current_setting('fixture.active')::boolean$$;
create table gridex_ediel_readiness.manual_contact_technical_addresses_v1(address text);
create table public.grid_owner_contact_channels(id uuid primary key,company_id uuid,grid_owner_id uuid,channel_type text,email text,
   source text,is_enabled boolean,is_verified boolean,verified_at timestamptz);
alter table public.grid_owner_information_requests add column recipient_email text,
   add column recipient_verified_at timestamptz,add column recipient_contact_channel_id uuid;
alter table public.tenant_email_outbox add column communication_log_id uuid;
insert into public.companies values('00000000-0000-4000-8000-000000000002',true,false,'active','production','{}',false,'{}');
insert into public.customers values('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000002','recipient@example.invalid');
insert into public.grid_owner_contact_channels values('00000000-0000-4000-8000-000000000550',null,'00000000-0000-4000-8000-000000000011',
 'facility_information_request','owner@example.invalid','manual_admin',true,true,now());
update public.grid_owner_information_requests set recipient_email='owner@example.invalid',recipient_verified_at=now(),
 recipient_contact_channel_id='00000000-0000-4000-8000-000000000550';
insert into public.tenant_email_outbox(id,company_id,customer_id,status,email_type,to_email,subject,html_body,attachments)
 values('00000000-0000-4000-8000-000000000501','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000009',
 'queued','contract.signature_requested','recipient@example.invalid','PRIVATE','PRIVATE','[]'),
 ('00000000-0000-4000-8000-000000000502','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000023',
 'queued','contract.signature_requested','recipient@example.invalid','PRIVATE','PRIVATE','[]');
insert into public.manual_email_outbox(id,company_id,status,request_id,to_email,subject,body_html,attachments,actual_recipient_email,external_delivery,recipient_resolution)
 values('00000000-0000-4000-8000-000000000503','00000000-0000-4000-8000-000000000001','queued','00000000-0000-4000-8000-000000000010',
 'owner@example.invalid','PRIVATE','PRIVATE','[]','owner@example.invalid',true,
 '{"resolution_mode":"real_grid_owner_contact","recipient_contact_channel_id":"00000000-0000-4000-8000-000000000550",
 "actual_grid_owner_contact_email":"owner@example.invalid","selected_to_email":"owner@example.invalid","contact_channel_type":"facility_information_request"}');
