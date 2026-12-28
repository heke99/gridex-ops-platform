-- Stäng äldre direktläsning och begränsa M08 till giltiga rapportreferenser.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '12s';

DO $guard$
DECLARE
  observed_state jsonb;
  profile text;
  previous_profile text;
  iteration integer;
  target constant regclass := 'public.inbound_email_messages'::regclass;
BEGIN
  IF current_setting('session_replication_role') <> 'origin'
     OR current_setting('server_version_num')::integer / 10000 <> 17 THEN
    RAISE EXCEPTION 'inbound_scope_environment_changed' USING ERRCODE='55000';
  END IF;
  -- DROP POLICY takes this lock. Never queue behind active processing.
  LOCK TABLE ONLY public.inbound_email_messages IN ACCESS EXCLUSIVE MODE NOWAIT;
  FOR iteration IN 1..2 LOOP
    IF NOT EXISTS (
      SELECT FROM pg_class c
      WHERE c.oid=target AND c.relkind='r' AND NOT c.relispartition AND c.relrowsecurity
        AND NOT c.relforcerowsecurity AND c.relowner='postgres'::regrole
        AND NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=target OR inhrelid=target)
        AND NOT EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=target AND a.attacl IS NOT NULL)
        AND (SELECT array_agg(v::text ORDER BY v::text COLLATE "C")
             FROM unnest(c.relacl) v) = ARRAY['authenticated=arwdxtm/postgres',
               'postgres=arwdDxtm/postgres','service_role=arwdDxtm/postgres']
    ) THEN
      RAISE EXCEPTION 'inbound_scope_object_or_grants_changed' USING ERRCODE='55000';
    END IF;
    IF EXISTS (
      SELECT FROM (VALUES
        ('gridex_is_current_session_allowed','4375a29de07d6da10a1730267250d91abdd8b6d8f796e580a513076a2a6ad66b','search_path=public, auth, pg_catalog, pg_temp'),
        ('gridex_user_company_ids','bba9c5c401d04dce6ce129b9cd7f44182827cadbdb143fea77864a2732356e0e','search_path=public, auth, pg_temp'),
        ('gridex_user_is_platform_admin','83bc103bb22476ee58d89d4cf4cf2c9ff4d9ed62879a3d554dc9be01f0e6854b','search_path=public, auth, pg_temp')
      ) expected(fn,digest,config)
      WHERE (SELECT count(*) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
                AND p.proname=expected.fn) <> 1
        OR NOT EXISTS (
          SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
            AND p.proname=expected.fn AND p.prokind='f' AND p.pronargs=0
            AND p.prosecdef AND p.proowner='postgres'::regrole AND p.proconfig=ARRAY[expected.config]
            AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.digest
        )
    ) THEN
      RAISE EXCEPTION 'inbound_scope_session_prerequisites_changed' USING ERRCODE='55000';
    END IF;

    -- Same five relations and role/policy/column measurements as the frozen checks.
    WITH sensitive(tab) AS (
      VALUES ('public.ediel_route_profiles'),('public.inbound_email_attachments'),('public.inbound_email_messages'),
             ('gridex_unattributed_intake.retained_smime_recoveries'),('public.ediel_certificates')
    ), roles(role_name) AS (VALUES ('anon'::name),('authenticated'::name),('service_role'::name)),
    relations AS (
     SELECT s.tab,c.oid,c.relowner,c.relrowsecurity,c.relforcerowsecurity,c.relacl
     FROM sensitive s JOIN pg_catalog.pg_class c ON c.oid=s.tab::regclass
    ), observed(grp,item,payload) AS (
      SELECT 'role_boundary',u.role_name::text,pg_catalog.jsonb_build_array(
        z.rolsuper,z.rolbypassrls,z.rolcreaterole,
        pg_catalog.pg_has_role(u.role_name,'service_role','MEMBER'),
        pg_catalog.pg_has_role(u.role_name,'postgres','MEMBER'),
        pg_catalog.pg_has_role(u.role_name,'pg_read_all_data','MEMBER'),
        pg_catalog.pg_has_role(u.role_name,'pg_write_all_data','MEMBER'))
      FROM roles u JOIN pg_catalog.pg_roles z ON z.rolname=u.role_name WHERE u.role_name IN ('anon','authenticated')
      UNION ALL
      SELECT 'guard_rls',r.tab,pg_catalog.jsonb_build_array(pg_catalog.pg_get_userbyid(r.relowner),r.relrowsecurity,r.relforcerowsecurity)
      FROM relations r
      UNION ALL
      SELECT 'guard_policies',r.tab||'.'||p.polname,pg_catalog.jsonb_build_array(p.polcmd,p.polpermissive,
          ARRAY(SELECT CASE WHEN x=0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x)::text END
                  FROM pg_catalog.unnest(p.polroles) x ORDER BY 1),
          pg_catalog.pg_get_expr(p.polqual,p.polrelid,false),pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid,false))
      FROM relations r JOIN pg_catalog.pg_policy p ON p.polrelid=r.oid
      UNION ALL
      SELECT 'guard_table_access',r.tab||'.'||a.attname||'.'||u.role_name,pg_catalog.jsonb_build_array(
        pg_catalog.has_column_privilege(u.role_name,r.oid,a.attnum,'SELECT'),
        pg_catalog.has_column_privilege(u.role_name,r.oid,a.attnum,'INSERT'),
        pg_catalog.has_column_privilege(u.role_name,r.oid,a.attnum,'UPDATE'),
        pg_catalog.has_table_privilege(u.role_name,r.oid,'DELETE,TRUNCATE,TRIGGER'))
      FROM relations r JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid CROSS JOIN roles u
      WHERE a.attnum>0 AND NOT a.attisdropped
    ), actual AS (
      SELECT grp,pg_catalog.count(*) AS n,
        pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.string_agg(
          pg_catalog.jsonb_build_array(item,payload)::text,E'\n' ORDER BY item COLLATE "C", payload::text COLLATE "C"),'UTF8')),'hex') AS digest
      FROM observed GROUP BY grp
    ) SELECT jsonb_object_agg(grp,jsonb_build_array(n,digest)) INTO observed_state FROM actual;

    IF observed_state->'role_boundary' IS DISTINCT FROM '[2,"77ff75fe7ff7aeefe8e5a04cc69d058113eff4a103b1d899b2993b96f252d99b"]'::jsonb
       OR observed_state->'guard_rls' IS DISTINCT FROM '[5,"26dc7182f38b0b9fa20ce5efc0801c398fba9a26693e9c934e725b9f82b1ff24"]'::jsonb
       OR has_column_privilege('authenticated','public.inbound_email_attachments','raw_text','SELECT')
       OR has_column_privilege('anon','public.inbound_email_attachments','raw_text','SELECT')
       OR has_column_privilege('anon',target,'raw_email','SELECT')
       OR NOT has_column_privilege('service_role',target,'raw_email','SELECT')
       OR NOT has_column_privilege('service_role','public.inbound_email_attachments','raw_text','SELECT') THEN
      RAISE EXCEPTION 'inbound_scope_boundary_changed' USING ERRCODE='55000';
    END IF;

    -- Exact profile pairs, never independent lists of acceptable totals.
    profile := CASE
      WHEN observed_state->'guard_table_access' = '[597,"0ce3902e3fc6a0a47a83edcb72d840398085964903e28e812f0c234f033b8689"]'::jsonb
        AND observed_state->'guard_policies' = '[20,"26237a6414776976727cd1b78a31f853e4618f9f88de2e3c29454e9af5fe2136"]'::jsonb THEN 'canonical'
      WHEN observed_state->'guard_table_access' = '[612,"d8bec6dc633aa02406aba1188982842dc7942c303274697cc8852fa3976b8b77"]'::jsonb THEN
        CASE observed_state->'guard_policies'
          WHEN '[45,"81aaa719f0616dda28521a960c3c9a542505db9c3cdfdfb14de134c156e6ae3c"]'::jsonb THEN 'previous'
          WHEN '[44,"c1d8e7b7e5c7267770a6e21ff487e37d41caacbb16913c32eaabc283ce16e22f"]'::jsonb THEN 'closed'
        END
    END;
    IF profile IS NULL THEN
      RAISE EXCEPTION 'inbound_scope_profile_changed' USING ERRCODE='55000';
    END IF;
    IF iteration=1 THEN
      previous_profile := profile;
      IF profile='previous' THEN
        IF NOT EXISTS (SELECT FROM pg_policy p WHERE p.polrelid=target
          AND p.polname='gridex_mp_00dc6118b59493c977b0' AND p.polcmd='r'
          AND p.polpermissive AND p.polroles=ARRAY['authenticated'::regrole::oid]
          AND p.polwithcheck IS NULL
          AND encode(sha256(convert_to(to_jsonb(pg_get_expr(p.polqual,target,false))::text,'UTF8')),'hex')
              ='add74cd8253da830652ec025fa473e8d0a6dbcc4d0e7cc370ea85cb12cea6076') THEN
          RAISE EXCEPTION 'inbound_scope_policy_changed' USING ERRCODE='55000';
        END IF;
        DROP POLICY gridex_mp_00dc6118b59493c977b0 ON public.inbound_email_messages;
      END IF;
    ELSIF profile IS DISTINCT FROM (CASE WHEN previous_profile='previous' THEN 'closed' ELSE previous_profile END)
       OR EXISTS (
         SELECT FROM pg_policy p, unnest(p.polroles) role_oid
         WHERE p.polrelid=target AND p.polcmd IN ('r','*') AND p.polpermissive
           AND CASE WHEN role_oid=0 THEN true ELSE
             pg_has_role('anon',role_oid,'MEMBER') OR pg_has_role('authenticated',role_oid,'MEMBER') END
       ) THEN
      RAISE EXCEPTION 'inbound_scope_direct_access_not_closed' USING ERRCODE='55000';
    END IF;
  END LOOP;
