-- PB.02, PB.04, PB.05, PB.07, PB.12, PB.13, NY.60, NY.65, PF.16. The company's own production settings, the customer's
-- balance and the payout list. The system never moves money: a payout is a row that a named person approves and
-- later marks as paid. Nothing runs by itself when this file is applied.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- The company's own administrator, or the platform. Turning contracts on or off stays with the platform.
CREATE FUNCTION gridex_production_settings.settings_writer_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS boolean
LANGUAGE sql SET search_path TO pg_catalog AS $$
 SELECT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false)
  OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing.settings.manage'), false)
$$;
CREATE FUNCTION gridex_production_settings.settings_reader_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS boolean
LANGUAGE sql SET search_path TO pg_catalog AS $$
 SELECT gridex_production_settings.settings_writer_v1(p_company_id, p_actor_user_id)
  OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'contracts.read'), false)
$$;

-- What a company may send in. The mandate belongs to the platform, and the self-billing text has one single source.
CREATE FUNCTION gridex_production_settings.terms_by_writer_v1(p_company_id uuid, p_actor_user_id uuid, p_kind text, p_terms jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE starts date; now_valid gridex_production_settings.term_versions; shared text;
BEGIN
 IF (p_terms->>'validFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') IS NOT TRUE THEN RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023'; END IF;
 BEGIN starts := (p_terms->>'validFrom')::date; EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023'; END;
 now_valid := gridex_production_settings.current_terms_v1(p_company_id, p_kind, starts);
 SELECT s.terms->>'termsText' INTO shared FROM gridex_production_settings.self_billing_settings s WHERE s.company_id = p_company_id ORDER BY s.seq DESC LIMIT 1;
 -- A text that is planned for a later day is not brought forward by a new price.
 IF shared IS NOT NULL THEN p_terms := p_terms || jsonb_build_object('selfBillingTerms', coalesce(now_valid.self_billing_terms, shared)); END IF;
 -- A later version with another mandate would be hidden by this one.
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) AND (nullif(p_terms->'mandate', 'null'::jsonb) IS DISTINCT FROM now_valid.mandate
  OR EXISTS (SELECT FROM gridex_production_settings.term_versions t WHERE t.company_id = p_company_id AND t.kind = p_kind AND t.valid_from > starts AND t.mandate IS DISTINCT FROM now_valid.mandate
    AND (gridex_production_settings.current_terms_v1(p_company_id, p_kind, t.valid_from)).id = t.id)) THEN
  RAISE EXCEPTION 'production_mandate_platform_only' USING ERRCODE = '42501';
 END IF;
 RETURN p_terms;
END $$;

DO $migration$
DECLARE
 body text; routine text; platform_check text; replacement text;
 lock_line CONSTANT text := 'PERFORM pg_catalog.pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));';
BEGIN
 FOR routine, platform_check, replacement IN VALUES
  ('public.ediel_save_production_terms_v1(uuid,uuid,text,jsonb)', 'NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false)', 'NOT gridex_production_settings.settings_writer_v1(p_company_id, p_actor_user_id)'),
  ('public.ediel_save_compensation_settings_v1(uuid,uuid,jsonb)', 'NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false)', 'NOT gridex_production_settings.settings_writer_v1(p_company_id, p_actor_user_id)'),
  ('public.ediel_save_self_billing_settings_v1(uuid,uuid,jsonb)', 'public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE', 'NOT gridex_production_settings.settings_writer_v1(p_company_id, p_actor_user_id)'),
  ('public.ediel_read_self_billing_v1(uuid,uuid,uuid)', 'public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE', 'NOT gridex_production_settings.settings_reader_v1(p_company_id, p_actor_user_id)'),
  ('public.ediel_read_production_settings_v1(uuid,uuid)', '''contracts.read''', NULL),
  ('public.ediel_read_compensation_settings_v1(uuid,uuid)', '''contracts.read''', NULL),
  ('public.ediel_read_production_settlement_settings_v1(uuid,uuid)', '''contracts.read''', NULL) LOOP
  body := pg_get_functiondef(routine::regprocedure);
  IF cardinality(string_to_array(body, platform_check)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'production_settings_source_changed' USING DETAIL = routine; END IF;
  IF replacement IS NULL THEN
   body := regexp_replace(body, 'IF NOT \(\s*coalesce\(public\.canonical_actor_is_platform_admin\(p_actor_user_id\), false\)\s+OR coalesce\(public\.gridex_actor_has_company_permission\(p_actor_user_id, p_company_id, ''contracts\.read''\), false\)\) THEN',
    'IF NOT gridex_production_settings.settings_reader_v1(p_company_id, p_actor_user_id) THEN');
   IF position('settings_reader_v1' IN body) = 0 THEN RAISE EXCEPTION 'production_settings_source_changed' USING DETAIL = routine; END IF;
   -- The permission check writes nothing, but it is not declared as stable.
   body := replace(body, ' STABLE SECURITY DEFINER', ' SECURITY DEFINER');
  ELSE body := replace(body, platform_check, replacement); END IF;
  IF routine = 'public.ediel_save_production_terms_v1(uuid,uuid,text,jsonb)' THEN
   IF cardinality(string_to_array(body, lock_line)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'production_settings_source_changed' USING DETAIL = routine; END IF;
   body := replace(body, lock_line, lock_line||' p_terms := gridex_production_settings.terms_by_writer_v1(p_company_id, p_actor_user_id, p_kind, p_terms);');
  END IF;
  IF routine = 'public.ediel_save_self_billing_settings_v1(uuid,uuid,jsonb)' THEN
   IF cardinality(string_to_array(body, 'public.ediel_save_self_billing_settings_v1(')) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'production_settings_source_changed' USING DETAIL = routine; END IF;
   body := replace(body, 'public.ediel_save_self_billing_settings_v1(', 'gridex_production_settings.insert_self_billing_settings_v1(');
  END IF;
  EXECUTE body;
 END LOOP;
END $migration$;

-- F4. One text for self-billing. The settings and every version of the terms that applies from the start day get it together.
-- p_change says who is affected and when they were told. It is needed only when a saved version of the terms gets another text.
CREATE FUNCTION public.ediel_save_self_billing_terms_v1(p_company_id uuid, p_actor_user_id uuid, p_settings jsonb, p_change jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 today date := gridex_production_settings.stockholm_day_v1(now()); starts date := today; notified date; scope text := p_change->>'noticeScope';
 settings_id uuid; saved jsonb; affected uuid[]; written integer := 0; wanted text;
BEGIN
 IF NOT gridex_production_settings.settings_writer_v1(p_company_id, p_actor_user_id) THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE = '42501'; END IF;
 IF p_change IS NOT NULL AND (jsonb_typeof(p_change) <> 'object' OR EXISTS (SELECT FROM jsonb_object_keys(p_change) k WHERE k NOT IN ('noticeScope','notifiedOn','validFrom'))
  OR EXISTS (SELECT FROM unnest(ARRAY[p_change->>'validFrom', p_change->>'notifiedOn']) d WHERE d IS NOT NULL AND d !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')) THEN
  RAISE EXCEPTION 'self_billing_settings_invalid' USING ERRCODE = '22023';
 END IF;
 BEGIN
  starts := coalesce((p_change->>'validFrom')::date, today); notified := (p_change->>'notifiedOn')::date;
 EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'self_billing_settings_invalid' USING ERRCODE = '22023'; END;
 PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 SELECT s.id, s.terms INTO settings_id, saved FROM gridex_production_settings.self_billing_settings s WHERE s.company_id = p_company_id ORDER BY s.seq DESC LIMIT 1;
 wanted := btrim(p_settings->>'termsText');
 -- Both places keep exactly the same characters. The same form sent twice gives one row. The other function validates the content.
 IF wanted IS NOT NULL THEN p_settings := p_settings || jsonb_build_object('termsText', wanted); END IF;
 IF saved IS DISTINCT FROM p_settings THEN settings_id := gridex_production_settings.insert_self_billing_settings_v1(p_company_id, p_actor_user_id, p_settings); END IF;
 SELECT array_agg(t.id ORDER BY t.kind, t.valid_from, t.sequence_number) INTO affected FROM gridex_production_settings.term_versions t
  WHERE t.company_id = p_company_id AND t.self_billing_terms IS DISTINCT FROM wanted
   AND ((gridex_production_settings.current_terms_v1(p_company_id, t.kind, starts)).id = t.id
    OR t.valid_from > starts AND (gridex_production_settings.current_terms_v1(p_company_id, t.kind, t.valid_from)).id = t.id);
 IF affected IS NOT NULL THEN
  -- The first text is not a change. Without an answer the version says that the notice is unknown.
  IF scope NOT IN ('none','business','consumer') OR scope IS NULL AND EXISTS (SELECT FROM gridex_production_settings.term_versions t
    WHERE t.id = ANY (affected) AND btrim(t.self_billing_terms) IS DISTINCT FROM wanted AND nullif(btrim(t.self_billing_terms), '') IS NOT NULL) THEN RAISE EXCEPTION 'production_notice_scope_required' USING ERRCODE = '22023'; END IF;
  IF coalesce(scope, 'none') = 'none' AND notified IS NOT NULL THEN RAISE EXCEPTION 'production_notice_date_unexpected' USING ERRCODE = '22023'; END IF;
  IF scope <> 'none' AND (notified IS NULL OR notified > today) THEN RAISE EXCEPTION 'production_notice_date_required' USING ERRCODE = '22023'; END IF;
  IF scope <> 'none' AND starts < (CASE WHEN scope = 'consumer' THEN (notified + interval '2 months')::date ELSE notified + 14 END) THEN
   RAISE EXCEPTION 'production_notice_too_short' USING ERRCODE = '22023';
  END IF;
  -- All versions from the start day are written again in date order, so that a planned price keeps its own start day.
  INSERT INTO gridex_production_settings.term_versions(company_id, kind, terms_text, price_model, origin_guarantees_included, origin_guarantees_terms,
    self_billing_terms, mandate, valid_from, created_by, notice_scope, notified_on)
   SELECT t.company_id, t.kind, t.terms_text, t.price_model, t.origin_guarantees_included, t.origin_guarantees_terms, wanted, t.mandate,
     greatest(t.valid_from, starts), p_actor_user_id, scope, notified
    FROM gridex_production_settings.term_versions t WHERE t.company_id = p_company_id
     AND EXISTS (SELECT FROM gridex_production_settings.term_versions a WHERE a.id = ANY (affected) AND a.kind = t.kind)
     AND ((gridex_production_settings.current_terms_v1(p_company_id, t.kind, starts)).id = t.id
      OR t.valid_from > starts AND (gridex_production_settings.current_terms_v1(p_company_id, t.kind, t.valid_from)).id = t.id)
    ORDER BY t.kind, t.valid_from, t.sequence_number;
  GET DIAGNOSTICS written = ROW_COUNT;
 END IF;
 IF saved IS DISTINCT FROM p_settings OR written > 0 THEN
  INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
   VALUES (p_company_id, p_actor_user_id, 'self_billing_settings', settings_id::text, 'self_billing_settings.saved',
    jsonb_build_object('validFrom', starts, 'noticeScope', scope, 'notifiedOn', notified, 'termVersions', written), jsonb_build_object('rule', 'NY.65'));
 END IF;
 RETURN jsonb_build_object('id', settings_id, 'replayed', saved IS NOT DISTINCT FROM p_settings AND written = 0, 'termVersions', written);
END $$;
-- The earlier call keeps its form. It can no longer leave the two texts different.
CREATE OR REPLACE FUNCTION public.ediel_save_self_billing_settings_v1(p_company_id uuid, p_actor_user_id uuid, p_settings jsonb) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog AS $$
 SELECT (public.ediel_save_self_billing_terms_v1(p_company_id, p_actor_user_id, p_settings, NULL)->>'id')::uuid
$$;

-- F1. A template for production exists when the contract engine can use one: the platform's locked version, or the company's own approved text.
CREATE OR REPLACE FUNCTION gridex_production_settings.contract_template_gaps_v1(p_company uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT CASE WHEN EXISTS (SELECT FROM public.legal_templates t JOIN public.legal_template_versions v ON v.legal_template_id = t.id
   WHERE t.module_key = 'production_terms' AND t.status = 'active' AND v.status = 'published' AND v.locked_at IS NOT NULL)
  OR EXISTS (SELECT FROM public.tenant_legal_overrides o WHERE o.company_id = p_company AND o.module_key = 'production_terms'
   AND o.legal_mode = 'replacement' AND o.status IN ('approved','published') AND o.locked_at IS NOT NULL)
  THEN '[]'::jsonb ELSE '[{"code":"contract_template_missing"}]'::jsonb END
$$;
-- F2. Compensation, self-billing and payout all have a working flow in this delivery.
CREATE OR REPLACE FUNCTION gridex_production_settings.missing_flows_v1() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$ SELECT '[]'::jsonb $$;
-- F3. What the customers have not been paid for is read from the statements and the balance, and open objections from the answers.
DO $migration$
DECLARE
 body text := pg_get_functiondef('gridex_production_settings.production_shutdown_check_v1(uuid)'::regprocedure);
 unpaid CONSTANT text := $x$(SELECT count(*) FROM public.billing_underlays u WHERE u.company_id = p_company AND u.energy_direction = 'production' AND u.status <> 'failed')$x$;
 objections CONSTANT text := $x$'openObjections', NULL)$x$;
BEGIN
 IF cardinality(string_to_array(body, unpaid)) IS DISTINCT FROM 2 OR cardinality(string_to_array(body, objections)) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'production_shutdown_source_changed';
 END IF;
 body := replace(body, unpaid, $x$(SELECT count(*) FROM gridex_production_settings.compensation_statements s WHERE s.company_id = p_company
    AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child WHERE child.company_id = s.company_id AND child.supersedes_id = s.id)
    AND NOT EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = s.company_id AND l.statement_id = s.id AND l.kind = 'credited')
    AND s.basis->>'cancelled' IS DISTINCT FROM 'true' AND NOT s.holds @> '[{"code":"legacy_underlay_exists"}]')$x$);
 EXECUTE replace(body, objections, $x$'customersWithBalance', (SELECT count(*) FROM (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company
    GROUP BY l.customer_id HAVING sum(l.amount_ore) <> 0) x),
  'openObjections', (SELECT count(*) FROM (SELECT DISTINCT ON (r.document_id) r.document_id, r.response FROM gridex_production_settings.self_billing_responses r
     WHERE r.company_id = p_company ORDER BY r.document_id, r.seq DESC) r
    JOIN gridex_production_settings.self_billing_documents d ON d.company_id = p_company AND d.id = r.document_id
    JOIN gridex_production_settings.compensation_statements s ON s.company_id = d.company_id AND s.id = d.statement_id
    WHERE r.response = 'objected' AND NOT EXISTS (SELECT FROM gridex_production_settings.self_billing_documents later
     JOIN gridex_production_settings.compensation_statements ls ON ls.company_id = later.company_id AND ls.id = later.statement_id
     WHERE later.company_id = d.company_id AND later.customer_id = d.customer_id AND later.sequence_number > d.sequence_number
      AND ls.supply_period_id = s.supply_period_id AND ls.period_month = s.period_month)))$x$);
END $migration$;

-- How the company settles production. One new row for each change; nothing is changed backwards.
CREATE FUNCTION public.ediel_save_production_settlement_settings_v1(p_company_id uuid, p_actor_user_id uuid, p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE wanted gridex_production_settings.settlement_settings; saved gridex_production_settings.settlement_settings;
BEGIN
 IF NOT gridex_production_settings.settings_writer_v1(p_company_id, p_actor_user_id) THEN RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501'; END IF;
 IF jsonb_typeof(p_settings) IS DISTINCT FROM 'object' OR EXISTS (SELECT FROM jsonb_object_keys(p_settings) k
   WHERE k NOT IN ('validFrom','mode','surplus','minimumPayoutOre','payoutDay','accountVerification','invoiceHeading'))
  OR (p_settings->>'validFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') IS NOT TRUE
  OR (p_settings->>'minimumPayoutOre') !~ '^[0-9]{1,12}$' OR (p_settings->>'payoutDay') !~ '^[0-9]{1,2}$' THEN
  RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023';
 END IF;
 PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 BEGIN
  wanted.valid_from := (p_settings->>'validFrom')::date; wanted.mode := p_settings->>'mode'; wanted.surplus := p_settings->>'surplus';
  wanted.minimum_payout_ore := (p_settings->>'minimumPayoutOre')::bigint; wanted.payout_day := (p_settings->>'payoutDay')::smallint;
  wanted.account_verification := nullif(btrim(p_settings->>'accountVerification'), ''); wanted.invoice_heading := nullif(btrim(p_settings->>'invoiceHeading'), '');
  IF wanted.valid_from < gridex_production_settings.stockholm_day_v1(now()) THEN RAISE EXCEPTION 'production_settlement_date_passed' USING ERRCODE = '22023'; END IF;
  SELECT * INTO saved FROM gridex_production_settings.settlement_settings s WHERE s.company_id = p_company_id AND s.valid_from = wanted.valid_from ORDER BY s.sequence_number DESC LIMIT 1;
  IF saved.id IS NOT NULL AND (saved.mode, saved.surplus, saved.minimum_payout_ore, saved.payout_day, saved.account_verification, saved.invoice_heading)
    IS NOT DISTINCT FROM (wanted.mode, wanted.surplus, wanted.minimum_payout_ore, wanted.payout_day, wanted.account_verification, wanted.invoice_heading) THEN
   RETURN jsonb_build_object('id', saved.id, 'replayed', true);
  END IF;
  INSERT INTO gridex_production_settings.settlement_settings(company_id, valid_from, mode, surplus, minimum_payout_ore, payout_day, account_verification, invoice_heading, created_by)
   VALUES (p_company_id, wanted.valid_from, wanted.mode, wanted.surplus, wanted.minimum_payout_ore, wanted.payout_day, wanted.account_verification, wanted.invoice_heading, p_actor_user_id)
   RETURNING * INTO saved;
 EXCEPTION WHEN check_violation OR not_null_violation OR foreign_key_violation OR data_exception THEN
  IF SQLERRM = 'production_settlement_date_passed' THEN RAISE; END IF;
  RAISE EXCEPTION '%', CASE WHEN SQLERRM LIKE '%settlement_settings_payout_complete%' THEN 'production_settlement_payout_incomplete' ELSE 'production_settings_invalid' END USING ERRCODE = '22023';
 END;
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'production_settlement_settings', saved.id::text, 'production_settlement_settings.saved', p_settings, jsonb_build_object('rule', 'PB.07'));
 RETURN jsonb_build_object('id', saved.id, 'replayed', false);
END $$;

CREATE FUNCTION gridex_production_settings.person_name_v1(p_user_id uuid) RETURNS text
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$ SELECT nullif(btrim(u.full_name), '') FROM public.user_profiles u WHERE u.id = p_user_id $$;

CREATE FUNCTION public.ediel_production_settlement_history_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF NOT gridex_production_settings.settings_reader_v1(p_company_id, p_actor_user_id) THEN RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'validFrom', s.valid_from, 'mode', s.mode, 'surplus', s.surplus, 'minimumPayoutOre', s.minimum_payout_ore::text,
   'payoutDay', s.payout_day, 'accountVerification', s.account_verification, 'invoiceHeading', s.invoice_heading,
   'savedBy', gridex_production_settings.person_name_v1(s.created_by), 'savedAt', s.created_at) ORDER BY s.sequence_number DESC), '[]')
  FROM (SELECT * FROM gridex_production_settings.settlement_settings x WHERE x.company_id = p_company_id ORDER BY x.sequence_number DESC LIMIT 50) s);
