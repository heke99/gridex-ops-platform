-- A durable, non-sending preparation for one frozen OPS contract revision.
-- The ledger holds identifiers, hashes and a quote only, not PDFs, links or PII.
CREATE TABLE private.avtalslank_preparations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  contract_id uuid NOT NULL REFERENCES public.customer_contracts(id) ON DELETE CASCADE,
  revision timestamptz NOT NULL,
  publication_id uuid NOT NULL,
  price_snapshot_id uuid NOT NULL,
  legal_bundle_id uuid NOT NULL,
  provider_organization_id uuid NOT NULL,
  intent_sha256 text NOT NULL CHECK (intent_sha256 ~ '^[0-9a-f]{64}$'),
  contract_document_id uuid NOT NULL DEFAULT gen_random_uuid(),
  contract_sha256 text NOT NULL CHECK (contract_sha256 ~ '^[0-9a-f]{64}$'),
  poa_document_id uuid,
  poa_sha256 text CHECK (poa_sha256 ~ '^[0-9a-f]{64}$'),
  envelope_id uuid,
  recipient_id uuid,
  quote_generation integer,
  quote_sha256 text CHECK (quote_sha256 ~ '^[0-9a-f]{64}$'),
  total_ore integer,
  lease_id uuid,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (company_id, contract_id, revision),
  UNIQUE (provider_organization_id, envelope_id),
  CHECK ((poa_document_id IS NULL) = (poa_sha256 IS NULL)),
  CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
  CHECK ((quote_generation IS NULL AND quote_sha256 IS NULL AND recipient_id IS NULL AND total_ore IS NULL)
    OR (envelope_id IS NOT NULL AND recipient_id IS NOT NULL AND quote_generation IS NOT NULL
      AND quote_generation > 0 AND quote_sha256 IS NOT NULL AND total_ore IS NOT NULL AND total_ore >= 0))
);
ALTER TABLE private.avtalslank_preparations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.avtalslank_preparations FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX avtalslank_preparations_contract_idx ON private.avtalslank_preparations(contract_id);