END
$guard$;
CREATE FUNCTION gridex_ediel_inbound_context.m08_candidates_v1(p_company_id uuid, p_environment text, p_actor uuid)
RETURNS TABLE(id uuid, received_at timestamptz)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
SET row_security = on
AS $sources$
DECLARE
  observed timestamptz;
  today date;
BEGIN
  observed := clock_timestamp();
  today := (observed AT TIME ZONE 'Europe/Stockholm')::date;
  RETURN QUERY
  WITH open_environments AS MATERIALIZED (
    -- Mirror the restrictive company and protected-customer SELECT policies.
    SELECT DISTINCT r.environment
      FROM public.ediel_rule_reviews r
     WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.rule_id = 'M08'
       AND r.status IN ('watch', 'observed', 'action_required', 'late')
       AND r.resolved_at IS NULL
       AND (r.metering_point_id IS NULL OR r.metering_point_id NOT IN
           (SELECT o.id FROM gridex_protected_customers.owned_v1(false) o
            WHERE o.company_id IN (SELECT gridex_protected_customers.closed_companies_for_v1(p_actor))))
  )
  SELECT m.id, m.received_at
    FROM open_environments e
    JOIN public.inbound_email_messages m ON m.environment = e.environment AND m.company_id = p_company_id
    JOIN public.ediel_mailboxes b ON b.id = m.mailbox_id AND b.environment = m.environment AND b.is_active
   WHERE (
     -- Ordinary company-owned email, with no evidence of delegated transport.
     (b.company_id = m.company_id AND NOT b.is_shared_platform_mailbox
      AND b.metadata->>'scope' IS DISTINCT FROM 'platform_shared'
      AND NOT EXISTS (
        SELECT FROM public.tenant_counterparty_relations a
         WHERE a.company_id = m.company_id AND a.environment = m.environment
           AND a.relation_type = 'ediel_transport_agent'
           AND (m.received_at IS NULL OR
               (a.valid_from <= m.received_at AND (a.valid_to IS NULL OR m.received_at < a.valid_to))))
      AND NOT EXISTS (
        SELECT FROM public.ediel_messages x
         LEFT JOIN gridex_ediel_inbound_context.receipts h ON h.source_message_id = x.id
         WHERE x.inbound_email_message_id = m.id
           AND (x.company_id = m.company_id AND x.direction = 'inbound' AND x.environment = m.environment
                AND h.company_id = m.company_id AND h.environment = m.environment AND h.direction = 'inbound'
                AND h.status = 'ready' AND h.source_received_at = x.message_received_at
                -- Same UTF-8 bytes as gridex_ediel_inbound_context.capture().
                AND nullif(x.raw_payload,'') IS NOT NULL
                AND h.payload_sha256 = encode(sha256(convert_to(x.raw_payload,'UTF8')),'hex')
                AND (x.raw_payload_hash IS NULL OR x.raw_payload_hash = h.payload_sha256)
                AND (x.immutable_payload_hash IS NULL OR x.immutable_payload_hash = h.payload_sha256)
                AND h.context->>'legalActorId' = h.context->>'transportActorId'
                AND h.context#>>'{facts,transportRelation,id}' IS NULL) IS NOT TRUE))
     OR
     -- A shared mailbox does not identify a company. Require the exact
     -- recorded transport relation, not another mandate for the same agent.
     (b.company_id IS NULL AND b.is_shared_platform_mailbox
      AND m.received_at IS NOT NULL AND isfinite(m.received_at)
      AND (SELECT count(*) FROM public.ediel_messages x WHERE x.inbound_email_message_id = m.id) = 1
      AND EXISTS (
        SELECT FROM public.ediel_messages x
        JOIN gridex_ediel_inbound_context.receipts h ON h.source_message_id = x.id
        JOIN public.tenant_counterparty_relations a ON a.id::text = h.context#>>'{facts,transportRelation,id}'
        JOIN public.platform_actor_identifiers i ON i.actor_id = a.counterparty_actor_id
        WHERE x.inbound_email_message_id = m.id AND x.company_id = m.company_id
          AND x.direction = 'inbound' AND x.environment = m.environment
          AND h.company_id = m.company_id AND h.environment = m.environment AND h.direction = 'inbound'
          AND h.status = 'ready' AND h.source_received_at = x.message_received_at
          -- Same UTF-8 bytes as gridex_ediel_inbound_context.capture().
          AND nullif(x.raw_payload,'') IS NOT NULL
          AND h.payload_sha256 = encode(sha256(convert_to(x.raw_payload,'UTF8')),'hex')
          AND (x.raw_payload_hash IS NULL OR x.raw_payload_hash = h.payload_sha256)
          AND (x.immutable_payload_hash IS NULL OR x.immutable_payload_hash = h.payload_sha256)
          AND h.context->>'companyId' = m.company_id::text AND h.context->>'environment' = m.environment
          AND h.context->>'direction' = 'inbound'
          AND h.context->>'legalActorId' <> h.context->>'transportActorId'
          AND h.context->>'transportActorId' = a.counterparty_actor_id::text
          AND a.company_id = m.company_id AND a.environment = m.environment
          AND a.relation_type = 'ediel_transport_agent' AND a.is_enabled
          AND a.valid_from <= least(m.received_at,h.observed_at,observed)
          AND (a.valid_to IS NULL OR greatest(m.received_at,h.observed_at,observed) < a.valid_to)
          AND nullif(btrim(a.edi_agreement_reference),'') IS NOT NULL
          AND a.edi_agreement_signed_on <= today AND a.svk_approved_on <= today
          AND EXISTS (SELECT FROM unnest(a.mandate_roles) role WHERE lower(btrim(role))=lower(h.context->>'actorRole'))
          AND i.identifier_type = 'EdielId' AND i.is_verified
          AND i.identifier_value = h.context->>'transportEdielId'
          AND (i.valid_from IS NULL OR i.valid_from <= today) AND (i.valid_to IS NULL OR today <= i.valid_to)
          AND NOT EXISTS (
            SELECT FROM public.tenant_counterparty_relations other
             WHERE other.company_id = a.company_id AND other.environment = a.environment
               AND other.relation_type = a.relation_type AND other.is_enabled AND other.id <> a.id
               AND other.valid_from <= observed AND (other.valid_to IS NULL OR observed < other.valid_to))
      ))
   )
   ORDER BY m.received_at DESC NULLS LAST, m.id ASC
   LIMIT 100;
END
$sources$;
REVOKE ALL ON FUNCTION gridex_ediel_inbound_context.m08_candidates_v1(uuid,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_m08_report_options_v1(p_company_id uuid, p_environment text)
RETURNS TABLE(id uuid, received_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = on
AS $m08$
DECLARE
  ctx jsonb;
BEGIN
  IF (p_company_id IS NOT NULL AND p_environment IN ('test','production')
      AND current_setting('role', true) = 'authenticated'
      AND auth.role() = 'authenticated' AND auth.uid() IS NOT NULL
      AND public.gridex_is_current_session_allowed()
      AND public.gridex_user_is_platform_admin()
      AND public.gridex_can_read_company(p_company_id)) IS NOT TRUE THEN
    RETURN;
  END IF;

  -- Same company resolution as requireAdminPageAccess, including global
  -- platform administrators who do not have a company membership.
  ctx := public.canonical_authenticated_tenant_context(p_company_id);
  IF (ctx->'authorized' = 'true'::jsonb AND ctx->'access_invariant_ok' = 'true'::jsonb
      AND ctx->'is_platform_admin' = 'true'::jsonb
      AND ctx->>'user_id' = auth.uid()::text
      AND ctx->>'selected_company_id' = p_company_id::text
      AND ctx#>>'{company,id}' = p_company_id::text
      AND jsonb_typeof(ctx->'roles') = 'array' AND ctx->'roles' <> '["customer"]'::jsonb
      AND jsonb_typeof(ctx->'active_permission_keys') = 'array'
      AND ctx->'active_permission_keys' ? 'metering.write'
      AND jsonb_typeof(ctx->'denied_permissions') = 'array'
      AND NOT (ctx->'denied_permissions' ? 'metering.write')) IS NOT TRUE THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT q.id,q.received_at
    FROM gridex_ediel_inbound_context.m08_candidates_v1(p_company_id,p_environment,auth.uid()) q
    ORDER BY q.received_at DESC NULLS LAST,q.id ASC;
END
$m08$;
REVOKE ALL ON FUNCTION public.gridex_m08_report_options_v1(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_m08_report_options_v1(uuid,text) TO authenticated;

DO $original$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_proc p
    WHERE p.oid='public.gridex_ediel_rule_review_act_v1(uuid,uuid,uuid,text,jsonb)'::regprocedure
      AND p.prosecdef AND p.proowner='postgres'::regrole
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='9845e2a270a3b9ccbc35d277bffc25220331ce5d9ab4d1daaa7a6bb32bab2ba9'
      AND NOT has_function_privilege('authenticated',p.oid,'execute')
      AND NOT has_function_privilege('anon',p.oid,'execute')
      AND has_function_privilege('service_role',p.oid,'execute')
  ) THEN RAISE EXCEPTION 'ediel_rule_review_source_changed' USING ERRCODE='55000'; END IF;
END
$original$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_rule_review_act_v1(p_company_id uuid, p_actor_user_id uuid, p_review_id uuid, p_action text, p_input jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_row public.ediel_rule_reviews%ROWTYPE;
  v_event text;
  v_note text := nullif(btrim(p_input ->> 'note'), '');
  v_reference text := nullif(btrim(p_input ->> 'reference'), '');
  v_responsible uuid;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write'), false) THEN
    RAISE EXCEPTION 'ediel_rule_review_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_review_id IS NULL OR p_input IS NULL OR jsonb_typeof(p_input) <> 'object'
     OR p_action IS NULL OR p_action NOT IN ('assign', 'document', 'resolve') THEN
    RAISE EXCEPTION 'ediel_rule_review_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.ediel_rule_reviews r WHERE r.company_id = p_company_id AND r.id = p_review_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_rule_review_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_action = 'assign' THEN
    v_responsible := (p_input ->> 'responsibleUserId')::uuid;
    IF v_responsible IS NULL OR NOT coalesce(public.gridex_actor_has_company_permission(v_responsible, p_company_id, 'metering.write'), false) THEN
      RAISE EXCEPTION 'ediel_rule_review_responsible_invalid' USING ERRCODE = '22023';
    END IF;
    IF v_row.responsible_user_id = v_responsible THEN RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status); END IF;
    UPDATE public.ediel_rule_reviews r SET responsible_user_id = v_responsible
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    v_event := 'assigned';
  ELSIF p_action = 'document' THEN
    IF v_row.status = 'resolved' THEN RAISE EXCEPTION 'ediel_rule_review_resolved' USING ERRCODE = '55000'; END IF;
    -- Ett stoppat ärende, t.ex. med återkallat mandat, kan avslutas men inte drivas vidare.
    IF v_row.outcome ->> 'result' = 'stopped' THEN RAISE EXCEPTION 'ediel_rule_review_stopped' USING ERRCODE = '55000'; END IF;
    IF jsonb_typeof(p_input -> 'documentation') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'ediel_rule_review_invalid' USING ERRCODE = '22023'; END IF;
    -- Även när rapporten saknas får en skyddad mätpunkt inte skrivas via tjänsterollen.
    IF v_row.rule_id='M08' AND (v_row.metering_point_id IS NOT NULL AND EXISTS (
              SELECT FROM gridex_protected_customers.owned_v1(false) o
              WHERE o.id=v_row.metering_point_id AND o.company_id IN
                (SELECT gridex_protected_customers.closed_companies_for_v1(p_actor_user_id))))
    THEN
      RAISE EXCEPTION 'ediel_rule_review_report_unavailable' USING ERRCODE='55000';
    END IF;
    -- Kontrollera både föregående och nytt val efter låset på prövningen.
    IF v_row.rule_id = 'M08' AND
       (v_row.documentation->>'reportMessageId' IS NOT NULL OR p_input#>>'{documentation,reportMessageId}' IS NOT NULL) THEN
      DECLARE
        refs uuid[];
        emails uuid[];
        available uuid[];
      BEGIN
        IF current_setting('transaction_isolation') <> 'read committed' THEN
          RAISE EXCEPTION 'ediel_rule_review_report_unavailable' USING ERRCODE='55000';
        END IF;
        BEGIN
          SELECT array_agg(DISTINCT value::uuid) INTO refs
            FROM unnest(ARRAY[v_row.documentation->>'reportMessageId', p_input#>>'{documentation,reportMessageId}']) value
            WHERE value IS NOT NULL;
        EXCEPTION WHEN invalid_text_representation THEN
          RAISE EXCEPTION 'ediel_rule_review_report_unavailable' USING ERRCODE='55000';
        END;

        -- Samma låsordning som vid avslut. En pågående ändring kräver nytt försök.
        PERFORM 1 FROM public.companies c WHERE c.id=p_company_id FOR SHARE NOWAIT;
        PERFORM 1 FROM public.tenant_counterparty_relations a
          WHERE a.company_id=p_company_id AND a.environment=v_row.environment
            AND a.relation_type='ediel_transport_agent' ORDER BY a.id FOR SHARE NOWAIT;
        PERFORM 1 FROM public.inbound_email_messages m
          WHERE m.id=ANY(refs) AND m.company_id=p_company_id AND m.environment=v_row.environment
          ORDER BY m.id FOR UPDATE NOWAIT;
        SELECT array_agg(m.id) INTO emails FROM public.inbound_email_messages m
          WHERE m.id=ANY(refs) AND m.company_id=p_company_id AND m.environment=v_row.environment;
        PERFORM 1 FROM public.ediel_messages x
          WHERE x.company_id=p_company_id AND (x.id=ANY(refs) OR x.inbound_email_message_id=ANY(emails))
          ORDER BY x.id FOR SHARE NOWAIT;

        -- Inkommande Ediel-id utan mejl används även av den interna mätvärdesrutinen.
        IF EXISTS (
          SELECT FROM unnest(refs) ref WHERE NOT coalesce(ref=ANY(emails),false)
            AND (EXISTS (SELECT FROM public.inbound_email_messages m WHERE m.id=ref)
              OR NOT EXISTS (SELECT FROM public.ediel_messages x
                WHERE x.id=ref AND x.company_id=p_company_id AND x.environment=v_row.environment
                  AND x.direction='inbound' AND x.inbound_email_message_id IS NULL))
        ) THEN
          RAISE EXCEPTION 'ediel_rule_review_report_unavailable' USING ERRCODE='55000';
        END IF;
        IF emails IS NOT NULL THEN
          PERFORM 1 FROM public.ediel_mailboxes b JOIN public.inbound_email_messages m ON m.mailbox_id=b.id
            WHERE m.id=ANY(emails) ORDER BY b.id FOR SHARE OF b NOWAIT;
          PERFORM 1 FROM public.platform_actor_identifiers i JOIN public.tenant_counterparty_relations a
            ON a.counterparty_actor_id=i.actor_id
            WHERE a.company_id=p_company_id AND a.environment=v_row.environment
              AND a.relation_type='ediel_transport_agent' AND i.identifier_type='EdielId'
            ORDER BY i.id FOR SHARE OF i NOWAIT;
          IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE
            OR NOT EXISTS (SELECT FROM auth.users u WHERE u.id=p_actor_user_id AND u.email_confirmed_at IS NOT NULL)
            OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write') IS NOT TRUE
            OR v_row.status NOT IN ('watch','observed','action_required','late') OR v_row.resolved_at IS NOT NULL
          THEN
            RAISE EXCEPTION 'ediel_rule_review_report_unavailable' USING ERRCODE='55000';
          END IF;
          SELECT array_agg(q.id) INTO available
            FROM gridex_ediel_inbound_context.m08_candidates_v1(p_company_id,v_row.environment,p_actor_user_id) q;
          IF (emails <@ available) IS NOT TRUE THEN
            RAISE EXCEPTION 'ediel_rule_review_report_unavailable' USING ERRCODE='55000';
          END IF;
        END IF;
      END;
    END IF;
    IF v_row.documentation = p_input -> 'documentation' THEN RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status); END IF;
    UPDATE public.ediel_rule_reviews r SET documentation = p_input -> 'documentation',
        responsible_user_id = coalesce(r.responsible_user_id, p_actor_user_id)
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    v_event := 'documented';
  ELSE
    IF v_row.status = 'resolved' THEN RETURN jsonb_build_object('result', 'unchanged', 'id', v_row.id, 'status', v_row.status); END IF;
    IF v_note IS NULL OR length(v_note) > 1000 OR length(v_reference) > 300 THEN RAISE EXCEPTION 'ediel_rule_review_note_required' USING ERRCODE = '22023'; END IF;
    -- Sak.S07 och B.Q20: källan kräver ett uttryckligt besked, så avgörandet måste hänvisa till det.
    IF v_reference IS NULL AND v_row.rule_id IN ('Sak.S07', 'B.Q20') THEN RAISE EXCEPTION 'ediel_rule_review_reference_required' USING ERRCODE = '22023'; END IF;
    UPDATE public.ediel_rule_reviews r SET status = 'resolved', resolved_at = now(), resolved_by = p_actor_user_id,
        resolution = v_note, resolution_reference = v_reference, responsible_user_id = coalesce(r.responsible_user_id, p_actor_user_id)
      WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
    v_event := 'resolved';
  END IF;
  INSERT INTO public.ediel_rule_review_events (company_id, review_id, event_type, actor_user_id, status, input_refs, outcome,
    documentation, rule_edition, responsible_user_id, note, reference)
  VALUES (p_company_id, v_row.id, v_event, p_actor_user_id, v_row.status, v_row.input_refs, v_row.outcome, v_row.documentation,
    v_row.rule_edition, v_row.responsible_user_id, v_note, v_reference);
  RETURN jsonb_build_object('result', v_event, 'id', v_row.id, 'status', v_row.status);
END;
$$;

COMMIT;