END $$;

-- Reading needs the invoice permission. Everything that changes money needs the same permission as approving an invoice.
CREATE FUNCTION gridex_production_settings.authorize_money_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_write boolean) RETURNS void
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
 IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.read') IS NOT TRUE
  OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, CASE WHEN p_write THEN 'billing_underlay.export' ELSE 'billing_underlay.read' END) IS NOT TRUE
  OR (p_customer_id IS NOT NULL AND (NOT EXISTS (SELECT FROM public.customers c WHERE c.company_id = p_company_id AND c.id = p_customer_id)
   OR (public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, p_customer_id, 'invoice') IN ('none','allowed')) IS NOT TRUE)) THEN
  RAISE EXCEPTION 'production_balance_forbidden' USING ERRCODE = '42501';
 END IF;
END $$;
-- Money that is not already in a proposal.
CREATE FUNCTION gridex_production_settings.available_balance_v1(p_company_id uuid, p_customer_id uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT gridex_production_settings.credit_balance_v1(p_company_id, p_customer_id) - coalesce((SELECT sum(p.amount_ore) FROM gridex_production_settings.production_payouts p
  WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id AND p.status = 'proposed'), 0)::bigint
$$;
-- The last day of supply when the customer has left the company completely, otherwise null.
-- PM.07: a company that pays out, and never deducts, settles when the production ends, also when the customer keeps the electricity. Otherwise a rest under the lowest amount would stay for ever.
CREATE FUNCTION gridex_production_settings.customer_left_on_v1(p_company_id uuid, p_customer_id uuid) RETURNS date
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT CASE WHEN max(coalesce(p.actual_end_date, p.end_date, 'infinity'::date)) < gridex_production_settings.stockholm_day_v1(now())
   THEN max(coalesce(p.actual_end_date, p.end_date)) END
 FROM public.customer_supply_periods p WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id AND p.status <> 'cancelled'
  AND (gridex_production_settings.settlement_settings_v1(p_company_id, gridex_production_settings.stockholm_day_v1(now()))->>'mode' IS DISTINCT FROM 'pay_out'
   OR EXISTS (SELECT FROM gridex_production_settings.compensation_statements s WHERE s.company_id = p_company_id AND s.customer_id = p_customer_id AND s.metering_point_id = p.metering_point_id)
   OR NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements s WHERE s.company_id = p_company_id AND s.customer_id = p_customer_id))
$$;
-- Why a person should look before a payout. Only an open invoice plan is a stop, because it already uses the money.
CREATE FUNCTION gridex_production_settings.payout_warnings_v1(p_company_id uuid, p_customer_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT coalesce(jsonb_agg(w ORDER BY pos), '[]') FROM (VALUES
  (1, 'invoice_open', EXISTS (SELECT FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id AND o.customer_id = p_customer_id AND o.frozen_at IS NULL)),
  (2, 'statement_pending', EXISTS (SELECT FROM gridex_production_settings.compensation_statements s WHERE s.company_id = p_company_id AND s.customer_id = p_customer_id
    AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child WHERE child.company_id = s.company_id AND child.supersedes_id = s.id)
    AND NOT EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = s.company_id AND l.statement_id = s.id AND l.kind = 'credited')
    AND s.basis->>'cancelled' IS DISTINCT FROM 'true' AND NOT s.holds @> '[{"code":"legacy_underlay_exists"}]')),
  (3, 'final_invoice_pending', EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.customer_id = p_customer_id
    AND t.task_type = 'final_invoice_pending' AND t.status IN ('open','in_progress','blocked','action_required'))),
  (4, 'estate', EXISTS (SELECT FROM public.customer_legal_records r WHERE r.company_id = p_company_id AND r.customer_id = p_customer_id AND r.kind = 'estate_case' AND r.closed_at IS NULL)),
  (5, 'protected', EXISTS (SELECT FROM public.customer_protected_identities i WHERE i.company_id = p_company_id AND i.customer_id = p_customer_id AND i.revoked_at IS NULL)),
  (6, 'anonymized', EXISTS (SELECT FROM public.customers c WHERE c.company_id = p_company_id AND c.id = p_customer_id AND c.anonymized_at IS NOT NULL))
 ) x(pos, w, applies) WHERE applies
