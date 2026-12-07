-- S1-G (follow-up to G2-D-TENANT-ACK-OMBUD): platform-admin action that
-- corrects inbound S/MIME payload rows attributed to the decrypting
-- certificate's company instead of the verified tenant.
--
-- From 2026-10-04 (PR #484) the mail poller stored ediel_message_payloads
-- rows of kind inbound_smime (decrypted raw_payload) with
-- company_id = smime.matchedCompanyId. ediel_message_payloads_tenant_select
-- lets that company read the decrypted mail, even when the EDIFACT inside
-- belongs to another tenant behind the ombud 21660.
--
-- Target company per row:
--   * the verified company when every inbound ediel_messages row created from
--     the same mail carries exactly one company and inbound_email_messages
--     .company_id is that company;
--   * otherwise NULL (technical custody, readable by platform admins only).
-- AI/BI rows are excluded: their header was verified against the company at
-- storage and gridex_ai_processing.guard_payload_storage_v1 makes them
-- immutable. They, DSN observations and AI/BI decisions under the
-- certificate's company are only listed by the dry run.
--
-- The action is idempotent: a moved row no longer matches
-- metadata->>'matchedCompanyId' = company_id, a cleared row has no company.
-- Every change is audited first (audit_logs, company_id NULL, actor
-- auth.uid()). pg_policies are not changed.
BEGIN;

CREATE SCHEMA gridex_ediel_smime_reattribution;
REVOKE ALL ON SCHEMA gridex_ediel_smime_reattribution FROM PUBLIC, anon, authenticated, service_role;

-- One definition of the scope and the target rule for dry run and apply.
CREATE FUNCTION gridex_ediel_smime_reattribution.scope_v1()
RETURNS TABLE(payload_id uuid, inbound_email_message_id uuid, current_company_id uuid,
  target_company_id uuid, reason text, ai_bi boolean, created_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  WITH base AS (
    SELECT p.id, p.inbound_email_message_id, p.company_id, p.created_at,
      (coalesce(p.raw_payload, '') ~ '(^|\n)[\t ]*(AI|BI);'
        OR p.raw_payload LIKE chr(65279) || 'AI;%' OR p.raw_payload LIKE chr(65279) || 'BI;%') AS ai_bi
    FROM public.ediel_message_payloads p
    WHERE p.payload_kind = 'inbound_smime'
      AND p.security_status = 'decrypted'
      AND p.ediel_message_id IS NULL
      AND p.company_id IS NOT NULL
      AND p.metadata->>'matchedCompanyId' = p.company_id::text
      AND p.created_at >= timestamptz '2026-10-04 00:00:00+00'
  ), links AS (
    SELECT e.inbound_email_message_id,
      count(*) AS messages,
      count(*) FILTER (WHERE e.company_id IS NULL) AS unattributed,
      count(DISTINCT e.company_id) AS companies,
      min(e.company_id::text)::uuid AS company_id
    FROM public.ediel_messages e
    JOIN (SELECT DISTINCT b.inbound_email_message_id FROM base b) mails
      ON mails.inbound_email_message_id = e.inbound_email_message_id
    WHERE e.direction = 'inbound'
    GROUP BY e.inbound_email_message_id
  )
  SELECT b.id, b.inbound_email_message_id, b.company_id,
    CASE WHEN l.messages > 0 AND l.unattributed = 0 AND l.companies = 1 AND m.company_id = l.company_id
      THEN l.company_id END,
    CASE WHEN m.id IS NULL OR l.messages IS NULL THEN 'no_verified_link'
      WHEN l.unattributed > 0 OR l.companies <> 1 THEN 'linked_companies_ambiguous'
      WHEN m.company_id IS DISTINCT FROM l.company_id THEN 'mail_company_unverified'
      ELSE 'verified_link' END,
    b.ai_bi, b.created_at
  FROM base b
  LEFT JOIN public.inbound_email_messages m ON m.id = b.inbound_email_message_id
  LEFT JOIN links l ON l.inbound_email_message_id = b.inbound_email_message_id
$$;
REVOKE ALL ON FUNCTION gridex_ediel_smime_reattribution.scope_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_ediel_smime_payload_reattribution_v1(p_apply boolean, p_limit integer DEFAULT 500)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  actor uuid := auth.uid();
  picked jsonb;
  changed integer := 0;
  remaining bigint;
  result jsonb;
BEGIN
  IF public.gridex_is_current_session_allowed() IS NOT TRUE THEN
    RAISE EXCEPTION 'smime_payload_reattribution_session_required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.gridex_user_is_platform_admin() THEN
    RAISE EXCEPTION 'smime_payload_reattribution_platform_admin_required' USING ERRCODE = '42501';
  END IF;
  IF p_apply IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'smime_payload_reattribution_arguments_invalid' USING ERRCODE = '22023';
  END IF;

  IF NOT p_apply THEN
    WITH scope AS (SELECT * FROM gridex_ediel_smime_reattribution.scope_v1()),
    candidates AS (SELECT * FROM scope WHERE NOT ai_bi)
    SELECT jsonb_build_object(
      'mode', 'dry_run',
      'totals', (SELECT jsonb_build_object(
        'candidates', count(*),
        'toChange', count(*) FILTER (WHERE c.target_company_id IS DISTINCT FROM c.current_company_id),
        'toVerifiedCompany', count(*) FILTER (WHERE c.target_company_id IS NOT NULL AND c.target_company_id <> c.current_company_id),
        'toNull', count(*) FILTER (WHERE c.target_company_id IS NULL),
        'alreadyCorrect', count(*) FILTER (WHERE c.target_company_id = c.current_company_id)) FROM candidates c),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'payloadId', r.payload_id, 'inboundEmailMessageId', r.inbound_email_message_id,
          'currentCompanyId', r.current_company_id, 'targetCompanyId', r.target_company_id,
          'reason', r.reason, 'change', r.target_company_id IS DISTINCT FROM r.current_company_id)
          ORDER BY r.target_company_id IS NOT DISTINCT FROM r.current_company_id, r.created_at, r.payload_id)
        FROM (SELECT * FROM candidates c
          ORDER BY c.target_company_id IS NOT DISTINCT FROM c.current_company_id, c.created_at, c.payload_id
          LIMIT p_limit) r), '[]'::jsonb),
      'related', jsonb_build_object(
        'aiBiPayloads', coalesce((SELECT jsonb_agg(jsonb_build_object('payloadId', s.payload_id,
            'inboundEmailMessageId', s.inbound_email_message_id, 'companyId', s.current_company_id) ORDER BY s.created_at, s.payload_id)
          FROM (SELECT * FROM scope s WHERE s.ai_bi ORDER BY s.created_at, s.payload_id LIMIT p_limit) s), '[]'::jsonb),
        'dsnObservations', coalesce((SELECT jsonb_agg(jsonb_build_object('observationId', d.id,
            'inboundEmailMessageId', d.inbound_email_message_id, 'companyId', d.company_id) ORDER BY d.observed_at, d.id)
          FROM (SELECT DISTINCT o.id, o.inbound_email_message_id, o.company_id, o.observed_at
            FROM gridex_ediel_transport.dsn_observations o
            JOIN scope s ON s.inbound_email_message_id = o.inbound_email_message_id AND s.current_company_id = o.company_id
            ORDER BY o.observed_at, o.id LIMIT p_limit) d), '[]'::jsonb),
        'aiBiDecisions', coalesce((SELECT jsonb_agg(jsonb_build_object('inboundEmailMessageId', a.mail_id,
            'decisionId', a.decision_id, 'companyId', a.company_id) ORDER BY a.mail_id)
          FROM (SELECT DISTINCT m.id AS mail_id, x.id AS decision_id, x.company_id
            FROM public.inbound_email_messages m
            JOIN gridex_ai_processing.decisions x ON x.id = m.ai_processing_decision_id
            JOIN scope s ON s.inbound_email_message_id = m.id AND s.current_company_id = x.company_id
            ORDER BY m.id LIMIT p_limit) a), '[]'::jsonb)))
    INTO result;
    RETURN result;
  END IF;

  -- One apply at a time; each batch is atomic with its audit rows.
  PERFORM pg_advisory_xact_lock(hashtextextended('gridex_ediel_smime_payload_reattribution_v1', 0));
  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.created_at, c.payload_id), '[]'::jsonb) INTO picked
  FROM (SELECT s.payload_id, s.inbound_email_message_id, s.current_company_id, s.target_company_id, s.reason, s.created_at
    FROM gridex_ediel_smime_reattribution.scope_v1() s
    WHERE NOT s.ai_bi AND s.target_company_id IS DISTINCT FROM s.current_company_id
    ORDER BY s.created_at, s.payload_id
    LIMIT p_limit) c;

  INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  SELECT NULL, actor, 'ediel_message_payload', x.payload_id::text, 'ediel_smime_payload_company_reattributed',
    jsonb_build_object('company_id', x.current_company_id),
    jsonb_build_object('company_id', x.target_company_id),
    jsonb_build_object('reason', x.reason, 'inbound_email_message_id', x.inbound_email_message_id,
      'follow_up', 'S1-G G2-D-TENANT-ACK-OMBUD')
  FROM jsonb_to_recordset(picked) AS x(payload_id uuid, inbound_email_message_id uuid,
    current_company_id uuid, target_company_id uuid, reason text);

  UPDATE public.ediel_message_payloads p
     SET company_id = x.target_company_id, updated_at = clock_timestamp()
    FROM jsonb_to_recordset(picked) AS x(payload_id uuid, current_company_id uuid, target_company_id uuid)
   WHERE p.id = x.payload_id
     AND p.company_id = x.current_company_id
     AND p.company_id IS DISTINCT FROM x.target_company_id;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> jsonb_array_length(picked) THEN
    RAISE EXCEPTION 'smime_payload_reattribution_concurrent_change' USING ERRCODE = '40001';
  END IF;

  SELECT count(*) INTO remaining FROM gridex_ediel_smime_reattribution.scope_v1() s
  WHERE NOT s.ai_bi AND s.target_company_id IS DISTINCT FROM s.current_company_id;
  RETURN jsonb_build_object('mode', 'apply', 'changed', changed, 'remaining', remaining);
END
$$;

COMMENT ON FUNCTION public.gridex_ediel_smime_payload_reattribution_v1(boolean, integer) IS
  'S1-G: platform admin dry run (p_apply false) or batched apply of inbound_smime payload company correction, audited in audit_logs.';

REVOKE ALL ON FUNCTION public.gridex_ediel_smime_payload_reattribution_v1(boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smime_payload_reattribution_v1(boolean, integer) TO authenticated, service_role;

COMMIT;