CREATE FUNCTION public.gridex_avtalslank_preparation_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_id uuid,
  p_revision timestamptz, p_publication_id uuid, p_price_snapshot_id uuid, p_legal_bundle_id uuid,
  p_provider_org uuid, p_intent_sha256 text, p_contract_sha256 text, p_poa_sha256 text,
  p_lease_id uuid DEFAULT NULL, p_result jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
  c public.customer_contracts%ROWTYPE;
  r private.avtalslank_preparations%ROWTYPE;
  envelope uuid;
  recipient uuid;
  generation integer;
  total integer;
  quote text;
  at_time timestamptz;
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='avtalslank_preparation_service_required';
  END IF;
  IF p_company_id IS NULL OR p_customer_id IS NULL OR p_contract_id IS NULL OR p_actor_id IS NULL
    OR p_revision IS NULL OR p_publication_id IS NULL OR p_price_snapshot_id IS NULL OR p_legal_bundle_id IS NULL
    OR p_provider_org IS NULL OR p_intent_sha256 IS NULL OR p_intent_sha256 !~ '^[0-9a-f]{64}$'
    OR p_contract_sha256 IS NULL OR p_contract_sha256 !~ '^[0-9a-f]{64}$'
    OR (p_poa_sha256 IS NOT NULL AND p_poa_sha256 !~ '^[0-9a-f]{64}$')
    OR ((p_lease_id IS NULL) <> (p_result IS NULL)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='avtalslank_preparation_invalid';
  END IF;
  PERFORM public.gridex_assert_contract_permission(p_actor_id, 'contracts.create');
  PERFORM id FROM public.companies WHERE id=p_company_id AND is_active
    AND lifecycle_status='active' AND suspended_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='avtalslank_company_not_operational';
  END IF;
  SELECT * INTO c FROM public.customer_contracts WHERE id=p_contract_id
    AND company_id=p_company_id AND customer_id=p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='avtalslank_contract_not_found';
  END IF;
  PERFORM public.ediel_require_contract_records_available_v1(p_company_id,p_contract_id);
  IF c.signed_at IS NOT NULL OR c.status NOT IN ('draft','pending_signature','signature_failed')
    OR c.updated_at IS DISTINCT FROM p_revision
    OR c.contract_publication_version_id IS DISTINCT FROM p_publication_id
    OR c.contract_price_snapshot_id IS DISTINCT FROM p_price_snapshot_id
    OR c.legal_bundle_version_id IS DISTINCT FROM p_legal_bundle_id
    OR EXISTS (SELECT 1 FROM public.customer_contract_signature_requests s
      WHERE s.company_id=p_company_id AND s.customer_id=p_customer_id AND s.customer_contract_id=p_contract_id
        AND s.revoked_at IS NULL AND s.used_at IS NULL AND s.expires_at>clock_timestamp()) THEN
    RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='avtalslank_contract_revision_unavailable';
  END IF;
  at_time := clock_timestamp();
  SELECT * INTO r FROM private.avtalslank_preparations
    WHERE company_id=p_company_id AND contract_id=p_contract_id AND revision=p_revision FOR UPDATE;
  IF NOT FOUND THEN
    IF p_lease_id IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='avtalslank_lease_lost';
    END IF;
    INSERT INTO private.avtalslank_preparations(company_id,customer_id,contract_id,revision,
      publication_id,price_snapshot_id,legal_bundle_id,provider_organization_id,intent_sha256,
      contract_sha256,poa_document_id,poa_sha256)
    VALUES(p_company_id,p_customer_id,p_contract_id,p_revision,p_publication_id,p_price_snapshot_id,
      p_legal_bundle_id,p_provider_org,p_intent_sha256,p_contract_sha256,
      CASE WHEN p_poa_sha256 IS NOT NULL THEN gen_random_uuid() END,p_poa_sha256)
    RETURNING * INTO r;
  END IF;
  IF r.customer_id IS DISTINCT FROM p_customer_id OR r.provider_organization_id IS DISTINCT FROM p_provider_org
    OR r.intent_sha256 IS DISTINCT FROM p_intent_sha256 OR r.contract_sha256 IS DISTINCT FROM p_contract_sha256
    OR r.poa_sha256 IS DISTINCT FROM p_poa_sha256 OR r.publication_id IS DISTINCT FROM p_publication_id
    OR r.price_snapshot_id IS DISTINCT FROM p_price_snapshot_id OR r.legal_bundle_id IS DISTINCT FROM p_legal_bundle_id THEN
    RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='avtalslank_preparation_intent_changed';
  END IF;

  IF p_result IS NOT NULL THEN
    IF r.lease_id IS DISTINCT FROM p_lease_id OR r.lease_until<=at_time THEN
      RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='avtalslank_lease_lost';
    END IF;
    IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR (p_result->>'status' IN ('awaiting_scan','review_required')) IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='avtalslank_result_invalid';
    END IF;
    envelope := (p_result->>'envelopeId')::uuid;
    IF envelope IS NULL OR (r.envelope_id IS NOT NULL AND r.envelope_id<>envelope) THEN
      RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='avtalslank_envelope_changed';
    END IF;
    IF p_result->>'status'='review_required' THEN
      recipient := (p_result->>'recipientId')::uuid;
      generation := (p_result->>'generation')::integer;
      total := (p_result->>'totalOre')::integer;
      quote := p_result->>'priceHash';
      IF recipient IS NULL OR generation IS NULL OR generation<1 OR total IS NULL OR total<0
        OR quote IS NULL OR quote !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='avtalslank_quote_invalid';
      END IF;
    END IF;
    UPDATE private.avtalslank_preparations SET envelope_id=envelope,recipient_id=recipient,
      quote_generation=generation,total_ore=total,quote_sha256=quote,lease_id=NULL,lease_until=NULL
      WHERE id=r.id RETURNING * INTO r;
  ELSIF r.quote_generation IS NULL AND (r.lease_until IS NULL OR r.lease_until<=at_time) THEN
    UPDATE private.avtalslank_preparations SET lease_id=gen_random_uuid(),lease_until=at_time+interval '4 minutes'
      WHERE id=r.id RETURNING * INTO r;
    RETURN jsonb_build_object('status','leased','commandId',r.id,'leaseId',r.lease_id,
      'contractDocumentId',r.contract_document_id,'poaDocumentId',r.poa_document_id);
  ELSIF r.quote_generation IS NULL THEN
    RETURN jsonb_build_object('status','in_progress');
  END IF;
  IF r.quote_generation IS NULL THEN
    RETURN jsonb_build_object('status','awaiting_scan');
  END IF;
  RETURN jsonb_build_object('status','review_required','commandId',r.id,
    'envelopeId',r.envelope_id,'recipientId',r.recipient_id,'generation',r.quote_generation,
    'priceHash',r.quote_sha256,'totalOre',r.total_ore,
    'contractDocumentId',r.contract_document_id,'poaDocumentId',r.poa_document_id);
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_avtalslank_preparation_v1(uuid,uuid,uuid,uuid,timestamptz,uuid,uuid,uuid,uuid,text,text,text,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_avtalslank_preparation_v1(uuid,uuid,uuid,uuid,timestamptz,uuid,uuid,uuid,uuid,text,text,text,uuid,jsonb) TO service_role;
