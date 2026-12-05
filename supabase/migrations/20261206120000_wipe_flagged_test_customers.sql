-- Radera testkunder. Ägarbeslut 2026-12-04 (backup tagen samma dag) och 2026-12-05: ALLA kunder i
-- produktion är testdata. Målmängden är den exakta listan nedan (8 kunder i bolagen b3ad, 1858, cc88).
-- Finns någon kund utanför listan, saknas en listad kund eller stämmer inte bolaget avbryts allt.
-- De två listade kunderna utan is_test_data märks först (revisionsrad: reason=owner_confirmed_test_data,
-- confirmed=2026-12-05, systemaktör). Föräldralösa objekt i customer-contract-documents under målbolagens
-- prefix köas också för radering (ägarbeslut 2026-12-05); ett objekt som inte kan knytas till ett
-- målbolag ger avbrott.
--
-- Körs i EN transaktion (migrationens). Steg:
--  1. Ägarkontroll: endast tabellägaren (postgres/supabase_admin) får köra; annars avbrott.
--  2. Målmängd = exakt lista (alla kunder). Inga kunder kvar => no-op (idempotent).
--     Okänd kund, fel antal eller fel bolag => avbrott.
--  3. Radmängd = FK-hölje (alla scheman, alla FK-åtgärder) från kunderna, plus namngivna icke-FK-
--     referenser (polymorfa entity_id m.m.). Varje rad i mängden som pekar på en kund, anläggning
--     eller mätpunkt UTANFÖR målmängden, eller har company_id utanför målbolagen, ger avbrott.
--  4. Lagringsobjekt (bucket+path) för raderade rader köas i gridex_private.customer_test_wipe_storage_queue_v1.
--     Själva lagringsraderingen görs efter commit av ett app-jobb; SQL anropar aldrig storage.
--  5. Endast uttryckligen namngivna raderingsspärrar stängs av med ALTER TABLE ... DISABLE TRIGGER <namn>
--     och slås på igen i samma transaktion. session_replication_role används ALDRIG.
--  6. Kunden som gridex_delete_test_customer_v1 godtar raderas via den funktionen (rötterna).
--  7. Verifiering: inga kvarvarande referenser till raderade kund-/anläggnings-/mätpunkts-id i någon
--     uuid- eller textkolumn (katalogdrivet, utom bevarade revisionstabeller), triggertillstånd
--     identiska med före, och andra kunders radantal per tabell oförändrade.
-- audit_logs bevaras (inga rader raderas). PII-maskning (personnummer, e-post, telefon, namn, adress) i
-- audit_logs.old_values/new_values och masterdata_audit_log.old_data/new_data för exakt de raderade kund-,
-- anläggnings- och mätpunkts-id:na är AV (p_mask_audit_pii => false; ägarbeslut 2026-12-05: ingen maskning). Blocket finns kvar som option. Körkvittot
-- sparar id:na så att en senare migration kan maska utan att gissa.
-- Revisionsrader skrivs av systemaktören migration:20261206120000_wipe_flagged_test_customers (ingen användare)
-- med metadata reason=owner_approved_test_data_wipe, approved=2026-12-04.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

CREATE TABLE IF NOT EXISTS gridex_private.customer_test_wipe_storage_queue_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  company_id uuid,
  source_table text NOT NULL,
  source_key jsonb NOT NULL,
  bucket text NOT NULL,
  storage_path text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'removed', 'missing', 'failed')),
  queued_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 200),
  UNIQUE (run_id, bucket, storage_path)
);
ALTER TABLE gridex_private.customer_test_wipe_storage_queue_v1 ENABLE ROW LEVEL SECURITY;
-- Ingen direkt åtkomst; app-jobbet går bara via de två SECURITY DEFINER-funktionerna nedan.
REVOKE ALL ON gridex_private.customer_test_wipe_storage_queue_v1 FROM PUBLIC, anon, authenticated, service_role;

-- Lagringsjobbet (lib/gdpr/testCustomerWipeStorageJob.ts): hämtar köade objekt (pending/failed, < 5 försök).
CREATE OR REPLACE FUNCTION public.gridex_claim_customer_test_wipe_storage_v1(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND current_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_test_wipe_storage_service_role_required';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_test_wipe_storage_limit_invalid';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('objectId', q.id, 'bucket', q.bucket, 'path', q.storage_path) ORDER BY q.queued_at, q.id)
    FROM (SELECT * FROM gridex_private.customer_test_wipe_storage_queue_v1
          WHERE status IN ('pending', 'failed') AND attempts < 5 ORDER BY queued_at, id LIMIT p_limit) q), '[]'::jsonb);
END $$;

