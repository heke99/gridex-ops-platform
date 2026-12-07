-- S1-G (follow-up to G2-D-TENANT-ACK-OMBUD): platform-admin action that
-- corrects inbound S/MIME payload rows attributed to the decrypting
-- certificate's company instead of the verified tenant.
--
-- From 2026-10-04 (PR #484) the mail poller stored ediel_message_payloads
-- rows of kind inbound_smime (decrypted raw_payload) with
-- company_id = smime.matchedCompanyId. Before that the column was always
-- NULL, so no date bound is needed. ediel_message_payloads_tenant_select lets
-- that company read the decrypted mail, even when the EDIFACT inside belongs
-- to another tenant behind the ombud 21660.
--
-- Candidates: decrypted inbound_smime rows whose company is the certificate's
-- (metadata matchedCompanyId, compared as a uuid: EDIEL_SMIME_CERT_COMPANY_ID
-- may be upper case) and differs from the mailbox's own company. Rows of a
-- company-owned mailbox keep that company.
--
-- Target company per row: the verified company when every inbound
-- ediel_messages row created from the same mail carries that one company,
-- every acknowledgement among them (CONTRL, APERAK, UTILTS_ERR) is bound to a
-- sent original of that company through related_message_id, and the mail
-- carries the company. Otherwise NULL (technical custody, platform admins
-- only). Acknowledgements on main were attributed by the UNB receiver, which
-- is the ombud 21660 for represented tenants, so an unbound one never
-- verifies a company.
--
-- AI/BI rows are excluded: their header was verified against the company at
-- storage and gridex_ai_processing.guard_payload_storage_v1 makes them
-- immutable. There is no callable SQL AI/BI detector; the expression below is
-- that guard's own, wrapped so NULL is not AI/BI. AI/BI rows, DSN observations
-- and AI/BI decisions under the certificate's company are only listed.
--
-- Idempotent: a moved row no longer matches matchedCompanyId, a cleared row has
-- no company. Every change is audited first (audit_logs, company_id NULL,
-- actor auth.uid()). pg_policies are not changed.
BEGIN;

CREATE SCHEMA gridex_ediel_smime_reattribution;
REVOKE ALL ON SCHEMA gridex_ediel_smime_reattribution FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_ediel_smime_reattribution.safe_uuid_v1(value text)
RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN btrim(value) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN btrim(value)::uuid END
$$;

-- One definition of the scope and the target rule for dry run and apply.
CREATE FUNCTION gridex_ediel_smime_reattribution.scope_v1()
RETURNS TABLE(payload_id uuid, inbound_email_message_id uuid, current_company_id uuid,
  target_company_id uuid, reason text, ai_bi boolean, created_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  WITH base AS (
    SELECT p.id, p.inbound_email_message_id, p.company_id, p.created_at,
      coalesce(p.raw_payload ~ '(^|\n)[\t ]*(AI|BI);'
        OR p.raw_payload LIKE chr(65279) || 'AI;%' OR p.raw_payload LIKE chr(65279) || 'BI;%', false) AS ai_bi
    FROM public.ediel_message_payloads p
    LEFT JOIN public.inbound_email_messages mail ON mail.id = p.inbound_email_message_id
    LEFT JOIN public.ediel_mailboxes box ON box.id = coalesce(mail.mailbox_id,
      gridex_ediel_smime_reattribution.safe_uuid_v1(p.metadata->>'mailboxId'))
    WHERE p.payload_kind = 'inbound_smime'
      AND p.security_status = 'decrypted'
      AND p.ediel_message_id IS NULL
      AND p.company_id IS NOT NULL
      AND gridex_ediel_smime_reattribution.safe_uuid_v1(p.metadata->>'matchedCompanyId') = p.company_id
      AND p.company_id IS DISTINCT FROM box.company_id
  ), links AS (
    SELECT e.inbound_email_message_id,
      count(*) AS messages,
      count(*) FILTER (WHERE e.company_id IS NULL) AS unattributed,
      count(DISTINCT e.company_id) AS companies,
      min(e.company_id::text)::uuid AS company_id,
      count(*) FILTER (WHERE (e.message_family IN ('CONTRL', 'APERAK', 'UTILTS_ERR') OR upper(coalesce(e.message_code, '')) = 'ERR')
        AND NOT EXISTS (SELECT FROM public.ediel_messages original
          WHERE original.id = e.related_message_id AND original.direction = 'outbound'
            AND original.company_id = e.company_id AND original.environment = e.environment)) AS unbound_acks
    FROM public.ediel_messages e
    JOIN (SELECT DISTINCT b.inbound_email_message_id FROM base b) mails
      ON mails.inbound_email_message_id = e.inbound_email_message_id
    WHERE e.direction = 'inbound'
    GROUP BY e.inbound_email_message_id
  ), ruled AS (
    SELECT b.*, l.company_id AS linked_company_id,
      CASE WHEN m.id IS NULL OR l.messages IS NULL THEN 'no_verified_link'
        WHEN l.unattributed = l.messages THEN 'technical_custody'
        WHEN l.unattributed > 0 OR l.companies <> 1 THEN 'linked_companies_ambiguous'
        WHEN l.unbound_acks > 0 THEN 'ack_unb_attributed'
        WHEN m.company_id IS DISTINCT FROM l.company_id THEN 'mail_company_unverified'
        ELSE 'verified_link' END AS reason
    FROM base b
    LEFT JOIN public.inbound_email_messages m ON m.id = b.inbound_email_message_id
    LEFT JOIN links l ON l.inbound_email_message_id = b.inbound_email_message_id
  )
  SELECT r.id, r.inbound_email_message_id, r.company_id,
    CASE WHEN r.reason = 'verified_link' THEN r.linked_company_id END,
    r.reason, r.ai_bi, r.created_at
  FROM ruled r
$$;
REVOKE ALL ON FUNCTION gridex_ediel_smime_reattribution.safe_uuid_v1(text) FROM PUBLIC, anon, authenticated, service_role;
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
    candidates AS (SELECT * FROM scope WHERE NOT ai_bi),
    dsn AS (
      SELECT DISTINCT o.id, o.inbound_email_message_id, o.company_id, o.observed_at
      FROM gridex_ediel_transport.dsn_observations o
      JOIN scope s ON s.inbound_email_message_id = o.inbound_email_message_id AND s.current_company_id = o.company_id
    ),
    decisions AS (
      SELECT DISTINCT m.id AS mail_id, x.id AS decision_id, x.company_id
      FROM public.inbound_email_messages m
      JOIN gridex_ai_processing.decisions x ON x.id = m.ai_processing_decision_id
      JOIN scope s ON s.inbound_email_message_id = m.id AND s.current_company_id = x.company_id
    )
    SELECT jsonb_build_object(
      'mode', 'dry_run',
      'totals', (SELECT jsonb_build_object(
        'candidates', count(*),
        'toChange', count(*) FILTER (WHERE c.target_company_id IS DISTINCT FROM c.current_company_id),
        'toVerifiedCompany', count(*) FILTER (WHERE c.target_company_id IS NOT NULL AND c.target_company_id <> c.current_company_id),
        'toNull', count(*) FILTER (WHERE c.target_company_id IS NULL),
        'alreadyCorrect', count(*) FILTER (WHERE c.target_company_id = c.current_company_id),
        -- Visibility of what the filter leaves out (AI/BI, company-owned
        -- mailboxes, unparseable certificate company, other kinds of rows).
        'inboundSmimeWithCompany', (SELECT count(*) FROM public.ediel_message_payloads p
          WHERE p.payload_kind = 'inbound_smime' AND p.company_id IS NOT NULL),
        'notCandidates', (SELECT count(*) FROM public.ediel_message_payloads p
          WHERE p.payload_kind = 'inbound_smime' AND p.company_id IS NOT NULL) - count(*)) FROM candidates c),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'payloadId', r.payload_id, 'inboundEmailMessageId', r.inbound_email_message_id,
          'currentCompanyId', r.current_company_id, 'targetCompanyId', r.target_company_id,
          'reason', r.reason, 'change', r.target_company_id IS DISTINCT FROM r.current_company_id)
          ORDER BY r.target_company_id IS NOT DISTINCT FROM r.current_company_id, r.created_at, r.payload_id)
        FROM (SELECT * FROM candidates c
          ORDER BY c.target_company_id IS NOT DISTINCT FROM c.current_company_id, c.created_at, c.payload_id
          LIMIT p_limit) r), '[]'::jsonb),
      'related', jsonb_build_object(
        'aiBiPayloadsTotal', (SELECT count(*) FROM scope s WHERE s.ai_bi),
        'aiBiPayloads', coalesce((SELECT jsonb_agg(jsonb_build_object('payloadId', s.payload_id,
            'inboundEmailMessageId', s.inbound_email_message_id, 'companyId', s.current_company_id) ORDER BY s.created_at, s.payload_id)
          FROM (SELECT * FROM scope s WHERE s.ai_bi ORDER BY s.created_at, s.payload_id LIMIT p_limit) s), '[]'::jsonb),
        'dsnObservationsTotal', (SELECT count(*) FROM dsn),
        'dsnObservations', coalesce((SELECT jsonb_agg(jsonb_build_object('observationId', d.id,
            'inboundEmailMessageId', d.inbound_email_message_id, 'companyId', d.company_id) ORDER BY d.observed_at, d.id)
          FROM (SELECT * FROM dsn ORDER BY observed_at, id LIMIT p_limit) d), '[]'::jsonb),
        'aiBiDecisionsTotal', (SELECT count(*) FROM decisions),
        'aiBiDecisions', coalesce((SELECT jsonb_agg(jsonb_build_object('inboundEmailMessageId', a.mail_id,
            'decisionId', a.decision_id, 'companyId', a.company_id) ORDER BY a.mail_id, a.decision_id)
          FROM (SELECT * FROM decisions ORDER BY mail_id, decision_id LIMIT p_limit) a), '[]'::jsonb)))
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

REVOKE ALL ON FUNCTION public.gridex_ediel_smime_payload_reattribution_v1(boolean, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smime_payload_reattribution_v1(boolean, integer) TO authenticated;

COMMIT;
