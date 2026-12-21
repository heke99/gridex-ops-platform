-- Plan 20261219 avtalsmallar, step C: signing a request that carries a frozen contract
-- document (20261219770000).
--
-- gridex_finalize_customer_contract_signature_v3 takes the keys of the checkboxes the customer
-- ticked and passes them to v2 through the transaction-local setting
-- gridex.signature_contract_checkboxes. v2 (patched below) then, only for a request with a
-- frozen document:
--   * refuses without that setting (a template request is signed only through v3),
--   * re-checks the document hash, refuses unknown or repeated keys and an unticked required box,
--   * requires the fullmakt to be exactly what was ticked: fullmakt.byte ⇔ an accepted fullmakt
--     with supplier_switch, fullmakt.information ⇔ facility_information_lookup among its scopes
--     (an information fullmakt alone is refused, as before: a fullmakt always includes the switch),
--   * adds contract_document {schema, template_version_id, template_body_sha256, document_sha256,
--     checkboxes[{key, evidence, required, checked}]} to the hash-bound signature snapshot,
--   * stores one customer_contract_evidence row (evidence_type 'contract_document_checkbox') per
--     ticked terms_acceptance/product_confirmation box: the key, its text and the document hash,
--   * lets a business customer sign the fullmakt online when the document has the fullmakt
--     checkboxes: the signer is the representative frozen on the contract
--     (business_representative_name) and printed in the document (kund.foretradare); no
--     personnummer match is required (owner decision, plan section 6). The fullmakt row's
--     signer_identity_number is the representative's personnummer when given, else the
--     customer's organisation number; its snapshot names the company as customer and the
--     representative as signer (kind authorized_representative).
-- A request without a document behaves exactly as before (v2 directly or v3 with no keys), and
-- its signature snapshot is unchanged. Private customers sign the fullmakt as before.
--
-- Fail closed: the body must be exactly 1ab3e56b (20261219480000); each anchor must occur
-- exactly once; the result must be exactly the hash below; owner, SECURITY DEFINER,
-- search_path, arguments and grants are kept.
BEGIN;
SET LOCAL lock_timeout = '3s';

DO $qb23_contract_document_finalize$
DECLARE
  v_oid oid := to_regprocedure('public.gridex_finalize_customer_contract_signature_v2(text,text,text,text,boolean,text[],text)');
  v_before_profile jsonb;
  v_body text;
  c_before_0 constant text := $needle$  v_signer_ip text;
  v_contract_identity text;
begin
$needle$;
  c_after_0 constant text := $needle$  v_signer_ip text;
  v_contract_identity text;
  v_document_checked jsonb;
  v_document_signature jsonb := '{}'::jsonb;
  v_document_checkbox jsonb;
  v_document_poa_switch boolean;
  v_document_poa_information boolean;
  v_business_representative boolean := false;
  v_business_name text;
  v_business_identity text;
begin
$needle$;
  c_before_1 constant text := $needle$    if coalesce(v_customer.customer_type,'private')<>'private' then
      raise exception using errcode='22023',message='poa_authorized_business_signer_required';
    end if;
    v_signer_name:=coalesce(nullif(btrim(v_request.metadata->>'customer_full_name'),''),nullif(btrim(v_customer.full_name),''),nullif(btrim(concat_ws(' ',v_customer.first_name,v_customer.last_name)),''));
    v_signer_identity:=coalesce(nullif(btrim(v_customer.personal_number),''),nullif(btrim(v_customer.identity_number),''));
