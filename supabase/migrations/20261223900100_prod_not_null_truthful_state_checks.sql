-- r443: NOT NULL-konvergens, del B (separat ägargodkännande). Fem kolumner är NOT NULL i prod,
-- men en verklig skrivväg skriver NULL i exakt ett tillstånd där NULL är det sanna värdet, så
-- prod stoppar i dag den skrivningen (bevisat i r443-not-null-writer-proofs.test.ts).
-- Produktionens integritet får inte försvagas: NOT NULL byts mot en namngiven CHECK som
-- tillåter NULL bara i det tillståndet, härlett ur kolumner som redan finns i raden. Samma
-- migrering körs i prod (NOT NULL i dag, tomma tabeller 2026-12-21) och i main (nullable;
-- staging har 0 rader utanför tillstånden).
--
-- Tillstånden (varje del är sann eller falsk, aldrig NULL: en CHECK som blir NULL godkänns):
-- - metering_values.customer_id: periodattribueringens karantän i läget aktiv
--   (gridex_metering_value_period_attribution_v1): status 'quarantined', ingen leveransperiod,
--   bolag satt och inget DGI-tillstånd (permission_id). Frisläppningen
--   (gridex_release_metering_quarantine_v1) sätter kund och period och lämnar karantänen.
-- - customer_operation_tasks.customer_id: bolag satt och en av fyra skrivare som sant saknar kund
--   (samordnarbeslut 2026-12-22, ägarens delegation):
--   * routebeslutets adminuppgifter (createRouteAdminTasks): task_type 'route_<kod>',
--     metadata.source 'routeDecisionEngine';
--   * svarsfristens trigger (gridex_notify_ediel_ack_deadline_v1, 20261223310000) när meddelandet
--     saknar kund i bolaget: 'ediel_response_risk', source 'ediel_ack_deadline', edielMessageId satt;
--   * återkallelsebevakningen (gridex_save_ediel_withdrawal_review_v1, 20261223320000):
--     'ediel_response_risk', source 'ediel_withdrawal_watch', edielMessageId satt;
--   * Z04A-anmälan (gridex_last_resort_notice_task_v1, 20261223100000) när meddelandet saknar
--     kund: 'last_resort_notice', createdBy 'last_resort_supply' och
--     lastResortTaskKey = 'notice:' || lastResortMessageId.
--   Alla andra uppgifter är kundbundna. Jämförelserna är NULL-säkra: en CHECK som blir NULL
--   släpper igenom raden.
-- - customer_invoices.partner_invoice_reference: samlingsfakturan (invoice_group_v1) och
--   prisseriefakturans testutkast (invoice_price_series_test_v1) utan partnerexport, export- eller
--   kanonisk exportpost. Varje exportväg sätter referensen ('pending:<post>' eller leverantörens id).
-- - ediel_business_expectations.due_at: mutate_v1:s obestämda affärssvar, PRODAT Z15 (för Z18)
--   och Z05/L (för Z08) med timerKind 'untimed_business_response'. Övriga regler har en frist.
-- - customer_addresses.street_1: anonymiserad eller retentionsrensad adress
--   (gridex_anonymize_customer_v1, retentionsklassen customer_address_history): inaktiv, utan
--   street_2, postnummer och ort, metadata '{}'.
--
-- Ordning, i ett DO-block (en sats; ett stopp lämnar allt orört):
-- 1. Saknad tabell eller kolumn stoppar. Rader utanför tillståndet räknas för alla fem; finns
--    någon stoppas migreringen (r443_truthful_null_rows_present, 23514).
-- 2. CHECK läggs till (validerad). Finns den redan jämförs definitionen med en NOT VALID-prob
--    av samma uttryck (samma serverdeparser); en avvikelse stoppar (r443_check_drift).
-- 3. NOT NULL tas bort först när CHECK finns. Omkörning: ingen åtgärd.
SET lock_timeout = '5s';

