-- Small synthetic complement only. @N are fixed test UUIDs.
create schema gridex_protected_customers;
create table customer_protected_identities(company_id uuid,customer_id uuid,revoked_at timestamptz);
alter table customers add column merged_into_customer_id uuid, add column customer_type text,
 add column customer_reference text,add column personal_number text,add column identity_number text,
 add column org_number text,add column organization_number text,add column first_name text, add column last_name text,
 add column full_name text,add column name text,add column company_name text;
update customers set identity_number='synthetic-only',full_name='Synthetic';
alter table customer_sites add column protected_identity boolean default false, add column normalized_facility_id text;
update customer_sites set normalized_facility_id=repeat('0',18),grid_owner_id=@11 where id=@12;
create table metering_points(id uuid primary key,site_id uuid,customer_site_id uuid,company_id uuid,customer_id uuid,
 grid_owner_id uuid,normalized_metering_point_id text,product_direction text,is_test_data boolean);
insert into metering_points values(@600,@12,@12,@1,@9,@11,repeat('0',18),'consumption',false);
create table customer_contracts(id uuid primary key,company_id uuid,customer_id uuid,customer_contract_reference text,
 contract_version text default 'v1'::text not null,energy_direction text,customer_site_id uuid,site_id uuid,metering_point_id uuid,status text,
 signed_at timestamptz,signed_version text,signature_snapshot_sha256 text,signature_snapshot jsonb default '{}'::jsonb not null,contract_name text,
 contract_number text,offer_reference text,contract_publication_version_id uuid,price_plan_version_id uuid,
 legal_bundle_version_id uuid,contract_price_snapshot_id uuid);
insert into customer_contracts values(@601,@1,@9,'test',default,'consumption',@12,@12,@600,'pending_signature',
 null,null,null,default,'Test','C-1','offer',@610,@611,@612,@613);
alter table communication_logs add column contract_id uuid,add column event_key text,add column template_key text,
 add column subject text,add column channel text,add column status text,add column idempotency_key text,
 add column sent_at timestamptz,add column delivered_at timestamptz,add column bounced_at timestamptz,
 add column failed_at timestamptz,add column provider_message_id text,add column created_by uuid;
alter table tenant_email_outbox add column provider_idempotency_key text, add column text_body text;
create table customer_contract_signature_requests(id uuid primary key,company_id uuid,customer_id uuid,
 customer_contract_id uuid,token_hash text,recipient_email text,channel text,expires_at timestamptz,
 sent_at timestamptz,used_at timestamptz,revoked_at timestamptz,created_by uuid,created_at timestamptz,metadata jsonb);
do $fixture$
declare
 c customer_contracts;
 v jsonb; k text:='contract_signature_command:initial:'||@601;
 addr text:='recipient@example.invalid'; kind text:='contract.signature_requested';
 expiry timestamptz:=now()+interval '1 hour';
 marker text:=repeat('b',64); testpath text:='https://sign.example.invalid/sign/contract/'||marker;
begin
 select * into strict c from customer_contracts;
 v:=jsonb_build_object('contract_publication_version_id',c.contract_publication_version_id,
   'price_plan_version_id',c.price_plan_version_id,'legal_bundle_version_id',c.legal_bundle_version_id,
   'contract_price_snapshot_id',c.contract_price_snapshot_id);
 insert into communication_logs(id,company_id,customer_id,contract_id,metadata,recipient_email,event_key,
   template_key,subject,status,channel,idempotency_key,created_by)
 values(@602,@1,@9,c.id,v||jsonb_build_object('idempotency_key',k,'signature_request_id',@603,'contract_id',c.id,
   'signature_channel','internal','signature_expires_at',expiry),addr,kind,kind,'Test','queued','email',k,@604);
 update tenant_email_outbox set communication_log_id=@602,subject='Test',html_body='<a href="'||testpath||'">Test</a>',
   text_body=testpath,provider_idempotency_key='tenant-email:'||company_id::text||':'||id::text where id=@501;
 insert into customer_contract_signature_requests values(@603,@1,@9,c.id,encode(sha256(convert_to(marker,'UTF8')),'hex'),
   addr,'internal',expiry,now(),null,null,@604,now(),v||jsonb_build_object('contract_number',c.contract_number,
    'offer_reference',c.offer_reference,'signature_command_log_id',@602,'signature_command_outbox_id',@501,'signature_command_key',k,
    'signature_command_scope',jsonb_build_object('contractId',c.id,'customerId',@9,'actorId',@604,'channel','internal'),
    'signature_command_result',v||jsonb_build_object('ok',true,'company_id',@1,'customer_id',@9,'contract_id',c.id,
     'request_id',@603,'contract_name',c.contract_name,'contract_number',c.contract_number,'offer_reference',c.offer_reference,
     'recipient_email',addr,'channel','internal','status',c.status,'expires_at',expiry)));
end $fixture$;
alter table public.customer_contracts add column requested_start_date date;