$needle$;
  c_after_1 constant text := $needle$    if coalesce(v_customer.customer_type,'private')<>'private' then
      -- 20261219771000: a template contract with the fullmakt checkboxes is signed online by
      -- the representative frozen on the contract and printed in the frozen document.
      v_business_representative:=v_request.contract_document is not null
        and v_request.contract_document->>'customerKind'='business'
        and jsonb_path_exists(v_request.contract_document,'$.checkboxes[*] ? (@.evidence == "poa_switch")')
        and nullif(btrim(v_contract.business_representative_name),'') is not null
        and jsonb_path_exists(v_request.contract_document,
          '$.blocks[*].** ? (@.field == "kund.foretradare" && @.text == $name)',
          jsonb_build_object('name',btrim(v_contract.business_representative_name)));
      if not v_business_representative then
        raise exception using errcode='22023',message='poa_authorized_business_signer_required';
      end if;
      v_business_name:=coalesce(nullif(btrim(v_customer.company_name),''),nullif(btrim(v_customer.full_name),''));
      v_business_identity:=coalesce(nullif(btrim(v_customer.org_number),''),nullif(btrim(v_customer.organization_number),''));
      v_signer_name:=btrim(v_contract.business_representative_name);
      v_signer_identity:=coalesce(nullif(btrim(v_contract.business_representative_personal_number),''),v_business_identity);
    else
      v_signer_name:=coalesce(nullif(btrim(v_request.metadata->>'customer_full_name'),''),nullif(btrim(v_customer.full_name),''),nullif(btrim(concat_ws(' ',v_customer.first_name,v_customer.last_name)),''));
      v_signer_identity:=coalesce(nullif(btrim(v_customer.personal_number),''),nullif(btrim(v_customer.identity_number),''));
    end if;
    if v_business_representative and (v_business_name is null or v_business_identity is null) then
      raise exception using errcode='22023',message='poa_signer_identity_required';
    end if;
$needle$;
  c_before_2 constant text := $needle$      'request_evidence',jsonb_build_object('ip_address',p_signer_ip,'ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000)));
  end if;
$needle$;
  c_after_2 constant text := $needle$      'request_evidence',jsonb_build_object('ip_address',p_signer_ip,'ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000)));
    if v_business_representative then
      v_poa_snapshot:=v_poa_snapshot||jsonb_build_object(
        'customer',jsonb_build_object('name',v_business_name,'identity',v_business_identity),
        'signer',jsonb_build_object('kind','authorized_representative','name',v_signer_name,
          'role','foretradare','role_label','Företrädare','signs_for',v_business_name,
          'signs_for_organization_number',v_business_identity,'signing_method','email_link'),
        'contract_document_sha256',v_request.contract_document_sha256);
    end if;
  end if;
$needle$;
  c_before_3 constant text := $needle$  -- Capture one actual acceptance instant after all blocking locks and validations.
$needle$;
  c_after_3 constant text := $needle$  -- 20261219771000: a request with a frozen contract document is signed only through
  -- gridex_finalize_customer_contract_signature_v3, which passes the ticked checkbox keys.
  if v_request.contract_document is not null then
    v_document_checked:=nullif(current_setting('gridex.signature_contract_checkboxes',true),'')::jsonb;
    if v_document_checked is null or jsonb_typeof(v_document_checked)<>'array' then
      raise exception using errcode='22023',message='contract_document_checkboxes_required';
    end if;
    if encode(extensions.digest(convert_to(public.gridex_contract_document_canonical_json_v1(v_request.contract_document-'documentSha256'),'UTF8'),'sha256'),'hex')
       is distinct from v_request.contract_document_sha256 then
      raise exception using errcode='23514',message='contract_document_hash_mismatch';
    end if;
    if exists(select 1 from jsonb_array_elements(v_document_checked) x
         where jsonb_typeof(x)<>'string'
           or not exists(select 1 from jsonb_array_elements(v_request.contract_document->'checkboxes') b where b->'key'=x))
       or (select count(*)<>count(distinct x) from jsonb_array_elements(v_document_checked) x) then
      raise exception using errcode='22023',message='contract_document_checkbox_unknown';
    end if;
    if exists(select 1 from jsonb_array_elements(v_request.contract_document->'checkboxes') b
         where b->'required'='true'::jsonb and not v_document_checked ? (b->>'key')) then
      raise exception using errcode='22023',message='contract_document_required_checkbox_missing';
    end if;
    select coalesce(bool_or(b->>'evidence'='poa_switch' and v_document_checked ? (b->>'key')),false),
           coalesce(bool_or(b->>'evidence'='poa_information' and v_document_checked ? (b->>'key')),false)
      into v_document_poa_switch,v_document_poa_information
      from jsonb_array_elements(v_request.contract_document->'checkboxes') b;
    if jsonb_path_exists(v_request.contract_document,'$.checkboxes[*] ? (@.evidence == "poa_switch" || @.evidence == "poa_information")')
       and (coalesce(p_poa_accepted,false) is distinct from v_document_poa_switch
         or (v_document_poa_information and not v_document_poa_switch)
         or (coalesce(p_poa_accepted,false)
           and (array_position(p_poa_scopes,'facility_information_lookup') is not null) is distinct from v_document_poa_information)) then
      raise exception using errcode='22023',message='contract_document_poa_scopes_mismatch';
    end if;
    v_document_signature:=jsonb_build_object('contract_document',jsonb_build_object(
      'schema',v_request.contract_document->>'schema',
      'template_version_id',v_request.contract_template_version_id,
      'template_body_sha256',v_request.contract_template_body_sha256,
      'document_sha256',v_request.contract_document_sha256,
      'checkboxes',coalesce((select jsonb_agg(jsonb_build_object('key',c.b->>'key','evidence',c.b->>'evidence',
          'required',c.b->'required'='true'::jsonb,'checked',v_document_checked ? (c.b->>'key')) order by c.n)
        from jsonb_array_elements(v_request.contract_document->'checkboxes') with ordinality c(b,n)),'[]'::jsonb)));
  elsif coalesce(nullif(current_setting('gridex.signature_contract_checkboxes',true),''),'[]')<>'[]' then
    raise exception using errcode='22023',message='contract_document_checkboxes_without_document';
  end if;

  -- Capture one actual acceptance instant after all blocking locks and validations.
$needle$;
  c_before_4 constant text := $needle$      'ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000))
  );
  v_signature_hash:=$needle$;
  c_after_4 constant text := $needle$      'ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000))
  )||v_document_signature;
  v_signature_hash:=$needle$;
  c_before_5 constant text := $needle$  values(v_contract.company_id,v_contract.id,'online_acceptance',v_signature,v_signature_hash,(v_signature->>'accepted_at')::timestamptz)
  on conflict (customer_contract_id,evidence_type,evidence_sha256) do nothing;
