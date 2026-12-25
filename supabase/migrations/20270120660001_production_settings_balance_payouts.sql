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
CREATE FUNCTION gridex_production_settings.customer_left_on_v1(p_company_id uuid, p_customer_id uuid) RETURNS date
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT CASE WHEN max(coalesce(p.actual_end_date, p.end_date, 'infinity'::date)) < gridex_production_settings.stockholm_day_v1(now())
   THEN max(coalesce(p.actual_end_date, p.end_date)) END
 FROM public.customer_supply_periods p WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id AND p.status <> 'cancelled'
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
  'payouts', (SELECT coalesce(jsonb_agg(j ORDER BY open DESC, at DESC), '[]') FROM (SELECT gridex_production_settings.payout_json_v1(p)
     || jsonb_build_object('name', gridex_production_settings.customer_money_json_v1(p_company_id, p.customer_id)->>'name') j, p.status IN ('proposed','approved') open, p.proposed_at at
    FROM gridex_production_settings.production_payouts p WHERE p.company_id = p_company_id AND p.customer_id = ANY (allowed)
    ORDER BY p.status IN ('proposed','approved') DESC, p.proposed_at DESC LIMIT 500) x));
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
  'months', (SELECT coalesce(jsonb_agg(jsonb_build_object('statementId', s.id, 'periodMonth', s.period_month, 'firstDay', s.basis->>'firstDay', 'lastDay', s.basis->>'lastDay',
      'facilityId', (SELECT coalesce(m.ediel_metering_point_id, m.metering_point_id) FROM public.metering_points m WHERE m.company_id = p_company_id AND m.id = s.metering_point_id),
      'lines', coalesce(s.result->'lines', '[]'), 'fees', coalesce(s.result->'fees', '[]'),
      'compensationOre', ((s.result->>'amountSekIncVat')::numeric*100)::bigint::text, 'feeOre', ((s.result->>'feesSekIncVat')::numeric*100)::bigint::text,
      'hold', s.holds->0->>'code', 'settled', EXISTS (SELECT FROM gridex_production_settings.credit_ledger l WHERE l.company_id = p_company_id AND l.statement_id = s.id AND l.kind = 'credited'))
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
  'documents', (SELECT coalesce(jsonb_agg(d.document ORDER BY d.sequence_number DESC), '[]') FROM gridex_production_settings.self_billing_documents d
    WHERE d.company_id = p_company_id AND d.customer_id = p_customer_id));
END $$;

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

DO $grants$
DECLARE routine regprocedure;
BEGIN
 FOR routine IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'gridex_production_settings'
  AND p.proname IN ('settings_writer_v1','settings_reader_v1','terms_by_writer_v1','insert_self_billing_settings_v1','person_name_v1','authorize_money_v1','available_balance_v1',
   'customer_left_on_v1','payout_warnings_v1','require_payout_mandate_v1','payout_suggestion_v1','next_payout_day_v1','payout_json_v1','customer_money_json_v1','keep_customer_with_balance_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', routine);
 END LOOP;
 FOR routine IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
  AND p.proname IN ('ediel_save_self_billing_terms_v1','ediel_save_production_settlement_settings_v1','ediel_production_settlement_history_v1','ediel_book_production_balance_v1',
   'ediel_propose_production_payout_v1','ediel_propose_production_payouts_v1','ediel_approve_production_payout_v1','ediel_complete_production_payout_v1',
   'ediel_production_payout_overview_v1','ediel_production_customer_balance_v1','gridex_read_portal_production_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', routine);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', routine);
 END LOOP;
END $grants$;
COMMIT;
