-- Fixture only. No outbound delivery, addresses or real identities.
create schema auth;
create schema extensions;
create schema gridex_contract_source_intake;
create function auth.role() returns text language sql as $$select 'service_role'$$;
create function extensions.digest(bytea,text) returns bytea language sql as $$select case when $2='sha256' then sha256($1) end$$;
create function public.ediel_require_contract_records_available_v1(uuid,uuid) returns void language plpgsql as $$begin end$$;
create function public.gridex_legacy_legal_type_for_module(text) returns text language sql as $$select $1$$;
create function public.gridex_get_customer_contract_signature_receipt_v1(text) returns jsonb language sql as $$select '{}'::jsonb$$;
create function public.gridex_record_customer_contract_event_v1(uuid,uuid,uuid,text,timestamptz,text,jsonb,uuid,uuid,text) returns jsonb language sql as $$select '{}'::jsonb$$;
create function public.gridex_supplier_switch_power_of_attorney_v1(uuid,uuid,timestamptz) returns uuid language sql as $$select null::uuid$$;
create unique index accept_once on customer_contract_acceptances(customer_contract_id,acceptance_sha256);
create unique index evidence_once on customer_contract_evidence(customer_contract_id,evidence_type,evidence_sha256);
insert into companies(id,is_active,lifecycle_status) values(@1,true,'active');
insert into customers(id,company_id,customer_type,full_name) values(@2,@1,'private','Provkund');
insert into contract_price_snapshots(id,company_id,contract_id,snapshot_hash) values(@4,@1,@3,repeat('a',64));
insert into contract_publication_versions(id,contract_publication_id,contract_product_version_id,price_plan_version_id,legal_bundle_version_id,status,locked_at) values(@5,@6,@7,@8,@9,'published',now());
insert into contract_publications(id,assignment_id) values(@6,@10);
insert into tenant_contract_assignments(id,company_id) values(@10,@1);
insert into contract_product_versions(id,status,locked_at,power_of_attorney_required) values(@7,'approved',now(),false);
insert into price_plan_versions(id,status,locked_at) values(@8,'published',now());
insert into legal_bundle_versions(id,status,locked_at,unresolved_variables) values(@9,'published',now(),'{}');
insert into legal_bundle_version_documents(id,legal_bundle_version_id,module_key,title,template_version,content_sha256)
 values (@11,@9,'terms','Provavtal','V-2026',repeat('c',64));
create role service_role;
create schema gridex_ediel_readiness;
create schema gridex_unsigned_contract_revision;
create table gridex_unsigned_contract_revision.price_revisions(
 snapshot_id uuid,company_id uuid,customer_id uuid,contract_id uuid,price_plan_version_id uuid,original_snapshot_id uuid
);
-- No real rights or admissions. Variants below exercise rejection and waiting.
create function public.gridex_assert_contract_permission(uuid,text) returns void language plpgsql as $$
begin
 if $1 is distinct from @13::uuid or $2 is distinct from 'contracts.create' then raise exception 'fixture_permission_missing'; end if;
end $$;
create function gridex_ediel_readiness.import_waits_v1(uuid,uuid,uuid,uuid,text,uuid) returns boolean language sql as $$
 select current_setting('fixture.wait',true) is not distinct from 'yes'
$$;
create function gridex_ediel_readiness.contract_waits_v1(uuid,uuid) returns boolean language sql as $$select false$$;
create unique index prior_import on customer_contract_documents(customer_contract_id,document_type,document_sha256);
alter table customer_contract_documents alter column id set default @17::uuid;
alter table customer_contracts alter column contract_version set default 'v1';
alter table customer_contracts alter column contract_version set not null;
update contract_price_snapshots set customer_id=@2,price_plan_id=@14,price_book_id=@15,
 price_plan_version_id=@8,snapshot_quality='canonical',snapshot_schema_version='gridex_contract_pricing_v6_selection',
 base_price_components_snapshot='[]',price_components_snapshot='[]',valid_from=current_date,
 source='customer_intake',
 snapshot_json=jsonb_build_object('snapshot_schema','gridex_contract_pricing_v6_selection','contract_publication_version_id',@5,
   'contract_product_version_id',@7,'price_plan_version_id',@8,'legal_bundle_version_id',@9,
   'price_components_snapshot','[]'::jsonb,'base_price_components_snapshot','[]'::jsonb);
update contract_price_snapshots set snapshot_hash=encode(sha256(convert_to(snapshot_json::text,'UTF8')),'hex');
-- Omit contract_version, as in the catalog onboarding intake. The actual row helper
-- applies only the keys present in the input.
do $$begin
 perform public.gridex_insert_jsonb_row('public.customer_contracts'::regclass,
  jsonb_build_object('id',@3,'company_id',@1,'customer_id',@2,'status','pending_signature','source_type','catalog',
  'energy_direction','consumption','starts_at',current_date+31,'terms_version','V-2026','contract_price_snapshot_id',@4,
  'contract_publication_version_id',@5,'contract_product_version_id',@7,'price_plan_version_id',@8,
  'legal_bundle_version_id',@9,'price_plan_id',@14,'price_book_id',@15,
  'commercial_snapshot','{"offer":"synthetic"}'::jsonb,'legal_snapshot','{"terms":"V-2026"}'::jsonb,
  'price_snapshot',(select snapshot_json from contract_price_snapshots),
  'snapshot_hash',(select snapshot_hash from contract_price_snapshots)));
end $$;
insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,expires_at,recipient_email,token_hash,channel,metadata)
 values (@12,@1,@2,@3,clock_timestamp()+interval '1 hour','kund@example.invalid',repeat('a',64),'email','{}');
insert into customer_authorization_documents(id,company_id,customer_id,customer_contract_id,document_type,status,metadata,
   created_by,storage_bucket,file_path,mime_type,file_checksum,uploaded_at)
 values (@16,@1,@2,@3,'complete_agreement','active',jsonb_build_object('source','customer_intake','documentRole','signed_agreement',
   'declaredSignedDate',((now() at time zone 'Europe/Stockholm')::date-2)::text),
   @13,'synthetic','test/fixture.pdf','application/pdf',repeat('b',64),now());
