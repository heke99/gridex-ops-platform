-- Fictional rows for testing only in a local in-memory database.
alter table companies add lifecycle_status text default 'active',add suspended_at timestamptz;
alter table customers add customer_number text default 'CU-1';
alter table customer_contracts add requested_start_date date, add contract_product_version_id uuid default @614,
 add lifecycle_stage text,add updated_by uuid,add updated_at timestamptz, add terms_version text default 't1';
alter table customer_contract_signature_requests alter id set default gen_random_uuid(),alter created_at set default now();
alter table communication_logs alter channel set default 'email',add sender_email text,add reply_to_email text,add provider text,
 add customer_number text,add sender_mode text,add from_name text,add domain_verified_at timestamptz,add template_version text,add complained_at timestamptz;
alter table tenant_email_outbox alter attachments set default '[]'::jsonb,add reply_to_email text,add max_attempts integer,
 add next_attempt_at timestamptz,add branding_snapshot jsonb,add locked_at timestamptz,add locked_by text,add updated_at timestamptz default now(),
 add failure_reason text,add blocked_reason text,add blocked_at timestamptz,add company_status_snapshot text;
create table gridex_tenant_email_dispatch_readiness_v(company_id uuid,event_key text,enabled boolean,
 template_active boolean,can_send boolean,domain_status text,sender_email text);
insert into gridex_tenant_email_dispatch_readiness_v values(@1,'contract.confirmation_sent',true,true,true,'verified','test@example.invalid');
create table company_email_templates(id uuid primary key default gen_random_uuid(),company_id uuid,template_key text,
 name text,subject text,body_html text,body_text text,language text,is_active boolean,updated_at timestamptz);
create table email_event_rules(company_id uuid,event_key text,template_key text,enabled boolean,updated_at timestamptz);
create table contract_publication_versions(id uuid,contract_publication_id uuid,contract_product_version_id uuid,
 price_plan_version_id uuid,legal_bundle_version_id uuid,status text,locked_at timestamptz);
insert into contract_publication_versions values(@610,@620,@614,@611,@612,'published',now());
create table contract_publications(id uuid,assignment_id uuid);
insert into contract_publications values(@620,@621);
create table tenant_contract_assignments(id uuid,company_id uuid);
insert into tenant_contract_assignments values(@621,@1);
create table contract_product_versions(id uuid,status text,locked_at timestamptz);
insert into contract_product_versions values(@614,'approved',now());
create table price_plan_versions(id uuid,status text,locked_at timestamptz);
insert into price_plan_versions values(@611,'published',now());
create table legal_bundle_versions(id uuid,status text,locked_at timestamptz,unresolved_variables text[]);
insert into legal_bundle_versions values(@612,'published',now(),'{}');
create table legal_bundle_version_documents(legal_bundle_version_id uuid);
insert into legal_bundle_version_documents values(@612);
create table contract_price_snapshots(id uuid,contract_id uuid,company_id uuid,snapshot_hash text);
insert into contract_price_snapshots values(@613,@601,@1,repeat('7',64));
-- Local dependencies only. No operational permissions or archive work.
create schema extensions;
create function extensions.digest(bytea,text) returns bytea language sql as $$select sha256($1) where $2='sha256'$$;
create function public.gridex_assert_contract_permission(uuid,text) returns void language plpgsql as $$
begin if ($1=@604 and $2='contracts.create') is not true then raise exception 'test_permission';end if; end $$;
create function public.ediel_require_contract_records_available_v1(uuid,uuid) returns void language plpgsql as $$
begin if ($1=@1 and $2=@601) is not true then raise exception 'test_archive';end if;end $$;
create function public.gridex_record_customer_contract_event_v1(uuid,uuid,uuid,text,timestamptz,text,jsonb,uuid,uuid,text)
 returns jsonb language sql as $$select '{}'::jsonb$$;
create unique index synthetic_command_key on customer_contract_signature_requests (company_id, (metadata->>'signature_command_key')) where metadata ? 'signature_command_key';
