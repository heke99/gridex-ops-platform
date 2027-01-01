-- r443: R19. Svepning för skyddade kunder. Körs i en engångsdatabas (PGlite i
-- ediel-r443-protected-catalogue.test.ts, eller psql mot en egen container), aldrig mot en delad databas:
-- den tar bort värdespärrar och triggrar för att kunna skriva en rad i varje tabell.
--
-- Två kunder i samma bolag får en rad i varje tabell med en egen märkning i varje kolumn som kan
-- bära namn, personnummer, adress, e-post eller telefon. Den ena kunden är skyddad. Därefter läses
-- varje läsbar tabell, vy och funktion som vanlig medarbetare och som behörig handläggare.
SET row_security = on;
SET session_replication_role = replica;
CREATE SCHEMA sweep;
CREATE TABLE sweep.result (reader text, kind text, name text, protected_hit boolean, neighbour_hit boolean, error text, answered boolean);
CREATE TABLE sweep.fill_error (name text, who text, error text);
CREATE TABLE sweep.allowed (rel oid, col text, value text, PRIMARY KEY (rel, col));

CREATE FUNCTION sweep.id(who text, what text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(who || ':' || what)::uuid $$;
CREATE FUNCTION sweep.marker(who text) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT format('ZQ%1$s-namn ZQ%1$s-19%2$s-%3$s ZQ%1$s-gatan 1 zq%1$s@example.invalid ZQ%1$s-070%2$s', who, CASE who WHEN 'skyddad' THEN '121212' ELSE '131313' END, CASE who WHEN 'skyddad' THEN '1212' ELSE '1313' END) $$;
/** The table a column points at when there is no foreign key. */
CREATE FUNCTION sweep.target(col text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE
  WHEN col ~ '(^|_)customer_id$|^p_customer$' AND col !~ '^(p_)?external' THEN 'customers'
  WHEN col ~ '(^|_)site_id$' THEN 'customer_sites'
  WHEN col ~ '(^|_)metering_point_id$|(^|_)point_id$' THEN 'metering_points'
  WHEN col ~ '(^|_)contract_id$' THEN 'customer_contracts'
  WHEN col ~ '(^|_)(power_of_attorney|poa)_id$' THEN 'powers_of_attorney'
  WHEN col ~ '(^|_)switch_request_id$' THEN 'supplier_switch_requests'
  WHEN col ~ '(^|_)grid_owner_data_request_id$|^source_request_id$|^p_request$' THEN 'grid_owner_data_requests'
  WHEN col ~ '(^|_)grid_owner_information_request_id$' THEN 'grid_owner_information_requests'
  WHEN col ~ '(^|_)info_request_id$' THEN 'customer_info_requests'
  WHEN col ~ '(^|_)outbound_request_id$|outbox_message' THEN 'outbound_requests'
  WHEN col ~ '^(ediel|source|related|source_ediel|utilts|z1[0-9]|inbound_z04|outbound_z03|original|ack|aperak|contrl|last|new)_message_id$|^message_id$' THEN 'ediel_messages'
  WHEN col ~ '(^|_)(authorization_document|document)_id$' THEN 'customer_authorization_documents'
  WHEN col ~ '(^|_)case_id$' THEN 'customer_cases'
  WHEN col ~ '(^|_)application_id$' THEN 'website_customer_applications'
  WHEN col ~ '(^|_)billing_underlay_id$' THEN 'billing_underlays'
  WHEN col ~ '(^|_)invoice_id$' THEN 'customer_invoices'
  WHEN col ~ '(^|_)pricing_run_id$' THEN 'pricing_runs'
  WHEN col ~ '(^|_)supply_period_id$' THEN 'customer_supply_periods'
  WHEN col ~ '(^|_)permission_id$' THEN 'metering_permissions'
  WHEN col ~ '(^|_)communication_log_id$' THEN 'communication_logs'
  WHEN col ~ '^(p_)?artifact_id$' THEN 'artifacts'
  WHEN col ~ '^(entity|record|subject|aggregate|canonical|business_object|target|source|scope)_id$' THEN 'customers' END $$;

CREATE FUNCTION sweep.prepare() RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.oid, format('%I.%I', n.nspname, c.relname) AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND (n.nspname = 'public' OR n.nspname LIKE 'gridex%') LOOP
    BEGIN EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER', r.rel); EXCEPTION WHEN OTHERS THEN NULL; END;
  END LOOP;
  -- The first value a check allows is used for that column; then the checks are dropped.
  INSERT INTO sweep.allowed SELECT k.conrelid, a.attname, min((regexp_match(pg_get_constraintdef(k.oid), '''([^'']+)''::text'))[1])
    FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace JOIN pg_attribute a ON a.attrelid = k.conrelid AND k.conkey = ARRAY[a.attnum]
    WHERE k.contype = 'c' AND (n.nspname = 'public' OR n.nspname LIKE 'gridex%') AND pg_get_constraintdef(k.oid) ~ '= ANY|= ''' GROUP BY 1, 2;
  FOR r IN SELECT k.conname, k.conrelid::regclass::text AS rel FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace
    WHERE k.contype IN ('c', 'x') AND k.conrelid <> 0 AND (n.nspname = 'public' OR n.nspname LIKE 'gridex%') LOOP
    BEGIN EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I CASCADE', r.rel, r.conname); EXCEPTION WHEN OTHERS THEN NULL; END;
  END LOOP;
  FOR r IN SELECT i.indexrelid::regclass::text AS name FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE i.indisunique AND NOT i.indisprimary AND (n.nspname = 'public' OR n.nspname LIKE 'gridex%') AND NOT EXISTS (SELECT FROM pg_constraint k WHERE k.conindid = i.indexrelid) LOOP
    BEGIN EXECUTE 'DROP INDEX ' || r.name; EXCEPTION WHEN OTHERS THEN NULL; END;
  END LOOP;
END $$;

/** With p_loose only messages and what is read out of them, without any link at all. */
/** One row per table. With p_unowned the customer columns are empty and only the other links lead to the customer. */
CREATE FUNCTION sweep.fill(who text, p_unowned boolean, p_loose boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t record; c record; cols text; vals text; v text; goal text; linked boolean; owned boolean;
BEGIN
  FOR t IN SELECT k.oid, n.nspname, k.relname FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace
    WHERE k.relkind = 'r' AND (n.nspname = 'public' OR n.nspname LIKE 'gridex%')
      AND k.relname NOT IN ('customer_protected_identities', 'companies', 'user_profiles', 'company_memberships', 'admin_users', 'roles', 'permissions', 'role_permissions', 'user_roles', 'user_permissions', 'user_permission_overrides')
      AND (NOT p_loose OR n.nspname = 'public' AND k.relname IN ('ediel_messages', 'manual_inbound_messages', 'ediel_inbound_cases', 'ediel_business_errors', 'ediel_business_references',
        'ediel_masterdata_reconciliation_items', 'ediel_message_intents', 'ediel_energy_sharing_s_inbound', 'ediel_unresolved_items'))
    ORDER BY 2, 3 LOOP
    cols := ''; vals := ''; linked := false; owned := false;
    FOR c IN SELECT a.attname, a.attnotnull, a.atttypid, ty.typtype, ty.typcategory, format_type(a.atttypid, NULL) AS typ, a.atthasdef, a.attidentity,
        (SELECT f.relname FROM pg_constraint k JOIN pg_class f ON f.oid = k.confrelid WHERE k.conrelid = t.oid AND k.contype = 'f' AND a.attnum = ANY (k.conkey)
          AND f.relname <> 'companies' AND k.confkey[array_position(k.conkey, a.attnum)] = (SELECT attnum FROM pg_attribute WHERE attrelid = f.oid AND attname = 'id') LIMIT 1) AS fk,
        (SELECT w.value FROM sweep.allowed w WHERE w.rel = t.oid AND w.col = a.attname) AS allowed
      FROM pg_attribute a JOIN pg_type ty ON ty.oid = a.atttypid WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' ORDER BY a.attnum LOOP
      v := NULL; goal := coalesce(c.fk, sweep.target(c.attname));
      IF c.attidentity <> '' THEN CONTINUE; END IF;
      IF c.attname IN ('company_id', 'company', 'candidate_company_id', 'suggested_company_id', 'resolved_company_id', 'source_company_id', 'target_company_id') THEN v := quote_literal(sweep.id('x', 'company'));
      ELSIF c.typ = 'uuid' AND c.attname = 'id' THEN v := quote_literal(sweep.id(who, t.relname || CASE WHEN p_loose THEN '-3' WHEN p_unowned THEN '-2' ELSE '' END));
      ELSIF c.typ = 'uuid' AND c.attname ~ '(user_id|_by|actor_id|^user)$' THEN v := CASE WHEN c.attnotnull THEN quote_literal(sweep.id('x', 'other')) END;
      ELSIF goal = 'customers' AND c.attname ~ 'customer_id$' AND p_unowned THEN
        owned := true; IF c.attnotnull AND NOT p_loose THEN linked := false; EXIT; END IF;
      ELSIF p_loose AND c.typ = 'uuid' AND goal IS NOT NULL THEN
        v := CASE WHEN goal = 'ediel_messages' AND t.relname <> 'ediel_messages' AND c.attname IN ('ediel_message_id', 'source_message_id') THEN quote_literal(sweep.id(who, 'ediel_messages-3'))
          WHEN c.attnotnull THEN quote_literal(sweep.id(who, t.relname || c.attname || '-3')) END;
      ELSIF c.typ = 'uuid' AND goal IS NOT NULL AND NOT (goal = t.relname) THEN
        v := quote_literal(sweep.id(who, goal));
        linked := linked OR goal IN ('customer_sites', 'metering_points', 'customer_contracts', 'powers_of_attorney', 'supplier_switch_requests', 'grid_owner_data_requests', 'grid_owner_information_requests',
          'customer_info_requests', 'outbound_requests', 'ediel_messages', 'customer_authorization_documents', 'customer_cases', 'website_customer_applications', 'billing_underlays', 'customer_invoices');
      ELSIF c.typ = 'uuid' THEN v := CASE WHEN c.attnotnull AND NOT c.atthasdef THEN quote_literal(sweep.id(who, t.relname || c.attname || p_unowned)) END;
      ELSIF c.typ = 'uuid[]' THEN v := format('ARRAY[%L]::uuid[]', sweep.id(who, 'customers'));
      ELSIF c.typ = 'text' AND c.attname = 'entity_type' THEN v := '''customer''';
      ELSIF c.typ = 'text' AND c.attname ~ '^(entity|resource|subject|aggregate)_id$' THEN v := quote_literal(sweep.id(who, 'customers'));
      ELSIF c.allowed IS NOT NULL AND c.typ = 'text' THEN v := CASE WHEN c.attnotnull AND NOT c.atthasdef THEN quote_literal(c.allowed) END;
      ELSIF c.typ IN ('text', 'character varying') AND c.attname ~ '(_id|_status|_hash|_sha256|_type|_code|_key|_source|_version|_method|_by|_at|_kind)$|^(status|environment|direction|key|kind|locale|currency|version|priority|severity|channel|provider)$' THEN
        v := CASE WHEN c.attnotnull AND NOT c.atthasdef THEN quote_literal('x' || who || CASE WHEN p_loose THEN 'loose' ELSE p_unowned::text END) END;
      ELSIF c.typ IN ('text', 'character varying') THEN v := quote_literal(sweep.marker(who) || CASE WHEN p_loose THEN ' 3' WHEN p_unowned THEN ' 2' ELSE '' END);
      ELSIF c.typ = 'text[]' THEN v := format('ARRAY[%L]', sweep.marker(who));
      ELSIF c.typ IN ('jsonb', 'json') THEN v := quote_literal(jsonb_build_object('customer_name', sweep.marker(who), 'personal_number', sweep.marker(who), 'details', sweep.marker(who), 'technicalMessage', sweep.marker(who)));
      ELSIF c.typ = 'bytea' THEN v := format('convert_to(%L, ''UTF8'')', sweep.marker(who));
      ELSIF c.attnotnull AND NOT c.atthasdef THEN
        v := CASE c.typcategory WHEN 'D' THEN 'now()' WHEN 'N' THEN '1' WHEN 'B' THEN 'false' WHEN 'E' THEN (SELECT quote_literal(enumlabel) FROM pg_enum WHERE enumtypid = c.atttypid LIMIT 1)
          WHEN 'A' THEN '''{}''' WHEN 'I' THEN '''127.0.0.1''' WHEN 'R' THEN '''empty''' ELSE quote_literal('x') END;
      END IF;
      IF v IS NOT NULL THEN cols := cols || ', ' || quote_ident(c.attname); vals := vals || ', ' || v || CASE WHEN c.typcategory IN ('D', 'N', 'E', 'A', 'I', 'R', 'U') AND c.typ NOT IN ('uuid[]', 'text[]', 'bytea') THEN '::' || c.typ ELSE '' END; END IF;
    END LOOP;
    IF cols = '' OR (p_unowned AND NOT p_loose AND NOT (owned AND linked)) THEN CONTINUE; END IF;
    BEGIN EXECUTE format('INSERT INTO %I.%I (%s) VALUES (%s)', t.nspname, t.relname, substr(cols, 3), substr(vals, 3));
    EXCEPTION WHEN OTHERS THEN INSERT INTO sweep.fill_error VALUES (t.nspname || '.' || t.relname, who, SQLERRM); END;
  END LOOP;
END $$;

/** Everything the current role may read. Runs as the reader, so the rules of the database apply. */
CREATE FUNCTION sweep.read_relations(reader text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t record; s boolean; g boolean;
BEGIN
  FOR t IN SELECT c.oid, n.nspname, c.relname, c.relkind, (SELECT string_agg(quote_ident(a.attname), ', ') FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        AND has_column_privilege(c.oid, a.attnum, 'SELECT')) AS cols
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND (n.nspname = 'public' OR n.nspname LIKE 'gridex%')
      AND has_schema_privilege(n.oid, 'USAGE') AND has_any_column_privilege(c.oid, 'SELECT') ORDER BY 2, 3 LOOP
    BEGIN
      EXECUTE format('SELECT coalesce(bool_or(x::text ~* ''ZQskyddad''), false), coalesce(bool_or(x::text ~* ''ZQgranne''), false) FROM (SELECT %s FROM %I.%I) x', t.cols, t.nspname, t.relname) INTO s, g;
      -- Brevens enda synliga kolumner är id och company_id. Pröva även de verkliga rad-id:na.
      IF t.nspname = 'public' AND t.relname = 'manual_inbound_messages' THEN
        SELECT s OR EXISTS (SELECT FROM public.manual_inbound_messages WHERE id = sweep.id('skyddad', t.relname)),
               g OR EXISTS (SELECT FROM public.manual_inbound_messages WHERE id = sweep.id('granne', t.relname)) INTO s, g;
      END IF;
      INSERT INTO sweep.result VALUES (reader, CASE WHEN t.relkind = 'v' THEN 'view' ELSE 'table' END, t.nspname || '.' || t.relname, s, g, NULL, true);
    EXCEPTION WHEN OTHERS THEN INSERT INTO sweep.result VALUES (reader, CASE WHEN t.relkind = 'v' THEN 'view' ELSE 'table' END, t.nspname || '.' || t.relname, false, false, SQLERRM, false); END;
  END LOOP;
END $$;

/** Calls every function the current role may execute, for both customers. Every call is undone. */
CREATE FUNCTION sweep.read_functions(reader text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE f record; who text; args text; a record; v text; answer text; hit jsonb; failure text;
BEGIN
  FOR f IN SELECT p.oid, n.nspname, p.proname, p.pronargs, p.pronargdefaults, p.proargnames, p.proargtypes::oid[] AS types, p.oid::regprocedure::text AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.prokind = 'f' AND p.prorettype <> 'trigger'::regtype AND (n.nspname = 'public' OR n.nspname LIKE 'gridex%')
      AND has_schema_privilege(n.oid, 'USAGE') AND has_function_privilege(p.oid, 'EXECUTE') AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') ORDER BY 2, 3 LOOP
    hit := '{}'; failure := NULL;
    FOREACH who IN ARRAY ARRAY['skyddad', 'granne'] LOOP
      args := '';
      FOR i IN 0 .. f.pronargs - 1 LOOP
        v := NULL;
        SELECT format_type(f.types[i], NULL) AS typ, coalesce(f.proargnames[i + 1], '') AS name INTO a;
        IF a.typ = 'uuid' THEN v := quote_literal(CASE WHEN a.name ~ 'company|tenant' THEN sweep.id('x', 'company') WHEN a.name ~ 'actor|user' THEN sweep.id('x', reader)
            WHEN f.nspname = 'public' AND f.proname = 'gridex_read_manual_mail_v1' AND a.name = 'p_message_id' THEN sweep.id(who, 'manual_inbound_messages-whole')
            WHEN f.nspname = 'public' AND f.proname IN ('gridex_preview_mail_reply_v1','gridex_queue_mail_reply_v1') AND a.name = 'p_message' THEN sweep.id(who, 'manual_inbound_messages-whole')
            WHEN a.name = 'p_request_id' AND f.proname ~ 'switch' THEN sweep.id(who, 'supplier_switch_requests')
            WHEN a.name = 'p_case_id' AND f.proname ~ 'energy_sharing' THEN sweep.id(who, 'energy_sharing_cases')
            ELSE sweep.id(who, coalesce(sweep.target(a.name), sweep.target(regexp_replace(a.name, '^p_', '')), 'customers')) END) || '::uuid';
        ELSIF f.nspname = 'public' AND f.proname = 'gridex_read_manual_mail_v1' AND a.name = 'p_part' THEN
          v := 'NULL::integer'; -- Öppna själva brevet, inte en påhittad bilaga.
        ELSIF f.nspname = 'public' AND f.proname = 'gridex_case_overview_v1' AND a.name IN ('p_sources', 'p_filter', 'p_extra', 'p_offset') THEN
          v := CASE a.name WHEN 'p_sources' THEN '''{customer_operation_tasks,customer_info_requests,grid_owner_data_requests,grid_owner_information_requests,supplier_switch_requests,customer_cases,ediel_inbound_cases,customer_operation_events,customer_operation_jobs,outbound_requests}''::text[]'
            WHEN 'p_filter' THEN '''{"tab":"atgard"}''::jsonb' WHEN 'p_extra' THEN '''[]''::jsonb' ELSE '0' END;
        ELSIF i < f.pronargs - f.pronargdefaults THEN
          v := CASE WHEN a.typ = 'uuid[]' THEN format('ARRAY[%L, %L]::uuid[]', sweep.id(who, 'customers'), sweep.id(who, 'grid_owner_information_requests'))
            WHEN a.typ = 'jsonb' THEN quote_literal(jsonb_build_object('customer_id', sweep.id(who, 'customers'), 'contractId', sweep.id(who, 'customer_contracts'), 'supplyPeriodId', sweep.id(who, 'customer_supply_periods'), 'automation_key', who)) || '::jsonb'
            WHEN a.typ = 'text' THEN CASE WHEN a.name ~ 'environment' THEN '''test''' WHEN a.name ~ 'kind' THEN '''masterdata_declaration''' WHEN a.name = 'p_metering_point_id' THEN '''735999000000000001''' WHEN a.name = 'p_point_type' THEN '''uttag''' ELSE '''x''' END || '::text'
            WHEN a.typ = 'interval' THEN '''1 hour''::interval' WHEN a.name = 'p_share' THEN '0.5::numeric' WHEN a.typ ~ 'int|numeric|double' THEN '10::' || a.typ WHEN a.typ = 'boolean' THEN 'true' WHEN a.typ ~ 'date|timestamp' THEN 'now()::' || a.typ
            WHEN a.typ ~ '\[\]$' THEN '''{}''::' || a.typ ELSE 'NULL::' || a.typ END;
        END IF;
        IF v IS NULL THEN EXIT; END IF;
        args := args || ', ' || v;
      END LOOP;
      BEGIN
        EXECUTE format('SELECT string_agg(x::text, '' '') FROM %I.%I(%s) x', f.nspname, f.proname, substr(args, 3)) INTO answer;
        RAISE EXCEPTION USING ERRCODE = 'ZQ001', MESSAGE = coalesce(answer, '');
      EXCEPTION WHEN SQLSTATE 'ZQ001' THEN
        hit := hit || jsonb_build_object('answered', true, 's' || who, SQLERRM ~* 'ZQskyddad', 'g' || who, SQLERRM ~* 'ZQgranne');
      WHEN OTHERS THEN failure := coalesce(failure || ' / ', '') || who || ': ' || SQLERRM; hit := hit || jsonb_build_object('s' || who, SQLERRM ~* 'ZQskyddad'); END;
    END LOOP;
    INSERT INTO sweep.result VALUES (reader, 'function', f.nspname || '.' || f.sig,
      coalesce((hit ->> 'sskyddad')::boolean, false) OR coalesce((hit ->> 'sgranne')::boolean, false), coalesce((hit ->> 'ggranne')::boolean, false) OR coalesce((hit ->> 'gskyddad')::boolean, false), left(failure, 400), coalesce((hit ->> 'answered')::boolean, false));
  END LOOP;
END $$;

SELECT sweep.prepare();
INSERT INTO auth.users (id, email_confirmed_at) SELECT sweep.id('x', u), now() FROM unnest(ARRAY['ordinary', 'handler', 'other']) u;
INSERT INTO public.user_profiles (id, user_status) SELECT sweep.id('x', u), 'active' FROM unnest(ARRAY['ordinary', 'handler', 'other']) u;
INSERT INTO public.companies (id, name, status, lifecycle_status, is_active) VALUES (sweep.id('x', 'company'), 'Svepbolaget', 'active', 'active', true);
INSERT INTO public.company_memberships (company_id, user_id, membership_role, status, is_active, accepted_at)
  SELECT sweep.id('x', 'company'), sweep.id('x', u), 'admin', 'active', true, now() FROM unnest(ARRAY['ordinary', 'handler']) u;
INSERT INTO public.permissions (key, name, is_active) SELECT k, k, true FROM unnest(ARRAY['customers.read', 'customers.write', 'contracts.read', 'contracts.write', 'communication.read', 'communication.write', 'metering.read', 'metering.write',
  'switching.read', 'switching.write', 'billing_underlay.read', 'billing_underlay.export', 'audit.read', 'integrations.read', 'integrations.write', 'documents.read', 'poa.read', 'poa.write', 'reports.read', 'masterdata.read', 'masterdata.write', 'cases.read', 'cases.write',
  'customers.protected_identity.manage']) k ON CONFLICT DO NOTHING;
-- And every permission a row policy or a function asks for.
INSERT INTO public.permissions (key, name, is_active) SELECT DISTINCT m[1], m[1], true FROM (
    SELECT regexp_matches(pg_get_expr(polqual, polrelid), '''([a-z_]+\.[a-z_.]+)''', 'g') m FROM pg_policy WHERE pg_get_expr(polqual, polrelid) LIKE '%permission%'
    UNION ALL SELECT regexp_matches(prosrc, '''([a-z_]+\.[a-z_.]*(?:read|write|manage|view|export|review))''', 'g') FROM pg_proc WHERE prosrc LIKE '%has_company_permission%') x ON CONFLICT DO NOTHING;
INSERT INTO public.roles (id, key, name, scope) SELECT sweep.id('role', u), 'svep_' || u, u, 'company' FROM unnest(ARRAY['ordinary', 'handler']) u;
-- The ordinary member has every permission except the one for protected customers.
INSERT INTO public.role_permissions (role_id, role_key, permission_id, permission_key) SELECT sweep.id('role', u), 'svep_' || u, p.id, p.key FROM unnest(ARRAY['ordinary', 'handler']) u
  JOIN public.permissions p ON u = 'handler' OR p.key <> 'customers.protected_identity.manage';
INSERT INTO public.user_roles (user_id, company_id, role, role_id) SELECT sweep.id('x', u), sweep.id('x', 'company'), 'svep_' || u, sweep.id('role', u) FROM unnest(ARRAY['ordinary', 'handler']) u;
SELECT sweep.fill(who, unowned) FROM unnest(ARRAY['skyddad', 'granne']) who, unnest(ARRAY[false, true]) unowned;
SELECT sweep.fill(who, true, true) FROM unnest(ARRAY['skyddad', 'granne']) who;
-- Det första brevet för varje kund har ett aktivt delbeslut. Lägg också ett helt tilldelat brev utan delbeslut.
INSERT INTO public.manual_inbound_messages (id, company_id, customer_id, request_id, resolution_status, subject, from_email, body_text)
  SELECT sweep.id(who, 'manual_inbound_messages-whole'), sweep.id('x', 'company'), sweep.id(who, 'customers'),
    sweep.id(who, 'grid_owner_information_requests'), 'matched', sweep.marker(who), sweep.marker(who), sweep.marker(who) FROM unnest(ARRAY['skyddad', 'granne']) who;
-- Båda kundernas hela brev får ett eget märkt svar. Ingen arbetare körs i engångsdatabasen.
UPDATE public.manual_email_outbox q SET recipient_resolution = q.recipient_resolution || jsonb_build_object(
  'mail_reply', jsonb_build_object('message_id',sweep.id(who, 'manual_inbound_messages-whole'))),
  request_id = sweep.id(who, 'grid_owner_information_requests'), body_text = sweep.marker(who)
FROM unnest(ARRAY['skyddad','granne']) who WHERE q.id = sweep.id(who, 'manual_email_outbox');
INSERT INTO public.customer_protected_identities (company_id, customer_id, evidence_reference, evidence_date, registered_by)
  VALUES (sweep.id('x', 'company'), sweep.id('skyddad', 'customers'), 'U-1', '2026-12-01', sweep.id('x', 'handler'));
-- States some functions ask for before they answer.
UPDATE public.powers_of_attorney SET status = 'signed', valid_to = current_date + 10;
UPDATE public.customers SET merged_into_customer_id = NULL, external_customer_id = NULL, status = 'active';
DO $$ DECLARE t text; BEGIN FOR t IN SELECT format('%I.%I', n.nspname, c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND c.relname ~ 'tombstone' LOOP EXECUTE 'DELETE FROM ' || t; END LOOP; END $$;
UPDATE public.domain_events SET source = 'facility_lookup_edifact_dispatch', event_type = 'facility_lookup.edifact_blocked';
UPDATE gridex_supply_rescission.artifacts a SET selector = jsonb_build_object('supplyPeriodId', sweep.id(w, 'customer_supply_periods')) FROM unnest(ARRAY['skyddad', 'granne']) w WHERE a.source_reference ~* ('ZQ' || w);
UPDATE gridex_e66_intake.work w SET environment = 'test', phase = 'readiness', source_id = sweep.id(k, 'ediel_messages'), payload_sha256 = k, reception_id = sweep.id(k, 'receptions') FROM unnest(ARRAY['skyddad', 'granne']) k WHERE w.payload_sha256 = 'x' || k || 'false';
CREATE TABLE sweep.binding AS SELECT * FROM gridex_e66_intake.customer_import_binding WHERE false;
INSERT INTO sweep.binding (source_id, company_id, environment, request_id, customer_id, source_hash)
  SELECT sweep.id(k, 'ediel_messages'), sweep.id('x', 'company'), 'test', sweep.id(k, 'grid_owner_data_requests'), sweep.id(k, 'customers'), k FROM unnest(ARRAY['skyddad', 'granne']) k;
CREATE OR REPLACE VIEW gridex_e66_intake.customer_import_binding AS SELECT * FROM sweep.binding;
UPDATE gridex_ediel_inbound_receptions.receptions r SET id = sweep.id(k, 'receptions'), environment = 'test', source_message_id = sweep.id(k, 'ediel_messages'), canonical_payload_hash = k, classification = 'first_reception' FROM unnest(ARRAY['skyddad', 'granne']) k WHERE r.canonical_payload_hash = 'x' || k || 'false';
UPDATE public.ediel_messages m SET environment = 'test', immutable_payload_hash = k, direction = 'inbound', message_family = 'UTILTS', message_code = 'E66' FROM unnest(ARRAY['skyddad', 'granne']) k WHERE m.id = sweep.id(k, 'ediel_messages');
UPDATE public.grid_owner_data_requests SET status = 'received';
UPDATE public.supplier_switch_requests r SET automation_key = k, status = 'queued' FROM unnest(ARRAY['skyddad', 'granne']) k WHERE r.id = sweep.id(k, 'supplier_switch_requests');
SET session_replication_role = origin;

-- Återställ journalens ordinarie skapande av request_id efter provraderna.
ALTER TABLE public.audit_logs ENABLE TRIGGER audit_logs_normalize_context_v1;
GRANT USAGE ON SCHEMA sweep, auth TO authenticated, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA sweep TO authenticated, anon;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA sweep TO authenticated, anon;
CREATE FUNCTION sweep.sign_in(who text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object('sub', sweep.id('x', who), 'role', 'authenticated')::text, false), set_config('request.jwt.claim.sub', sweep.id('x', who)::text, false), set_config('request.jwt.claim.role', 'authenticated', false) $$;
