-- PB.06. Tidigare versioner behåller okänd beskedsdag och omfattning.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';
ALTER TABLE gridex_production_settings.term_versions
  ADD COLUMN notice_scope text,
  ADD COLUMN notified_on date,
  ADD CONSTRAINT production_term_notice CHECK (
    CASE WHEN notice_scope IS NULL OR notice_scope='none' THEN notified_on IS NULL
         WHEN notice_scope='business' THEN notified_on IS NOT NULL AND valid_from >= notified_on + 14
         WHEN notice_scope='consumer' THEN notified_on IS NOT NULL AND valid_from >= (notified_on + interval '2 months')::date
         ELSE false END);

-- Behåll befintlig signatur, behörighetskontroll och lås även för äldre anrop.
CREATE OR REPLACE FUNCTION public.ediel_save_production_terms_v1(p_company_id uuid, p_actor_user_id uuid, p_kind text, p_terms jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  scope text := p_terms->>'noticeScope';
  notified date;
  starts date;
  version_id uuid; origin boolean := coalesce((p_terms->>'originGuaranteesIncluded')::boolean, false);
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) THEN RAISE EXCEPTION 'production_settings_forbidden' USING ERRCODE = '42501'; END IF;
 IF jsonb_typeof(p_terms) IS DISTINCT FROM 'object' OR EXISTS (SELECT FROM jsonb_object_keys(p_terms) k
   WHERE k NOT IN ('termsText', 'priceModel', 'originGuaranteesIncluded', 'originGuaranteesTerms', 'selfBillingTerms', 'mandate', 'validFrom', 'noticeScope', 'notifiedOn')) THEN
  RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023';
 END IF;
 IF origin AND nullif(btrim(p_terms->>'originGuaranteesTerms'), '') IS NULL THEN RAISE EXCEPTION 'production_origin_guarantees_terms_missing' USING ERRCODE = '23514'; END IF;
 IF jsonb_typeof(p_terms->'mandate') <> 'null' AND NOT gridex_production_settings.mandate_valid_v1(p_terms->'mandate') THEN
  RAISE EXCEPTION 'production_mandate_incomplete' USING ERRCODE = '23514';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 -- Första upplägget kan komma från det tidigare formuläret. När en version
 -- finns i detta bolag och av detta slag måste handläggaren ta ställning.
 IF (scope IS NULL AND EXISTS (SELECT FROM gridex_production_settings.term_versions t
       WHERE t.company_id=p_company_id AND t.kind=p_kind))
    OR scope NOT IN ('none','business','consumer') THEN
   RAISE EXCEPTION 'production_notice_scope_required' USING ERRCODE='22023';
 END IF;
 IF (p_terms->>'validFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') IS NOT TRUE THEN
   RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE='22023';
 END IF;
 BEGIN
   starts := (p_terms->>'validFrom')::date;
 EXCEPTION WHEN data_exception THEN
   RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE='22023';
 END;
 IF scope IN ('business','consumer') THEN
   IF (p_terms->>'notifiedOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') IS NOT TRUE THEN
     RAISE EXCEPTION 'production_notice_date_required' USING ERRCODE='22023';
   END IF;
   BEGIN
     notified := (p_terms->>'notifiedOn')::date;
   EXCEPTION WHEN data_exception THEN
     RAISE EXCEPTION 'production_notice_date_required' USING ERRCODE='22023';
   END;
   IF notified > gridex_production_settings.stockholm_day_v1(now()) THEN
     RAISE EXCEPTION 'production_notice_date_required' USING ERRCODE='22023';
   END IF;
   IF starts < (CASE WHEN scope='consumer' THEN (notified + interval '2 months')::date ELSE notified + 14 END) THEN
     RAISE EXCEPTION 'production_notice_too_short' USING ERRCODE='22023';
   END IF;
 ELSIF p_terms->>'notifiedOn' IS NOT NULL THEN
   RAISE EXCEPTION 'production_notice_date_unexpected' USING ERRCODE='22023';
 END IF;
 BEGIN
  INSERT INTO gridex_production_settings.term_versions (company_id, kind, terms_text, price_model, origin_guarantees_included, origin_guarantees_terms, self_billing_terms, mandate, valid_from, created_by, notice_scope, notified_on)
  VALUES (p_company_id, p_kind, nullif(btrim(p_terms->>'termsText'), ''), nullif(p_terms->'priceModel', 'null'::jsonb), origin, CASE WHEN origin THEN btrim(p_terms->>'originGuaranteesTerms') END,
   nullif(btrim(p_terms->>'selfBillingTerms'), ''), nullif(p_terms->'mandate', 'null'::jsonb), starts, p_actor_user_id, scope, notified) RETURNING id INTO version_id;
 EXCEPTION WHEN not_null_violation OR check_violation OR foreign_key_violation OR data_exception THEN
  RAISE EXCEPTION 'production_settings_invalid' USING ERRCODE = '22023';
 END;
 INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
 VALUES (p_company_id, p_actor_user_id, 'production_terms_version', version_id::text, 'production_terms.saved',
  jsonb_build_object('kind', p_kind, 'validFrom', p_terms->>'validFrom', 'originGuaranteesIncluded', origin,
    'noticeScope',scope,'notifiedOn',notified), jsonb_build_object('rule', 'PB.04','noticeRule','PB.06'));
 RETURN jsonb_build_object('id', version_id);
END $$;
COMMIT;