-- Verifiera före markering: removed/missing godtas bara när objektet inte finns i storage.objects.
-- Idempotent: redan bekräftade objekt hoppas över. Revision via audit_logs med systemaktör, bara antal.
CREATE OR REPLACE FUNCTION public.gridex_confirm_customer_test_wipe_storage_v1(p_results jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r jsonb;
  v_row gridex_private.customer_test_wipe_storage_queue_v1%rowtype;
  v_outcome text;
  v_counts jsonb := jsonb_build_object('removed', 0, 'missing', 0, 'failed', 0, 'still_present', 0, 'skipped', 0);
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND current_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_test_wipe_storage_service_role_required';
  END IF;
  IF jsonb_typeof(p_results) IS DISTINCT FROM 'array' OR jsonb_array_length(p_results) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_test_wipe_storage_results_invalid';
  END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(p_results) LOOP
    v_outcome := r ->> 'outcome';
    IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR v_outcome IS NULL OR v_outcome NOT IN ('removed', 'missing', 'failed')
       OR coalesce(r ->> 'objectId', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_test_wipe_storage_results_invalid';
    END IF;
    SELECT * INTO v_row FROM gridex_private.customer_test_wipe_storage_queue_v1 WHERE id = (r ->> 'objectId')::uuid FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_test_wipe_storage_object_not_found';
    END IF;
    IF v_row.status IN ('removed', 'missing') THEN
      v_counts := jsonb_set(v_counts, '{skipped}', to_jsonb((v_counts ->> 'skipped')::int + 1));
      CONTINUE;
    END IF;
    IF v_outcome <> 'failed' AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = v_row.bucket AND o.name = v_row.storage_path) THEN
      v_outcome := 'failed';
      r := r || jsonb_build_object('errorCode', 'storage_object_still_present');
      v_counts := jsonb_set(v_counts, '{still_present}', to_jsonb((v_counts ->> 'still_present')::int + 1));
    END IF;
    UPDATE gridex_private.customer_test_wipe_storage_queue_v1
    SET status = v_outcome, attempts = attempts + 1, processed_at = now(),
        last_error = CASE WHEN v_outcome = 'failed' THEN left(coalesce(r ->> 'errorCode', 'storage_remove_failed'), 200) END
    WHERE id = v_row.id;
    v_counts := jsonb_set(v_counts, ARRAY[v_outcome], to_jsonb((v_counts ->> v_outcome)::int + 1));
  END LOOP;
  INSERT INTO public.audit_logs (actor_user_id, actor_type, system_actor, entity_type, entity_id, action, metadata)
  VALUES (NULL, 'system', 'gridex_customer_test_wipe_storage_job', 'customer_test_wipe_storage', 'batch',
    'customer_test_wipe.storage_confirmed', v_counts || jsonb_build_object(
      'pending', (SELECT count(*) FROM gridex_private.customer_test_wipe_storage_queue_v1 WHERE status IN ('pending', 'failed'))));
  RETURN v_counts;
END $$;
REVOKE ALL ON FUNCTION public.gridex_claim_customer_test_wipe_storage_v1(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_confirm_customer_test_wipe_storage_v1(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_claim_customer_test_wipe_storage_v1(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_confirm_customer_test_wipe_storage_v1(jsonb) TO service_role;

-- PII-maskning (rekursivt i jsonb): ersätter värden för personnummer, e-post, telefon, namn och
-- adressfält med '[maskerad]'. Nycklar, id, åtgärder och tidsstämplar lämnas orörda.
CREATE FUNCTION pg_temp.gridex_mask_pii_jsonb_v1(p jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $mask$
DECLARE v jsonb;
BEGIN
  IF jsonb_typeof(p) = 'object' THEN
    SELECT coalesce(jsonb_object_agg(e.key,
        CASE WHEN e.key !~ '(_id|_ids|^id)$' AND e.value <> 'null'::jsonb
               AND e.key ~ '(personal_number|identity_number|org_number|organization_number|personnummer|email|phone|mobile|first_name|last_name|full_name|^name$|contact_name|company_name|care_of|birth|address|street|postal|zip|city|apartment|sweref99|latitude|longitude)'
             THEN to_jsonb('[maskerad]'::text) ELSE pg_temp.gridex_mask_pii_jsonb_v1(e.value) END), '{}'::jsonb)
      INTO v FROM jsonb_each(p) e;
    RETURN v;
  ELSIF jsonb_typeof(p) = 'array' THEN
    SELECT coalesce(jsonb_agg(pg_temp.gridex_mask_pii_jsonb_v1(a.value) ORDER BY a.o), '[]'::jsonb)
      INTO v FROM jsonb_array_elements(p) WITH ORDINALITY a(value, o);
    RETURN v;
  END IF;
  RETURN p;
END
$mask$;

CREATE FUNCTION pg_temp.gridex_wipe_flagged_test_customers_v1(
  p_expected_customers jsonb,          -- {"<customer id>": "<company id>", ...}
  p_expected_count integer,           -- exakt antal kunder i listan och i databasen
  p_sanctioned_customer_ids uuid[],    -- körs via public.gridex_delete_test_customer_v1
  p_guard_triggers text[],             -- {"schema.table:trigger", ...}
  p_nonfk_refs text[],                 -- {"schema.table:column[:entity_type_column=value|value]", ...}
  p_storage_refs text[],               -- {"schema.table:bucket_column_or_'literal':path_column", ...}
  p_retained_tables text[],            -- bevaras och undantas från referenskontrollen
  p_orphan_buckets text[],            -- buckets där orefererade objekt under målbolagens prefix köas
  p_mask_audit_pii boolean
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $wipe$
DECLARE
  v_run uuid := gen_random_uuid();
  v_targets uuid[];
  v_expected uuid[] := ARRAY(SELECT k::uuid FROM jsonb_object_keys(p_expected_customers) k);
  v_companies uuid[] := ARRAY(SELECT DISTINCT v::uuid FROM jsonb_each_text(p_expected_customers) e(k, v));
  v_sites uuid[];
  v_points uuid[];
  v_root_ids uuid[];
  r record;
  v_sql text;
  v_n bigint;
  v_added bigint;
  v_depth int := 0;
  v_pass int;
  v_left bigint;
  v_progress boolean;
  v_counts jsonb := '{}';
  v_entry text[];
  v_saved_claims text;
  v_result jsonb;
  v_placeholder uuid;
  v_approval jsonb := jsonb_build_object('reason', 'owner_approved_test_data_wipe', 'approved', '2026-12-04',
    'migration', '20261206120000_wipe_flagged_test_customers');
BEGIN
  -- 1. Ägarkontroll.
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND NOT coalesce((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false) THEN
    RAISE EXCEPTION 'test_customer_wipe_owner_required' USING ERRCODE = '42501';
  END IF;

  -- 2. Målmängd = exakt lista (ägarbeslut 2026-12-05: alla kunder i produktion är testdata).
  --    Ingen annan kund får finnas i databasen; listan måste ha exakt p_expected_count kunder.
  IF cardinality(v_expected) <> p_expected_count THEN
    RAISE EXCEPTION 'test_customer_wipe_expected_list_invalid';
  END IF;
  PERFORM 1 FROM public.customers FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.customers WHERE id <> ALL (v_expected)) THEN
    RAISE EXCEPTION 'test_customer_wipe_unlisted_customer_exists'
      USING DETAIL = format('unlisted=%s', (SELECT count(*) FROM public.customers WHERE id <> ALL (v_expected)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customers) THEN
    RETURN jsonb_build_object('noop', true, 'reason', 'no_customers');
  END IF;
  IF (SELECT count(*) FROM public.customers) <> p_expected_count THEN
    RAISE EXCEPTION 'test_customer_wipe_target_count_mismatch'
      USING DETAIL = format('present=%s expected=%s', (SELECT count(*) FROM public.customers), p_expected_count);
  END IF;
  IF EXISTS (SELECT 1 FROM public.customers c WHERE c.company_id IS DISTINCT FROM (p_expected_customers ->> c.id::text)::uuid) THEN
    RAISE EXCEPTION 'test_customer_wipe_company_mismatch';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_sanctioned_customer_ids) s WHERE s <> ALL (v_expected)) THEN
    RAISE EXCEPTION 'test_customer_wipe_sanctioned_not_expected';
  END IF;
  -- Ägarbekräftade testkunder som saknar flaggan märks först, med revisionsrad via systemaktören.
  FOR r IN SELECT id, company_id FROM public.customers WHERE is_test_data IS NOT TRUE ORDER BY id LOOP
    UPDATE public.customers SET is_test_data = true WHERE id = r.id;
    INSERT INTO public.audit_logs (actor_user_id, actor_type, system_actor, company_id, entity_type, entity_id, action, old_values, new_values, metadata)
    VALUES (NULL, 'system', 'migration:20261206120000_wipe_flagged_test_customers', r.company_id, 'customer', r.id::text,
      'customer.test_data_confirmed', jsonb_build_object('is_test_data', false), jsonb_build_object('is_test_data', true),
      jsonb_build_object('reason', 'owner_confirmed_test_data', 'confirmed', '2026-12-05',
        'migration', '20261206120000_wipe_flagged_test_customers', 'run_id', v_run));
  END LOOP;
  SELECT coalesce(array_agg(id ORDER BY id), '{}') INTO v_targets FROM public.customers WHERE is_test_data IS TRUE;
  IF cardinality(v_targets) <> p_expected_count THEN
    RAISE EXCEPTION 'test_customer_wipe_target_not_flagged';
  END IF;

  -- Utgångsläge: triggertillstånd och andra kunders/bolags radantal.
  CREATE TEMP TABLE wipe_trigger_before ON COMMIT DROP AS
    SELECT tgrelid, tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal;

  -- 3. Radmängd.
  CREATE TEMP TABLE wipe_rows (rel regclass, k jsonb, depth int, PRIMARY KEY (rel, k)) ON COMMIT DROP;
  CREATE TEMP TABLE wipe_fk ON COMMIT DROP AS
    SELECT c.oid, c.conrelid AS child, c.confrelid AS parent,
      (SELECT string_agg(format('x.%I', a.attname), ',' ORDER BY k.o) FROM unnest(c.conkey) WITH ORDINALITY k(n, o)
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n) AS ccols,
      (SELECT string_agg(format('y.%I', a.attname), ',' ORDER BY k.o) FROM unnest(c.confkey) WITH ORDINALITY k(n, o)
         JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n) AS pcols,
      cardinality(c.conkey) AS ncols
    FROM pg_constraint c JOIN pg_class cc ON cc.oid = c.conrelid
    WHERE c.contype = 'f' AND c.conparentid = 0 AND cc.relkind IN ('r', 'p');
  CREATE TEMP TABLE wipe_key ON COMMIT DROP AS
    SELECT c.oid AS rel,
      coalesce((SELECT 'jsonb_build_object(' || string_agg(format('%L, %%1$s.%I', a.attname, a.attname), ', ' ORDER BY k.o) || ')'
         FROM pg_index i, unnest(i.indkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.n
         WHERE i.indrelid = c.oid AND i.indisprimary), 'jsonb_build_object(''ctid'', %1$s.ctid::text)') AS expr
    FROM pg_class c WHERE c.relkind IN ('r', 'p') AND c.relnamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace);

  INSERT INTO wipe_rows SELECT 'public.customers'::regclass, jsonb_build_object('id', id), 0 FROM unnest(v_targets) id;

  LOOP
    -- FK-hölje till fixpunkt.
    LOOP
      v_added := 0;
      FOR r IN SELECT f.*, kc.expr AS ckey, kp.expr AS pkey FROM wipe_fk f
               JOIN wipe_key kc ON kc.rel = f.child JOIN wipe_key kp ON kp.rel = f.parent
               WHERE f.parent IN (SELECT DISTINCT rel FROM wipe_rows) LOOP
        EXECUTE format('INSERT INTO wipe_rows SELECT %s, %s, %s FROM %s x WHERE (%s) IN (SELECT %s FROM %s y WHERE %s IN (SELECT k FROM wipe_rows WHERE rel = %s)) ON CONFLICT DO NOTHING',
          r.child::oid, format(r.ckey, 'x'), v_depth + 1, r.child::regclass, r.ccols, r.pcols, r.parent::regclass, format(r.pkey, 'y'), r.parent::oid);
        GET DIAGNOSTICS v_n = ROW_COUNT; v_added := v_added + v_n;
      END LOOP;
      v_depth := v_depth + 1;
      EXIT WHEN v_added = 0;
      IF v_depth > 64 THEN RAISE EXCEPTION 'test_customer_wipe_closure_unbounded'; END IF;
    END LOOP;
    v_sites := ARRAY(SELECT (k ->> 'id')::uuid FROM wipe_rows WHERE rel = 'public.customer_sites'::regclass);
    v_points := ARRAY(SELECT (k ->> 'id')::uuid FROM wipe_rows WHERE rel = 'public.metering_points'::regclass);
    v_root_ids := v_targets || v_sites || v_points;
    -- Namngivna icke-FK-referenser till rot-id.
    v_added := 0;
    FOREACH v_sql IN ARRAY p_nonfk_refs LOOP
      v_entry := string_to_array(v_sql, ':');
      IF to_regclass(v_entry[1]) IS NULL THEN RAISE EXCEPTION 'test_customer_wipe_nonfk_table_missing %', v_entry[1]; END IF;
      EXECUTE format('INSERT INTO wipe_rows SELECT %s, %s, %s FROM %s x WHERE x.%I::text = ANY ($1::text[]) %s ON CONFLICT DO NOTHING',
        v_entry[1]::regclass::oid, format((SELECT expr FROM wipe_key WHERE rel = v_entry[1]::regclass), 'x'), v_depth,
        v_entry[1]::regclass, v_entry[2],
        CASE WHEN v_entry[3] IS NULL THEN '' ELSE format('AND x.%I = ANY (%L::text[])', split_part(v_entry[3], '=', 1),
          '{' || replace(split_part(v_entry[3], '=', 2), '|', ',') || '}') END)
        USING v_root_ids;
      GET DIAGNOSTICS v_n = ROW_COUNT; v_added := v_added + v_n;
    END LOOP;
    EXIT WHEN v_added = 0;
  END LOOP;

  -- Ägarskap: ingen rad i mängden får peka på kund/anläggning/mätpunkt utanför mängden.
  FOR r IN SELECT f.*, kc.expr AS ckey FROM wipe_fk f JOIN wipe_key kc ON kc.rel = f.child
           WHERE f.parent IN ('public.customers'::regclass, 'public.customer_sites'::regclass, 'public.metering_points'::regclass)
             AND f.child IN (SELECT DISTINCT rel FROM wipe_rows) LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE %s IN (SELECT k FROM wipe_rows WHERE rel = %s) AND num_nonnulls(%s) = %s
                    AND (%s) NOT IN (SELECT %s FROM %s y WHERE y.id = ANY ($1))',
      r.child::regclass, format(r.ckey, 'x'), r.child::oid, r.ccols, r.ncols, r.ccols, r.pcols, r.parent::regclass, r.parent::regclass)
      INTO v_n USING v_root_ids;
    IF v_n > 0 THEN RAISE EXCEPTION 'test_customer_wipe_foreign_owner_reference %', r.child::regclass; END IF;
  END LOOP;
  FOR r IN SELECT DISTINCT w.rel, kc.expr FROM wipe_rows w JOIN wipe_key kc ON kc.rel = w.rel
           JOIN pg_attribute a ON a.attrelid = w.rel AND a.attname = 'company_id' AND NOT a.attisdropped LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE %s IN (SELECT k FROM wipe_rows WHERE rel = %s) AND x.company_id IS NOT NULL AND x.company_id::uuid <> ALL ($1)',
      r.rel, format(r.expr, 'x'), r.rel::oid) INTO v_n USING v_companies;
    IF v_n > 0 THEN RAISE EXCEPTION 'test_customer_wipe_foreign_company_row %', r.rel; END IF;
  END LOOP;

  -- Retained tables may never be in the deletion set.
  IF EXISTS (SELECT 1 FROM wipe_rows WHERE rel::text = ANY (p_retained_tables) OR rel = ANY (ARRAY(SELECT to_regclass(t) FROM unnest(p_retained_tables) t))) THEN
    RAISE EXCEPTION 'test_customer_wipe_retained_table_in_set';
  END IF;

  -- Andra kunders radantal per tabell (alla FK till rötterna), före.
  CREATE TEMP TABLE wipe_other_counts (fk oid PRIMARY KEY, before bigint, after bigint) ON COMMIT DROP;
  FOR r IN SELECT * FROM wipe_fk WHERE parent IN ('public.customers'::regclass, 'public.customer_sites'::regclass, 'public.metering_points'::regclass) LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE num_nonnulls(%s) = %s AND (%s) NOT IN (SELECT %s FROM %s y WHERE y.id = ANY ($1))',
      r.child::regclass, r.ccols, r.ncols, r.ccols, r.pcols, r.parent::regclass) INTO v_n USING v_root_ids;
    INSERT INTO wipe_other_counts VALUES (r.oid, v_n, NULL);
  END LOOP;

  -- 4. Köa lagringsobjekt.
  FOREACH v_sql IN ARRAY p_storage_refs LOOP
    v_entry := string_to_array(v_sql, ':');
    IF NOT EXISTS (SELECT 1 FROM wipe_rows WHERE rel = to_regclass(v_entry[1])) THEN CONTINUE; END IF;
    EXECUTE format('INSERT INTO gridex_private.customer_test_wipe_storage_queue_v1 (run_id, company_id, source_table, source_key, bucket, storage_path)
                    SELECT $1, %s, %L, %s, %s, x.%I FROM %s x WHERE %s IN (SELECT k FROM wipe_rows WHERE rel = %s)
                    AND nullif(x.%I, %L) IS NOT NULL AND %s IS NOT NULL ON CONFLICT DO NOTHING',
      CASE WHEN EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v_entry[1]::regclass AND attname = 'company_id') THEN 'x.company_id::uuid' ELSE 'NULL::uuid' END,
      v_entry[1], format((SELECT expr FROM wipe_key WHERE rel = v_entry[1]::regclass), 'x'),
      CASE WHEN left(v_entry[2], 1) IN ('''', '(') THEN v_entry[2] ELSE format('x.%I', v_entry[2]) END,
      v_entry[3], v_entry[1]::regclass, format((SELECT expr FROM wipe_key WHERE rel = v_entry[1]::regclass), 'x'), v_entry[1]::regclass::oid,
      v_entry[3], '', CASE WHEN left(v_entry[2], 1) IN ('''', '(') THEN v_entry[2] ELSE format('x.%I', v_entry[2]) END)
      USING v_run;
  END LOOP;

  -- Revisionsrad per kund (bara id och antal; ingen radkopia).
  INSERT INTO public.audit_logs (actor_user_id, actor_type, system_actor, company_id, entity_type, entity_id, action, metadata)
  SELECT NULL, 'system', 'migration:20261206120000_wipe_flagged_test_customers', c.company_id, 'customer', c.id::text, 'customer.test_wipe_purged',
    v_approval || jsonb_build_object('run_id', v_run,
      'sanctioned', c.id = ANY (p_sanctioned_customer_ids), 'rows_in_scope', (SELECT count(*) FROM wipe_rows))
  FROM public.customers c WHERE c.id = ANY (v_targets);

  -- 5. Lyft namngivna spärrar.
  FOREACH v_sql IN ARRAY p_guard_triggers LOOP
    v_entry := string_to_array(v_sql, ':');
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass(v_entry[1]) AND tgname = v_entry[2] AND tgenabled = 'O' AND NOT tgisinternal) THEN
      RAISE EXCEPTION 'test_customer_wipe_guard_trigger_not_enabled %', v_sql;
    END IF;
    EXECUTE format('ALTER TABLE %s DISABLE TRIGGER %I', v_entry[1]::regclass, v_entry[2]);
  END LOOP;

  -- Radera löv först (djupast först); FK-ordning löses genom upprepning, aldrig genom CASCADE-DDL.
  SELECT count(*) INTO v_left FROM wipe_rows;
  FOR v_pass IN 1..64 LOOP
    v_progress := false;
    FOR r IN SELECT w.rel, max(w.depth) AS d, kc.expr FROM wipe_rows w JOIN wipe_key kc ON kc.rel = w.rel
             WHERE NOT (w.rel = 'public.customers'::regclass AND (w.k ->> 'id')::uuid = ANY (p_sanctioned_customer_ids))
             GROUP BY w.rel, kc.expr ORDER BY 2 DESC, 1 LOOP
      BEGIN
        EXECUTE format('DELETE FROM %s x WHERE %s IN (SELECT k FROM wipe_rows WHERE rel = %s AND NOT (rel = %s AND (k ->> %L)::uuid = ANY ($1)))',
          r.rel, format(r.expr, 'x'), r.rel::oid, 'public.customers'::regclass::oid, 'id') USING p_sanctioned_customer_ids;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n > 0 THEN
          v_progress := true;
          v_counts := jsonb_set(v_counts, ARRAY[r.rel::text], to_jsonb(coalesce((v_counts ->> r.rel::text)::bigint, 0) + v_n));
        END IF;
      EXCEPTION WHEN foreign_key_violation THEN NULL;
      END;
    END LOOP;
    -- Rader som fortfarande finns.
    v_left := 0;
    FOR r IN SELECT DISTINCT w.rel, kc.expr FROM wipe_rows w JOIN wipe_key kc ON kc.rel = w.rel LOOP
      EXECUTE format('SELECT count(*) FROM %s x WHERE %s IN (SELECT k FROM wipe_rows WHERE rel = %s)', r.rel, format(r.expr, 'x'), r.rel::oid) INTO v_n;
      v_left := v_left + v_n;
    END LOOP;
    EXIT WHEN v_left <= cardinality(p_sanctioned_customer_ids) OR NOT v_progress;
  END LOOP;

  -- 6. Sanktionerad väg för kvarvarande rotrad(er).
  IF cardinality(p_sanctioned_customer_ids) > 0 THEN
    v_saved_claims := current_setting('request.jwt.claims', true);
    PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
    FOR r IN SELECT id, company_id FROM public.customers WHERE id = ANY (p_sanctioned_customer_ids) LOOP
      -- Funktionen kräver ett aktörs-uuid. Ingen användare utför åtgärden: ett slumpat uuid som inte
      -- finns i auth.users skickas och funktionens revisionsrad skrivs om i samma transaktion till
      -- systemaktören (actor_user_id NULL). Uuid:t blir aldrig synligt efter commit.
      LOOP
        v_placeholder := gen_random_uuid();
        EXIT WHEN NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_placeholder);
      END LOOP;
      PERFORM public.gridex_delete_test_customer_v1(r.company_id, r.id, v_placeholder);
      UPDATE public.audit_logs
      SET actor_user_id = NULL, actor_type = 'system', system_actor = 'migration:20261206120000_wipe_flagged_test_customers',
          metadata = coalesce(metadata, '{}'::jsonb) || v_approval || jsonb_build_object('run_id', v_run)
      WHERE actor_user_id = v_placeholder AND entity_id = r.id::text AND action = 'customer.deleted_test';
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 OR EXISTS (SELECT 1 FROM public.audit_logs WHERE actor_user_id = v_placeholder) THEN
        RAISE EXCEPTION 'test_customer_wipe_sanctioned_audit_actor_unresolved';
      END IF;
      v_counts := jsonb_set(v_counts, '{public.customers}', to_jsonb(coalesce((v_counts ->> 'public.customers')::bigint, 0) + 1));
    END LOOP;
    PERFORM set_config('request.jwt.claims', coalesce(v_saved_claims, ''), true);
  END IF;

  -- Slå på spärrarna igen.
  FOREACH v_sql IN ARRAY p_guard_triggers LOOP
    v_entry := string_to_array(v_sql, ':');
    EXECUTE format('ALTER TABLE %s ENABLE TRIGGER %I', v_entry[1]::regclass, v_entry[2]);
  END LOOP;

  -- 7. Verifiering.
  FOR r IN SELECT DISTINCT w.rel, kc.expr FROM wipe_rows w JOIN wipe_key kc ON kc.rel = w.rel LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE %s IN (SELECT k FROM wipe_rows WHERE rel = %s)', r.rel, format(r.expr, 'x'), r.rel::oid) INTO v_n;
    IF v_n > 0 THEN RAISE EXCEPTION 'test_customer_wipe_rows_remaining % %', r.rel, v_n; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM unnest(p_guard_triggers) g
             WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = to_regclass(split_part(g, ':', 1)) AND t.tgname = split_part(g, ':', 2) AND t.tgenabled = 'O')) THEN
    RAISE EXCEPTION 'test_customer_wipe_guard_not_reenabled';
  END IF;
  IF EXISTS (SELECT 1 FROM wipe_trigger_before b JOIN pg_trigger t ON t.tgrelid = b.tgrelid AND t.tgname = b.tgname WHERE t.tgenabled <> b.tgenabled)
     OR EXISTS (SELECT 1 FROM wipe_trigger_before b WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = b.tgrelid AND t.tgname = b.tgname))
     OR (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal) <> (SELECT count(*) FROM wipe_trigger_before) THEN
    RAISE EXCEPTION 'test_customer_wipe_trigger_state_changed';
  END IF;
  FOR r IN SELECT o.*, f.child, f.parent, f.ccols, f.pcols, f.ncols FROM wipe_other_counts o JOIN wipe_fk f ON f.oid = o.fk LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE num_nonnulls(%s) = %s AND (%s) NOT IN (SELECT %s FROM %s y WHERE y.id = ANY ($1))',
      r.child::regclass, r.ccols, r.ncols, r.ccols, r.pcols, r.parent::regclass) INTO v_n USING v_root_ids;
    IF v_n <> r.before THEN RAISE EXCEPTION 'test_customer_wipe_other_customer_rows_changed %', r.child::regclass; END IF;
  END LOOP;
  -- Katalogdriven referenskontroll: varje uuid-kolumn och textkolumn som heter *id i alla användartabeller.
  FOR r IN SELECT a.attrelid::regclass AS rel, a.attname, a.atttypid
           FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
           WHERE c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
             AND c.relnamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace, 'pg_toast'::regnamespace)
             AND c.relnamespace::regnamespace::text NOT IN ('auth', 'storage', 'vault', 'supabase_migrations', 'realtime', 'net', 'cron', 'extensions', 'graphql', 'pgsodium', 'supabase_functions')
             AND c.relpersistence = 'p' AND NOT c.relispartition
             AND (a.atttypid = 'uuid'::regtype OR (a.atttypid = 'text'::regtype AND a.attname ~ 'id$'))
             AND NOT (c.oid = ANY (ARRAY(SELECT to_regclass(t) FROM unnest(p_retained_tables) t)))
             AND c.oid <> 'gridex_private.customer_test_wipe_storage_queue_v1'::regclass LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %I::text = ANY ($1::text[])', r.rel, r.attname) INTO v_n USING v_root_ids::text[];
    IF v_n > 0 THEN RAISE EXCEPTION 'test_customer_wipe_reference_remaining %.%', r.rel, r.attname; END IF;
  END LOOP;

  -- Föräldralösa lagringsobjekt (ägarbeslut 2026-12-05): objekt i p_orphan_buckets som ingen kvarvarande
  -- rad refererar (någon sökvägskolumn i något användarschema) köas. Första sökvägssegmentet måste vara
  -- ett av målbolagens id; annars avbrott. SQL läser bara storage.objects, raderar aldrig där.
  IF cardinality(p_orphan_buckets) > 0 THEN
    CREATE TEMP TABLE wipe_orphans ON COMMIT DROP AS
      SELECT o.bucket_id AS bucket, o.name AS path FROM storage.objects o
      WHERE o.bucket_id = ANY (p_orphan_buckets)
        AND NOT EXISTS (SELECT 1 FROM gridex_private.customer_test_wipe_storage_queue_v1 q WHERE q.run_id = v_run AND q.bucket = o.bucket_id AND q.storage_path = o.name);
    FOR r IN SELECT a.attrelid::regclass AS rel, a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
             WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped
               AND a.atttypid = 'text'::regtype AND a.attname ~ '(path|file_name|object_name|storage_key)$'
               AND c.relnamespace::regnamespace::text NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'storage', 'auth', 'vault', 'supabase_migrations')
               AND c.relpersistence = 'p' AND c.oid <> 'gridex_private.customer_test_wipe_storage_queue_v1'::regclass LOOP
      EXECUTE format('DELETE FROM wipe_orphans w WHERE EXISTS (SELECT 1 FROM %s x WHERE x.%I = w.path)', r.rel, r.attname);
    END LOOP;
    IF EXISTS (SELECT 1 FROM wipe_orphans WHERE split_part(path, '/', 1) <> ALL (v_companies::text[])) THEN
      RAISE EXCEPTION 'test_customer_wipe_orphan_unattributed'
        USING DETAIL = format('objects=%s', (SELECT count(*) FROM wipe_orphans WHERE split_part(path, '/', 1) <> ALL (v_companies::text[])));
    END IF;
    INSERT INTO gridex_private.customer_test_wipe_storage_queue_v1 (run_id, company_id, source_table, source_key, bucket, storage_path)
    SELECT v_run, split_part(path, '/', 1)::uuid, 'storage.objects:orphan', jsonb_build_object('orphan', true), bucket, path
    FROM wipe_orphans ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('storage_orphans_queued', v_n);
    DROP TABLE wipe_orphans;
  END IF;

  -- Valfri PII-maskning i bevarade revisionsrader (AV tills ägaren beslutar).
  IF p_mask_audit_pii THEN
    UPDATE public.audit_logs
    SET old_values = pg_temp.gridex_mask_pii_jsonb_v1(old_values), new_values = pg_temp.gridex_mask_pii_jsonb_v1(new_values)
    WHERE (entity_id = ANY (v_root_ids::text[]) OR resource_id = ANY (v_root_ids::text[]))
      AND (old_values IS DISTINCT FROM pg_temp.gridex_mask_pii_jsonb_v1(old_values)
        OR new_values IS DISTINCT FROM pg_temp.gridex_mask_pii_jsonb_v1(new_values));
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('audit_logs_masked', v_n);
    IF to_regclass('public.masterdata_audit_log') IS NOT NULL THEN
      EXECUTE 'UPDATE public.masterdata_audit_log SET old_data = pg_temp.gridex_mask_pii_jsonb_v1(old_data),
          new_data = pg_temp.gridex_mask_pii_jsonb_v1(new_data)
        WHERE entity_id = ANY ($1) AND (old_data IS DISTINCT FROM pg_temp.gridex_mask_pii_jsonb_v1(old_data)
          OR new_data IS DISTINCT FROM pg_temp.gridex_mask_pii_jsonb_v1(new_data))' USING v_root_ids;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_counts := v_counts || jsonb_build_object('masterdata_audit_log_masked', v_n);
    END IF;
  END IF;

  v_result := v_approval || jsonb_build_object('noop', false, 'run_id', v_run, 'customers', cardinality(v_targets),
    'customer_ids', to_jsonb(v_targets), 'site_ids', to_jsonb(v_sites), 'metering_point_ids', to_jsonb(v_points),
    'audit_pii_masked', p_mask_audit_pii,
    'sites', cardinality(v_sites), 'metering_points', cardinality(v_points), 'deleted', v_counts,
    'storage_queued', (SELECT count(*) FROM gridex_private.customer_test_wipe_storage_queue_v1 WHERE run_id = v_run));
  INSERT INTO public.audit_logs (actor_user_id, actor_type, system_actor, entity_type, entity_id, action, metadata)
  VALUES (NULL, 'system', 'migration:20261206120000_wipe_flagged_test_customers', 'customer_test_wipe', v_run::text, 'customer.test_wipe_completed', v_result);
  DROP TABLE wipe_rows, wipe_fk, wipe_key, wipe_other_counts, wipe_trigger_before;
  RETURN v_result;