DO $truthful$
DECLARE
  v_rules constant text[][] := ARRAY[
    ARRAY['metering_values', 'customer_id', 'metering_values_customer_id_state_check',
      '(customer_id IS NOT NULL OR (status IS NOT DISTINCT FROM ''quarantined'' AND supply_period_id IS NULL'
      ' AND company_id IS NOT NULL AND permission_id IS NULL))'],
    ARRAY['customer_operation_tasks', 'customer_id', 'customer_operation_tasks_customer_id_state_check',
      '(customer_id IS NOT NULL OR (company_id IS NOT NULL AND ('
      '(starts_with(task_type, ''route_'') AND (metadata ->> ''source'') IS NOT DISTINCT FROM ''routeDecisionEngine'')'
      ' OR (task_type = ''ediel_response_risk'' AND (metadata ->> ''edielMessageId'') IS NOT NULL'
      ' AND ((metadata ->> ''source'') IS NOT DISTINCT FROM ''ediel_ack_deadline'''
      ' OR (metadata ->> ''source'') IS NOT DISTINCT FROM ''ediel_withdrawal_watch''))'
      ' OR (task_type = ''last_resort_notice'' AND (metadata ->> ''createdBy'') IS NOT DISTINCT FROM ''last_resort_supply'''
      ' AND (metadata ->> ''lastResortMessageId'') IS NOT NULL'
      ' AND (metadata ->> ''lastResortTaskKey'') IS NOT DISTINCT FROM (''notice:'' || (metadata ->> ''lastResortMessageId''))))))'],
    ARRAY['customer_invoices', 'partner_invoice_reference', 'customer_invoices_partner_invoice_reference_state_check',
      '(partner_invoice_reference IS NOT NULL OR (partner_export_id IS NULL AND invoice_export_item_id IS NULL'
      ' AND canonical_export_item_id IS NULL AND source_system IN (''invoice_group_v1'', ''invoice_price_series_test_v1'')))'],
    ARRAY['ediel_business_expectations', 'due_at', 'ediel_business_expectations_due_at_state_check',
      '(due_at IS NOT NULL OR (expected_family = ''PRODAT'''
      ' AND (metadata ->> ''timerKind'') IS NOT DISTINCT FROM ''untimed_business_response'''
      ' AND ((expected_code = ''Z15'' AND expected_subtype IS NULL)'
      ' OR (expected_code = ''Z05'' AND expected_subtype IS NOT DISTINCT FROM ''L''))))'],
    ARRAY['customer_addresses', 'street_1', 'customer_addresses_street_1_state_check',
      '(street_1 IS NOT NULL OR (is_active IS FALSE AND street_2 IS NULL AND postal_code IS NULL'
      ' AND city IS NULL AND metadata = ''{}''::jsonb))']
  ];
  v_rel oid;
  v_notnull boolean;
  v_count bigint;
  v_blocked text[] := ARRAY[]::text[];
  v_existing_type "char";
  v_existing_valid boolean;
  v_existing text;
  v_probe text;
  i integer;
BEGIN
  -- 1. Tabeller, kolumner och rader utanför tillståndet.
  FOR i IN 1 .. array_length(v_rules, 1) LOOP
    v_rel := pg_catalog.to_regclass(pg_catalog.format('public.%I', v_rules[i][1]));
    IF v_rel IS NULL THEN
      RAISE EXCEPTION 'r443_not_null_table_missing: public.%', v_rules[i][1];
    END IF;
    PERFORM FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = v_rel AND a.attname = v_rules[i][2] AND a.attnum > 0 AND NOT a.attisdropped;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'r443_not_null_column_missing: public.%.%', v_rules[i][1], v_rules[i][2];
    END IF;
    EXECUTE pg_catalog.format('SELECT count(*) FROM public.%I WHERE %s IS NOT TRUE', v_rules[i][1], v_rules[i][4])
      INTO v_count;
    IF v_count > 0 THEN
      v_blocked := v_blocked || pg_catalog.format('public.%s.%s=%s', v_rules[i][1], v_rules[i][2], v_count);
    END IF;
  END LOOP;

  IF cardinality(v_blocked) > 0 THEN
    RAISE EXCEPTION 'r443_truthful_null_rows_present: %', array_to_string(v_blocked, ', ')
      USING ERRCODE = '23514', HINT = 'Raderna ligger utanför tillståndet där NULL är sant; ingen kolumn har ändrats.';
  END IF;

  -- 2-3. CHECK först, sedan DROP NOT NULL.
  FOR i IN 1 .. array_length(v_rules, 1) LOOP
    v_rel := pg_catalog.to_regclass(pg_catalog.format('public.%I', v_rules[i][1]));
    SELECT c.contype, c.convalidated, pg_catalog.pg_get_constraintdef(c.oid)
      INTO v_existing_type, v_existing_valid, v_existing
      FROM pg_catalog.pg_constraint c
     WHERE c.conrelid = v_rel AND c.conname = v_rules[i][3];
    IF FOUND THEN
      EXECUTE pg_catalog.format('ALTER TABLE public.%I ADD CONSTRAINT r443_state_check_probe CHECK %s NOT VALID',
        v_rules[i][1], v_rules[i][4]);
      SELECT pg_catalog.pg_get_constraintdef(c.oid) INTO v_probe
        FROM pg_catalog.pg_constraint c
       WHERE c.conrelid = v_rel AND c.conname = 'r443_state_check_probe';
      EXECUTE pg_catalog.format('ALTER TABLE public.%I DROP CONSTRAINT r443_state_check_probe', v_rules[i][1]);
      IF v_existing_type IS DISTINCT FROM 'c' OR v_existing_valid IS NOT TRUE
         OR v_existing IS DISTINCT FROM pg_catalog.regexp_replace(v_probe, ' NOT VALID$', '') THEN
        RAISE EXCEPTION 'r443_check_drift: public.%.% har %, väntat %',
          v_rules[i][1], v_rules[i][3], v_existing, pg_catalog.regexp_replace(v_probe, ' NOT VALID$', '');
      END IF;
    ELSE
      EXECUTE pg_catalog.format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK %s',
        v_rules[i][1], v_rules[i][3], v_rules[i][4]);
    END IF;

    SELECT a.attnotnull INTO v_notnull
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = v_rel AND a.attname = v_rules[i][2] AND a.attnum > 0 AND NOT a.attisdropped;
    IF v_notnull THEN
      EXECUTE pg_catalog.format('ALTER TABLE public.%I ALTER COLUMN %I DROP NOT NULL', v_rules[i][1], v_rules[i][2]);
    END IF;
  END LOOP;
END
$truthful$;

RESET lock_timeout;
