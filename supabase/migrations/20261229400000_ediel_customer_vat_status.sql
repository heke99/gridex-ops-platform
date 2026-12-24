-- PB.09, NY.65: the customer's VAT status with a start date, and the company's settings for
-- compensation. Rows are only added. For a day, the row with the latest start date applies; of two
-- rows with the same start date, the later registered one. A correction is therefore a new row.
-- No status is derived from the customer type or an identity number, and none is filled in here.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE SCHEMA IF NOT EXISTS gridex_production_settings;
REVOKE ALL ON SCHEMA gridex_production_settings FROM PUBLIC;

CREATE TABLE gridex_production_settings.customer_vat_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('exempt', 'taxable', 'outside_vat', 'foreign_seller')),
  valid_from date NOT NULL,
  vat_number text CHECK (vat_number ~ '^SE[0-9]{12}$'),
  registered_for_other_business boolean NOT NULL,
  tax_agency_decision_date date,
  tax_agency_decision_ref text CHECK (length(btrim(tax_agency_decision_ref)) BETWEEN 1 AND 200),
  stated_by text NOT NULL CHECK (length(btrim(stated_by)) BETWEEN 2 AND 200),
  stated_at date NOT NULL,
  registered_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_vat_statuses_customer FOREIGN KEY (customer_id, company_id) REFERENCES public.customers (id, company_id) ON DELETE RESTRICT,
  CONSTRAINT customer_vat_statuses_number CHECK ((status = 'taxable') = (vat_number IS NOT NULL)),
  CONSTRAINT customer_vat_statuses_decision CHECK ((tax_agency_decision_date IS NULL) = (tax_agency_decision_ref IS NULL) AND (tax_agency_decision_date IS NULL OR status = 'exempt')),
  -- Registered for another business means liable, unless the Tax Agency has decided otherwise.
  CONSTRAINT customer_vat_statuses_other_business CHECK (NOT registered_for_other_business OR status IN ('taxable', 'foreign_seller') OR status = 'exempt' AND tax_agency_decision_date IS NOT NULL),
  CONSTRAINT customer_vat_statuses_from_decision CHECK (tax_agency_decision_date IS NULL OR valid_from >= tax_agency_decision_date)
);
CREATE INDEX customer_vat_statuses_day_idx ON gridex_production_settings.customer_vat_statuses (company_id, customer_id, valid_from DESC, sequence_number DESC);

-- NULL means not filled in. The VAT rate on the company's own fees counts only when the person
-- responsible for the accounting has confirmed it.
CREATE TABLE gridex_production_settings.compensation_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE RESTRICT,
  exemption_warning_distance_sek numeric(12, 2) CHECK (exemption_warning_distance_sek > 0 AND exemption_warning_distance_sek <= 120000),
  fee_vat_percent numeric(5, 2) CHECK (fee_vat_percent BETWEEN 0 AND 100),
  fee_vat_confirmed_by text CHECK (length(btrim(fee_vat_confirmed_by)) BETWEEN 2 AND 200),
  fee_vat_confirmed_on date,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT compensation_settings_confirmation CHECK ((fee_vat_confirmed_by IS NULL) = (fee_vat_confirmed_on IS NULL) AND (fee_vat_confirmed_by IS NULL) = (fee_vat_percent IS NULL))
);
CREATE INDEX compensation_settings_company_idx ON gridex_production_settings.compensation_settings (company_id, sequence_number DESC);

CREATE FUNCTION gridex_production_settings.compensation_history_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
 RAISE EXCEPTION 'production_compensation_history_immutable' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER customer_vat_statuses_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.customer_vat_statuses
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER customer_vat_statuses_no_truncate BEFORE TRUNCATE ON gridex_production_settings.customer_vat_statuses
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER compensation_settings_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.compensation_settings
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER compensation_settings_no_truncate BEFORE TRUNCATE ON gridex_production_settings.compensation_settings
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();