$$;
CREATE FUNCTION gridex_production_settings.require_payout_mandate_v1(p_company_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path TO pg_catalog AS $$
DECLARE mandate jsonb := (gridex_production_settings.current_terms_v1(p_company_id, 'production_contract', gridex_production_settings.stockholm_day_v1(now()))).mandate;
BEGIN
 IF mandate#>'{payout,included}' IS DISTINCT FROM 'true'::jsonb AND EXISTS (SELECT FROM public.tenant_counterparty_relations r WHERE r.company_id = p_company_id AND r.is_enabled
   AND r.environment = 'production' AND r.relation_type = 'ediel_transport_agent' AND r.valid_from <= clock_timestamp() AND (r.valid_to IS NULL OR r.valid_to > clock_timestamp())) THEN
  RAISE EXCEPTION 'production_payout_not_in_mandate' USING ERRCODE = '42501', DETAIL = coalesce(mandate#>>'{payout,responsible}', '');
 END IF;
END $$;
-- What the company's own choice says about this balance: final when the customer has left, surplus when payout is chosen.
CREATE FUNCTION gridex_production_settings.payout_suggestion_v1(p_company_id uuid, p_customer_id uuid) RETURNS text
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT CASE WHEN a.ore <= 0 THEN NULL
  WHEN gridex_production_settings.customer_left_on_v1(p_company_id, p_customer_id) IS NOT NULL THEN 'final'
  WHEN 'pay_out' IN (s.v->>'mode', s.v->>'surplus') AND a.ore >= (s.v->>'minimumPayoutOre')::bigint THEN 'surplus' END
 FROM (SELECT gridex_production_settings.available_balance_v1(p_company_id, p_customer_id) ore) a,
  (SELECT gridex_production_settings.settlement_settings_v1(p_company_id, gridex_production_settings.stockholm_day_v1(now())) v) s
$$;
CREATE FUNCTION gridex_production_settings.next_payout_day_v1(p_company_id uuid) RETURNS date
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT CASE WHEN d >= today THEN d ELSE (d + interval '1 month')::date END FROM (SELECT today, date_trunc('month', today)::date
   + (gridex_production_settings.settlement_settings_v1(p_company_id, today)->>'payoutDay')::int - 1 d
  FROM (SELECT gridex_production_settings.stockholm_day_v1(now()) today) t) x
$$;

-- An opening balance or a correction. The row has the id of the form, so the same form sent twice is one booking.
CREATE FUNCTION public.ediel_book_production_balance_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_request_id uuid, p_kind text, p_amount_ore bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE row_before gridex_production_settings.credit_ledger;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, p_customer_id, true);
 IF p_customer_id IS NULL OR p_request_id IS NULL OR (p_kind IN ('opening','correction')) IS NOT TRUE OR p_amount_ore IS NULL OR p_amount_ore = 0
  OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
  RAISE EXCEPTION 'production_balance_invalid' USING ERRCODE = '22023';
 END IF;
 PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, p_customer_id);
 SELECT * INTO row_before FROM gridex_production_settings.credit_ledger l WHERE l.id = p_request_id;
 IF FOUND THEN
  IF (row_before.company_id, row_before.customer_id, row_before.kind, row_before.amount_ore, row_before.reason) IS DISTINCT FROM (p_company_id, p_customer_id, p_kind, p_amount_ore, btrim(p_reason)) THEN
   RAISE EXCEPTION 'production_balance_request_used' USING ERRCODE = '23505';
  END IF;
  RETURN jsonb_build_object('id', p_request_id, 'replayed', true, 'balanceOre', gridex_production_settings.credit_balance_v1(p_company_id, p_customer_id)::text);
 END IF;
 IF p_kind = 'opening' AND EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id AND l.customer_id = p_customer_id AND l.kind = 'opening') THEN
  RAISE EXCEPTION 'production_opening_exists' USING ERRCODE = '23505';
 END IF;
 -- Money in a proposal is already promised.
 IF p_amount_ore < 0 AND EXISTS (SELECT FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id AND p.status = 'proposed')
  AND gridex_production_settings.available_balance_v1(p_company_id, p_customer_id) + p_amount_ore < 0 THEN
  RAISE EXCEPTION 'production_payout_balance_low' USING ERRCODE = '23514';
 END IF;
 INSERT INTO gridex_production_settings.credit_ledger(id, company_id, customer_id, kind, amount_ore, reason, created_by)
  VALUES (p_request_id, p_company_id, p_customer_id, p_kind, p_amount_ore, btrim(p_reason), p_actor_user_id);
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'production_balance', p_request_id::text, 'production_balance.'||p_kind, jsonb_build_object('customerId', p_customer_id, 'amountOre', p_amount_ore, 'rule', 'NY.65'));
 RETURN jsonb_build_object('id', p_request_id, 'replayed', false, 'balanceOre', gridex_production_settings.credit_balance_v1(p_company_id, p_customer_id)::text);
END $$;

-- p_amount_ore null means everything that is available.
CREATE FUNCTION public.ediel_propose_production_payout_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_request_id uuid, p_reason text, p_amount_ore bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE before gridex_production_settings.production_payouts; available bigint; amount bigint;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, p_customer_id, true);
 IF p_customer_id IS NULL OR p_request_id IS NULL OR (p_reason IN ('surplus','final','manual')) IS NOT TRUE OR p_amount_ore <= 0 THEN RAISE EXCEPTION 'production_payout_invalid' USING ERRCODE = '22023'; END IF;
 PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, p_customer_id);
 SELECT * INTO before FROM gridex_production_settings.production_payouts p WHERE p.id = p_request_id;
 IF FOUND THEN
  IF (before.company_id, before.customer_id, before.reason) IS DISTINCT FROM (p_company_id, p_customer_id, p_reason) OR before.amount_ore IS DISTINCT FROM coalesce(p_amount_ore, before.amount_ore) THEN
   RAISE EXCEPTION 'production_balance_request_used' USING ERRCODE = '23505';
  END IF;
  RETURN jsonb_build_object('id', before.id, 'replayed', true, 'amountOre', before.amount_ore::text);
 END IF;
 PERFORM gridex_production_settings.require_payout_mandate_v1(p_company_id);
 IF EXISTS (SELECT FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id AND p.status = 'proposed') THEN
  RAISE EXCEPTION 'production_payout_open' USING ERRCODE = '23505';
 END IF;
 IF gridex_production_settings.payout_warnings_v1(p_company_id, p_customer_id) ? 'invoice_open' THEN RAISE EXCEPTION 'production_payout_invoice_open' USING ERRCODE = '55000'; END IF;
 available := gridex_production_settings.available_balance_v1(p_company_id, p_customer_id);
 amount := coalesce(p_amount_ore, available);
 IF amount > available OR amount <= 0 THEN RAISE EXCEPTION 'production_payout_balance_low' USING ERRCODE = '23514'; END IF;
 IF p_reason <> 'manual' AND gridex_production_settings.payout_suggestion_v1(p_company_id, p_customer_id) IS DISTINCT FROM p_reason THEN
  RAISE EXCEPTION 'production_payout_not_due' USING ERRCODE = '23514';
 END IF;
 INSERT INTO gridex_production_settings.production_payouts(id, company_id, customer_id, amount_ore, reason, due_on, proposed_by)
  VALUES (p_request_id, p_company_id, p_customer_id, amount, p_reason, gridex_production_settings.next_payout_day_v1(p_company_id), p_actor_user_id);
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'production_payout', p_request_id::text, 'production_payout.proposed', jsonb_build_object('customerId', p_customer_id, 'amountOre', amount, 'reason', p_reason, 'rule', 'PF.16'));
 RETURN jsonb_build_object('id', p_request_id, 'replayed', false, 'amountOre', amount::text);
END $$;

-- The list for the company. Customers that need a person to look first are left out, and shown with the reason instead.
CREATE FUNCTION public.ediel_propose_production_payouts_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE customer uuid; suggestion text; created integer := 0; total bigint := 0; row_result jsonb;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, NULL, true);
 PERFORM gridex_production_settings.require_payout_mandate_v1(p_company_id);
 PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 FOR customer IN SELECT l.customer_id FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id GROUP BY l.customer_id HAVING sum(l.amount_ore) > 0 ORDER BY 1 LOOP
  suggestion := gridex_production_settings.payout_suggestion_v1(p_company_id, customer);
  CONTINUE WHEN suggestion IS NULL OR gridex_production_settings.payout_warnings_v1(p_company_id, customer) <> '[]'
   OR EXISTS (SELECT FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = customer AND p.status = 'proposed');
  row_result := public.ediel_propose_production_payout_v1(p_company_id, p_actor_user_id, customer, gen_random_uuid(), suggestion);
  created := created + 1; total := total + (row_result->>'amountOre')::bigint;
 END LOOP;
 RETURN jsonb_build_object('created', created, 'amountOre', total::text);
END $$;

CREATE FUNCTION public.ediel_approve_production_payout_v1(p_company_id uuid, p_actor_user_id uuid, p_payout_id uuid, p_account_last_digits text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE payout gridex_production_settings.production_payouts;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, NULL, true);
 SELECT * INTO payout FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.id = p_payout_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'production_payout_not_found' USING ERRCODE = 'P0002'; END IF;
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, payout.customer_id, true);
 IF (p_account_last_digits ~ '^[0-9]{2,4}$') IS NOT TRUE THEN RAISE EXCEPTION 'production_payout_account_invalid' USING ERRCODE = '22023'; END IF;
 IF gridex_production_settings.person_name_v1(p_actor_user_id) IS NULL THEN RAISE EXCEPTION 'production_payout_name_missing' USING ERRCODE = '23514'; END IF;
 PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, payout.customer_id);
 SELECT * INTO payout FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.id = p_payout_id FOR UPDATE;
 IF payout.status = 'approved' AND payout.approved_by = p_actor_user_id AND payout.account_last_digits = p_account_last_digits THEN
  RETURN jsonb_build_object('id', payout.id, 'status', payout.status, 'replayed', true);
 END IF;
 IF payout.status <> 'proposed' THEN RAISE EXCEPTION 'production_payout_status_changed' USING ERRCODE = '55000'; END IF;
 PERFORM gridex_production_settings.require_payout_mandate_v1(p_company_id);
 IF gridex_production_settings.credit_balance_v1(p_company_id, payout.customer_id) < payout.amount_ore THEN RAISE EXCEPTION 'production_payout_balance_low' USING ERRCODE = '23514'; END IF;
 UPDATE gridex_production_settings.production_payouts p SET status = 'approved', approved_by = p_actor_user_id, approved_at = clock_timestamp(), account_last_digits = p_account_last_digits
  WHERE p.company_id = p_company_id AND p.id = p_payout_id;
 INSERT INTO gridex_production_settings.credit_ledger(company_id, customer_id, kind, amount_ore, payout_id, created_by)
  VALUES (p_company_id, payout.customer_id, 'payout_approved', -payout.amount_ore, payout.id, p_actor_user_id);
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'production_payout', payout.id::text, 'production_payout.approved', jsonb_build_object('customerId', payout.customer_id, 'amountOre', payout.amount_ore, 'rule', 'PF.16'));
 RETURN jsonb_build_object('id', payout.id, 'status', 'approved', 'replayed', false);
END $$;

-- confirmed: the company has paid. failed: the money did not arrive and goes back to the balance. cancelled: the proposal is withdrawn.
CREATE FUNCTION public.ediel_complete_production_payout_v1(p_company_id uuid, p_actor_user_id uuid, p_payout_id uuid, p_outcome text, p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE payout gridex_production_settings.production_payouts; note text := nullif(btrim(p_reference), '');
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, NULL, true);
 SELECT * INTO payout FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.id = p_payout_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'production_payout_not_found' USING ERRCODE = 'P0002'; END IF;
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, payout.customer_id, true);
 IF (p_outcome IN ('confirmed','failed','cancelled')) IS NOT TRUE OR note IS NULL OR length(note) NOT BETWEEN 3 AND 200 THEN RAISE EXCEPTION 'production_payout_invalid' USING ERRCODE = '22023'; END IF;
 PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, payout.customer_id);
 SELECT * INTO payout FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.id = p_payout_id FOR UPDATE;
 IF payout.status = p_outcome AND payout.reference = note THEN RETURN jsonb_build_object('id', payout.id, 'status', payout.status, 'replayed', true); END IF;
 IF payout.status <> (CASE WHEN p_outcome = 'cancelled' THEN 'proposed' ELSE 'approved' END) THEN RAISE EXCEPTION 'production_payout_status_changed' USING ERRCODE = '55000'; END IF;
 UPDATE gridex_production_settings.production_payouts p SET status = p_outcome, completed_by = p_actor_user_id, completed_at = clock_timestamp(), reference = note
  WHERE p.company_id = p_company_id AND p.id = p_payout_id;
 IF p_outcome <> 'cancelled' THEN
  INSERT INTO gridex_production_settings.credit_ledger(company_id, customer_id, kind, amount_ore, payout_id, reason, created_by)
   VALUES (p_company_id, payout.customer_id, 'payout_'||p_outcome, CASE WHEN p_outcome = 'failed' THEN payout.amount_ore ELSE 0 END, payout.id, note, p_actor_user_id);
 END IF;
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'production_payout', payout.id::text, 'production_payout.'||p_outcome, jsonb_build_object('customerId', payout.customer_id, 'amountOre', payout.amount_ore, 'rule', 'PF.16'));
 RETURN jsonb_build_object('id', payout.id, 'status', p_outcome, 'replayed', false);
END $$;

