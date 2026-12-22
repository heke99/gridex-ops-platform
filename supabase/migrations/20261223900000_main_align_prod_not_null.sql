-- r443: NOT NULL-konvergens. Ägarbeslut 2026-12-21: main följer produktionens striktare
-- NOT NULL. Prodkonvergensen (20261221400300) tog bort sina DROP NOT NULL, så prod behåller
-- NOT NULL och main saknade det. Varje kolumn nedan är individuellt verifierad: NOT NULL i
-- prodkatalogen, inga NULL-rader i staging (eller en motiverad backfill i del 2), och inga
-- skrivvägar i main (schema.sql-funktioner, triggrar, app-kod i lib/ och app/,
-- seeds/bootstrap, pgTAP-fixturer) som kan skriva NULL.
--
-- Del 1, defaults: sex kolumner utelämnas av skrivvägar i main (bl.a.
-- canonical_change_tenant_user_access_v1_unchecked, gridex_grant_*_system_actor_v1,
-- gridex_create_internal_customer_contract_v1, gridex_create_partner_contract_v1,
-- gridex_create_website_customer_contract). Prod fyller dem med sin default; main saknade
-- defaulten och skrev NULL. Defaulten sätts till prodkatalogens uttryck. Redan lika: ingen
-- åtgärd (prod: no-op). En annan befintlig default är drift och stoppar migreringen.
-- Del 2, backfill: bara medan kolumnen tillåter NULL, bara NULL-rader och bara där prodens
-- default, main-skrivarens härledning och läsarnas fallback ger samma värde.
-- - company_memberships.invited_at := created_at (prod: now() vid samma INSERT). 74 av
--   stagings 76 rader är systemaktörernas medlemskap, så den dokumenterade
--   transaktionslokala flaggan gridex.system_actor_maintenance sätts och återställs.
-- - customer_contracts.billing_level := 'customer'; contract_version := 'v1' när
--   terms/price/campaign_version saknas; start_status := 'start_date_missing' när alla
--   startdatum saknas.
-- - customers.duplicate_review_status := 'clear' när possible_duplicate inte är sant.
-- Övriga NULL-rader stoppar migreringen i del 3.
-- Del 3, NOT NULL: redan NOT NULL ger ingen åtgärd. Annars räknas NULL-raderna först för alla
-- kolumner; finns någon NULL-rad stoppas migreringen. Saknad tabell eller kolumn stoppar
-- också. Hela DO-blocket är en sats, så ett stopp lämnar även del 1 och 2 ogjorda. Idempotent.
-- Del 4, efter blocket: gridex_create_supplier_switch_v1 kräver en ny leverantör
-- (supplier_switch_incoming_supplier_required) i stället för att lita på en default. Prövningen
--- av en skyddad kund (20261223570000) behålls.
--
-- Prod: del 1-3 är en no-op utom att prods vilseledande default 'Gridex' på
-- supplier_switch_requests.incoming_supplier_name tas bort (den tillskrev varje tenants byte
-- ett och samma bolag, F-9); varje skrivväg anger nu leverantören och admin-åtgärden kräver
-- den i alla riktningar. Del 4 ersätter prods funktion, vars kropp bara skiljer sig från mains
-- i två kommentarsrader (prosrc jämförd 2026-12-21).
-- metering_points.metering_point_id ingår: alla skrivvägar anger mätpunkts-id i båda
-- identitetsfälten och masterdataformuläret kräver id:t.
--
-- Ingår inte (7 av de 86):
-- - customers.intake_status får prods default 'draft', men 5 NULL-rader i staging saknar
--   motiverad backfill (ingen läsarfallback; en skrivning startar om processaggregeringen).
-- - ediel_route_profiles.communication_route_id: alla skrivvägar sätter värdet (`:= null` i
--   gridex_materialize_company_operational_routes gäller OUT-kolumner, inte tabellen), men 2
--   NULL-rader i staging saknar motiverad backfill.
-- - NULL är sant i exakt ett tillstånd; 20261223900100 (separat ägargodkännande) ersätter
--   prods NOT NULL med en CHECK för det tillståndet: customer_invoices.partner_invoice_reference,
--   customer_addresses.street_1, metering_values.customer_id,
--   customer_operation_tasks.customer_id, ediel_business_expectations.due_at.
SET lock_timeout = '5s';

