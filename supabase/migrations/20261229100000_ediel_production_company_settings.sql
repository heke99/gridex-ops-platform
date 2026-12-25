-- NY.60, PB.01-PB.04, PB.10, PB.12, NY.67, NY.53: production settings per company.
--
-- Production contracts are off until a platform administrator turns them on, for the
-- platform's own trade and for every company it acts for. Off stops new contracts only.
-- The duty to receive production is not a setting: no row, column or function here can
-- change it, and the reception of a Z04D never reads offer_decisions.
-- No company is switched on by this migration, also when it already has production contracts.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE SCHEMA IF NOT EXISTS gridex_production_settings;
REVOKE ALL ON SCHEMA gridex_production_settings FROM PUBLIC;

CREATE TABLE gridex_production_settings.offer_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE RESTRICT,
  enabled boolean NOT NULL,
  valid_from date NOT NULL,
  valid_to date CHECK (valid_to >= valid_from),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 1000),
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  shutdown_snapshot jsonb,
  CONSTRAINT offer_decisions_shutdown CHECK (enabled = (shutdown_snapshot IS NULL) AND (enabled OR valid_to IS NULL))
);
CREATE INDEX offer_decisions_company_idx ON gridex_production_settings.offer_decisions (company_id, sequence_number DESC);

-- NULL means that the company has not filled in the value. Nothing is filled in for it.
CREATE TABLE gridex_production_settings.term_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('receipt_terms', 'production_contract')),
  terms_text text CHECK (length(btrim(terms_text)) BETWEEN 1 AND 50000),
  price_model jsonb CHECK (jsonb_typeof(price_model) = 'object' AND price_model <> '{}'::jsonb),
  origin_guarantees_included boolean NOT NULL DEFAULT false,
  origin_guarantees_terms text CHECK (length(btrim(origin_guarantees_terms)) BETWEEN 1 AND 10000),
  self_billing_terms text CHECK (length(btrim(self_billing_terms)) BETWEEN 1 AND 50000),
  mandate jsonb,
  valid_from date NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT term_versions_origin_guarantees CHECK (origin_guarantees_included = (origin_guarantees_terms IS NOT NULL))
);
CREATE INDEX term_versions_company_idx ON gridex_production_settings.term_versions (company_id, kind, sequence_number DESC);

CREATE FUNCTION gridex_production_settings.immutable_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
 RAISE EXCEPTION 'production_settings_history_immutable' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER offer_decisions_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.offer_decisions
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER offer_decisions_no_truncate BEFORE TRUNCATE ON gridex_production_settings.offer_decisions
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER term_versions_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.term_versions
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER term_versions_no_truncate BEFORE TRUNCATE ON gridex_production_settings.term_versions
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.immutable_v1();

ALTER TABLE gridex_production_settings.offer_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.offer_decisions FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.term_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.term_versions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.offer_decisions, gridex_production_settings.term_versions FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) VALUES
 ('gridex_production_settings.offer_decisions', 'tenant', 'Production contracts on or off per company (NY.60); company_id NOT NULL, rows are only added, written by ediel_set_production_offer_v1.', NULL, 'migration:20261229100000'),
 ('gridex_production_settings.term_versions', 'tenant', 'Receipt and production contract terms per company (PB.04); company_id NOT NULL, rows are only added, written by ediel_save_production_terms_v1.', NULL, 'migration:20261229100000')
ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION gridex_production_settings.stockholm_day_v1(p_at timestamptz) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$ SELECT (p_at AT TIME ZONE 'Europe/Stockholm')::date $$;