CREATE FUNCTION gridex_production_settings.payout_json_v1(p gridex_production_settings.production_payouts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT jsonb_build_object('id', p.id, 'companyId', p.company_id, 'customerId', p.customer_id, 'amountOre', p.amount_ore::text, 'reason', p.reason, 'status', p.status, 'dueOn', p.due_on,
  'accountLastDigits', p.account_last_digits, 'proposedBy', gridex_production_settings.person_name_v1(p.proposed_by), 'proposedAt', p.proposed_at,
  'approvedBy', gridex_production_settings.person_name_v1(p.approved_by), 'approvedAt', p.approved_at,
  'completedBy', gridex_production_settings.person_name_v1(p.completed_by), 'completedAt', p.completed_at, 'reference', p.reference)
$$;
CREATE FUNCTION gridex_production_settings.payout_row_v1(p gridex_production_settings.production_payouts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT gridex_production_settings.payout_json_v1(p) || jsonb_build_object('name', (SELECT coalesce(nullif(btrim(c.full_name), ''), nullif(btrim(c.company_name), ''), nullif(btrim(c.name), ''), c.customer_number)
  FROM public.customers c WHERE c.company_id = p.company_id AND c.id = p.customer_id))
$$;
CREATE FUNCTION gridex_production_settings.customer_money_json_v1(p_company_id uuid, p_customer_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT jsonb_build_object('companyId', p_company_id, 'customerId', c.id, 'customerNumber', c.customer_number,
  'name', coalesce(nullif(btrim(c.full_name), ''), nullif(btrim(c.company_name), ''), nullif(btrim(c.name), ''), c.customer_number),
  'balanceOre', gridex_production_settings.credit_balance_v1(p_company_id, c.id)::text, 'availableOre', gridex_production_settings.available_balance_v1(p_company_id, c.id)::text,
  'leftOn', gridex_production_settings.customer_left_on_v1(p_company_id, c.id), 'suggestion', gridex_production_settings.payout_suggestion_v1(p_company_id, c.id),
  'warnings', gridex_production_settings.payout_warnings_v1(p_company_id, c.id))
 FROM public.customers c WHERE c.company_id = p_company_id AND c.id = p_customer_id
$$;

CREATE FUNCTION public.ediel_production_payout_overview_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE customer uuid; allowed uuid[] := '{}'; hidden integer := 0;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, NULL, false);
 FOR customer IN SELECT l.customer_id FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id GROUP BY l.customer_id
   HAVING sum(l.amount_ore) <> 0 OR EXISTS (SELECT FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = l.customer_id) LOOP
  IF public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, customer, 'invoice') IN ('none','allowed') THEN allowed := allowed || customer; ELSE hidden := hidden + 1; END IF;
 END LOOP;
 RETURN jsonb_build_object('companyId', p_company_id, 'hiddenCustomers', hidden,
  'customers', (SELECT coalesce(jsonb_agg(m ORDER BY m->>'name', m->>'customerId'), '[]') FROM (SELECT gridex_production_settings.customer_money_json_v1(p_company_id, c) m FROM unnest(allowed) c) x
    WHERE m->>'balanceOre' <> '0'),
  -- Every payout that is not finished is here. Only the finished ones are limited, to the latest 500.
  'payouts', (SELECT coalesce(jsonb_agg(gridex_production_settings.payout_row_v1(x.p) ORDER BY x.open DESC, (x.p).proposed_at DESC, (x.p).id), '[]') FROM (SELECT p, p.status IN ('proposed','approved') open,
     row_number() OVER (PARTITION BY p.status IN ('proposed','approved') ORDER BY p.proposed_at DESC, p.id) n
    FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = ANY (allowed)) x WHERE x.open OR x.n <= 500),
  'finishedPayouts', (SELECT count(*) FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = ANY (allowed) AND p.status NOT IN ('proposed','approved')));
END $$;
-- The payment list, one page at a time. The totals are for the whole company, so the reader can check that no payout is missing.
CREATE FUNCTION public.ediel_production_approved_payouts_v1(p_company_id uuid, p_actor_user_id uuid, p_after_id uuid DEFAULT NULL, p_limit integer DEFAULT 500) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE payout gridex_production_settings.production_payouts; list jsonb[] := '{}'; ids uuid[] := '{}'; hidden integer := 0; hidden_ore numeric := 0; seen integer := 0; last_id uuid; total_count bigint; total_ore numeric; total_ids text;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, NULL, false);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'production_payout_invalid' USING ERRCODE = '22023'; END IF;
 -- The checksum is of every id. A payout that is replaced by another with the same amount changes it.
 SELECT count(*), coalesce(sum(p.amount_ore), 0), encode(sha256(convert_to(coalesce(string_agg(p.id::text, ',' ORDER BY p.id), ''), 'UTF8')), 'hex') INTO total_count, total_ore, total_ids
  FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.status = 'approved';
 FOR payout IN SELECT * FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.status = 'approved' AND (p_after_id IS NULL OR p.id > p_after_id) ORDER BY p.id LIMIT p_limit LOOP
  seen := seen + 1; last_id := payout.id; ids := ids || payout.id;
  IF (public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, payout.customer_id, 'invoice') IN ('none','allowed')) IS TRUE THEN list := list || gridex_production_settings.payout_row_v1(payout);
  ELSE hidden := hidden + 1; hidden_ore := hidden_ore + payout.amount_ore; END IF;
 END LOOP;
 RETURN jsonb_build_object('companyId', p_company_id, 'totalCount', total_count, 'totalOre', total_ore::text, 'totalIds', total_ids, 'ids', to_jsonb(ids), 'rows', to_jsonb(list), 'hiddenCount', hidden, 'hiddenOre', hidden_ore::text,
  'next', CASE WHEN seen = p_limit THEN last_id END);
END $$;

CREATE FUNCTION public.ediel_production_customer_balance_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF p_customer_id IS NULL THEN RAISE EXCEPTION 'production_balance_invalid' USING ERRCODE = '22023'; END IF;
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, p_customer_id, false);
 RETURN gridex_production_settings.customer_money_json_v1(p_company_id, p_customer_id) || jsonb_build_object(
  'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'amountOre', l.amount_ore::text, 'periodMonth', s.period_month, 'invoiceId', l.invoice_id,
     'invoiceNumber', i.invoice_number, 'reason', l.reason, 'bookedBy', gridex_production_settings.person_name_v1(l.created_by), 'bookedAt', l.created_at) ORDER BY l.sequence_number DESC), '[]')
    FROM gridex_production_settings.credit_ledger l
    LEFT JOIN gridex_production_settings.compensation_statements s ON s.company_id = l.company_id AND s.id = l.statement_id
    LEFT JOIN public.customer_invoices i ON i.company_id = l.company_id AND i.id = l.invoice_id
    WHERE l.company_id = p_company_id AND l.customer_id = p_customer_id),
  'payouts', (SELECT coalesce(jsonb_agg(gridex_production_settings.payout_json_v1(p) ORDER BY p.proposed_at DESC), '[]') FROM gridex_production_settings.production_payouts p
    WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id));
END $$;

-- The customer portal. Used only by the server, after the portal has decided which customer is signed in. No employee is named here.
CREATE FUNCTION public.gridex_read_portal_production_v1(p_company_id uuid, p_customer_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF NOT EXISTS (SELECT FROM public.customers c WHERE c.company_id = p_company_id AND c.id = p_customer_id) THEN RAISE EXCEPTION 'production_portal_not_found' USING ERRCODE = 'P0002'; END IF;
 RETURN jsonb_build_object('companyId', p_company_id, 'customerId', p_customer_id,
  'hasProduction', EXISTS (SELECT FROM public.metering_points m JOIN public.customer_supply_periods p ON p.company_id = m.company_id AND p.metering_point_id = m.id
    WHERE m.company_id = p_company_id AND p.customer_id = p_customer_id AND coalesce(m.product_direction, m.measurement_type) = 'production' AND p.status <> 'cancelled')
   OR EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id AND l.customer_id = p_customer_id)
   OR EXISTS (SELECT FROM gridex_production_settings.compensation_statements s WHERE s.company_id = p_company_id AND s.customer_id = p_customer_id AND s.basis->>'cancelled' IS DISTINCT FROM 'true'),
  'balanceOre', gridex_production_settings.credit_balance_v1(p_company_id, p_customer_id)::text,
  -- The same answer as the calculation: the latest start day, and of two rows with the same day the one saved last.
  'vat', (SELECT jsonb_build_object('status', v.status, 'validFrom', v.valid_from, 'vatNumber', v.vat_number) FROM gridex_production_settings.customer_vat_statuses v
    WHERE v.company_id = p_company_id AND v.customer_id = p_customer_id AND v.valid_from <= gridex_production_settings.stockholm_day_v1(now()) ORDER BY v.valid_from DESC, v.sequence_number DESC LIMIT 1),
  'months', (SELECT coalesce(jsonb_agg(jsonb_build_object('statementId', s.id, 'periodMonth', s.period_month, 'firstDay', s.basis->>'firstDay', 'lastDay', s.basis->>'lastDay',
      'facilityId', (SELECT coalesce(m.ediel_metering_point_id, m.metering_point_id) FROM public.metering_points m WHERE m.company_id = p_company_id AND m.id = s.metering_point_id),
      'lines', coalesce(s.result->'lines', '[]'), 'fees', coalesce(s.result->'fees', '[]'),
      'compensationOre', ((s.result->>'amountSekIncVat')::numeric*100)::bigint::text, 'feeOre', ((s.result->>'feesSekIncVat')::numeric*100)::bigint::text,
      'hold', s.holds->0->>'code', 'contract', jsonb_typeof(s.basis->'contractId') = 'string', 'settled', EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id AND l.statement_id = s.id AND l.kind = 'credited'))
     ORDER BY s.period_month DESC, s.basis->>'firstDay' DESC, s.id), '[]')
    FROM gridex_production_settings.compensation_statements s WHERE s.company_id = p_company_id AND s.customer_id = p_customer_id AND s.basis->>'cancelled' IS DISTINCT FROM 'true'
     AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child WHERE child.company_id = s.company_id AND child.supersedes_id = s.id)),
  'bookings', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', l.kind, 'amountOre', l.amount_ore::text, 'periodMonth', s.period_month, 'invoiceId', l.invoice_id,
      'invoiceNumber', i.invoice_number, 'bookedAt', l.created_at) ORDER BY l.sequence_number DESC), '[]')
    FROM gridex_production_settings.credit_ledger l
    LEFT JOIN gridex_production_settings.compensation_statements s ON s.company_id = l.company_id AND s.id = l.statement_id
    LEFT JOIN public.customer_invoices i ON i.company_id = l.company_id AND i.id = l.invoice_id
    WHERE l.company_id = p_company_id AND l.customer_id = p_customer_id),
  'payouts', (SELECT coalesce(jsonb_agg(jsonb_build_object('amountOre', p.amount_ore::text, 'status', p.status, 'dueOn', p.due_on, 'accountLastDigits', p.account_last_digits,
      'completedAt', p.completed_at) ORDER BY p.approved_at DESC), '[]')
    FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id AND p.status IN ('approved','confirmed')),
  'documents', (SELECT coalesce(jsonb_agg(gridex_production_settings.shown_self_billing_v1(p_company_id, d.document) ORDER BY d.sequence_number DESC), '[]') FROM gridex_production_settings.self_billing_documents d
    WHERE d.company_id = p_company_id AND d.customer_id = p_customer_id));
END $$;