ALTER TABLE gridex_production_settings.customer_vat_statuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.customer_vat_statuses FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.compensation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.compensation_settings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.customer_vat_statuses, gridex_production_settings.compensation_settings FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) VALUES
 ('gridex_production_settings.customer_vat_statuses', 'tenant', 'VAT status per customer for compensated production (PB.09, NY.65); company_id NOT NULL, rows are only added, written by ediel_register_customer_vat_status_v1.', NULL, 'migration:20261229400000'),
 ('gridex_production_settings.compensation_settings', 'tenant', 'Settings for production compensation per company; company_id NOT NULL, rows are only added, written by ediel_save_compensation_settings_v1.', NULL, 'migration:20261229400000')
ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION public.ediel_register_customer_vat_status_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_status jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE saved gridex_production_settings.customer_vat_statuses; broken text;
BEGIN
 IF NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'masterdata.write'), false) THEN
  RAISE EXCEPTION 'customer_vat_status_forbidden' USING ERRCODE = '42501';
 END IF;
 IF NOT EXISTS (SELECT FROM public.customers c WHERE c.id = p_customer_id AND c.company_id = p_company_id) THEN
  RAISE EXCEPTION 'customer_vat_status_customer_not_found' USING ERRCODE = 'P0002';
 END IF;
 IF jsonb_typeof(p_status) IS DISTINCT FROM 'object' OR jsonb_typeof(p_status->'registeredForOtherBusiness') IS DISTINCT FROM 'boolean' THEN
  RAISE EXCEPTION 'customer_vat_status_invalid' USING ERRCODE = '22023';
 END IF;
 BEGIN
  INSERT INTO gridex_production_settings.customer_vat_statuses (company_id, customer_id, status, valid_from, vat_number, registered_for_other_business, tax_agency_decision_date, tax_agency_decision_ref, stated_by, stated_at, registered_by)
  VALUES (p_company_id, p_customer_id, p_status->>'status', (p_status->>'validFrom')::date, nullif(upper(regexp_replace(p_status->>'vatNumber', '[\s-]', '', 'g')), ''), (p_status->>'registeredForOtherBusiness')::boolean,
   (p_status->>'decisionDate')::date, nullif(btrim(p_status->>'decisionRef'), ''), btrim(p_status->>'statedBy'), (p_status->>'statedAt')::date, p_actor_user_id) RETURNING * INTO saved;
  IF saved.stated_at > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN RAISE EXCEPTION 'customer_vat_status_invalid' USING ERRCODE = '22023'; END IF;
 EXCEPTION WHEN check_violation THEN
  GET STACKED DIAGNOSTICS broken = CONSTRAINT_NAME;
  RAISE EXCEPTION '%', CASE broken WHEN 'customer_vat_statuses_number' THEN 'customer_vat_status_number_mismatch'
   WHEN 'customer_vat_statuses_other_business' THEN 'customer_vat_status_decision_required'
   WHEN 'customer_vat_statuses_from_decision' THEN 'customer_vat_status_before_decision'
   ELSE 'customer_vat_status_invalid' END USING ERRCODE = '23514';
 WHEN not_null_violation OR data_exception THEN RAISE EXCEPTION 'customer_vat_status_invalid' USING ERRCODE = '22023';
 END;
 INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
 VALUES (p_company_id, p_actor_user_id, 'customer_vat_status', saved.id::text, 'customer_vat_status.registered',
  jsonb_build_object('customerId', p_customer_id, 'status', saved.status, 'validFrom', saved.valid_from), jsonb_build_object('rule', 'PB.09'));
 RETURN jsonb_build_object('id', saved.id);
END $$;

CREATE FUNCTION public.ediel_read_customer_vat_statuses_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.read'), false) THEN
  RAISE EXCEPTION 'customer_vat_status_forbidden' USING ERRCODE = '42501';
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'sequence', s.sequence_number, 'status', s.status, 'validFrom', s.valid_from, 'vatNumber', s.vat_number,
   'registeredForOtherBusiness', s.registered_for_other_business, 'decisionDate', s.tax_agency_decision_date, 'decisionRef', s.tax_agency_decision_ref,
   'statedBy', s.stated_by, 'statedAt', s.stated_at, 'createdAt', s.created_at) ORDER BY s.valid_from DESC, s.sequence_number DESC), '[]'::jsonb)
  FROM gridex_production_settings.customer_vat_statuses s WHERE s.company_id = p_company_id AND s.customer_id = p_customer_id);
END $$;

CREATE FUNCTION public.ediel_save_compensation_settings_v1(p_company_id uuid, p_actor_user_id uuid, p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE setting_id uuid;
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) THEN RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501'; END IF;
 BEGIN
  IF (p_settings->>'feeVatConfirmedOn')::date > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023'; END IF;
  INSERT INTO gridex_production_settings.compensation_settings (company_id, exemption_warning_distance_sek, fee_vat_percent, fee_vat_confirmed_by, fee_vat_confirmed_on, created_by)
  VALUES (p_company_id, (p_settings->>'exemptionWarningDistanceSek')::numeric, (p_settings->>'feeVatPercent')::numeric, nullif(btrim(p_settings->>'feeVatConfirmedBy'), ''), (p_settings->>'feeVatConfirmedOn')::date, p_actor_user_id)
  RETURNING id INTO setting_id;
 EXCEPTION WHEN check_violation OR not_null_violation OR foreign_key_violation OR data_exception THEN RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023';
 END;
 INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
 VALUES (p_company_id, p_actor_user_id, 'production_compensation_settings', setting_id::text, 'production_compensation_settings.saved', p_settings, jsonb_build_object('rule', 'PF.09'));
 RETURN jsonb_build_object('id', setting_id);
END $$;

CREATE FUNCTION public.ediel_read_compensation_settings_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF NOT (coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'contracts.read'), false)) THEN
  RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501';
 END IF;
 RETURN (SELECT jsonb_build_object('exemptionWarningDistanceSek', s.exemption_warning_distance_sek::text, 'feeVatPercent', s.fee_vat_percent::text, 'feeVatConfirmedBy', s.fee_vat_confirmed_by, 'feeVatConfirmedOn', s.fee_vat_confirmed_on)
  FROM gridex_production_settings.compensation_settings s WHERE s.company_id = p_company_id ORDER BY s.sequence_number DESC LIMIT 1);
END $$;

REVOKE ALL ON FUNCTION gridex_production_settings.compensation_history_immutable_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_register_customer_vat_status_v1(uuid, uuid, uuid, jsonb), public.ediel_read_customer_vat_statuses_v1(uuid, uuid, uuid),
 public.ediel_save_compensation_settings_v1(uuid, uuid, jsonb), public.ediel_read_compensation_settings_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_register_customer_vat_status_v1(uuid, uuid, uuid, jsonb), public.ediel_read_customer_vat_statuses_v1(uuid, uuid, uuid),
 public.ediel_save_compensation_settings_v1(uuid, uuid, jsonb), public.ediel_read_compensation_settings_v1(uuid, uuid) TO service_role;
