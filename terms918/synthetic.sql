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
insert into customer_contracts(id,company_id,customer_id,status,energy_direction,starts_at,terms_version,contract_version,contract_price_snapshot_id,contract_publication_version_id,contract_product_version_id,price_plan_version_id,legal_bundle_version_id)
 values (@3,@1,@2,'pending_signature','consumption',current_date+31,'V-2026','AVTAL.2027',@4,@5,@7,@8,@9);
insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,expires_at,recipient_email,token_hash,channel,metadata)
 values (@12,@1,@2,@3,clock_timestamp()+interval '1 hour','kund@example.invalid',repeat('a',64),'email','{"accepted_order":{"payment_obligation":{"accepted":true}}}');
