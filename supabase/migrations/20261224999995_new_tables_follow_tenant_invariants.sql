-- De nya tabellerna följer samma tenantregler som de befintliga (scripts/sql/tenant-isolation-invariants.sql):
-- varje tabell är klassad, en tabell som webbklienten når har en bolagsspärr, och ingen regel gäller roller utan åtkomst.
BEGIN;
SET LOCAL lock_timeout = '10s';

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
SELECT table_name, 'tenant', rationale, NULL, 'migration:20261224999995' FROM (VALUES
  ('company_energy_mixes', 'Bolagets energimix per år; company_id NOT NULL.'),
  ('company_invoice_information', 'Bolagets lagstadgade fakturauppgifter; company_id NOT NULL.'),
  ('contract_document_templates', 'Bolagets avtalsmall per produkt och kundtyp; company_id NOT NULL.'),
  ('contract_document_template_versions', 'Versioner av bolagets avtalsmall; company_id NOT NULL.'),
  ('customer_contract_sales_channels', 'Hur ett avtal såldes och underlaget för det; company_id NOT NULL.'),
  ('customer_contract_sales_channel_acknowledgements', 'Kundens godkännande av digital form per signeringslänk; company_id NOT NULL.'),
  ('customer_invoice_payments', 'Betalningar som bolagets personal har registrerat på en faktura; company_id NOT NULL.'),
  ('invoice_export_file_outcomes', 'Bolagets besked om en fakturafil; company_id NOT NULL.'),
  ('metering_point_handovers', 'Mätpunktens övergång mellan två av bolagets kunder; company_id NOT NULL.'),
  ('power_of_attorney_signing_links', 'Signeringslänkar för fullmakt; company_id NOT NULL.'),
  ('public_form_rate_limit_buckets', 'Räknare för bolagets öppna formulär; company_id NOT NULL.')
) AS t(table_name, rationale)
ON CONFLICT (table_name) DO NOTHING;

CREATE POLICY contract_document_templates_company_guard ON public.contract_document_templates AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));
CREATE POLICY contract_document_template_versions_company_guard ON public.contract_document_template_versions AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));

-- Raden knyter ihop två kunder. Den läses bara av servern, som kontrollerar skyddad kund.
REVOKE SELECT ON public.metering_point_handovers FROM authenticated;
DROP POLICY metering_point_handovers_company_read ON public.metering_point_handovers;

-- Webbklienten når inte de här tabellerna (20261224880000 och 20261224941000). RLS utan regel nekar allt.
DROP POLICY contract_renewal_notices_company_read ON public.contract_renewal_notices;
DROP POLICY contract_renewal_notices_company_guard ON public.contract_renewal_notices;
DROP POLICY protected_customer_select_guard ON public.contract_renewal_notices;
DROP POLICY contract_renewal_price_decisions_company_read ON public.contract_renewal_price_decisions;
DROP POLICY contract_renewal_price_decisions_company_guard ON public.contract_renewal_price_decisions;
DROP POLICY protected_customer_select_guard ON public.contract_renewal_price_decisions;
DROP POLICY customer_payment_method_changes_no_client ON public.customer_payment_method_changes;
DROP POLICY customer_payment_method_syncs_no_client ON public.customer_payment_method_syncs;

-- Den som inte får se en skyddad kund får inte heller lämna bolagets uppgift om kundens avtal (20261223580000).
DO $patch$
DECLARE
  definition text := pg_get_functiondef('public.gridex_submit_own_source_statement_v1(uuid,uuid,uuid,text,jsonb)'::regprocedure);
  anchor constant text := 'if v_contract.id is null then raise exception ''source_statement_contract_missing'' using errcode = ''P0002''; end if;';
BEGIN
  IF (length(definition) - length(replace(definition, anchor, ''))) IS DISTINCT FROM length(anchor) THEN
    RAISE EXCEPTION 'source_statement_anchor_missing' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, anchor, anchor || E'\n  perform gridex_protected_customers.assert_caller_v1(p_company_id, v_contract.customer_id);');
END
$patch$;
COMMIT;
