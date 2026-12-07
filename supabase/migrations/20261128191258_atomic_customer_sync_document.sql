DO $migration$
BEGIN
  CREATE FUNCTION public.gridex_create_customer_sync_document_v1(
    p_company_id uuid,
    p_customer_id uuid,
    p_api_client_id uuid,
    p_document_id uuid,
    p_document jsonb,
    p_customer_number text,
    p_external_customer_id text
  ) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO ''
  AS $function$
  DECLARE
    requested public.customer_documents%ROWTYPE;
    written_id uuid;
    matching_documents uuid[];
    document_reference text;
    document_event_id uuid;
    document_outbox_id uuid;
    event_key text;
    request_sha text;
    received_at timestamptz := pg_catalog.clock_timestamp();
  BEGIN
    IF p_company_id IS NULL OR p_customer_id IS NULL OR p_api_client_id IS NULL OR p_document_id IS NULL OR
       pg_catalog.jsonb_typeof(p_document) IS DISTINCT FROM 'object' OR
       p_document - ARRAY[
         'contract_id', 'customer_site_id', 'metering_point_id', 'document_type', 'title', 'status',
         'public_url', 'file_name', 'mime_type', 'file_size_bytes', 'metadata', 'raw_payload'
       ] <> '{}'::jsonb THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_sync_document_input_invalid';
    END IF;

    PERFORM 1
    FROM public.integration_api_clients c
    WHERE c.company_id = p_company_id AND c.id = p_api_client_id
      AND c.status = 'active' AND c.deleted_at IS NULL
      AND (c.expires_at IS NULL OR c.expires_at > received_at)
      AND public.integration_api_scope_present_v1(c.scopes, 'customer_sync.write');
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_sync_document_client_scope_required';
    END IF;
    -- Serialize reference/URL discovery for this customer and fence a merge through commit.
    PERFORM 1 FROM public.customers c WHERE c.company_id = p_company_id AND c.id = p_customer_id
      AND c.merged_into_customer_id IS NULL FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'customer_sync_document_customer_scope_required';
    END IF;

    requested := pg_catalog.jsonb_populate_record(NULL::public.customer_documents, p_document);
    IF requested.document_type IS NULL OR requested.title IS NULL OR requested.status IS NULL OR
       pg_catalog.jsonb_typeof(requested.metadata) IS DISTINCT FROM 'object' OR
       pg_catalog.jsonb_typeof(requested.raw_payload) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_sync_document_input_invalid';
    END IF;
    IF (requested.contract_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.customer_contracts c
          WHERE c.id = requested.contract_id AND c.company_id = p_company_id AND c.customer_id = p_customer_id
        )) OR (requested.customer_site_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.customer_sites s
          WHERE s.id = requested.customer_site_id AND s.company_id = p_company_id AND s.customer_id = p_customer_id
        )) OR (requested.metering_point_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.metering_points m
          WHERE m.id = requested.metering_point_id AND m.company_id = p_company_id
            AND (m.customer_id = p_customer_id OR
                 requested.customer_site_id = COALESCE(m.customer_site_id, m.site_id))
        )) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'customer_sync_document_graph_scope_required';
    END IF;

    event_key := 'tenant-sync:document-created:v1:' || p_company_id || ':' || p_customer_id || ':' || p_document_id;
    request_sha := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'document', p_document, 'api_client_id', p_api_client_id,
      'customer_number', p_customer_number, 'external_customer_id', p_external_customer_id
    )::text, 'UTF8'), 'sha256'), 'hex');

    -- The same reserved ID is a replay and must prove its original transaction.
    -- A distinct request ID must perform the original reference-first lookup
    -- again while owning the customer lock, before allocating a second row.
    IF NOT EXISTS (SELECT 1 FROM public.customer_documents d WHERE d.id = p_document_id) THEN
      document_reference := NULLIF(requested.metadata->>'document_reference', '');
      IF document_reference IS NOT NULL THEN
        SELECT ARRAY(
          SELECT d.id FROM public.customer_documents d
          WHERE d.company_id = p_company_id AND d.customer_id = p_customer_id
            AND d.metadata @> pg_catalog.jsonb_build_object('document_reference', document_reference)
          LIMIT 2
        ) INTO matching_documents;
      END IF;
      IF COALESCE(pg_catalog.cardinality(matching_documents), 0) = 0 AND requested.public_url IS NOT NULL THEN
        SELECT ARRAY(
          SELECT d.id FROM public.customer_documents d
          WHERE d.company_id = p_company_id AND d.customer_id = p_customer_id AND d.public_url = requested.public_url
          LIMIT 2
        ) INTO matching_documents;
      END IF;
      IF pg_catalog.cardinality(matching_documents) > 1 THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'customer_sync_document_reference_ambiguous';
      END IF;
      IF pg_catalog.cardinality(matching_documents) = 1 THEN
        RETURN pg_catalog.jsonb_build_object(
          'kind', 'existing', 'companyId', p_company_id, 'customerId', p_customer_id,
          'documentId', matching_documents[1]
        );
      END IF;
    END IF;

    INSERT INTO public.customer_documents (
      id, company_id, customer_id, contract_id, customer_site_id, metering_point_id,
      document_type, title, status, public_url, file_name, mime_type, file_size_bytes,
      source, source_system, metadata, raw_payload, audit, created_at, updated_at
    ) VALUES (
      p_document_id, p_company_id, p_customer_id, requested.contract_id, requested.customer_site_id, requested.metering_point_id,
      requested.document_type, requested.title, requested.status, requested.public_url, requested.file_name,
      requested.mime_type, requested.file_size_bytes, 'tenant_api', 'tenant_api', requested.metadata, requested.raw_payload,
      pg_catalog.jsonb_build_object('received_at', received_at, 'api_client_id', p_api_client_id), received_at, received_at
    ) ON CONFLICT (id) DO NOTHING
    RETURNING id INTO written_id;

    IF written_id IS NULL THEN
      SELECT e.id, o.id INTO document_event_id, document_outbox_id
      FROM public.customer_documents d
      JOIN public.domain_events e ON e.company_id = d.company_id AND e.subject_customer_id = d.customer_id
        AND e.aggregate_type = 'customer' AND e.aggregate_id = d.customer_id::text
        AND e.source = 'tenant_customer_sync_api' AND e.event_type = 'document.created' AND e.idempotency_key = event_key
        AND e.payload @> pg_catalog.jsonb_build_object('document_id', d.id, 'creation_sha256', request_sha)
      JOIN public.event_outbox o ON o.company_id = d.company_id AND o.domain_event_id = e.id
        AND o.destination_type = 'webhook' AND o.destination_key = 'webhook_fanout_v1'
      WHERE d.id = p_document_id AND d.company_id = p_company_id AND d.customer_id = p_customer_id;
      IF document_event_id IS NULL OR document_outbox_id IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'customer_sync_document_creation_receipt_conflict';
      END IF;
    ELSE
      INSERT INTO public.domain_events (
        company_id, event_type, aggregate_type, aggregate_id, subject_customer_id, source, idempotency_key, payload
      ) VALUES (
        p_company_id, 'document.created', 'customer', p_customer_id::text, p_customer_id,
        'tenant_customer_sync_api', event_key, pg_catalog.jsonb_build_object(
          'customer_id', p_customer_id, 'customer_number', p_customer_number, 'external_customer_id', p_external_customer_id,
          'contract_id', requested.contract_id, 'customer_site_id', requested.customer_site_id,
          'metering_point_id', requested.metering_point_id, 'document_id', written_id,
          'document_type', requested.document_type, 'creation_sha256', request_sha)
      ) RETURNING id INTO STRICT document_event_id;
      INSERT INTO public.event_outbox (
        company_id, domain_event_id, destination_type, destination_key, status, attempts, max_attempts, available_at, payload
      ) VALUES (
        p_company_id, document_event_id, 'webhook', 'webhook_fanout_v1', 'queued', 0, 12, received_at,
        pg_catalog.jsonb_build_object('event_type', 'document.created', 'aggregate_type', 'customer', 'aggregate_id', p_customer_id)
      ) RETURNING id INTO STRICT document_outbox_id;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'kind', 'created', 'companyId', p_company_id, 'customerId', p_customer_id, 'documentId', p_document_id,
      'eventId', document_event_id, 'outboxId', document_outbox_id, 'replayed', written_id IS NULL
    );
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.gridex_create_customer_sync_document_v1(uuid, uuid, uuid, uuid, jsonb, text, text)
    FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.gridex_create_customer_sync_document_v1(uuid, uuid, uuid, uuid, jsonb, text, text)
    TO service_role;
END;
$migration$;