-- PB.13. The measured quarters of one day, as they were when the compensation was calculated.
CREATE FUNCTION public.gridex_read_portal_production_day_v1(p_company_id uuid, p_customer_id uuid, p_statement_id uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE s gridex_production_settings.compensation_statements;
BEGIN
 SELECT * INTO s FROM gridex_production_settings.compensation_statements x WHERE x.company_id = p_company_id AND x.customer_id = p_customer_id AND x.id = p_statement_id;
 IF NOT FOUND OR p_day IS NULL THEN RAISE EXCEPTION 'production_portal_not_found' USING ERRCODE = 'P0002'; END IF;
 RETURN jsonb_build_object('companyId', s.company_id, 'customerId', s.customer_id, 'statementId', s.id, 'day', p_day,
  'quarters', (SELECT coalesce(jsonb_agg(jsonb_build_object('start', i->>'start', 'end', i->>'end', 'kwh', i->>'kwh') ORDER BY (i->>'start')::timestamptz), '[]')
    FROM jsonb_array_elements(s.basis->'intervals') i WHERE gridex_production_settings.stockholm_day_v1((i->>'start')::timestamptz) = p_day));
END $$;

-- The month report. A booking belongs to the Swedish month when it was made, so an earlier report never changes.
-- The closing balance is counted on its own from all bookings, and every kind is also compared with its own source.
CREATE FUNCTION public.ediel_production_month_report_v1(p_company_id uuid, p_actor_user_id uuid, p_month text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE starts timestamptz; ends timestamptz; report jsonb;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, NULL, false);
 IF (p_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$') IS NOT TRUE THEN RAISE EXCEPTION 'production_report_month_invalid' USING ERRCODE = '22023'; END IF;
 starts := (p_month||'-01')::date::timestamp AT TIME ZONE 'Europe/Stockholm';
 ends := ((p_month||'-01')::date + interval '1 month') AT TIME ZONE 'Europe/Stockholm';
 WITH l AS MATERIALIZED (
  SELECT x.* FROM gridex_production_settings.credit_ledger x WHERE x.company_id = p_company_id AND x.created_at < ends
 ), m AS MATERIALIZED (SELECT * FROM l WHERE l.created_at >= starts
 ), money AS MATERIALIZED (
  -- What the statement says. A stopped delivery is worth nothing.
  SELECT s.id, CASE WHEN s.basis->>'cancelled' = 'true' THEN 0 ELSE ((s.result->>'amountSekIncVat')::numeric*100)::bigint END energy,
   CASE WHEN s.basis->>'cancelled' = 'true' THEN 0 ELSE ((s.result->>'amountSekIncVat')::numeric*100 - (s.result->>'amountSekExVat')::numeric*100)::bigint END vat,
   CASE WHEN s.basis->>'cancelled' = 'true' THEN 0 ELSE ((s.result->>'feesSekIncVat')::numeric*100)::bigint END fee,
   CASE WHEN s.basis->>'cancelled' = 'true' THEN 0 ELSE (SELECT coalesce(sum((f->>'vatSek')::numeric*100), 0)::bigint FROM jsonb_array_elements(s.result->'fees') f) END fee_vat,
   s.supply_period_id, s.period_month
   FROM gridex_production_settings.compensation_statements s WHERE s.company_id = p_company_id AND s.id IN (SELECT l.statement_id FROM l WHERE l.kind = 'credited')
 ), credited AS (
  -- A corrected month is booked as the difference from what was booked before.
  SELECT m.amount_ore booked, now_is.energy - coalesce(was.energy, 0) energy, now_is.vat - coalesce(was.vat, 0) vat, now_is.fee - coalesce(was.fee, 0) fee,
   now_is.fee_vat - coalesce(was.fee_vat, 0) fee_vat,
   (SELECT -coalesce(sum(f.amount_ore), 0) FROM l f WHERE f.statement_id = m.statement_id AND f.kind = 'fee') booked_fee
  FROM m JOIN money now_is ON now_is.id = m.statement_id
  LEFT JOIN LATERAL (SELECT e.* FROM l b JOIN money e ON e.id = b.statement_id WHERE b.kind = 'credited' AND b.customer_id = m.customer_id AND b.sequence_number < m.sequence_number
    AND e.supply_period_id = now_is.supply_period_id AND e.period_month = now_is.period_month ORDER BY b.sequence_number DESC LIMIT 1) was ON true
  WHERE m.kind = 'credited'
 ), sums AS (
  SELECT (SELECT coalesce(sum(l.amount_ore), 0) FROM l WHERE l.created_at < starts) opening, (SELECT coalesce(sum(l.amount_ore), 0) FROM l) closing,
   coalesce(sum(m.amount_ore) FILTER (WHERE m.kind = 'credited'), 0) compensation, -coalesce(sum(m.amount_ore) FILTER (WHERE m.kind = 'fee'), 0) fee,
   coalesce(sum(m.amount_ore) FILTER (WHERE m.kind IN ('opening','correction')), 0) other,
   -coalesce(sum(m.amount_ore) FILTER (WHERE m.kind IN ('applied','reversed')), 0) used,
   -coalesce(sum(m.amount_ore) FILTER (WHERE m.kind IN ('payout_approved','payout_failed','payout_confirmed')), 0) paid_out FROM m
 ), vat AS (SELECT coalesce(sum(c.vat), 0) vat, coalesce(sum(c.fee_vat), 0) fee_vat FROM credited c
 ), problems AS (
  SELECT 'sum' code FROM sums s WHERE s.opening + s.compensation - s.fee + s.other - s.used - s.paid_out <> s.closing
  UNION ALL SELECT 'compensation' WHERE EXISTS (SELECT FROM credited c WHERE c.booked IS DISTINCT FROM c.energy)
  UNION ALL SELECT 'fee' WHERE EXISTS (SELECT FROM credited c WHERE c.booked_fee IS DISTINCT FROM c.fee) OR EXISTS (SELECT FROM m WHERE m.kind = 'fee'
    AND NOT EXISTS (SELECT FROM l c WHERE c.statement_id = m.statement_id AND c.kind = 'credited'))
  UNION ALL SELECT 'used' WHERE EXISTS (SELECT FROM m JOIN gridex_production_settings.invoice_offsets o ON o.company_id = m.company_id AND o.invoice_id = m.invoice_id
    WHERE m.kind = 'applied' AND (o.frozen_at IS NULL OR o.applied_ore <> -m.amount_ore))
  UNION ALL SELECT 'paid_out' WHERE EXISTS (SELECT FROM m JOIN gridex_production_settings.production_payouts p ON p.company_id = m.company_id AND p.id = m.payout_id
    WHERE m.kind = 'payout_approved' AND p.amount_ore <> -m.amount_ore OR m.kind = 'payout_failed' AND (p.status <> 'failed' OR p.amount_ore <> m.amount_ore))
   OR EXISTS (SELECT FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.approved_at >= starts AND p.approved_at < ends
    AND NOT EXISTS (SELECT FROM gridex_production_settings.credit_ledger x WHERE x.company_id = p.company_id AND x.payout_id = p.id AND x.kind = 'payout_approved'))
 )
 SELECT jsonb_build_object('companyId', p_company_id, 'month', p_month, 'finished', ends <= now(), 'openingOre', s.opening::text, 'compensationOre', s.compensation::text,
   'compensationVatOre', v.vat::text, 'feeOre', s.fee::text, 'feeVatOre', v.fee_vat::text, 'otherOre', s.other::text, 'usedOre', s.used::text, 'paidOutOre', s.paid_out::text,
   'closingOre', s.closing::text, 'problems', (SELECT coalesce(jsonb_agg(p.code), '[]') FROM problems p)) INTO STRICT report FROM sums s, vat v;
 RETURN report;
END $$;

-- NY.65. How long the documents about production are kept. This only counts. Nothing here can remove a row, and every table refuses it.
-- Kept through the seventh calendar year after the one in which the accounting year ended. An unknown accounting year gives no day.
CREATE FUNCTION public.ediel_production_retention_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE fiscal date;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, NULL, false);
 SELECT f.fiscal_year_end INTO fiscal FROM public.company_fiscal_year_ends f WHERE f.company_id = p_company_id;
 RETURN jsonb_build_object('companyId', p_company_id, 'deletionActivated', false, 'fiscalYearEnd', fiscal, 'rows', (
  WITH booked AS (
   SELECT 'self_billing_documents' source, d.issued_on "day" FROM gridex_production_settings.self_billing_documents d WHERE d.company_id = p_company_id
   UNION ALL SELECT 'compensation_statements', (SELECT max(gridex_production_settings.stockholm_day_v1(l.created_at)) FROM gridex_production_settings.credit_ledger l
     WHERE l.company_id = s.company_id AND l.statement_id = s.id) FROM gridex_production_settings.compensation_statements s WHERE s.company_id = p_company_id
   UNION ALL SELECT 'credit_ledger', gridex_production_settings.stockholm_day_v1(l.created_at) FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id
   UNION ALL SELECT 'invoice_offsets', gridex_production_settings.stockholm_day_v1(greatest(o.frozen_at, o.reversed_at)) FROM gridex_production_settings.invoice_offsets o WHERE o.company_id = p_company_id
   UNION ALL SELECT 'self_billing_deliveries', gridex_production_settings.stockholm_day_v1(y.sent_at) FROM gridex_production_settings.self_billing_deliveries y WHERE y.company_id = p_company_id
   UNION ALL SELECT 'settled_invoices', i.issued_on FROM gridex_production_settings.settled_invoices i WHERE i.company_id = p_company_id
   UNION ALL SELECT 'production_payouts', gridex_production_settings.stockholm_day_v1(p.completed_at) FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id
  ), ended AS (
   -- The setting says nothing about bookings before the accounting year that it names.
   SELECT b.source, CASE WHEN b.day > (fiscal - interval '1 year')::date THEN (make_date(extract(year FROM b.day)::integer
     + CASE WHEN extract(month FROM b.day) > extract(month FROM fiscal) THEN 1 ELSE 0 END, extract(month FROM fiscal)::integer, 1) + interval '1 month - 1 day')::date END year_end, b.day FROM booked b
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('source', x.source, 'fiscalYearEnd', x.year_end, 'keptThrough', x.kept, 'records', x.n) ORDER BY x.source, x.year_end NULLS LAST), '[]')
  FROM (SELECT e.source, e.year_end, CASE WHEN e.year_end IS NOT NULL THEN public.gridex_bookkeeping_retention_end_v1(max(e.day), e.year_end) END kept, count(*) n FROM ended e GROUP BY 1, 2) x));
END $$;

-- The customer's name is kept as long as the last self-billing document or booking has to be kept, also without an electricity invoice.
DO $migration$
DECLARE
 body text := pg_get_functiondef('public.gridex_customer_retention_until_v1(uuid)'::regprocedure);
 marker CONSTANT text := 'c.archived_at,';
