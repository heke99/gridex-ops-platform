-- Även partnerfria månadsutkast i produktion ska alltid stämma av balansansvaret.
-- Ändra bara urvalet i befintlig avstämning. Behåll roller, lås, belägg och alla
-- spärrar för ej styrkta dygn. Ger ingen rätt till fakturering eller export.
DO $guard$
DECLARE
  target constant regprocedure := 'public.gridex_reconcile_brp_days_v1(uuid,uuid,uuid,uuid)'::regprocedure;
  original text;
  previous constant text := $old$      AND c.billing_provider_environment='production'
    FOR SHARE OF l;$old$;
  revised constant text := $new$      AND (c.billing_provider_environment='production'
        OR (c.billing_provider_environment IS NULL
          AND c.operating_environment='production' AND c.is_paused IS FALSE
          AND c.billing_automation_enabled IS TRUE
          AND c.invoice_export_enabled IS FALSE AND c.invoice_export_target_system IS NULL
          AND c.billing_settings->'monthly_drafts' = jsonb_build_object(
            'company_id',c.id,'mode','internal','environment','production')
          AND r.export_requested IS FALSE AND r.export_confirmed IS FALSE
          AND r.metadata @> jsonb_build_object('source','monthly_billing_prepare_only_v3',
            'approval_required',true,'metering_autopilot',true,'run_id',r.id)))
    FOR SHARE OF l, r, c;$new$;
BEGIN
  SELECT prosrc INTO STRICT original FROM pg_catalog.pg_proc WHERE oid=target;
  -- Schemabilden och den migrerade funktionen skiljer sig på två tomrader.
  -- Kontrollera respektive källa utan att normalisera eller skriva om övrig text.
  IF original IS NULL OR encode(sha256(convert_to(original,'UTF8')),'hex') NOT IN (
      '293d34712f23165f318d10fec2d5e70dcfdb0f0b74f6b379c8da72094de9674c',
      '75db51dc292d709d6edac0c35e5453583e2392788530482e4d8b718c48c7fc58')
    OR cardinality(string_to_array(original,previous)) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'unexpected_brp_day_review_source';
  END IF;
  EXECUTE replace(pg_get_functiondef(target),previous,revised);
  IF (SELECT prosrc FROM pg_catalog.pg_proc WHERE oid=target)
       IS DISTINCT FROM replace(original,previous,revised) THEN
    RAISE EXCEPTION 'unexpected_internal_brp_day_review';
  END IF;
END
$guard$;