-- The latest decision that applies on the day. No decision means off.
CREATE FUNCTION gridex_production_settings.production_offer_open_v1(p_company uuid, p_day date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT coalesce((SELECT d.enabled AND (d.valid_to IS NULL OR p_day <= d.valid_to) FROM gridex_production_settings.offer_decisions d
  WHERE d.company_id = p_company AND d.valid_from <= p_day ORDER BY d.sequence_number DESC LIMIT 1), false)
$$;

CREATE FUNCTION gridex_production_settings.current_terms_v1(p_company uuid, p_kind text, p_day date) RETURNS gridex_production_settings.term_versions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT t FROM gridex_production_settings.term_versions t WHERE t.company_id = p_company AND t.kind = p_kind AND t.valid_from <= p_day
 ORDER BY t.sequence_number DESC LIMIT 1
$$;

-- PB.05: the template register for production contracts does not exist yet. Until it does, the
-- answer is always that the template is missing. The part that adds the register replaces this body.
CREATE FUNCTION gridex_production_settings.contract_template_gaps_v1(p_company uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$ SELECT '[{"code":"contract_template_missing"}]'::jsonb $$;

-- NY.53, PB.03: every grid area where the company supplies, or has signed to supply.
CREATE FUNCTION gridex_production_settings.supply_areas_v1(p_company uuid) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT DISTINCT upper(btrim(a.code)) FROM (
  SELECT p.grid_area_code AS code FROM public.metering_points p JOIN public.customer_supply_periods s ON s.company_id = p.company_id AND s.metering_point_id = p.id
   WHERE p.company_id = p_company AND coalesce(s.actual_end_date, s.end_date, 'infinity'::date) >= gridex_production_settings.stockholm_day_v1(now())
  UNION ALL
  SELECT coalesce(p.grid_area_code, c.grid_area_code_used) FROM public.customer_contracts c
   LEFT JOIN public.metering_points p ON p.company_id = c.company_id AND p.id = c.metering_point_id
   WHERE c.company_id = p_company AND c.status IN ('signed', 'active')
 ) a WHERE nullif(btrim(a.code), '') IS NOT NULL ORDER BY 1
$$;

-- The register of approved balance responsible parties per direction and grid area does not exist
-- yet, so no area can be confirmed. Undecided counts as a gap. The part that adds the register
-- replaces this body.
CREATE FUNCTION gridex_production_settings.production_brp_gaps_v1(p_company uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('code', 'production_brp_undecided', 'gridArea', a)), '[]'::jsonb) FROM gridex_production_settings.supply_areas_v1(p_company) a
$$;

-- NY.60: what is missing before production contracts can be turned on from the given day.
CREATE FUNCTION gridex_production_settings.production_offer_gaps_v1(p_company uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE t gridex_production_settings.term_versions := gridex_production_settings.current_terms_v1(p_company, 'production_contract', p_day);
 brp jsonb := gridex_production_settings.production_brp_gaps_v1(p_company);
BEGIN
 -- A company without any supply has no confirmed area either.
 IF brp = '[]'::jsonb AND NOT EXISTS (SELECT FROM gridex_production_settings.supply_areas_v1(p_company)) THEN brp := '[{"code":"production_brp_undecided"}]'; END IF;
 RETURN gridex_production_settings.contract_template_gaps_v1(p_company)
  || CASE WHEN t.terms_text IS NULL THEN '[{"code":"contract_terms_missing"}]'::jsonb ELSE '[]' END
  || CASE WHEN t.price_model IS NULL THEN '[{"code":"price_model_missing"}]'::jsonb ELSE '[]' END
  || CASE WHEN t.self_billing_terms IS NULL THEN '[{"code":"self_billing_terms_missing"}]'::jsonb ELSE '[]' END
  || brp;
END $$;

-- PB.03, PB.04: what is missing before the first supply, also when production contracts are off.
CREATE FUNCTION public.ediel_production_supply_start_gaps_v1(p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE t gridex_production_settings.term_versions := gridex_production_settings.current_terms_v1(p_company_id, 'receipt_terms', gridex_production_settings.stockholm_day_v1(now()));
BEGIN
 RETURN CASE WHEN t.terms_text IS NULL THEN '[{"code":"receipt_terms_missing"}]'::jsonb ELSE '[]' END
  || CASE WHEN t.price_model IS NULL THEN '[{"code":"receipt_price_model_missing"}]'::jsonb ELSE '[]' END
  || gridex_production_settings.production_brp_gaps_v1(p_company_id);
END $$;

-- What a running contract needs but has no working flow yet. Each part that adds a flow removes its row.
CREATE FUNCTION gridex_production_settings.missing_flows_v1() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$ SELECT '["compensation","self_billing","payout"]'::jsonb $$;

-- Some ways to a contract leave energy_direction at its default. The offer or version the contract
-- is bound to, or the facility it is for, then tells that it is about production. The metering point
-- decides before the site, and a site with both directions decides nothing.
CREATE FUNCTION gridex_production_settings.production_contract_v1(k public.customer_contracts) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT k.energy_direction = 'production'
  OR EXISTS (SELECT FROM public.contract_publication_versions v WHERE v.id = k.contract_publication_version_id AND v.energy_direction = 'production')
  OR EXISTS (SELECT FROM public.contract_product_versions v WHERE v.id = k.contract_product_version_id AND v.energy_direction = 'production')
  OR EXISTS (SELECT FROM public.public_contract_offers o WHERE o.id = k.public_contract_offer_id AND o.energy_direction = 'production')
  OR EXISTS (SELECT FROM public.contract_offers o WHERE o.id = k.contract_offer_id AND o.energy_direction = 'production')
  OR coalesce((SELECT coalesce(p.product_direction, p.measurement_type) FROM public.metering_points p WHERE p.company_id = k.company_id AND p.id = k.metering_point_id),
   (SELECT s.site_type FROM public.customer_sites s WHERE s.company_id = k.company_id AND s.id = coalesce(k.site_id, k.customer_site_id)), '') = 'production'
$$;

-- NY.60, PB.12: what is running on the day of the shutdown. Without the flows above no period with
-- production can be shown as paid, and objections cannot be counted.
CREATE FUNCTION gridex_production_settings.production_shutdown_check_v1(p_company uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c jsonb; receives boolean;
BEGIN
 WITH switches AS (
  SELECT upper(coalesce(s.z03_variant, s.prodat_variant, CASE s.request_type WHEN 'move_in' THEN 'LK' WHEN 'switch' THEN 'L' END)) AS variant
  FROM public.supplier_switch_requests s
  LEFT JOIN public.metering_points p ON p.company_id = s.company_id AND p.id = s.metering_point_id
  LEFT JOIN public.customer_contracts k ON k.company_id = s.company_id AND k.id = coalesce(s.customer_contract_id, s.contract_id)
  WHERE s.company_id = p_company AND s.status NOT IN ('completed', 'rejected', 'failed', 'cancelled_before_start')
   AND (coalesce(p.product_direction, p.measurement_type) = 'production' OR gridex_production_settings.production_contract_v1(k))
 )
 SELECT jsonb_build_object(
  'runningContracts', (SELECT count(*) FROM public.customer_contracts k WHERE k.company_id = p_company AND k.status IN ('signed', 'active') AND gridex_production_settings.production_contract_v1(k)),
  'awaitingSignature', (SELECT count(*) FROM public.customer_contracts k WHERE k.company_id = p_company AND k.status IN ('pending_signature', 'signature_failed') AND gridex_production_settings.production_contract_v1(k)),
  'pendingZ03L', (SELECT count(*) FROM switches WHERE variant = 'L'),
  'pendingZ03LK', (SELECT count(*) FROM switches WHERE variant = 'LK'),
  'pendingZ09D', (SELECT count(*) FROM public.ediel_messages m WHERE m.company_id = p_company AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z09'
    AND upper(coalesce(nullif(m.message_subtype, ''), m.parsed_payload->>'subtype')) IN ('D', 'Z09D')
    AND m.status NOT IN ('acknowledged', 'failed', 'cancelled', 'validation_failed')),
  'unpaidCompensation', (SELECT count(*) FROM public.billing_underlays u WHERE u.company_id = p_company AND u.energy_direction = 'production' AND u.status <> 'failed'),
  'openObjections', NULL) INTO c;
 receives := EXISTS (SELECT FROM public.metering_points p JOIN public.customer_supply_periods s ON s.company_id = p.company_id AND s.metering_point_id = p.id
  WHERE p.company_id = p_company AND coalesce(p.product_direction, p.measurement_type) = 'production'
   AND coalesce(s.actual_end_date, s.end_date, 'infinity'::date) >= gridex_production_settings.stockholm_day_v1(now()));
 RETURN jsonb_build_object('counts', c, 'missingFlows', CASE WHEN receives OR (c->>'runningContracts')::bigint > 0 OR (c->>'unpaidCompensation')::bigint > 0
  THEN gridex_production_settings.missing_flows_v1() ELSE '[]'::jsonb END);
END $$;

CREATE FUNCTION public.ediel_production_offer_open_v1(p_company_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT gridex_production_settings.production_offer_open_v1(p_company_id, gridex_production_settings.stockholm_day_v1(now()))
$$;

-- One lock per company: a contract holds it shared, a decision alone. The numbers shown at the
-- shutdown can therefore not miss a contract that is being signed at the same moment.
CREATE FUNCTION gridex_production_settings.lock_key_v1(p_company uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$ SELECT pg_catalog.hashtextextended('gridex_production_settings:' || p_company::text, 0) $$;

CREATE FUNCTION public.ediel_set_production_offer_v1(p_company_id uuid, p_actor_user_id uuid, p_enabled boolean, p_valid_from date, p_valid_to date, p_reason text, p_acknowledged jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE gaps jsonb; now_running jsonb; decision_id uuid;
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) THEN RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501'; END IF;
 IF p_enabled IS NULL OR p_valid_from IS NULL OR p_valid_to < p_valid_from OR NOT p_enabled AND p_valid_to IS NOT NULL
  OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 1000 OR NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id) THEN
  RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 -- An end date or a later start day of a shutdown takes effect without anybody seeing the numbers of
 -- that day. It can therefore be planned only when every running contract has working flows.
 IF (p_valid_to IS NOT NULL OR NOT p_enabled AND p_valid_from > gridex_production_settings.stockholm_day_v1(now()))
  AND gridex_production_settings.missing_flows_v1() <> '[]'::jsonb THEN
  RAISE EXCEPTION 'production_shutdown_not_plannable' USING ERRCODE = '23514', DETAIL = jsonb_build_object('missingFlows', gridex_production_settings.missing_flows_v1())::text;
 END IF;
 IF p_enabled THEN
  gaps := gridex_production_settings.production_offer_gaps_v1(p_company_id, p_valid_from);
  IF gaps <> '[]'::jsonb THEN RAISE EXCEPTION 'production_offer_gaps' USING ERRCODE = '23514', DETAIL = gaps::text; END IF;
 ELSE
  now_running := gridex_production_settings.production_shutdown_check_v1(p_company_id);
  IF now_running->'counts' IS DISTINCT FROM p_acknowledged THEN RAISE EXCEPTION 'production_shutdown_counts_changed' USING ERRCODE = '40001', DETAIL = now_running::text; END IF;
  IF now_running->'missingFlows' <> '[]'::jsonb THEN RAISE EXCEPTION 'production_shutdown_flow_missing' USING ERRCODE = '23514', DETAIL = now_running::text; END IF;
 END IF;
 INSERT INTO gridex_production_settings.offer_decisions (company_id, enabled, valid_from, valid_to, reason, decided_by, shutdown_snapshot)
 VALUES (p_company_id, p_enabled, p_valid_from, p_valid_to, btrim(p_reason), p_actor_user_id, now_running) RETURNING id INTO decision_id;
 INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
 VALUES (p_company_id, p_actor_user_id, 'production_offer_decision', decision_id::text, CASE WHEN p_enabled THEN 'production_offer.enabled' ELSE 'production_offer.disabled' END,
  jsonb_build_object('enabled', p_enabled, 'validFrom', p_valid_from, 'validTo', p_valid_to, 'reason', btrim(p_reason), 'shutdown', now_running), jsonb_build_object('rule', 'NY.60'));
 RETURN jsonb_build_object('id', decision_id);
END $$;

-- NY.67: every step is either included in the agent's mandate or has a named responsible party.
CREATE FUNCTION gridex_production_settings.mandate_valid_v1(p_mandate jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
 SELECT coalesce(jsonb_typeof(p_mandate) = 'object'
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(CASE jsonb_typeof(p_mandate) WHEN 'object' THEN p_mandate ELSE '{}' END) k)
   = (SELECT array_agg(s ORDER BY s) FROM unnest(ARRAY['Z04D', 'Z09B', 'Z09D', 'Z03L', 'Z03LK', 'Z03C', 'calculation', 'self_billing', 'payout']) s)
  AND NOT EXISTS (SELECT FROM jsonb_each(CASE jsonb_typeof(p_mandate) WHEN 'object' THEN p_mandate ELSE '{}' END) e
   WHERE NOT coalesce(CASE WHEN jsonb_typeof(e.value) = 'object' THEN e.value = '{"included":true}'::jsonb
    OR e.value->'included' = 'false'::jsonb AND jsonb_typeof(e.value->'responsible') = 'string' AND length(btrim(e.value->>'responsible')) BETWEEN 2 AND 200
     AND e.value - 'included' - 'responsible' = '{}'::jsonb END, false)), false)
$$;
ALTER TABLE gridex_production_settings.term_versions ADD CONSTRAINT term_versions_mandate CHECK (mandate IS NULL OR gridex_production_settings.mandate_valid_v1(mandate));

CREATE FUNCTION public.ediel_save_production_terms_v1(p_company_id uuid, p_actor_user_id uuid, p_kind text, p_terms jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE version_id uuid; origin boolean := coalesce((p_terms->>'originGuaranteesIncluded')::boolean, false);
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) THEN RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501'; END IF;
 IF jsonb_typeof(p_terms) IS DISTINCT FROM 'object' OR EXISTS (SELECT FROM jsonb_object_keys(p_terms) k
   WHERE k NOT IN ('termsText', 'priceModel', 'originGuaranteesIncluded', 'originGuaranteesTerms', 'selfBillingTerms', 'mandate', 'validFrom')) THEN
  RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023';
 END IF;
 IF origin AND nullif(btrim(p_terms->>'originGuaranteesTerms'), '') IS NULL THEN RAISE EXCEPTION 'production_origin_guarantees_terms_missing' USING ERRCODE = '23514'; END IF;
 IF jsonb_typeof(p_terms->'mandate') <> 'null' AND NOT gridex_production_settings.mandate_valid_v1(p_terms->'mandate') THEN
  RAISE EXCEPTION 'production_mandate_incomplete' USING ERRCODE = '23514';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 BEGIN
  INSERT INTO gridex_production_settings.term_versions (company_id, kind, terms_text, price_model, origin_guarantees_included, origin_guarantees_terms, self_billing_terms, mandate, valid_from, created_by)
  VALUES (p_company_id, p_kind, nullif(btrim(p_terms->>'termsText'), ''), nullif(p_terms->'priceModel', 'null'::jsonb), origin, CASE WHEN origin THEN btrim(p_terms->>'originGuaranteesTerms') END,
   nullif(btrim(p_terms->>'selfBillingTerms'), ''), nullif(p_terms->'mandate', 'null'::jsonb), (p_terms->>'validFrom')::date, p_actor_user_id) RETURNING id INTO version_id;
 EXCEPTION WHEN not_null_violation OR check_violation OR foreign_key_violation OR data_exception THEN
  RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023';
 END;
 INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
 VALUES (p_company_id, p_actor_user_id, 'production_terms_version', version_id::text, 'production_terms.saved',
  jsonb_build_object('kind', p_kind, 'validFrom', p_terms->>'validFrom', 'originGuaranteesIncluded', origin), jsonb_build_object('rule', 'PB.04'));
 RETURN jsonb_build_object('id', version_id);
END $$;

-- Everything the company page shows. A platform administrator, or the company's own reader.
CREATE FUNCTION public.ediel_read_production_settings_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE today date := gridex_production_settings.stockholm_day_v1(now());
BEGIN
 IF NOT (coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'contracts.read'), false)) THEN
  RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501';
 END IF;
 RETURN jsonb_build_object('today', today, 'open', gridex_production_settings.production_offer_open_v1(p_company_id, today),
  'decisions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'enabled', d.enabled, 'validFrom', d.valid_from, 'validTo', d.valid_to, 'reason', d.reason, 'decidedBy', d.decided_by, 'decidedAt', d.decided_at)
   ORDER BY d.sequence_number DESC), '[]'::jsonb) FROM gridex_production_settings.offer_decisions d WHERE d.company_id = p_company_id),
  'terms', (SELECT coalesce(jsonb_object_agg(k.kind, to_jsonb(gridex_production_settings.current_terms_v1(p_company_id, k.kind, 'infinity')) - 'company_id' - 'sequence_number'), '{}'::jsonb)
   FROM (VALUES ('receipt_terms'), ('production_contract')) k(kind)),
  'offerGaps', gridex_production_settings.production_offer_gaps_v1(p_company_id, today),
  'supplyStartGaps', public.ediel_production_supply_start_gaps_v1(p_company_id),
  'shutdown', gridex_production_settings.production_shutdown_check_v1(p_company_id));