DO $notnull$
DECLARE
  -- Prodkatalogens default (pg_get_expr) för kolumner som skrivvägar i main utelämnar.
  v_defaults constant text[][] := ARRAY[
    ARRAY['company_memberships', 'invited_at', 'now()'],
    ARRAY['customer_contracts', 'billing_level', '''customer''::text'],
    ARRAY['customer_contracts', 'contract_version', '''v1''::text'],
    ARRAY['customer_contracts', 'start_status', '''start_date_missing''::text'],
    ARRAY['customers', 'duplicate_review_status', '''clear''::text'],
    ARRAY['customers', 'intake_status', '''draft''::text']
  ];
  -- Prods defaults som tas bort: värdet är fel för varje tenant utom en.
  v_drop_defaults constant text[][] := ARRAY[
    ARRAY['supplier_switch_requests', 'incoming_supplier_name', '''Gridex''::text']
  ];
  v_cols constant text[][] := ARRAY[
    ARRAY['billing_underlays', 'customer_id'],
    ARRAY['billing_underlays', 'readiness_status'],
    ARRAY['communication_routes', 'target_system'],
    ARRAY['company_invitations', 'membership_role'],
    ARRAY['company_invitations', 'token'],
    ARRAY['company_memberships', 'invited_at'],
    ARRAY['company_memberships', 'membership_role'],
    ARRAY['company_memberships', 'metadata'],
    ARRAY['contract_offer_versions', 'company_id'],
    ARRAY['contract_offers', 'offer_version'],
    ARRAY['contract_offers', 'slug'],
    ARRAY['contract_offers', 'version_snapshot'],
    ARRAY['customer_addresses', 'customer_id'],
    ARRAY['customer_authorization_documents', 'customer_id'],
    ARRAY['customer_authorization_documents', 'file_path'],
    ARRAY['customer_contacts', 'customer_id'],
    ARRAY['customer_contract_events', 'customer_contract_id'],
    ARRAY['customer_contract_events', 'customer_id'],
    ARRAY['customer_contracts', 'billing_address_same_as_site'],
    ARRAY['customer_contracts', 'billing_country'],
    ARRAY['customer_contracts', 'billing_level'],
    ARRAY['customer_contracts', 'consolidated_invoice'],
    ARRAY['customer_contracts', 'contract_version'],
    ARRAY['customer_contracts', 'customer_id'],
    ARRAY['customer_contracts', 'green_fee_mode'],
    ARRAY['customer_contracts', 'optional_fee_lines'],
    ARRAY['customer_contracts', 'start_status'],
    ARRAY['customer_contracts', 'version_snapshot'],
    ARRAY['customer_internal_notes', 'customer_id'],
    ARRAY['customer_invoice_documents', 'invoice_id'],
    ARRAY['customer_invoice_lines', 'description'],
    ARRAY['customer_invoice_lines', 'invoice_id'],
    ARRAY['customer_invoices', 'customer_id'],
    ARRAY['customer_portal_accounts', 'customer_id'],
    ARRAY['customer_portal_accounts', 'match_method'],
    ARRAY['customer_portal_claims', 'user_id'],
    ARRAY['customer_portal_events', 'customer_id'],
    ARRAY['customer_portal_events', 'metadata'],
    ARRAY['customer_sites', 'customer_id'],
    ARRAY['customers', 'duplicate_review_status'],
    ARRAY['customers', 'possible_duplicate'],
    ARRAY['ediel_ack_rules', 'is_active'],
    ARRAY['ediel_ack_rules', 'metadata'],
    ARRAY['ediel_aperak_error_rules', 'message_code'],
    ARRAY['ediel_aperak_error_rules', 'message_family'],
    ARRAY['ediel_inbound_cases', 'ediel_message_id'],
    ARRAY['ediel_inbound_cases', 'message_code'],
    ARRAY['ediel_inbound_cases', 'message_family'],
    ARRAY['ediel_message_events', 'ediel_message_id'],
    ARRAY['ediel_messages', 'message_code'],
    ARRAY['ediel_tgt_test_data', 'role_code'],
    ARRAY['grid_owner_data_requests', 'customer_id'],
    ARRAY['grid_owners', 'owner_code'],
    ARRAY['integration_api_requests', 'method'],
    ARRAY['integration_api_requests', 'route'],
    ARRAY['metering_points', 'metering_point_id'],
    ARRAY['metering_points', 'site_id'],
    ARRAY['metering_values', 'metering_point_id'],
    ARRAY['metering_values', 'read_at'],
    ARRAY['metering_values', 'value_status'],
    ARRAY['outbound_dispatch_events', 'outbound_request_id'],
    ARRAY['outbound_requests', 'customer_id'],
    ARRAY['partner_exports', 'adapter_key'],
    ARRAY['partner_exports', 'customer_id'],
    ARRAY['partner_exports', 'payload_version'],
    ARRAY['permissions', 'key'],
    ARRAY['power_of_attorney_scopes', 'company_id'],
    ARRAY['power_of_attorney_scopes', 'power_of_attorney_id'],
    ARRAY['power_of_attorney_scopes', 'status'],
    ARRAY['powers_of_attorney', 'customer_id'],
    ARRAY['price_area_localities', 'price_area_code'],
    ARRAY['role_permissions', 'permission_id'],
    ARRAY['role_permissions', 'role_id'],
    ARRAY['roles', 'key'],
    ARRAY['supplier_switch_events', 'switch_request_id'],
    ARRAY['supplier_switch_requests', 'customer_id'],
    ARRAY['supplier_switch_requests', 'incoming_supplier_name'],
    ARRAY['supplier_switch_requests', 'metering_point_id'],
    ARRAY['supplier_switch_requests', 'site_id']
  ];
  v_rel oid;
  v_notnull boolean;
  v_default text;
  v_nulls bigint;
  v_maintenance text;
  v_blocked text[] := ARRAY[]::text[];
  v_pending text[][] := ARRAY[]::text[][];
  i integer;
BEGIN
  -- Del 1: defaults.
  FOR i IN 1 .. array_length(v_defaults, 1) LOOP
    v_rel := pg_catalog.to_regclass(pg_catalog.format('public.%I', v_defaults[i][1]));
    IF v_rel IS NULL THEN
      RAISE EXCEPTION 'r443_not_null_table_missing: public.%', v_defaults[i][1];
    END IF;
    SELECT pg_catalog.pg_get_expr(d.adbin, d.adrelid) INTO v_default
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = v_rel AND a.attname = v_defaults[i][2] AND a.attnum > 0 AND NOT a.attisdropped;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'r443_not_null_column_missing: public.%.%', v_defaults[i][1], v_defaults[i][2];
    END IF;
    CONTINUE WHEN v_default IS NOT DISTINCT FROM v_defaults[i][3];
    IF v_default IS NOT NULL THEN
      RAISE EXCEPTION 'r443_default_drift: public.%.% har %, prod har %',
        v_defaults[i][1], v_defaults[i][2], v_default, v_defaults[i][3];
    END IF;
    EXECUTE pg_catalog.format('ALTER TABLE public.%I ALTER COLUMN %I SET DEFAULT %s',
      v_defaults[i][1], v_defaults[i][2], v_defaults[i][3]);
  END LOOP;
  FOR i IN 1 .. array_length(v_drop_defaults, 1) LOOP
    v_rel := pg_catalog.to_regclass(pg_catalog.format('public.%I', v_drop_defaults[i][1]));
    IF v_rel IS NULL THEN
      RAISE EXCEPTION 'r443_not_null_table_missing: public.%', v_drop_defaults[i][1];
    END IF;
    SELECT pg_catalog.pg_get_expr(d.adbin, d.adrelid) INTO v_default
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = v_rel AND a.attname = v_drop_defaults[i][2] AND a.attnum > 0 AND NOT a.attisdropped;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'r443_not_null_column_missing: public.%.%', v_drop_defaults[i][1], v_drop_defaults[i][2];
    END IF;
    CONTINUE WHEN v_default IS NULL;
    IF v_default IS DISTINCT FROM v_drop_defaults[i][3] THEN
      RAISE EXCEPTION 'r443_default_drift: public.%.% har %, väntat % eller ingen',
        v_drop_defaults[i][1], v_drop_defaults[i][2], v_default, v_drop_defaults[i][3];
    END IF;
    EXECUTE pg_catalog.format('ALTER TABLE public.%I ALTER COLUMN %I DROP DEFAULT',
      v_drop_defaults[i][1], v_drop_defaults[i][2]);
  END LOOP;

  -- Del 2: motiverade backfills, bara medan kolumnen tillåter NULL (prod hoppar över).
  IF EXISTS (SELECT FROM pg_catalog.pg_attribute a
              WHERE a.attrelid = 'public.company_memberships'::regclass
                AND a.attname = 'invited_at' AND NOT a.attnotnull) THEN
    v_maintenance := pg_catalog.current_setting('gridex.system_actor_maintenance', true);
    PERFORM pg_catalog.set_config('gridex.system_actor_maintenance', pg_catalog.pg_current_xact_id()::text, true);
    UPDATE public.company_memberships m SET invited_at = m.created_at
     WHERE m.invited_at IS NULL AND m.created_at IS NOT NULL;
    PERFORM pg_catalog.set_config('gridex.system_actor_maintenance', coalesce(v_maintenance, ''), true);
  END IF;
  IF EXISTS (SELECT FROM pg_catalog.pg_attribute a
              WHERE a.attrelid = 'public.customer_contracts'::regclass
                AND a.attname IN ('billing_level', 'contract_version', 'start_status') AND NOT a.attnotnull) THEN
    UPDATE public.customer_contracts c SET
      billing_level = coalesce(c.billing_level, 'customer'),
      contract_version = CASE WHEN c.contract_version IS NULL AND c.terms_version IS NULL
          AND c.price_version IS NULL AND c.campaign_version IS NULL THEN 'v1'
        ELSE c.contract_version END,
      start_status = CASE WHEN c.start_status IS NULL AND c.actual_start_at IS NULL
          AND c.confirmed_start_at IS NULL AND c.expected_start_at IS NULL AND c.starts_at IS NULL
          THEN 'start_date_missing'
        ELSE c.start_status END
     WHERE c.billing_level IS NULL
        OR (c.contract_version IS NULL AND c.terms_version IS NULL AND c.price_version IS NULL
            AND c.campaign_version IS NULL)
        OR (c.start_status IS NULL AND c.actual_start_at IS NULL AND c.confirmed_start_at IS NULL
            AND c.expected_start_at IS NULL AND c.starts_at IS NULL);
  END IF;
  IF EXISTS (SELECT FROM pg_catalog.pg_attribute a
              WHERE a.attrelid = 'public.customers'::regclass
                AND a.attname = 'duplicate_review_status' AND NOT a.attnotnull) THEN
    UPDATE public.customers cu SET duplicate_review_status = 'clear'
     WHERE cu.duplicate_review_status IS NULL AND cu.possible_duplicate IS NOT TRUE;
  END IF;

  -- Del 3: NOT NULL.
  FOR i IN 1 .. array_length(v_cols, 1) LOOP
    v_rel := pg_catalog.to_regclass(pg_catalog.format('public.%I', v_cols[i][1]));
    IF v_rel IS NULL THEN
      RAISE EXCEPTION 'r443_not_null_table_missing: public.%', v_cols[i][1];
    END IF;
    SELECT a.attnotnull INTO v_notnull
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = v_rel AND a.attname = v_cols[i][2] AND a.attnum > 0 AND NOT a.attisdropped;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'r443_not_null_column_missing: public.%.%', v_cols[i][1], v_cols[i][2];
    END IF;
    CONTINUE WHEN v_notnull;
    EXECUTE pg_catalog.format('SELECT count(*) FROM public.%I WHERE %I IS NULL', v_cols[i][1], v_cols[i][2])
      INTO v_nulls;
    IF v_nulls > 0 THEN
      v_blocked := v_blocked || pg_catalog.format('public.%s.%s=%s', v_cols[i][1], v_cols[i][2], v_nulls);
    ELSE
      v_pending := v_pending || ARRAY[ARRAY[v_cols[i][1], v_cols[i][2]]];
    END IF;
  END LOOP;

  IF cardinality(v_blocked) > 0 THEN
    RAISE EXCEPTION 'r443_not_null_rows_present: %', array_to_string(v_blocked, ', ')
      USING ERRCODE = '23502', HINT = 'Rätta raderna (eller skrivvägen) först; ingen kolumn har ändrats.';
  END IF;

  IF cardinality(v_pending) > 0 THEN
    FOR i IN 1 .. array_length(v_pending, 1) LOOP
      EXECUTE pg_catalog.format('ALTER TABLE public.%I ALTER COLUMN %I SET NOT NULL', v_pending[i][1], v_pending[i][2]);
    END LOOP;
  END IF;
END
$notnull$;

-- Del 4: skrivfunktionen kräver ny leverantör (kroppen i övrigt oförändrad från schema.sql).
CREATE OR REPLACE FUNCTION public.gridex_create_supplier_switch_v1(p_company_id uuid, p_request jsonb, p_event jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
    AS $_$
declare
  v_row public.supplier_switch_requests%rowtype;
  v_existing public.supplier_switch_requests%rowtype;
  v_key text := nullif(p_request->>'automation_key', '');
  v_payload jsonb;
  v_columns text;
begin
  perform public.gridex_assert_switch_writer_v1(p_company_id);
  -- R19 (20261223570000): en skyddad kunds byte kräver behörig handläggare.
  perform gridex_protected_customers.assert_caller_v1(p_company_id, (p_request->>'customer_id')::uuid);

  if v_key is not null then
    select * into v_existing
    from public.supplier_switch_requests
    where company_id = p_company_id
      and automation_key = v_key
      and status in ('draft', 'queued', 'submitted', 'accepted', 'cancellation_requested',
        'cancellation_sent', 'manual_followup_required', 'pending', 'ready', 'prepared',
        'in_progress', 'sent', 'waiting_response', 'awaiting_confirmation', 'confirmed')
    limit 1;
    if found then
      perform gridex_protected_customers.assert_caller_v1(p_company_id, v_existing.customer_id);
      return jsonb_build_object('request', to_jsonb(v_existing), 'existing', true);
    end if;
  end if;

  -- r443: ett byte har alltid en ny leverantör; inget standardvärde fyller den.
  if nullif(btrim(p_request->>'incoming_supplier_name'), '') is null then
    raise exception 'supplier_switch_incoming_supplier_required' using errcode = '23502';
  end if;

  -- Insert only the columns the caller sent so table defaults still apply;
  -- the tenant always comes from p_company_id.
  v_payload := (p_request - 'company_id') || jsonb_build_object('company_id', p_company_id);
  select string_agg(quote_ident(key), ', ' order by key) into v_columns
  from jsonb_object_keys(v_payload) as key
  where key in (
    select attname from pg_attribute
    where attrelid = 'public.supplier_switch_requests'::regclass and attnum > 0 and not attisdropped
  );
  execute format(
    'insert into public.supplier_switch_requests (%1$s) select %1$s from jsonb_populate_record(null::public.supplier_switch_requests, $1) returning *',
    v_columns
  ) into v_row using v_payload;

  insert into public.supplier_switch_events (
    switch_request_id, event_type, event_status, message, payload, company_id, created_by
  ) values (
    v_row.id,
    coalesce(p_event->>'event_type', 'created'),
    coalesce(p_event->>'event_status', 'success'),
    p_event->>'message',
    coalesce(p_event->'payload', '{}'::jsonb),
    p_company_id,
    nullif(p_event->>'created_by', '')::uuid
  );

  return jsonb_build_object('request', to_jsonb(v_row), 'existing', false);
end
$_$;

RESET lock_timeout;