END
$wipe$;

SELECT pg_temp.gridex_wipe_flagged_test_customers_v1(
  p_expected_customers => '{
    "b5daaa10-35a9-4158-b6e9-c0de9de1d4ae": "1858cc1f-0aac-4289-a2eb-6ec87bc9ddff",
    "e78a0182-c367-4f09-b80d-0943dc67a8f8": "1858cc1f-0aac-4289-a2eb-6ec87bc9ddff",
    "c11b4314-df52-4cc0-a69c-cf15e177c9ff": "1858cc1f-0aac-4289-a2eb-6ec87bc9ddff",
    "423929a5-8ab5-468b-add4-8d107380ee29": "b3ad1bf6-fa45-41a6-8054-2e0862e82aca",
    "69169d00-334e-41a5-aaf5-165bdd8a7fe8": "b3ad1bf6-fa45-41a6-8054-2e0862e82aca",
    "0afaf6aa-2680-490f-96de-13b5830bbbfd": "b3ad1bf6-fa45-41a6-8054-2e0862e82aca",
    "35a680a6-1e36-4a80-8dbb-7f1a730ef994": "b3ad1bf6-fa45-41a6-8054-2e0862e82aca",
    "ed7bcf3b-7406-4414-a42d-e87f5d7ac60d": "cc889956-e838-4e0b-9733-8ae58551160d"
  }'::jsonb,
  p_expected_count => 8,
  p_sanctioned_customer_ids => ARRAY['0afaf6aa-2680-490f-96de-13b5830bbbfd']::uuid[],
  p_guard_triggers => ARRAY[
    'public.contract_price_snapshots:gridex_contract_price_snapshots_immutable_tg',
    'public.customer_addresses:zz_record_retention_target',
    'public.customer_billing_profile_revisions:customer_billing_profile_revisions_no_update',
    'public.customer_contract_documents:customer_contract_documents_immutable',
    'public.customer_contract_documents:zz_record_retention_target',
    'public.customer_contracts:customer_contracts_lock_signed',
    'public.customer_contracts:zz_record_retention_target',
    'public.customer_invoices:invoice_file_capture_ref_guard',
    'public.customer_invoices:invoice_group_draft_write_guard',
    'public.customer_invoices:price_series_draft_write_guard',
    'public.customer_invoices:zz_finance_retention_target',
    'public.customer_legal_acceptances:customer_legal_acceptances_immutable_update',
    'public.customer_legal_acceptances:zz_record_retention_target',
    'public.customer_onboarding_legal_snapshots:customer_onboarding_legal_snapshots_immutable_tg',
    'public.customer_onboarding_legal_snapshots:zz_record_retention_target',
    'public.customer_portal_api_access_logs:zz_record_retention_target',
    'public.domain_events:zz_record_retention_target',
    'public.customer_contract_signature_requests:zz_record_retention_target',
    'gridex_utilts_issuer.source_admissions:immutable_update_delete',
    'public.grid_owner_information_requests:gridex_manual_request_provenance_v1'
  ]::text[],
  p_nonfk_refs => ARRAY[
    'public.platform_usage_events:customer_id',
    'public.customer_consumption_cache_revisions:customer_id',
    'public.customer_portal_write_idempotency:customer_id',
    'public.platform_reconciliation_findings:entity_id',
    'public.data_quality_issues:entity_id',
    'public.customer_portal_api_access_logs:external_customer_id',
    'public.customer_portal_identities:external_customer_id',
    'public.domain_events:aggregate_id',
    'public.communication_logs:site_id',
    'public.customer_authorization_documents:site_id',
    'public.customer_info_requests:site_id',
    'public.customer_operation_tasks:site_id',
    'public.power_of_attorney_scopes:site_id',
    'public.powers_of_attorney:site_id',
    'public.customer_contracts:site_id',
    'public.canonical_energy_flow_events:site_id',
    'public.normalized_metering_values:site_id',
    'public.metering_points:customer_site_id'
  ]::text[],
  p_storage_refs => ARRAY[
    'public.customer_authorization_documents:storage_bucket:file_path',
    'public.customer_contract_documents:storage_bucket:storage_path',
    'public.powers_of_attorney:''customer-documents'':document_path',
    'public.customer_invoices:(x.metadata->>''bucket''):pdf_path',
    'public.customer_invoice_documents:(coalesce(x.storage_bucket, x.metadata->>''bucket'')):file_path'
  ]::text[],
  p_retained_tables => ARRAY['public.audit_logs', 'public.masterdata_audit_log', 'public.canonical_audit_events', 'gridex_correction_process.facts']::text[],
  p_orphan_buckets => ARRAY['customer-contract-documents']::text[],
  p_mask_audit_pii => false
);

DROP FUNCTION pg_temp.gridex_wipe_flagged_test_customers_v1(jsonb, integer, uuid[], text[], text[], text[], text[], text[], boolean);
DROP FUNCTION pg_temp.gridex_mask_pii_jsonb_v1(jsonb);