END $$;

-- Every way to a contract passes customer_contracts, so this is the one real barrier.
-- Only a new contract, or a step towards signing, is tried. A running contract never is.
CREATE FUNCTION gridex_production_settings.require_open_offer_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF NOT gridex_production_settings.production_contract_v1(NEW) THEN RETURN NEW; END IF;
 IF TG_OP = 'UPDATE' THEN
  IF gridex_production_settings.production_contract_v1(OLD)
   AND (NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status NOT IN ('pending_signature', 'signed')) THEN RETURN NEW; END IF;
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock_shared(gridex_production_settings.lock_key_v1(NEW.company_id));
 IF NOT gridex_production_settings.production_offer_open_v1(NEW.company_id, gridex_production_settings.stockholm_day_v1(now())) THEN
  RAISE EXCEPTION 'production_offers_closed' USING ERRCODE = '23514', HINT = 'Production contracts are off for the company on this day.';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_customer_contracts_production_offer_open BEFORE INSERT OR UPDATE OF status, energy_direction, contract_offer_id, public_contract_offer_id,
  contract_product_version_id, contract_publication_version_id, metering_point_id, site_id, customer_site_id ON public.customer_contracts
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.require_open_offer_v1();

-- The website feed answers 304 on this fingerprint alone, so it must follow the setting.
CREATE OR REPLACE FUNCTION public.public_contract_feed_fingerprint_v1(p_company_id uuid, p_customer_type text DEFAULT NULL::text, p_channel text DEFAULT 'website'::text)
 RETURNS TABLE(fingerprint text, publication_revision bigint, publication_updated_at timestamp with time zone, stockholm_date date)
 LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog' AS $$
  select
    md5(concat_ws(
      ':',
      p_company_id::text,
      p_channel,
      coalesce(p_customer_type,'all'),
      (current_timestamp at time zone 'Europe/Stockholm')::date::text,
      coalesce(r.revision,0)::text,
      coalesce(r.revision_token::text,'initial'),
      case when public.ediel_production_offer_open_v1(p_company_id) then 'production-on' else 'production-off' end
    )) as fingerprint,
    coalesce(r.revision,0)::bigint as publication_revision,
    r.updated_at as publication_updated_at,
    (current_timestamp at time zone 'Europe/Stockholm')::date as stockholm_date
  from (select 1) seed
  left join public.contract_publication_revisions r
    on r.company_id=p_company_id and r.channel=p_channel;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_production_settings FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_production_offer_open_v1(uuid), public.ediel_production_supply_start_gaps_v1(uuid), public.ediel_read_production_settings_v1(uuid, uuid),
 public.ediel_set_production_offer_v1(uuid, uuid, boolean, date, date, text, jsonb), public.ediel_save_production_terms_v1(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_production_offer_open_v1(uuid), public.ediel_production_supply_start_gaps_v1(uuid), public.ediel_read_production_settings_v1(uuid, uuid),
 public.ediel_set_production_offer_v1(uuid, uuid, boolean, date, date, text, jsonb), public.ediel_save_production_terms_v1(uuid, uuid, text, jsonb) TO service_role;