BEGIN
 IF cardinality(string_to_array(body, marker)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'customer_retention_source_changed'; END IF;
 EXECUTE replace(body, marker, $x$(select max(d.issued_on)::timestamptz from gridex_production_settings.self_billing_documents d where d.company_id = c.company_id and d.customer_id = c.id),
      (select max(l.created_at) from gridex_production_settings.credit_ledger l where l.company_id = c.company_id and l.customer_id = c.id),
      c.archived_at,$x$);
END $migration$;

-- A customer with money left can not be made anonymous. Then nobody would know who should have it.
CREATE FUNCTION gridex_production_settings.keep_customer_with_balance_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF gridex_production_settings.credit_balance_v1(NEW.company_id, NEW.id) <> 0 OR EXISTS (SELECT FROM gridex_production_settings.production_payouts p
   WHERE p.company_id = NEW.company_id AND p.customer_id = NEW.id AND p.status IN ('proposed','approved')) THEN
  RAISE EXCEPTION 'customer_production_balance_open' USING ERRCODE = '55000', HINT = 'Betala ut eller rätta kundens saldo för elproduktion först.';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER production_balance_before_anonymize BEFORE UPDATE OF anonymized_at ON public.customers FOR EACH ROW
 WHEN (OLD.anonymized_at IS NULL AND NEW.anonymized_at IS NOT NULL) EXECUTE FUNCTION gridex_production_settings.keep_customer_with_balance_v1();

-- PB.07: money that is left is paid out at the latest with the final settlement. The proposal comes by itself when the final invoice is done.
-- A person still approves it. The system never moves money. proposed_by is null when the system made the proposal.
ALTER TABLE gridex_production_settings.production_payouts ALTER COLUMN proposed_by DROP NOT NULL;
ALTER TABLE gridex_production_settings.production_payouts ADD CONSTRAINT production_payouts_system_final CHECK (proposed_by IS NOT NULL OR reason = 'final');
CREATE FUNCTION gridex_production_settings.final_payout_text_v1(p_reasons jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $$
 SELECT 'Kundens leverans eller produktion har slutat och pengar är kvar. '||string_agg(CASE r.v
  WHEN 'invoice_open' THEN 'En faktura är inte godkänd.' WHEN 'statement_pending' THEN 'Det finns ersättning som inte är avräknad.' WHEN 'final_invoice_pending' THEN 'Uppgiften om slutfaktura är inte klar.'
  WHEN 'estate' THEN 'Dödsbo eller konkursbo: kontrollera vem som har rätt till pengarna.' WHEN 'protected' THEN 'Skyddade personuppgifter: gör förslaget för hand.'
  WHEN 'anonymized' THEN 'Kundens uppgifter är borttagna: kontrollera vem som har rätt till pengarna.' WHEN 'mandate' THEN 'Ombudets uppdrag omfattar inte utbetalning.'
  WHEN 'withdrawn' THEN 'Det senaste förslaget drogs tillbaka: gör ett nytt.' WHEN 'more_than_proposed' THEN 'Saldot är större än förslaget.'
  WHEN 'payout_proposed' THEN 'Förslaget väntar på godkännande.' WHEN 'payout_approved' THEN 'Utbetalningen är godkänd men inte markerad som betald.' ELSE r.v END, ' ' ORDER BY r.pos)
 FROM jsonb_array_elements_text(p_reasons) WITH ORDINALITY r(v, pos)
$$;
CREATE FUNCTION public.ediel_run_production_final_payouts_v1(p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE customer uuid; left_on date; reasons jsonb; stuck jsonb; payout gridex_production_settings.production_payouts; new_id uuid; today date := gridex_production_settings.stockholm_day_v1(now());
 mandate_missing boolean := false; created integer := 0; waiting integer := 0;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501'; END IF;
 IF NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id) THEN RAISE EXCEPTION 'production_payout_not_found' USING ERRCODE = 'P0002'; END IF;
 BEGIN PERFORM gridex_production_settings.require_payout_mandate_v1(p_company_id);
 EXCEPTION WHEN insufficient_privilege THEN mandate_missing := true; END;
 FOR customer IN SELECT l.customer_id FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id GROUP BY l.customer_id
   HAVING sum(l.amount_ore) > 0 OR EXISTS (SELECT FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = l.customer_id AND p.status IN ('proposed','approved'))
    OR EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.customer_id = l.customer_id AND t.task_type = 'production_final_payout'
     AND t.status IN ('open','in_progress','blocked','action_required')) ORDER BY 1 LOOP
  left_on := gridex_production_settings.customer_left_on_v1(p_company_id, customer);
  PERFORM gridex_production_settings.lock_production_customer_v1(p_company_id, customer);
  reasons := '[]'; stuck := '[]';
  IF left_on IS NOT NULL THEN
   SELECT * INTO payout FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = customer ORDER BY p.proposed_at DESC, p.id DESC LIMIT 1;
   IF gridex_production_settings.available_balance_v1(p_company_id, customer) > 0 THEN
    reasons := gridex_production_settings.payout_warnings_v1(p_company_id, customer);
    IF mandate_missing THEN reasons := reasons || '["mandate"]'; END IF;
    -- A person took the proposal back. The system does not put it forward again on its own until there is something new on the balance.
    IF payout.status = 'cancelled' AND NOT EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id AND l.customer_id = customer AND l.created_at > payout.completed_at) THEN
     reasons := reasons || '["withdrawn"]';
    END IF;
    IF payout.status = 'proposed' THEN reasons := reasons || '["more_than_proposed"]'; END IF;
    IF reasons = '[]' THEN
     new_id := gen_random_uuid();
     INSERT INTO gridex_production_settings.production_payouts(id, company_id, customer_id, amount_ore, reason, due_on)
      VALUES (new_id, p_company_id, customer, gridex_production_settings.available_balance_v1(p_company_id, customer), 'final', gridex_production_settings.next_payout_day_v1(p_company_id)) RETURNING * INTO payout;
     INSERT INTO public.audit_logs(company_id, entity_type, entity_id, action, metadata) VALUES (p_company_id, 'production_payout', new_id::text, 'production_payout.proposed',
      jsonb_build_object('customerId', customer, 'amountOre', payout.amount_ore, 'reason', 'final', 'source', 'final_invoice_done', 'rule', 'PB.07'));
     created := created + 1;
    END IF;
   END IF;
   IF payout.status IN ('proposed','approved') THEN reasons := reasons || jsonb_build_array('payout_'||payout.status); END IF;
   -- What only waits for the final invoice or for the payment has time until the final invoice must be done, six weeks after the supply ended (NY.11).
   -- What never solves itself is shown at once.
   SELECT coalesce(jsonb_agg(r), '[]') INTO stuck FROM jsonb_array_elements_text(reasons) r
    WHERE r IN ('estate','protected','anonymized','mandate','withdrawn') OR today > left_on + 42 AND NOT (r LIKE 'payout\_%' AND coalesce(payout.due_on >= today, false));
  END IF;
  IF stuck = '[]' THEN
   UPDATE public.customer_operation_tasks t SET status = 'completed', resolved_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE t.company_id = p_company_id AND t.customer_id = customer AND t.task_type = 'production_final_payout' AND t.status IN ('open','in_progress','blocked','action_required');
  ELSE
   waiting := waiting + 1;
   UPDATE public.customer_operation_tasks t SET metadata = t.metadata || jsonb_build_object('reasons', stuck), description = gridex_production_settings.final_payout_text_v1(stuck), updated_at = clock_timestamp()
    WHERE t.company_id = p_company_id AND t.customer_id = customer AND t.task_type = 'production_final_payout' AND t.status IN ('open','in_progress','blocked','action_required')
     AND t.metadata->'reasons' IS DISTINCT FROM stuck;
   IF NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.customer_id = customer AND t.task_type = 'production_final_payout'
     AND t.status IN ('open','in_progress','blocked','action_required')) THEN
    INSERT INTO public.customer_operation_tasks(company_id, customer_id, task_type, priority, title, description, metadata)
     VALUES (p_company_id, customer, 'production_final_payout', 'high', 'Betala ut det som är kvar för elproduktion',
      gridex_production_settings.final_payout_text_v1(stuck), jsonb_build_object('reasons', stuck, 'leftOn', left_on, 'rule', 'PB.07'));
   END IF;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('companyId', p_company_id, 'created', created, 'waiting', waiting);
END $$;

-- NY.65, PF.18, NY.64. The specification of the production on an invoice, with the self-billing invoice. A customer who can log in sees it in the portal, and has
-- agreed to that. Everyone else gets it from a person: the invoice partner's own invoice does not carry it. The system makes one task and never sends anything on its own.
-- A self-billing invoice without the customer's consent to electronic invoices goes on paper only.
CREATE UNIQUE INDEX production_specification_task_once ON public.customer_operation_tasks (company_id, (metadata->>'itemId')) WHERE task_type = 'production_specification' AND metadata->>'closedBy' IS DISTINCT FROM 'in_invoice';
-- The day the customer got the self-billing invoice. The time to object starts here, never before.
CREATE TABLE gridex_production_settings.self_billing_deliveries (
 company_id uuid NOT NULL,
 document_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 method text NOT NULL CHECK (method IN ('email','paper','portal')),
 sent_at timestamptz NOT NULL,
 recorded_by uuid,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (company_id, document_id),
 FOREIGN KEY (company_id, customer_id, document_id) REFERENCES gridex_production_settings.self_billing_documents(company_id, customer_id, id),
 CONSTRAINT self_billing_deliveries_person CHECK (method <> 'paper' OR recorded_by IS NOT NULL)
);
ALTER TABLE gridex_production_settings.self_billing_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.self_billing_deliveries FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.self_billing_deliveries FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER self_billing_deliveries_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.self_billing_deliveries
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER self_billing_deliveries_no_truncate BEFORE TRUNCATE ON gridex_production_settings.self_billing_deliveries
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) VALUES
 ('gridex_production_settings.self_billing_deliveries', 'tenant', 'When and how the customer got each self-billing invoice.', NULL, 'migration:20270120660001')
