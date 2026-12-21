-- 6B short term (fullmakt/signering, samlad åtgärdsplan 2026-12-19 row 11v):
-- the contract keeps the same signing evidence as the fullmakt.
--
--  * the raw signer IP is stored for the contract next to the existing HMAC:
--    in the hash-bound signature snapshot (request_evidence.ip_address,
--    ip_address_source 'signer_reported', the same keys the fullmakt snapshot
--    uses), so also in customer_contract_evidence, and in
--    customer_legal_acceptances.accepted_ip for every accepted document.
--    Only a single valid address is kept (no prefix, parsed by inet); anything
--    else is stored as null and signing without a fullmakt is not refused, as
--    before. With a fullmakt the existing poa_signer_ip_required/_invalid
--    refusals are unchanged.
--  * the contract's customer_identity_snapshot gets personal_number: for a
--    private customer the same identity the fullmakt freezes
--    (personal_number, else identity_number); for other customer types the
--    stored personal_number when there is one. jsonb_strip_nulls keeps the
--    key away when there is none.
--
-- Unchanged: the IP HMAC (p_signed_ip_hash) everywhere it was stored, the
-- signature/acceptance hash binding (computed over the snapshot that now
-- holds the two new values), tenant and chain checks, grants, the contract
-- event and the job hold. Retention already redacts every place the new
-- values are written (signature_snapshot, evidence_snapshot,
-- customer_identity_snapshot, accepted_ip).
--
-- Fail closed: the body must be exactly add96ef6 (20261219260000); each anchor
-- must occur exactly once; the result must be exactly the hash below; owner,
-- SECURITY DEFINER, search_path, arguments and grants are kept.
BEGIN;
SET LOCAL lock_timeout = '3s';

DO $qb13_contract_signature_evidence$
DECLARE
  v_oid oid := to_regprocedure('public.gridex_finalize_customer_contract_signature_v2(text,text,text,text,boolean,text[],text)');
  v_before_profile jsonb;
  v_body text;
  c_before_0 constant text := $needle$  v_validity jsonb;
begin
$needle$;
  c_after_0 constant text := $needle$  v_validity jsonb;
  v_signer_ip text;
  v_contract_identity text;
begin
$needle$;
  c_before_1 constant text := $needle$  -- Capture one actual acceptance instant after all blocking locks and validations.
$needle$;
  c_after_1 constant text := $needle$  -- 6B: the raw signer IP is contract evidence as for the fullmakt. Only one
  -- valid address is kept; the HMAC is stored as before.
  v_signer_ip:=nullif(btrim(p_signer_ip),'');
  if v_signer_ip is not null and position('/' in v_signer_ip)>0 then
    v_signer_ip:=null;
  elsif v_signer_ip is not null then
    begin perform v_signer_ip::inet;
    exception when invalid_text_representation then v_signer_ip:=null;
    end;
  end if;
  -- 6B: the personal number in the contract's identity snapshot, the same
  -- identity the fullmakt freezes for a private customer.
  v_contract_identity:=case when coalesce(v_customer.customer_type,'private')='private'
    then coalesce(nullif(btrim(v_customer.personal_number),''),nullif(btrim(v_customer.identity_number),''))
    else nullif(btrim(v_customer.personal_number),'') end;

  -- Capture one actual acceptance instant after all blocking locks and validations.
$needle$;
  c_before_2 constant text := $needle$      'email',v_customer.email,'customer_type',v_customer.customer_type,
$needle$;
  c_after_2 constant text := $needle$      'email',v_customer.email,'customer_type',v_customer.customer_type,
      'personal_number',v_contract_identity,
$needle$;
  c_before_3 constant text := $needle$    'request_evidence',jsonb_build_object('ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000))
  );
$needle$;
  c_after_3 constant text := $needle$    'request_evidence',jsonb_build_object('ip_address',v_signer_ip,'ip_address_source','signer_reported',
      'ip_hash',p_signed_ip_hash,'user_agent',left(p_signed_user_agent,1000))
  );
$needle$;
  c_before_4 constant text := $needle$    accepted_at,accepted_ip_hash,accepted_user_agent,source,snapshot,metadata
$needle$;
  c_after_4 constant text := $needle$    accepted_at,accepted_ip,accepted_ip_hash,accepted_user_agent,source,snapshot,metadata
$needle$;
  c_before_5 constant text := $needle$    (v_signature->>'accepted_at')::timestamptz,p_signed_ip_hash,left(p_signed_user_agent,1000),'customer_portal',
$needle$;
  c_after_5 constant text := $needle$    (v_signature->>'accepted_at')::timestamptz,v_signer_ip,p_signed_ip_hash,left(p_signed_user_agent,1000),'customer_portal',
$needle$;
  v_before text[] := ARRAY[c_before_0, c_before_1, c_before_2, c_before_3, c_before_4, c_before_5];
  v_after text[] := ARRAY[c_after_0, c_after_1, c_after_2, c_after_3, c_after_4, c_after_5];
  i integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'contract_signature_finalize_missing' USING ERRCODE = '42883';
  END IF;
  SELECT prosrc, to_jsonb(p) - 'prosrc' INTO STRICT v_body, v_before_profile FROM pg_proc p WHERE p.oid = v_oid;
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> 'add96ef63ebd08a90a3cd78c9b42019214e34ca63b4dcb575acec4be417a96ca'
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid)
     OR (SELECT proconfig FROM pg_proc WHERE oid = v_oid) IS DISTINCT FROM ARRAY['search_path=pg_catalog'] THEN
    RAISE EXCEPTION 'contract_signature_finalize_exact_predecessor_required' USING ERRCODE = '42501';
  END IF;
  FOR i IN 1 .. array_length(v_before, 1) LOOP
    IF (length(v_body) - length(replace(v_body, v_before[i], ''))) <> length(v_before[i]) OR strpos(v_body, v_after[i]) <> 0 THEN
      RAISE EXCEPTION 'contract_signature_evidence_anchor_%_required', i - 1 USING ERRCODE = '42501';
    END IF;
    v_body := replace(v_body, v_before[i], v_after[i]);
  END LOOP;
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> '1ab3e56b4d802a1527df8265a534b5fae4e38eb74895a14372a5460aaba05ee6' THEN
    RAISE EXCEPTION 'contract_signature_evidence_unexpected_result' USING ERRCODE = '42501';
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
        <> '1ab3e56b4d802a1527df8265a534b5fae4e38eb74895a14372a5460aaba05ee6' THEN
    RAISE EXCEPTION 'contract_signature_finalize_metadata_must_be_preserved' USING ERRCODE = '42501';
  END IF;
END
$qb13_contract_signature_evidence$;

COMMIT;
