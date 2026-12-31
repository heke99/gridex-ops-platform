 create schema gridex_production_settings;
 create function gridex_production_settings.order_terms_v1(uuid,timestamptz) returns jsonb language sql as $$select '{"payment_obligation":{"fixture":true}}'::jsonb$$;
 create function public.ediel_require_contract_records_available_v1(uuid,uuid) returns void language plpgsql as $$begin if $2<>@104 then raise exception 'unavailable';end if;end$$;
 create table customer_contract_signature_requests(id uuid,token_hash text,company_id uuid,customer_id uuid,customer_contract_id uuid,revoked_at timestamptz,used_at timestamptz,expires_at timestamptz,channel text,recipient_email text,metadata jsonb);
 create table legal_bundle_version_documents(id uuid,legal_bundle_version_id uuid,module_key text,title text,template_version text,content_sha256 text,rendered_body text,sort_order int);