$needle$;
  c_after_5 constant text := $needle$  values(v_contract.company_id,v_contract.id,'online_acceptance',v_signature,v_signature_hash,(v_signature->>'accepted_at')::timestamptz)
  on conflict (customer_contract_id,evidence_type,evidence_sha256) do nothing;
  -- 20261219771000: the terms acceptance and product confirmations of the frozen document.
  if v_request.contract_document is not null then
    for v_document_checkbox in select b from jsonb_array_elements(v_request.contract_document->'checkboxes') b
        where b->>'evidence' in ('terms_acceptance','product_confirmation') and v_document_checked ? (b->>'key') loop
      insert into public.customer_contract_evidence(company_id,customer_contract_id,evidence_type,evidence_snapshot,evidence_sha256,captured_at)
      select v_contract.company_id,v_contract.id,'contract_document_checkbox',e.snapshot,
        encode(extensions.digest(convert_to(e.snapshot::text,'UTF8'),'sha256'),'hex'),(v_signature->>'accepted_at')::timestamptz
      from (select jsonb_build_object('schema','gridex_contract_document_checkbox_v1','signature_request_id',v_request.id,
          'contract_id',v_contract.id,'checkbox_key',v_document_checkbox->>'key','text',v_document_checkbox->>'text',
          'evidence',v_document_checkbox->>'evidence','required',v_document_checkbox->'required'='true'::jsonb,'checked',true,
          'document_sha256',v_request.contract_document_sha256,'template_version_id',v_request.contract_template_version_id,
          'accepted_at',v_signature->>'accepted_at','signature_snapshot_sha256',v_signature_hash) as snapshot) e
      on conflict (customer_contract_id,evidence_type,evidence_sha256) do nothing;
    end loop;
  end if;