ON CONFLICT (table_name) DO NOTHING;
-- The same question as the portal asks when the customer logs in: a link to a login that is not turned off.
CREATE FUNCTION gridex_production_settings.portal_access_v1(p_company_id uuid, p_customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT EXISTS (SELECT FROM public.customer_portal_accounts a WHERE a.company_id = p_company_id AND a.customer_id = p_customer_id AND a.is_active
   AND lower(coalesce(nullif(btrim(a.status), ''), 'active')) IN ('active','confirmed','enabled')
   AND (a.user_id IS NOT NULL OR a.portal_user_id IS NOT NULL OR nullif(btrim(a.external_account_id), '') IS NOT NULL))
  OR EXISTS (SELECT FROM public.customer_portal_identities i WHERE i.company_id = p_company_id AND i.customer_id = p_customer_id AND lower(i.status) = 'active'
   AND (i.auth_user_id IS NOT NULL OR i.customer_portal_user_id IS NOT NULL OR nullif(btrim(i.external_account_id), '') IS NOT NULL))
$$;
-- The document as it is shown. Until the customer has got it there is no last day, only the number of days. The stored document is never changed.
CREATE FUNCTION gridex_production_settings.shown_self_billing_v1(p_company_id uuid, p_document jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT CASE
  WHEN d.id IS NULL THEN p_document
  WHEN s.sent_at IS NOT NULL THEN p_document || jsonb_build_object('sentOn', gridex_production_settings.stockholm_day_v1(s.sent_at)) || CASE WHEN p_document->>'objectionUntil' IS NULL THEN '{}'::jsonb
   ELSE jsonb_build_object('objectionUntil', greatest((p_document->>'objectionUntil')::date, gridex_production_settings.stockholm_day_v1(s.sent_at) + ((p_document->>'objectionUntil')::date - d.issued_on))) END
  WHEN p_document->>'objectionUntil' IS NULL OR ((p_document->'electronic') = 'true'::jsonb AND gridex_production_settings.portal_access_v1(p_company_id, d.customer_id)
   AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.customer_id = d.customer_id AND t.task_type = 'production_specification'
    AND t.metadata->>'closedBy' IS NULL AND t.metadata->'documentIds' ? d.id::text)) THEN p_document
  ELSE p_document || jsonb_build_object('objectionUntil', NULL, 'objectionInstructions', concat_ws(' ', 'Du kan invända i '||((p_document->>'objectionUntil')::date - d.issued_on)||' dagar från den dag självfakturan skickas till dig.', p_document->>'objectionInstructions')) END
 FROM (SELECT 1) one LEFT JOIN gridex_production_settings.self_billing_documents d ON d.company_id = p_company_id AND d.id = (p_document->>'id')::uuid
 LEFT JOIN gridex_production_settings.self_billing_deliveries s ON s.company_id = d.company_id AND s.document_id = d.id
$$;
CREATE FUNCTION gridex_production_settings.shown_section_v1(p_company_id uuid, p_section jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT p_section || jsonb_build_object('parts', coalesce((SELECT jsonb_agg(CASE WHEN jsonb_array_length(coalesce(p->'documents', '[]')) = 0 THEN p ELSE p || jsonb_build_object('documents',
   (SELECT jsonb_agg(gridex_production_settings.shown_self_billing_v1(p_company_id, d) ORDER BY n) FROM jsonb_array_elements(p->'documents') WITH ORDINALITY x(d, n))) END ORDER BY pos)
  FROM jsonb_array_elements(p_section->'parts') WITH ORDINALITY v(p, pos)), '[]'))
$$;
-- The customer card and the invoice show the same day as the portal.
DO $migration$
DECLARE change record; body text;
BEGIN
 FOR change IN SELECT * FROM (VALUES
   ('public.ediel_self_billing_card_v1(uuid,uuid,uuid)', 'jsonb_agg(d.document ORDER BY', 'jsonb_agg(gridex_production_settings.shown_self_billing_v1(p_company_id, d.document) ORDER BY'),
   ('public.gridex_read_invoice_production_offsets_v1(uuid,uuid[])', $x$'section', o.section,$x$, $x$'section', gridex_production_settings.shown_section_v1(p_company_id, o.section),$x$)) v(target, marker, replacement) LOOP
  body := pg_get_functiondef(change.target::regprocedure);
  IF cardinality(string_to_array(body, change.marker)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'self_billing_view_source_changed: %', change.target; END IF;
  EXECUTE replace(body, change.marker, change.replacement);
 END LOOP;
END $migration$;
-- How the customer gets the invoice, from the approved invoice and not from today's customer card. A joint invoice has the choice in its own basis and the address in the contract.
CREATE FUNCTION gridex_production_settings.specification_recipient_v1(p_company_id uuid, p_invoice_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT CASE WHEN i.invoice_export_item_id IS NOT NULL THEN jsonb_build_object('method', i.calculation_snapshot->>'invoice_delivery_method',
   'email', coalesce(nullif(btrim(d.v#>>'{invoice_address_snapshot,email}'), ''), CASE WHEN i.calculation_snapshot->>'invoice_delivery_method' IS NULL THEN nullif(btrim(d.v->>'invoice_email'), '') END),
   'recipient', coalesce(nullif(btrim(d.v#>>'{invoice_address_snapshot,recipient}'), ''), nullif(btrim(d.v->>'invoice_recipient'), '')),
   'street', nullif(btrim(d.v#>>'{invoice_address_snapshot,street}'), ''), 'postalCode', nullif(btrim(d.v#>>'{invoice_address_snapshot,postal_code}'), ''), 'city', nullif(btrim(d.v#>>'{invoice_address_snapshot,city}'), ''))
  ELSE (SELECT jsonb_build_object('method', i.calculation_snapshot->>'deliveryChannel', 'email', coalesce(nullif(btrim(k.invoice_email), ''), nullif(btrim(c.invoice_email), '')),
    'recipient', nullif(btrim(k.invoice_recipient), ''), 'street', NULL, 'postalCode', NULL, 'city', NULL)
   FROM public.customers c LEFT JOIN public.customer_contracts k ON k.company_id = c.company_id AND k.customer_id = c.id
    AND k.id = (SELECT (s.snapshot->>'contractId')::uuid FROM gridex_invoice_groups.sources s WHERE s.company_id = p_company_id AND s.invoice_id = i.id ORDER BY s.billing_underlay_id LIMIT 1)
   WHERE c.company_id = p_company_id AND c.id = i.customer_id) END
 FROM public.customer_invoices i LEFT JOIN public.invoice_export_items e ON e.company_id = i.company_id AND e.id = i.invoice_export_item_id
 CROSS JOIN LATERAL (SELECT e.metadata#>'{approval,invoice_snapshot,distribution}' v) d
 WHERE i.company_id = p_company_id AND i.id = p_invoice_id
$$;
CREATE FUNCTION gridex_production_settings.record_deliveries_v1(p_company_id uuid, p_documents jsonb, p_method text, p_sent_at timestamptz, p_actor_user_id uuid) RETURNS void
LANGUAGE sql SET search_path TO pg_catalog AS $$
 INSERT INTO gridex_production_settings.self_billing_deliveries(company_id, document_id, customer_id, method, sent_at, recorded_by)
 SELECT d.company_id, d.id, d.customer_id, p_method, p_sent_at, p_actor_user_id FROM gridex_production_settings.self_billing_documents d
  WHERE d.company_id = p_company_id AND p_documents ? d.id::text ON CONFLICT (company_id, document_id) DO NOTHING
$$;
-- The message of the current try, when it is in the company's own queue. The task may not know it, if something broke right after it was queued.
CREATE FUNCTION gridex_production_settings.queued_specification_v1(p_company_id uuid, p_task jsonb) RETURNS uuid
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT l.id FROM public.communication_logs l
  WHERE l.company_id = p_company_id AND l.idempotency_key = 'production-specification:'||(p_task->>'itemId')||':'||coalesce(p_task->>'tries', '0')
   AND EXISTS (SELECT FROM public.tenant_email_outbox o WHERE o.company_id = p_company_id AND o.communication_log_id = l.id)
$$;
-- What a customer should get: an invoice with production, or a self-billing invoice that is not on any invoice that reached the customer.
-- Each self-billing invoice is sent once. The invoice carries those that are left. When none is left the customer still gets to know what is paid out,
-- what is saved to the next invoice and what waits (PF.16, NY.64). all_documents has every self-billing invoice on the invoice.
CREATE FUNCTION gridex_production_settings.specification_items_v1(p_company_id uuid) RETURNS TABLE (item_id uuid, invoice_id uuid, customer_id uuid, billing_month text, documents jsonb, paper_only boolean, settled boolean, all_documents jsonb)
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 WITH handled AS MATERIALIZED (
  SELECT s.document_id::text id FROM gridex_production_settings.self_billing_deliveries s WHERE s.company_id = p_company_id
  UNION SELECT y FROM public.customer_operation_tasks t CROSS JOIN LATERAL jsonb_array_elements_text(t.metadata->'documentIds') y
   WHERE t.company_id = p_company_id AND t.task_type = 'production_specification' AND t.metadata->>'closedBy' IS NULL AND t.metadata->>'emailLogId' IS NOT NULL
 ), found AS (
  SELECT o.*, i.status, i.id iid, coalesce(e.environment, g.environment) environment, s.delivery_status settled_status,
   coalesce((SELECT jsonb_agg(d->'id') FROM jsonb_array_elements(o.section->'parts') p, jsonb_array_elements(coalesce(p->'documents', '[]')) d), '[]') ids,
   coalesce((SELECT bool_or(d->'electronic' IS DISTINCT FROM 'true'::jsonb) FROM jsonb_array_elements(o.section->'parts') p, jsonb_array_elements(coalesce(p->'documents', '[]')) d), false) on_paper
  FROM gridex_production_settings.invoice_offsets o JOIN public.customer_invoices i ON i.company_id = o.company_id AND i.id = o.invoice_id
  LEFT JOIN public.invoice_export_items e ON e.company_id = i.company_id AND e.id = i.invoice_export_item_id
  LEFT JOIN gridex_invoice_groups.drafts g ON g.company_id = i.company_id AND g.invoice_id = i.id
  LEFT JOIN gridex_production_settings.settled_invoices s ON s.company_id = i.company_id AND s.invoice_id = i.id
  WHERE o.company_id = p_company_id AND o.frozen_at IS NOT NULL
 ), offsets AS (
  SELECT f.*, unsent.ids left_ids, unsent.on_paper left_on_paper FROM found f CROSS JOIN LATERAL (
   SELECT coalesce(jsonb_agg(d->'id'), '[]') ids, coalesce(bool_or(d->'electronic' IS DISTINCT FROM 'true'::jsonb), false) on_paper
    FROM jsonb_array_elements(f.section->'parts') p, jsonb_array_elements(coalesce(p->'documents', '[]')) d WHERE NOT EXISTS (SELECT FROM handled h WHERE h.id = d->>'id')) unsent
 )
 SELECT o.iid, o.iid, o.customer_id, o.billing_month, o.left_ids, o.left_on_paper OR o.settled_status IS NOT NULL, o.settled_status IS NOT NULL, o.ids FROM offsets o
  WHERE o.status IN ('issued','sent','paid','overdue','credited') AND o.environment = 'production'
   AND (o.ids = '[]' OR o.left_ids <> '[]' OR o.carry_out_ore > 0 OR EXISTS (SELECT FROM jsonb_array_elements(o.notices) n WHERE n->>'periodMonth' IS NOT NULL))
   AND (jsonb_array_length(o.section->'parts') > 0 OR EXISTS (SELECT FROM jsonb_array_elements(o.notices) n WHERE n->>'periodMonth' IS NOT NULL))
   AND (o.left_on_paper OR o.settled_status IS NOT NULL AND o.on_paper OR NOT gridex_production_settings.portal_access_v1(p_company_id, o.customer_id))
   -- An invoice with nothing to pay carries the specification itself. It is sent by the company, by e-mail or by a person.
   AND (o.settled_status IS NULL OR o.on_paper OR o.settled_status = 'task')
 UNION ALL
 SELECT d.id, NULL, d.customer_id, s.period_month, jsonb_build_array(d.id), d.document->'electronic' IS DISTINCT FROM 'true'::jsonb, false, jsonb_build_array(d.id)
  FROM gridex_production_settings.self_billing_documents d JOIN gridex_production_settings.compensation_statements s ON s.company_id = d.company_id AND s.id = d.statement_id
  WHERE d.company_id = p_company_id AND NOT EXISTS (SELECT FROM handled h WHERE h.id = d.id::text)
   AND NOT EXISTS (SELECT FROM offsets o WHERE o.ids ? d.id::text AND o.status NOT IN ('void','cancelled') AND (o.reversed_at IS NULL OR o.status IN ('issued','sent','paid','overdue','credited')))
   AND (d.document->'electronic' IS DISTINCT FROM 'true'::jsonb OR NOT gridex_production_settings.portal_access_v1(p_company_id, d.customer_id))
$$;
CREATE FUNCTION public.ediel_run_production_specifications_v1(p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE task record; created integer := 0; closed integer := 0; moved integer; queued uuid; reason text; mail text; mailed_at timestamptz;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501'; END IF;
 IF NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id) THEN RAISE EXCEPTION 'production_specification_not_found' USING ERRCODE = 'P0002'; END IF;
 FOR task IN SELECT t.id, t.customer_id, t.metadata, i.status invoice_status FROM public.customer_operation_tasks t
   LEFT JOIN public.customer_invoices i ON i.company_id = t.company_id AND i.id = (t.metadata->>'invoiceId')::uuid
   WHERE t.company_id = p_company_id AND t.task_type = 'production_specification' AND t.metadata->>'closedBy' IS NULL ORDER BY t.id FOR UPDATE OF t LOOP
  mail := NULL; mailed_at := NULL;
  IF task.metadata->>'emailLogId' IS NULL THEN
   queued := gridex_production_settings.queued_specification_v1(p_company_id, task.metadata);
   IF queued IS NOT NULL THEN
    task.metadata := task.metadata || jsonb_build_object('emailLogId', queued, 'emailState', 'queued');
    UPDATE public.customer_operation_tasks t SET status = 'in_progress', updated_at = clock_timestamp(), metadata = task.metadata WHERE t.id = task.id;
   END IF;
  END IF;
  IF task.metadata->>'emailLogId' IS NOT NULL THEN
   SELECT o.status, o.sent_at INTO mail, mailed_at FROM public.tenant_email_outbox o WHERE o.company_id = p_company_id AND o.communication_log_id = (task.metadata->>'emailLogId')::uuid ORDER BY o.created_at DESC LIMIT 1;
  END IF;
  reason := CASE WHEN mail = 'sent' THEN 'email'
   -- A login helps only when the customer has agreed to electronic self-billing invoices.
   WHEN gridex_production_settings.portal_access_v1(p_company_id, task.customer_id) AND NOT EXISTS (SELECT FROM gridex_production_settings.self_billing_documents d
     WHERE d.company_id = p_company_id AND task.metadata->'documentIds' ? d.id::text AND d.document->'electronic' IS DISTINCT FROM 'true'::jsonb) THEN 'portal'
   WHEN task.metadata->>'invoiceId' IS NOT NULL AND (task.invoice_status IS NULL OR task.invoice_status IN ('void','cancelled')) THEN 'invoice_stopped' END;
  IF reason IS NOT NULL THEN
   closed := closed + 1;
   IF reason <> 'invoice_stopped' THEN PERFORM gridex_production_settings.record_deliveries_v1(p_company_id, task.metadata->'documentIds', reason, coalesce(mailed_at, clock_timestamp()), NULL); END IF;
   UPDATE public.customer_operation_tasks t SET status = 'completed', resolved_at = clock_timestamp(), updated_at = clock_timestamp(), metadata = t.metadata || jsonb_build_object('closedBy', reason) WHERE t.id = task.id;
  ELSIF mail IN ('failed','cancelled') THEN
   -- The next try is a new message. This one is never sent again.
   UPDATE public.customer_operation_tasks t SET status = 'action_required', updated_at = clock_timestamp(),
    metadata = t.metadata - 'emailLogId' || jsonb_build_object('emailState', 'failed', 'tries', coalesce((t.metadata->>'tries')::integer, 0) + 1) WHERE t.id = task.id;
  ELSIF mail = 'delivery_uncertain' AND task.metadata->>'emailState' IS DISTINCT FROM 'uncertain' THEN
   UPDATE public.customer_operation_tasks t SET status = 'action_required', updated_at = clock_timestamp(), metadata = t.metadata || '{"emailState":"uncertain"}' WHERE t.id = task.id;
  END IF;
 END LOOP;
 -- The whole invoice with nothing to pay was sent by e-mail to a customer who has agreed to it.
 PERFORM gridex_production_settings.record_deliveries_v1(p_company_id, jsonb_build_array(d->'id'), 'email', coalesce(m.sent_at, m.updated_at), NULL)
  FROM gridex_production_settings.settled_invoices s JOIN gridex_production_settings.invoice_offsets o ON o.company_id = s.company_id AND o.invoice_id = s.invoice_id
  JOIN public.tenant_email_outbox m ON m.company_id = s.company_id AND m.communication_log_id::text = s.delivery_reference AND m.status = 'sent'
  CROSS JOIN LATERAL jsonb_array_elements(o.section->'parts') p CROSS JOIN LATERAL jsonb_array_elements(coalesce(p->'documents', '[]')) d
  WHERE s.company_id = p_company_id AND s.delivery_status = 'queued' AND d->'electronic' = 'true'::jsonb;
 -- The self-billing invoice had a task of its own. Now it is on an invoice, and the task for the invoice carries it. A person who is sending it right now keeps the task.
 UPDATE public.customer_operation_tasks t SET status = 'completed', resolved_at = clock_timestamp(), updated_at = clock_timestamp(), metadata = t.metadata || '{"closedBy":"in_invoice"}'
  WHERE t.company_id = p_company_id AND t.task_type = 'production_specification' AND t.metadata->>'closedBy' IS NULL AND t.metadata->>'emailLogId' IS NULL AND t.metadata->>'invoiceId' IS NULL
   AND NOT EXISTS (SELECT FROM public.automation_locks l WHERE l.lock_key = 'production-specification:'||p_company_id||':'||(t.metadata->>'itemId') AND l.expires_at > clock_timestamp())
   AND gridex_production_settings.queued_specification_v1(p_company_id, t.metadata) IS NULL
   AND EXISTS (SELECT FROM gridex_production_settings.specification_items_v1(p_company_id) x WHERE x.invoice_id IS NOT NULL AND x.documents ? (t.metadata->>'itemId')
    AND NOT EXISTS (SELECT FROM public.customer_operation_tasks i WHERE i.company_id = p_company_id AND i.task_type = 'production_specification' AND i.metadata->>'itemId' = x.item_id::text));
 GET DIAGNOSTICS moved = ROW_COUNT; closed := closed + moved;
 INSERT INTO public.customer_operation_tasks(company_id, customer_id, task_type, priority, title, description, metadata)
 SELECT p_company_id, x.customer_id, 'production_specification', 'normal', 'Skicka specifikationen till kunden',
  CASE WHEN x.documents = '[]' AND x.all_documents <> '[]' THEN 'Kunden har redan fått självfakturan men ska också få veta vad som betalas ut eller sparas.' WHEN x.paper_only THEN 'Kunden ska ha specifikationen av sin elproduktion på papper.' ELSE 'Kunden kan inte logga in på Mina sidor och ser därför inte specifikationen av sin elproduktion.' END
   ||' Öppna Fakturering, Produktion och "Specifikationer att skicka".'||CASE WHEN x.documents = '[]' THEN '' ELSE ' Tiden att invända börjar först när den är skickad.' END,
  jsonb_build_object('itemId', x.item_id, 'invoiceId', x.invoice_id, 'documentIds', x.documents, 'billingMonth', x.billing_month, 'paperOnly', x.paper_only, 'settled', x.settled, 'rule', 'NY.65')
 FROM gridex_production_settings.specification_items_v1(p_company_id) x
 WHERE NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'production_specification' AND t.metadata->>'itemId' = x.item_id::text AND t.metadata->>'closedBy' IS DISTINCT FROM 'in_invoice')
  AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'production_specification' AND t.metadata->>'closedBy' IS NULL
   AND t.metadata->>'itemId' <> x.item_id::text AND x.all_documents ? (t.metadata->>'itemId'))
 ON CONFLICT (company_id, (metadata->>'itemId')) WHERE task_type = 'production_specification' AND metadata->>'closedBy' IS DISTINCT FROM 'in_invoice' DO NOTHING;
 GET DIAGNOSTICS created = ROW_COUNT;
 RETURN jsonb_build_object('companyId', p_company_id, 'created', created, 'closed', closed);
END $$;
-- The open list, or one item whatever its state. A task that somebody closed by hand stays in the list until the customer has got the specification. A customer with protected identity is counted but not shown to a person without the permission.
CREATE FUNCTION public.ediel_production_specifications_v1(p_company_id uuid, p_actor_user_id uuid, p_item_id uuid DEFAULT NULL, p_write boolean DEFAULT false, p_page integer DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE task record; list jsonb := '[]'; hidden integer := 0; total bigint;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, NULL, coalesce(p_write, true));
 IF p_page IS NULL OR p_page < 1 THEN RAISE EXCEPTION 'production_specification_invalid' USING ERRCODE = '22023'; END IF;
 -- The one who is about to send waits for the job that may close the same task.
 IF p_write AND p_item_id IS NOT NULL THEN
  PERFORM t.id FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'production_specification' AND t.metadata->>'itemId' = p_item_id::text FOR UPDATE;
 END IF;
 SELECT count(*) INTO total FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'production_specification' AND t.metadata->>'closedBy' IS NULL;
 FOR task IN SELECT t.*, i.id AS invoice_id, i.invoice_number, i.invoice_export_item_id FROM public.customer_operation_tasks t
   LEFT JOIN public.customer_invoices i ON i.company_id = t.company_id AND i.id = (t.metadata->>'invoiceId')::uuid
   WHERE t.company_id = p_company_id AND t.task_type = 'production_specification'
    AND CASE WHEN p_item_id IS NULL THEN t.metadata->>'closedBy' IS NULL ELSE t.metadata->>'itemId' = p_item_id::text AND t.metadata->>'closedBy' IS DISTINCT FROM 'in_invoice' END
   ORDER BY t.created_at, t.id LIMIT 100 OFFSET CASE WHEN p_item_id IS NULL THEN (p_page - 1)::bigint * 100 ELSE 0 END LOOP
  IF (public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, task.customer_id, 'invoice') IN ('none','allowed')) IS NOT TRUE THEN hidden := hidden + 1; CONTINUE; END IF;
  list := list || (SELECT jsonb_build_object('companyId', p_company_id, 'itemId', task.metadata->>'itemId', 'invoiceId', task.invoice_id, 'exportItemId', task.invoice_export_item_id, 'customerId', c.id, 'customerNumber', c.customer_number,
    'name', coalesce(nullif(btrim(c.full_name), ''), nullif(btrim(c.company_name), ''), nullif(btrim(c.name), ''), c.customer_number), 'invoiceNumber', task.invoice_number, 'billingMonth', task.metadata->>'billingMonth',
    'paperOnly', coalesce((task.metadata->>'paperOnly')::boolean, true), 'settled', coalesce((task.metadata->>'settled')::boolean, false),
    'done', task.metadata->>'closedBy' IS NOT NULL, 'closedBy', task.metadata->>'closedBy', 'emailLogId', task.metadata->>'emailLogId', 'emailState', task.metadata->>'emailState',
    'tries', coalesce((task.metadata->>'tries')::integer, 0),
    'documents', (SELECT coalesce(jsonb_agg(gridex_production_settings.shown_self_billing_v1(p_company_id, d.document) ORDER BY d.sequence_number), '[]') FROM gridex_production_settings.self_billing_documents d
      WHERE d.company_id = p_company_id AND d.customer_id = c.id AND task.metadata->'documentIds' ? d.id::text),
    -- PF.16. What the company pays to the customer apart from the invoice: amount, day and the last digits of the account.
    'payouts', (SELECT coalesce(jsonb_agg(jsonb_build_object('amountOre', p.amount_ore::text, 'status', p.status, 'dueOn', p.due_on, 'accountLastDigits', p.account_last_digits, 'completedAt', p.completed_at) ORDER BY p.approved_at), '[]')
      FROM gridex_production_settings.production_payouts p JOIN gridex_production_settings.invoice_offsets o ON o.company_id = p.company_id AND o.invoice_id = task.invoice_id
      WHERE p.company_id = p_company_id AND p.customer_id = c.id AND p.status IN ('approved','confirmed') AND p.approved_at >= o.frozen_at AND o.carry_out_ore > 0))
    || coalesce(gridex_production_settings.specification_recipient_v1(p_company_id, task.invoice_id), jsonb_build_object('method', NULL, 'email', nullif(btrim(c.invoice_email), ''), 'recipient', NULL, 'street', NULL, 'postalCode', NULL, 'city', NULL))
   FROM public.customers c WHERE c.company_id = p_company_id AND c.id = task.customer_id);
 END LOOP;
 RETURN jsonb_build_object('companyId', p_company_id, 'hiddenCustomers', hidden, 'total', total, 'rows', list);
END $$;
-- E-mail: the message is in the company's own queue, and the task closes when it is sent. Paper: a person has printed and posted it, and the task closes at once.
CREATE FUNCTION public.ediel_mark_production_specification_v1(p_company_id uuid, p_actor_user_id uuid, p_item_id uuid, p_method text, p_email_log_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE task public.customer_operation_tasks;
BEGIN
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, NULL, true);
 IF p_method IS NULL OR p_method NOT IN ('email','paper') OR (p_method = 'email') <> (p_email_log_id IS NOT NULL) THEN RAISE EXCEPTION 'production_specification_invalid' USING ERRCODE = '22023'; END IF;
 SELECT * INTO task FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'production_specification' AND t.metadata->>'itemId' = p_item_id::text AND t.metadata->>'closedBy' IS DISTINCT FROM 'in_invoice' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'production_specification_not_found' USING ERRCODE = 'P0002'; END IF;
 PERFORM gridex_production_settings.authorize_money_v1(p_company_id, p_actor_user_id, task.customer_id, true);
 IF task.metadata->>'closedBy' IS NOT NULL OR (p_method = 'email' AND task.metadata->>'emailLogId' = p_email_log_id::text) THEN
  RETURN jsonb_build_object('companyId', p_company_id, 'itemId', p_item_id, 'existing', true);
 END IF;
 IF p_method = 'email' AND (task.metadata->'paperOnly') IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'production_specification_paper_only' USING ERRCODE = '23514'; END IF;
 IF p_method = 'email' AND (task.metadata->>'emailLogId' IS NOT NULL OR NOT EXISTS (SELECT FROM public.tenant_email_outbox o WHERE o.company_id = p_company_id AND o.customer_id = task.customer_id AND o.communication_log_id = p_email_log_id))
  OR p_method = 'paper' AND task.metadata->>'emailLogId' IS NOT NULL AND task.metadata->>'emailState' IS DISTINCT FROM 'uncertain' THEN
  RAISE EXCEPTION 'production_specification_email_waiting' USING ERRCODE = '23514';
 END IF;
 IF p_method = 'paper' THEN PERFORM gridex_production_settings.record_deliveries_v1(p_company_id, task.metadata->'documentIds', 'paper', clock_timestamp(), p_actor_user_id); END IF;
 UPDATE public.customer_operation_tasks t SET updated_at = clock_timestamp(), updated_by = p_actor_user_id,
  status = CASE p_method WHEN 'paper' THEN 'completed' ELSE 'in_progress' END, resolved_at = CASE p_method WHEN 'paper' THEN clock_timestamp() END,
  metadata = t.metadata || CASE p_method WHEN 'paper' THEN '{"closedBy":"paper"}'::jsonb ELSE jsonb_build_object('emailLogId', p_email_log_id, 'emailState', 'queued') END WHERE t.id = task.id;
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES (p_company_id, p_actor_user_id, 'customer_operation_task', task.id::text, 'production_specification.'||p_method,
  jsonb_build_object('customerId', task.customer_id, 'itemId', p_item_id, 'documentIds', task.metadata->'documentIds'));
 RETURN jsonb_build_object('companyId', p_company_id, 'itemId', p_item_id, 'existing', false);
END $$;

DO $grants$
DECLARE routine regprocedure;
BEGIN
 FOR routine IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'gridex_production_settings'
  AND p.proname IN ('settings_writer_v1','settings_reader_v1','terms_by_writer_v1','insert_self_billing_settings_v1','person_name_v1','authorize_money_v1','available_balance_v1',
   'customer_left_on_v1','payout_warnings_v1','require_payout_mandate_v1','payout_suggestion_v1','next_payout_day_v1','payout_json_v1','payout_row_v1','customer_money_json_v1','keep_customer_with_balance_v1','final_payout_text_v1','portal_access_v1','specification_recipient_v1','shown_self_billing_v1','shown_section_v1','record_deliveries_v1','queued_specification_v1','specification_items_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', routine);
 END LOOP;
 FOR routine IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
  AND p.proname IN ('ediel_save_self_billing_terms_v1','ediel_save_production_settlement_settings_v1','ediel_production_settlement_history_v1','ediel_book_production_balance_v1',
   'ediel_propose_production_payout_v1','ediel_propose_production_payouts_v1','ediel_approve_production_payout_v1','ediel_complete_production_payout_v1',
   'ediel_production_payout_overview_v1','ediel_production_approved_payouts_v1','ediel_production_customer_balance_v1','gridex_read_portal_production_v1','gridex_read_portal_production_day_v1','ediel_production_month_report_v1',
   'ediel_production_retention_v1','ediel_run_production_final_payouts_v1','ediel_run_production_specifications_v1','ediel_production_specifications_v1','ediel_mark_production_specification_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', routine);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', routine);
 END LOOP;
END $grants$;
COMMIT;
