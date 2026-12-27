-- A retained company-scoped ACK can have been encrypted for its transport
-- agent. Require the exact sent original and its recorded legal identity,
-- then recheck the current authorization under row locks before projecting it.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.require_shared_smime_ack_v1(
  p_company_id uuid, p_environment text, p_received_at timestamptz, p_certificate_id uuid, p_raw text
) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  ack jsonb := gridex_ack_authority.wire_v1(p_raw);
  original public.ediel_messages%rowtype;
  wire jsonb;
  ctx jsonb;
  observed timestamptz := clock_timestamp();
  today date := (observed AT TIME ZONE 'Europe/Stockholm')::date;
  endpoint text := ack #>> '{receiver,0}';
  technical boolean := ack->>'family' = 'CONTRL';
BEGIN
  IF (p_company_id IS NOT NULL AND p_environment IN ('test','production')
      AND isfinite(p_received_at) AND ack->>'environment' = p_environment
      AND ack->>'family' IN ('CONTRL','APERAK') AND nullif(endpoint,'') IS NOT NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'retained_smime_current_certificate_required' USING ERRCODE = '23514';
  END IF;

  PERFORM 1 FROM public.ediel_certificates c
  WHERE c.id = p_certificate_id AND c.company_id IS NULL AND c.scope = 'platform_shared'
    AND c.environment = p_environment AND c.owner_ediel_id = endpoint
    AND (nullif(c.owner_subaddress,'') IS NULL OR c.owner_subaddress = ack #>> '{receiver,2}')
    AND c.usage = 'inbound_private' AND c.purpose IN ('encryption','both')
    AND c.status IN ('active','expiring','critical','renewal_available','expired')
    AND c.encryption_status IN ('valid','expired') AND NOT c.needs_verification
    AND lower(coalesce(c.metadata->>'crlStatus','')) <> 'revoked'
    AND lower(coalesce(c.metadata->>'crl_status','')) <> 'revoked'
    AND lower(coalesce(c.metadata->>'envP12ValidationStatus','')) NOT IN ('failed','runtime_validation_required')
    AND c.is_private_material_available AND c.certificate_type = 'smime'
    AND c.fingerprint_sha256 ~ '^[0-9A-Fa-f]{64}$'
    AND lower(c.fingerprint_sha256) = gridex_certificate_trust.certificate_fingerprint_v1(c)
    AND c.valid_from <= p_received_at AND p_received_at < c.valid_to
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'retained_smime_current_certificate_required' USING ERRCODE = '23514';
  END IF;

  SELECT m.* INTO original
  FROM public.ediel_lookup_wire_reference_owner_v1(
    p_environment,
    CASE WHEN technical THEN ack #>> '{uciSender,0}' ELSE ack->>'legalReceiver' END,
    CASE WHEN technical THEN '' ELSE ack->>'app' END,
    CASE WHEN technical THEN 'UNB' ELSE 'BGM' END,
    CASE WHEN technical THEN ack->>'uciRef' ELSE coalesce(ack->>'docRef', ack #>> '{refs,ACW,0}') END
  ) owner_row
  JOIN public.ediel_messages m ON m.id = owner_row.source_message_id AND m.company_id = owner_row.company_id
  WHERE m.company_id = p_company_id AND m.environment = p_environment AND m.direction = 'outbound'
    AND m.immutable_rendered_at IS NOT NULL
    AND m.immutable_payload_hash = encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
    AND date_trunc('second',m.message_sent_at) <= date_trunc('second',p_received_at)
  FOR UPDATE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'retained_smime_current_certificate_required' USING ERRCODE = '23514';
  END IF;
  wire := gridex_ack_authority.wire_v1(original.raw_payload);
  IF technical AND nullif(ack->>'app','') IS NULL THEN
    ack := jsonb_set(ack,'{app}',wire->'app');
  END IF;
  IF gridex_ack_authority.source_match_v1(ack, wire) IS NOT TRUE THEN
    RAISE EXCEPTION 'retained_smime_current_certificate_required' USING ERRCODE = '23514';
  END IF;
  ctx := gridex_ediel_inbound_context.require_v1(p_company_id,original.id);
  IF (ctx->>'companyId' = p_company_id::text AND ctx->>'environment' = p_environment
      AND ctx->>'transportEdielId' = endpoint AND ctx->>'legalEdielId' = wire->>'legalSender') IS NOT TRUE THEN
    RAISE EXCEPTION 'retained_smime_current_certificate_required' USING ERRCODE = '23514';
  END IF;

  PERFORM gridex_ediel_technical_ack.require_current_endpoint_v1(ctx);
  PERFORM 1 FROM public.companies co
  JOIN public.tenant_ediel_profiles p ON p.company_id = co.id AND p.environment = p_environment
  JOIN public.tenant_actor_identifiers i ON i.company_id = co.id AND i.environment = p.environment
  JOIN public.tenant_actor_roles r ON r.company_id = co.id AND r.environment = p.environment AND r.actor_id = i.actor_id
  WHERE co.id = p_company_id AND co.status = 'active' AND co.is_active
    AND co.lifecycle_status = 'active' AND co.archived_at IS NULL
    AND p.market = 'electricity' AND p.is_enabled
    AND i.actor_id = (ctx->>'legalActorId')::uuid AND i.identifier_type = 'EdielId'
    AND i.identifier_value = ctx->>'legalEdielId' AND r.role_code = ctx->>'actorRole'
    AND p.valid_from <= observed AND (p.valid_to IS NULL OR observed < p.valid_to)
    AND i.valid_from <= observed AND (i.valid_to IS NULL OR observed < i.valid_to)
    AND r.valid_from <= observed AND (r.valid_to IS NULL OR observed < r.valid_to)
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'retained_smime_current_certificate_required' USING ERRCODE = '23514';
  END IF;
  -- The technical ACK path can honor an ended mandate for an old reply.
  -- Opening private mail through the shared key requires a live mandate.
  IF ctx->>'legalActorId' IS DISTINCT FROM ctx->>'transportActorId' THEN
    PERFORM 1 FROM public.tenant_counterparty_relations r
    JOIN public.platform_actor_identifiers i ON i.actor_id = r.counterparty_actor_id
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.is_enabled
      AND r.relation_type = 'ediel_transport_agent' AND r.counterparty_actor_id = (ctx->>'transportActorId')::uuid
      AND r.valid_from <= observed AND (r.valid_to IS NULL OR observed < r.valid_to)
      AND nullif(btrim(r.edi_agreement_reference),'') IS NOT NULL
      AND r.edi_agreement_signed_on <= today AND r.svk_approved_on <= today
      AND EXISTS (SELECT FROM unnest(r.mandate_roles) role WHERE lower(btrim(role)) = lower(ctx->>'actorRole'))
      AND i.identifier_type = 'EdielId' AND i.identifier_value = endpoint AND i.is_verified
      AND (i.valid_from IS NULL OR i.valid_from <= today) AND (i.valid_to IS NULL OR today <= i.valid_to)
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'retained_smime_current_certificate_required' USING ERRCODE = '23514';
    END IF;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.require_shared_smime_ack_v1(uuid,text,timestamptz,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;


CREATE OR REPLACE FUNCTION gridex_unattributed_intake.store_retained_smime_projection_v1(p_mail public.inbound_email_messages, p_failed_payload_id uuid, p_certificate_id uuid, p_cleartext text, p_clear_sha256 text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_link gridex_unattributed_intake.retained_smime_recoveries%rowtype;
  v_attachment public.inbound_email_attachments%rowtype;
  v_snapshot text;
  v_replayed boolean;
BEGIN
  IF gridex_retained_smime_retention.has_tombstone_v1(p_mail.company_id,p_mail.environment,p_mail.id,NULL,false) THEN
    RAISE EXCEPTION 'retained_smime_source_tombstoned' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_link FROM gridex_unattributed_intake.retained_smime_recoveries
  WHERE inbound_email_message_id = p_mail.id;
  v_replayed := FOUND;

  IF v_replayed THEN
    IF ROW(v_link.company_id,v_link.environment,v_link.mailbox_id,v_link.failed_payload_id,
           v_link.ciphertext_hash,v_link.received_at) IS DISTINCT FROM
       ROW(p_mail.company_id,p_mail.environment,p_mail.mailbox_id,p_failed_payload_id,
           p_mail.raw_mailbox_bytes_sha256,p_mail.received_at)
       OR (p_cleartext IS NOT NULL AND (
         p_certificate_id IS DISTINCT FROM v_link.certificate_id
         OR p_clear_sha256 IS DISTINCT FROM v_link.cleartext_hash
         OR gridex_unattributed_intake.sha_v1(p_cleartext) IS DISTINCT FROM v_link.cleartext_hash
       )) OR (p_cleartext IS NULL AND (p_certificate_id IS NOT NULL OR p_clear_sha256 IS NOT NULL)) THEN
      RAISE EXCEPTION 'retained_smime_projection_conflict' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF p_cleartext IS NULL AND p_certificate_id IS NULL AND p_clear_sha256 IS NULL THEN
      RETURN jsonb_build_object('status', 'needs_recovery');
    END IF;
    IF p_mail.processing_status IS DISTINCT FROM 'manual_review'
       OR p_mail.match_status IS DISTINCT FROM 'missing_payload'
       OR nullif(p_mail.raw_edifact_payload, '') IS NOT NULL
       OR p_certificate_id IS NULL OR nullif(p_cleartext, '') IS NULL OR octet_length(p_cleartext) > 8388608
       OR p_clear_sha256 IS NULL OR p_clear_sha256 IS DISTINCT FROM gridex_unattributed_intake.sha_v1(p_cleartext) THEN
      RAISE EXCEPTION 'retained_smime_clear_original_required' USING ERRCODE = '23514';
    END IF;

    -- The existing application decrypts the exact source CMS. Lock the
    -- current company certificate so a retired or foreign key cannot attest it.
    PERFORM 1 FROM public.ediel_certificates
    WHERE id = p_certificate_id AND company_id = p_mail.company_id AND environment = p_mail.environment
      AND status = 'active' AND usage = 'inbound_private'
    FOR SHARE;
    IF NOT FOUND THEN
      PERFORM gridex_unattributed_intake.require_shared_smime_ack_v1(
        p_mail.company_id, p_mail.environment, p_mail.received_at, p_certificate_id, p_cleartext
      );
    END IF;

    INSERT INTO public.inbound_email_attachments(
      inbound_email_message_id, company_id, filename, mime_type, raw_text, size_bytes, is_edifact_candidate, metadata
    ) VALUES(
      p_mail.id, p_mail.company_id, 'retained-smime-recovery.edi', 'application/edifact', p_cleartext,
      octet_length(p_cleartext), true, jsonb_build_object('retainedSmimeRecovery', true)
    ) RETURNING * INTO v_attachment;

    INSERT INTO gridex_unattributed_intake.retained_smime_recoveries(
      inbound_email_message_id, company_id, environment, mailbox_id, failed_payload_id, attachment_id,
      ciphertext_hash, cleartext_hash, certificate_id, received_at
    ) VALUES(
      p_mail.id,p_mail.company_id,p_mail.environment,p_mail.mailbox_id,p_failed_payload_id,v_attachment.id,
      p_mail.raw_mailbox_bytes_sha256,p_clear_sha256,p_certificate_id,p_mail.received_at
    ) RETURNING * INTO v_link;
  END IF;

  SELECT * INTO v_attachment FROM public.inbound_email_attachments
  WHERE id = v_link.attachment_id AND company_id = v_link.company_id
    AND inbound_email_message_id = v_link.inbound_email_message_id FOR SHARE;
  SELECT snapshot_hash INTO v_snapshot FROM gridex_unattributed_intake.attachment_births
  WHERE attachment_id = v_attachment.id AND inbound_email_message_id = p_mail.id;
  IF v_attachment.id IS NULL OR v_snapshot IS NULL
     OR gridex_unattributed_intake.attachment_hash_v1(v_attachment) IS DISTINCT FROM v_snapshot
     OR v_link.cleartext_hash IS DISTINCT FROM gridex_unattributed_intake.sha_v1(v_attachment.raw_text) THEN
    RAISE EXCEPTION 'retained_smime_projection_custody_required' USING ERRCODE = '23514';
  END IF;
  RETURN jsonb_build_object(
    'status','recovered', 'sourceMailId',p_mail.id, 'companyId',p_mail.company_id, 'environment',p_mail.environment,
    'cipherHash',v_link.ciphertext_hash, 'clearHash',v_link.cleartext_hash, 'cleartext',v_attachment.raw_text,
    'attachmentId',v_attachment.id, 'receivedAt',v_link.received_at, 'replayed',v_replayed
  );
END
$$;