$needle$;
  v_before text[] := ARRAY[c_before_0, c_before_1, c_before_2, c_before_3, c_before_4, c_before_5];
  v_after text[] := ARRAY[c_after_0, c_after_1, c_after_2, c_after_3, c_after_4, c_after_5];
  i integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'contract_signature_finalize_missing' USING ERRCODE = '42883';
  END IF;
  IF to_regprocedure('public.gridex_contract_document_canonical_json_v1(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'contract_document_signing_freeze_required' USING ERRCODE = '42883';
  END IF;
  SELECT prosrc, to_jsonb(p) - 'prosrc' INTO STRICT v_body, v_before_profile FROM pg_proc p WHERE p.oid = v_oid;
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> '1ab3e56b4d802a1527df8265a534b5fae4e38eb74895a14372a5460aaba05ee6'
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid)
     OR (SELECT proconfig FROM pg_proc WHERE oid = v_oid) IS DISTINCT FROM ARRAY['search_path=pg_catalog'] THEN
    RAISE EXCEPTION 'contract_signature_finalize_exact_predecessor_required' USING ERRCODE = '42501';
  END IF;
  FOR i IN 1 .. array_length(v_before, 1) LOOP
    IF (length(v_body) - length(replace(v_body, v_before[i], ''))) <> length(v_before[i]) OR strpos(v_body, v_after[i]) <> 0 THEN
      RAISE EXCEPTION 'contract_document_finalize_anchor_%_required', i - 1 USING ERRCODE = '42501';
    END IF;
    v_body := replace(v_body, v_before[i], v_after[i]);
  END LOOP;
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> '3efc74d06ddde7df46b6f99031df66d01befd01913e6aa2f620dc7f6bd77fb0a' THEN
    RAISE EXCEPTION 'contract_document_finalize_unexpected_result' USING ERRCODE = '42501';
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.gridex_finalize_customer_contract_signature_v2('
    'p_token_hash text, p_signed_ip_hash text DEFAULT NULL, p_signed_user_agent text DEFAULT NULL, '
    'p_signer_ip text DEFAULT NULL, p_poa_accepted boolean DEFAULT false, '
    'p_poa_scopes text[] DEFAULT ''{}''::text[], p_poa_terms_version text DEFAULT NULL) RETURNS jsonb '
    'LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''pg_catalog'' AS %L',
    v_body);
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = v_oid) IS DISTINCT FROM v_before_profile
     OR (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_proc WHERE oid = v_oid)
        <> '3efc74d06ddde7df46b6f99031df66d01befd01913e6aa2f620dc7f6bd77fb0a' THEN
    RAISE EXCEPTION 'contract_signature_finalize_metadata_must_be_preserved' USING ERRCODE = '42501';
  END IF;
END
$qb23_contract_document_finalize$;

-- The finalize command for a request with a frozen contract document: the keys of the ticked
-- checkboxes (an empty array for a request without a document).
CREATE FUNCTION public.gridex_finalize_customer_contract_signature_v3(
  p_token_hash text, p_signed_ip_hash text, p_signed_user_agent text, p_signer_ip text,
  p_poa_accepted boolean, p_poa_scopes text[], p_poa_terms_version text, p_contract_checkboxes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'signature_service_role_required';
  END IF;
  IF p_contract_checkboxes IS NULL OR array_position(p_contract_checkboxes, NULL) IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'contract_document_checkboxes_required';
  END IF;
  PERFORM set_config('gridex.signature_contract_checkboxes', to_jsonb(p_contract_checkboxes)::text, true);
  v_result := public.gridex_finalize_customer_contract_signature_v2(p_token_hash, p_signed_ip_hash, p_signed_user_agent,
    p_signer_ip, p_poa_accepted, coalesce(p_poa_scopes, '{}'::text[]), p_poa_terms_version);
  PERFORM set_config('gridex.signature_contract_checkboxes', '', true);
  RETURN v_result;
END $$;
COMMENT ON FUNCTION public.gridex_finalize_customer_contract_signature_v3(text, text, text, text, boolean, text[], text, text[]) IS
  'gridex_finalize_customer_contract_signature_v2 plus the ticked checkbox keys of the frozen contract document (20261219771000).';
REVOKE ALL ON FUNCTION public.gridex_finalize_customer_contract_signature_v3(text, text, text, text, boolean, text[], text, text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_finalize_customer_contract_signature_v3(text, text, text, text, boolean, text[], text, text[])
  TO service_role;

COMMIT;
