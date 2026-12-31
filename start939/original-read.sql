CREATE FUNCTION public.gridex_get_customer_contract_signature_receipt_v1(p_token_hash text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
declare
  v_request public.customer_contract_signature_requests%rowtype;
  v_locator public.customer_contract_signature_requests%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_customer public.customers%rowtype;
  v_company public.companies%rowtype;
  v_price public.contract_price_snapshots%rowtype;
  v_legal_versions jsonb;
begin
  select * into v_locator from public.customer_contract_signature_requests where token_hash=p_token_hash;
  if not found then raise exception using errcode='P0002',message='signature_link_not_found'; end if;
  perform id from public.companies where id=v_locator.company_id for share;
  select * into v_contract from public.customer_contracts where id=v_locator.customer_contract_id and company_id=v_locator.company_id for share;
  select * into v_request from public.customer_contract_signature_requests where token_hash=p_token_hash for share;
  if not found then raise exception using errcode='P0002',message='signature_link_not_found'; end if;
  if v_request.id is distinct from v_locator.id or v_request.token_hash is distinct from p_token_hash
    or v_request.company_id is distinct from v_locator.company_id or v_request.customer_id is distinct from v_locator.customer_id
    or v_request.customer_contract_id is distinct from v_locator.customer_contract_id then
    raise exception using errcode='40001',message='signature_request_scope_changed';
  end if;
  if v_contract.id is distinct from v_request.customer_contract_id or v_contract.company_id is distinct from v_request.company_id
    or v_contract.customer_id is distinct from v_request.customer_id then
    raise exception using errcode='23514',message='signature_exact_locked_chain_invalid';
  end if;
  perform public.ediel_require_contract_records_available_v1(v_request.company_id,v_request.customer_contract_id);
  if v_request.revoked_at is not null then raise exception using errcode='55000',message='signature_link_revoked'; end if;
  if v_request.used_at is null and v_request.expires_at<=clock_timestamp() then raise exception using errcode='55000',message='signature_link_expired'; end if;
  select * into v_contract from public.customer_contracts where id=v_request.customer_contract_id and company_id=v_request.company_id;
  select * into v_customer from public.customers where id=v_request.customer_id and company_id=v_request.company_id;
  select * into v_company from public.companies where id=v_request.company_id;
  select * into v_price from public.contract_price_snapshots where id=v_contract.contract_price_snapshot_id and company_id=v_request.company_id;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'module_key',d.module_key,'title',d.title,
    'version',coalesce(d.template_version,left(d.content_sha256,12)),
    'document_sha256',d.content_sha256,'body',d.rendered_body
  ) order by d.sort_order,d.id),'[]'::jsonb)
  into v_legal_versions
  from public.legal_bundle_version_documents d where d.legal_bundle_version_id=v_contract.legal_bundle_version_id;
  return jsonb_build_object(
    'order_terms',CASE WHEN v_request.used_at IS NULL AND v_contract.signed_at IS NULL
      AND v_contract.energy_direction='consumption' AND coalesce(v_customer.customer_type,'private')='private'
      THEN gridex_production_settings.order_terms_v1(v_contract.company_id,v_contract.created_at) END,

    'request_id',v_request.id,'company_id',v_request.company_id,'customer_id',v_request.customer_id,
    'contract_id',v_contract.id,'contract_number',v_contract.contract_number,'contract_name',v_contract.contract_name,
    'contract_type',v_contract.contract_type,'status',v_contract.status,'signed_at',v_contract.signed_at,
    'used_at',v_request.used_at,'expires_at',v_request.expires_at,'channel',v_request.channel,
    'customer_name',coalesce(nullif(btrim(v_contract.signature_snapshot#>>'{customer_identity_snapshot,full_name}'),''),
      nullif(btrim(v_request.metadata->>'customer_full_name'),''),
      v_customer.full_name,v_customer.company_name,concat_ws(' ',v_customer.first_name,v_customer.last_name),v_customer.email),
    'customer_email',coalesce(nullif(btrim(v_contract.signature_snapshot->>'recipient_email'),''),v_request.recipient_email,v_customer.email),'customer_number',coalesce(v_contract.customer_number,v_customer.customer_number),
    'company_name',v_company.name,'offer_reference',v_contract.offer_reference,
    'starts_at',v_contract.starts_at,'ends_at',v_contract.ends_at,'price_area',coalesce(v_contract.price_area_used,v_price.snapshot_json->>'price_area'),
    'pricing_snapshot',v_price.snapshot_json,'pricing_snapshot_sha256',v_price.snapshot_hash,
    'legal_versions',v_legal_versions,'legal_bundle_version_id',v_contract.legal_bundle_version_id,
    'contract_publication_version_id',v_contract.contract_publication_version_id,'price_plan_version_id',v_contract.price_plan_version_id,
    'signature_snapshot_sha256',v_contract.signature_snapshot_sha256
  );
end
$$;