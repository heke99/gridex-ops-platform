-- Radera testkunder fullständigt. Ägarbeslut 2026-12-06: "Radera allting och inget behövs finnas i
-- revisionsloggen. Maskera inte uppgifter där heller." ALLA 8 kunder i produktion (bolagen b3ad, 1858,
-- cc88) är testdata och raderas helt, tillsammans med deras anläggningar, mätpunkter och alla barnrader.
-- Finns någon kund utanför listan, saknas en listad kund eller stämmer inte bolaget avbryts allt.
-- De två listade kunderna utan is_test_data flaggas först (ingen revisionsrad skrivs).
-- Föräldralösa objekt i customer-contract-documents under målbolagens prefix köas också för radering;
-- ett objekt som inte kan knytas till ett målbolag ger avbrott.
--
-- INGA revisionsrader får finnas kvar som rör målmängden. Det gäller gamla rader, rader som triggers
-- (t.ex. gridex_correction_process.capture_v1) skriver under själva raderingen, och migrationens egna
-- rader. Migrationen skriver därför INGA egna rader i audit_logs (varken test_data_confirmed,
-- test_wipe_purged eller test_wipe_completed) och ingen handling tillskrivs någonsin en riktig person.
-- Den sanktionerade kundens rad raderas via public.gridex_delete_test_customer_v1, och den revisionsrad
-- funktionen skriver raderas i samma transaktion (ingen omskrivning, ingen placeholder blir synlig).
-- Ingen PII maskas: rader som rör målmängden RADERAS i public.audit_logs, public.masterdata_audit_log
-- (om den finns), public.canonical_audit_events och gridex_correction_process.facts. "Rör" = entity_id/
-- resource_id/row_id (uuid- och id-kolumner) är en raderad rads egen identitet (id eller enkolumns-PK,
-- alla rader, inte bara rötterna), eller en text-/jsonb-kolumn innehåller ett rot-id (kund, anläggning,
-- mätpunkt; skiftlägesokänsligt), eller en text-id-kolumn är lika med ett textnyckelvärde (bara på rader
-- med company_id i målbolagen), eller raden skrevs av denna körning (xmin = toppnivåns xid, eller en
-- subtransaktions-xid från kroppen som fortfarande är "in progress"). Barnrader till träffarna (gaps/witnesses
-- mot facts) raderas via FK-höljet. Fastnar raderingen på en FK-cykel (RESTRICT) raderas resten av
-- mängden i en enda sats.
--
-- Körs i EN transaktion (migrationens). Steg:
--  1. Ägarkontroll: endast tabellägaren (postgres/supabase_admin eller superuser) får köra; annars avbrott.
--     Fel (PII): hela kroppen ligger i ett EXCEPTION-block som kastar om med samma SQLSTATE och bara egen
--     kod eller värdefritt MESSAGE plus tabell-/triggernamn; aldrig DETAIL, HINT eller radvärden.
--     Resultatet innehåller bara antal (och körnings-id), inga kund-, anläggnings- eller mätpunkts-id.
--  2. Målmängd = exakt lista (alla kunder). Inga kunder kvar => no-op (idempotent). Finns ingen av de
--     listade kunderna (staging, ren replay) => no-op oavsett andra kunder; finns minst en gäller allt nedan.
--     Okänd kund, fel antal eller fel bolag => avbrott.
--  3. Radmängd = FK-hölje (alla scheman, alla FK-åtgärder) från kunderna, plus namngivna icke-FK-
--     referenser (polymorfa entity_id m.m.). Varje rad i mängden som pekar på en kund, anläggning
--     eller mätpunkt UTANFÖR målmängden, eller har company_id/*_company_id utanför målbolagen, ger avbrott.
--  4. Lagringsobjekt (bucket+path) för raderade rader köas i gridex_private.customer_test_wipe_storage_queue_v1,
--     bara om sökvägen har ett målbolags prefix eller radens company_id är ett målbolag. Efter raderingen
--     avköas objekt som en kvarvarande rad fortfarande refererar (storage_shared_skipped, inget avbrott).
--     Lagringsfunktionerna avgör anroparen med JWT-rollen eller session_user (aldrig current_user).
--     Själva lagringsraderingen görs efter commit av ett app-jobb; SQL anropar aldrig storage.
--  5. Namngivna raderingsspärrar stängs av med ALTER TABLE ... DISABLE TRIGGER <namn> och slås på igen i
--     samma transaktion. session_replication_role används ALDRIG. Revisionstabeller med FORCE ROW LEVEL
--     SECURITY (facts) får FORCE tillfälligt av och återställt; policyer ändras aldrig.
--  6. Kunden som gridex_delete_test_customer_v1 godtar raderas via den funktionen (rötterna); dess
--     revisionsrad raderas direkt.
--  7. Revisionstabellerna purgas för rader som rör målmängden (se ovan).
--  8. Verifiering: inga kvarvarande referenser till raderade kund-/anläggnings-/mätpunkts-id i NÅGON
--     tabell (uuid-, text- och jsonb-kolumner; revisionstabellerna inräknade; endast lagringskön är
--     undantagen eftersom den bär sökvägarna som app-jobbet behöver), triggertillstånd och FORCE-flaggor
--     identiska med före, och andra kunders radantal per tabell oförändrade.
--     Nyckelmängd = varje raderad rads egen identitet (kolumnen id eller en enkolumns-PK) plus rot-id;
--     komponenter i sammansatta nycklar räknas aldrig (de kan vara referenser utan FK, t.ex. meddelande-id),
--     och inte heller lånade identiteter: en PK-/id-kolumn som själv ingår i en FK (t.ex. PK =
--     source_message_id med FK mot ediel_messages) bär förälderns identitet.
--     Förkontrollens fel anger källrelationen per träff: målrel.kolumn<-källrel=antal (inga id).
--     Förkontroll FÖRE raderingen: rader utanför raderingsmängden med en uuid-kolumn vars värde ligger i
--     nyckelmängden ger avbrott direkt (test_customer_wipe_unknown_references). Förkontrollen och
--     slutverifieringen samlar ALLA träffar och listar dem som schema.tabell.kolumn=antal, aldrig id.
--     p_nonfk_refs-poster med ":keys" (t.ex. canonical_domain_events.aggregate_id) matchar hela nyckelmängden,
--     inte bara rot-id: allt som rör de raderade raderna raderas. Speglade händelser (domain_events,
--     event_outbox med samma id som raderade canonical-rader) och Ediel-evidens med source_message_id
--     tas med på samma sätt; FK-höljet expanderas på nytt från de raderna tills mängden är stabil, med
--     samma bolags- och främmande-ägar-spärrar. Stoppar en trigger en DELETE kastas felet om med
--     ursprunglig SQLSTATE och text, prefixat test_customer_wipe_delete_blocked <tabell> (schema.tabell:trigger).
--     Urval för referenskontrollen: endast tabeller med minst en tenant-/referenskolumn (company_id,
--     customer_id, site_id, customer_site_id, metering_point_id, entity_id, resource_id, aggregate_id,
--     external_customer_id) eller en FK mot någon tabell i raderingsmängden, samt revisionstabellerna,
--     raderingsmängdens tabeller och p_nonfk_refs-tabellerna. Tabeller utan sådana kolumner (global
--     geodata, global prisdata) hoppas över. Likhet: uuid-kolumner mot nyckelmängden och text-
--     kolumner som heter id eller slutar på _id (lower(...) = ANY); övriga kolumner (action, status ...)
--     jämförs inte. Substring: ETT skiftlägesokänsligt regex per tabell, concat_ws(' ', text-/jsonb-
--     kolumner) ~* alternering av rot-id (kund, anläggning, mätpunkt), bara i raderingsmängdens tabeller
--     och p_nonfk_refs-tabellerna. Revisionstabellerna skannas en gång i purgen; träffarna (nyckel och
--     company_id) samlas i en temptabell som bolagsspärren och raderingen går mot, och slutkontrollen av
--     dem gör bara likhetsjämförelser.
--     lock_timeout 5s och statement_timeout 90s gör att körningen avbryts i stället för att hålla lås.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '90s';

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
  -- SECURITY DEFINER: current_user är ägaren. Anroparen avgörs av JWT-rollen eller sessionsanvändaren.
  IF coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_test_wipe_storage_service_role_required';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_test_wipe_storage_limit_invalid';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('objectId', q.id, 'bucket', q.bucket, 'path', q.storage_path) ORDER BY q.queued_at, q.id)
    FROM (SELECT * FROM gridex_private.customer_test_wipe_storage_queue_v1
          WHERE status IN ('pending', 'failed') AND attempts < 5 ORDER BY queued_at, id LIMIT p_limit) q), '[]'::jsonb);
END $$;

-- Verifiera före borttagning: removed/missing godtas bara när objektet inte finns i storage.objects.
-- När ett objekt bekräftats borta tas köraden BORT (den markeras inte). Idempotent: en kö-rad som redan
-- tagits bort hittas inte längre och räknas som skipped. Misslyckade objekt behålls (status='failed',
-- försök räknas, max 5). Ingen rad skrivs i audit_logs.
CREATE OR REPLACE FUNCTION public.gridex_confirm_customer_test_wipe_storage_v1(p_results jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r jsonb;
  v_row gridex_private.customer_test_wipe_storage_queue_v1%rowtype;
  v_outcome text;
  v_counts jsonb := jsonb_build_object('removed', 0, 'missing', 0, 'failed', 0, 'still_present', 0, 'skipped', 0);
BEGIN
  -- SECURITY DEFINER: current_user är ägaren. Anroparen avgörs av JWT-rollen eller sessionsanvändaren.
  IF coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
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
      -- Redan bekräftat borta i en tidigare körning (köraden togs bort). Idempotent no-op.
      v_counts := jsonb_set(v_counts, '{skipped}', to_jsonb((v_counts ->> 'skipped')::int + 1));
      CONTINUE;
    END IF;
    IF v_outcome <> 'failed' AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = v_row.bucket AND o.name = v_row.storage_path) THEN
      v_outcome := 'failed';
      r := r || jsonb_build_object('errorCode', 'storage_object_still_present');
      v_counts := jsonb_set(v_counts, '{still_present}', to_jsonb((v_counts ->> 'still_present')::int + 1));
    END IF;
    IF v_outcome IN ('removed', 'missing') THEN
      DELETE FROM gridex_private.customer_test_wipe_storage_queue_v1 WHERE id = v_row.id;
    ELSE
      UPDATE gridex_private.customer_test_wipe_storage_queue_v1
      SET status = 'failed', attempts = attempts + 1, processed_at = now(),
          last_error = left(coalesce(r ->> 'errorCode', 'storage_remove_failed'), 200)
      WHERE id = v_row.id;
    END IF;
    v_counts := jsonb_set(v_counts, ARRAY[v_outcome], to_jsonb((v_counts ->> v_outcome)::int + 1));
  END LOOP;
  RETURN v_counts;
END $$;
REVOKE ALL ON FUNCTION public.gridex_claim_customer_test_wipe_storage_v1(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_confirm_customer_test_wipe_storage_v1(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_claim_customer_test_wipe_storage_v1(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_confirm_customer_test_wipe_storage_v1(jsonb) TO service_role;

-- Raderar alla rader i en mängd (temp-tabell med rel, k) i EN sats: en writable CTE med en DELETE per relation.
-- RI-kontroller (även RESTRICT, som inte kan fördröjas) körs vid satsens slut och ser då alla raderingar, så
-- cykler av RESTRICT-/NO ACTION-FK:er inom mängden går igenom. Ingen CASCADE-DDL, inga FK-ändringar.
-- Predikat (alias x) för "raden finns i mängden p_set": enkel primärnyckel jämförs med likhet
-- (indexerbart, inga stora kolumner läses); annars jämförs nyckeluttrycket ur wipe_key.
-- plpgsql (inte sql): temptabellen wipe_key skapas först när huvudfunktionen körs, och prod har
-- check_function_bodies = on. plpgsql-kroppar valideras bara syntaktiskt vid CREATE.
CREATE FUNCTION pg_temp.gridex_wipe_key_pred_v1(p_rel regclass, p_set regclass) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $kp$
DECLARE
  kc record;
BEGIN
  SELECT w.expr, w.pkcol, w.pktype INTO STRICT kc FROM wipe_key w WHERE w.rel = p_rel;
  IF kc.pkcol IS NOT NULL THEN
    RETURN format('x.%I IN (SELECT (k ->> %L)::%s FROM %s WHERE rel = %s)', kc.pkcol, kc.pkcol, kc.pktype, p_set, p_rel::oid);
  END IF;
  RETURN format('%s IN (SELECT k FROM %s WHERE rel = %s)', format(kc.expr, 'x'), p_set, p_rel::oid);
END
$kp$;

-- Ett skiftlägesokänsligt regex-predikat (alias x) över alla text-/jsonb-kolumner i en tabell:
-- concat_ws(' ', ...) ~* $3 (alternering av rot-id). En skanning per tabell, inget lower() per kolumn.
CREATE FUNCTION pg_temp.gridex_wipe_substring_pred_v1(p_rel regclass) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $sp$
  SELECT string_agg(format('concat_ws('' '', %s) ~* $3', cols), ' OR ')
  FROM (SELECT string_agg(format('x.%I::text', attname), ', ' ORDER BY attnum) AS cols
        FROM (SELECT a.attname, a.attnum, (row_number() OVER (ORDER BY a.attnum) - 1) / 90 AS chunk
              FROM pg_attribute a
              WHERE a.attrelid = p_rel AND a.attnum > 0 AND NOT a.attisdropped
                AND a.atttypid = ANY (ARRAY['text', 'text[]', 'character varying', 'jsonb', 'json']::regtype[])) c
        GROUP BY chunk) g
$sp$;

-- Likhetspredikat (alias x): uuid-kolumner mot $1, uuid[] överlapp mot $1, och text-/varchar-kolumner
-- som heter id eller slutar på _id mot $2 (gemener) och $4 (textnyckelvärden). Övriga kolumner jämförs inte.
-- p_scoped (revisionstabellerna): $4 träffar bara rader vars company_id ligger i målbolagen ($5); rader
-- utan company_id (eller tabeller utan kolumnen) träffas bara via uuid-likhet, $2, rot-regex eller xmin.
CREATE FUNCTION pg_temp.gridex_wipe_equality_pred_v1(p_rel regclass, p_scoped boolean) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $ep$
  SELECT string_agg(CASE
      WHEN a.atttypid = 'uuid'::regtype THEN format('x.%I = ANY ($1)', a.attname)
      WHEN a.atttypid = 'uuid[]'::regtype THEN format('x.%I && $1', a.attname)
      WHEN NOT p_scoped THEN format('lower(x.%I) = ANY ($2) OR x.%I = ANY ($4)', a.attname, a.attname)
      WHEN EXISTS (SELECT 1 FROM pg_attribute c WHERE c.attrelid = p_rel AND c.attname = 'company_id' AND NOT c.attisdropped)
        THEN format('lower(x.%I) = ANY ($2) OR (x.%I = ANY ($4) AND x.company_id::uuid = ANY ($5))', a.attname, a.attname)
      ELSE format('lower(x.%I) = ANY ($2)', a.attname) END, ' OR ' ORDER BY a.attnum)
  FROM pg_attribute a
  WHERE a.attrelid = p_rel AND a.attnum > 0 AND NOT a.attisdropped
    AND (a.atttypid = ANY (ARRAY['uuid', 'uuid[]']::regtype[])
      OR (a.atttypid = ANY (ARRAY['text', 'character varying']::regtype[]) AND (a.attname = 'id' OR a.attname LIKE '%\_id')))
$ep$;

-- Räknar träffar per kolumn i en tabell och returnerar {"schema.tabell.kolumn=antal", ...} (bara antal,
-- aldrig id). p_uuid_only: bara uuid-/uuid[]-kolumner. p_exclude: rader i denna mängd räknas inte.
-- Används bara för att rapportera (förkontroll, slutverifiering), så kostnaden uppstår bara vid träff.
CREATE FUNCTION pg_temp.gridex_wipe_ref_hits_v1(p_rel regclass, p_sub boolean, p_uuid_only boolean, p_exclude regclass,
  p_ids uuid[], p_ids_text text[], p_root_re text, p_keytext text[], p_scope_companies uuid[]) RETURNS text[]
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $hits$
DECLARE
  a record;
  v_name text;
  v_pred text;
  v_excl text := '';
  v_n bigint;
  v_out text[] := '{}';
BEGIN
  SELECT format('%s.%s', n.nspname, c.relname) INTO v_name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = p_rel;
  IF p_exclude IS NOT NULL AND EXISTS (SELECT 1 FROM wipe_rows WHERE rel = p_rel) THEN
    v_excl := ' AND NOT (' || pg_temp.gridex_wipe_key_pred_v1(p_rel, p_exclude) || ')';
  END IF;
  FOR a IN SELECT attname, atttypid FROM pg_attribute
           WHERE attrelid = p_rel AND attnum > 0 AND NOT attisdropped
             AND atttypid = ANY (ARRAY['uuid', 'uuid[]', 'text', 'text[]', 'character varying', 'jsonb', 'json']::regtype[])
           ORDER BY attnum LOOP
    v_pred := CASE
      WHEN a.atttypid = 'uuid'::regtype THEN format('x.%I = ANY ($1)', a.attname)
      WHEN a.atttypid = 'uuid[]'::regtype THEN format('x.%I && $1', a.attname)
      WHEN p_uuid_only THEN NULL
      WHEN a.atttypid IN ('text'::regtype, 'character varying'::regtype) AND (a.attname = 'id' OR a.attname LIKE '%\_id') THEN
        format('lower(x.%I) = ANY ($2)', a.attname)
        || CASE WHEN p_scope_companies IS NULL THEN format(' OR x.%I = ANY ($4)', a.attname)
                WHEN EXISTS (SELECT 1 FROM pg_attribute c WHERE c.attrelid = p_rel AND c.attname = 'company_id' AND NOT c.attisdropped)
                  THEN format(' OR (x.%I = ANY ($4) AND x.company_id::uuid = ANY ($5))', a.attname) ELSE '' END
        || CASE WHEN p_sub AND p_root_re IS NOT NULL THEN format(' OR x.%I::text ~* $3', a.attname) ELSE '' END
      WHEN p_sub AND p_root_re IS NOT NULL THEN format('x.%I::text ~* $3', a.attname)
    END;
    CONTINUE WHEN v_pred IS NULL;
    EXECUTE format('SELECT count(*) FROM %s x WHERE (%s)%s OR (false AND $1 IS NOT NULL AND $2 IS NOT NULL AND $3::text IS NOT NULL AND $4 IS NOT NULL)',
      p_rel, v_pred, v_excl) INTO v_n USING p_ids, p_ids_text, p_root_re, p_keytext, p_scope_companies;
    IF v_n > 0 THEN v_out := v_out || format('%s.%s=%s', v_name, a.attname, v_n); END IF;
  END LOOP;
  RETURN v_out;
END
$hits$;

-- Diagnostik när en trigger stoppar en DELETE: aktiva icke-interna triggers på mängdens tabeller vars
-- funktion syns i felets kontext, som "schema.tabell:trigger". Felet kastas om med ursprunglig SQLSTATE
-- och ursprungligt meddelande efter prefixet test_customer_wipe_delete_blocked <tabell> (<triggers>).
-- Felsäkert meddelande (PII): egna koder (test_customer_wipe_*) behålls; integritetsfel (23xxx) anges
-- bara med SQLSTATE, constraint och tabell; annars Postgres MESSAGE endast om det saknar värden (inga
-- uuid, citerade värden eller långa sifferföljder), annars bara SQLSTATE plus constraint/tabell.
-- DETAIL och HINT förs aldrig vidare. Kvarvarande uuid ersätts alltid med <id>.
CREATE FUNCTION pg_temp.gridex_wipe_safe_error_v1(p_state text, p_msg text, p_cons text, p_schema text, p_table text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $se$
  SELECT regexp_replace(CASE
      WHEN p_msg LIKE 'test\_customer\_wipe\_%' THEN p_msg
      WHEN p_msg ~ '^[a-z][a-z0-9_.]*$' THEN p_msg
      WHEN left(p_state, 2) <> '23' AND p_msg !~* '[0-9a-f]{8}-[0-9a-f]{4}-' AND p_msg !~ '["'']' AND p_msg !~ '[0-9]{4,}' THEN p_msg
      ELSE concat_ws(' ', 'sqlstate ' || p_state, 'constraint=' || nullif(p_cons, ''),
        'table=' || nullif(concat_ws('.', nullif(p_schema, ''), nullif(p_table, '')), '')) END,
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'gi')
$se$;

CREATE FUNCTION pg_temp.gridex_wipe_triggers_v1(p_set regclass, p_rel regclass, p_ctx text) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $trg$
DECLARE
  v_out text;
BEGIN
  EXECUTE format($q$
    SELECT string_agg(DISTINCT n.nspname || '.' || c.relname || ':' || t.tgname, ', ')
    FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
    JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE NOT t.tgisinternal AND t.tgenabled <> 'D' AND (%s OR t.tgrelid = $1)
      AND position(p.proname || '(' IN $2) > 0$q$,
    CASE WHEN p_set IS NULL THEN 'true' ELSE format('t.tgrelid IN (SELECT DISTINCT rel FROM %s)', p_set) END)
    USING p_rel, coalesce(p_ctx, '') INTO v_out;
  RETURN v_out;
END
$trg$;

CREATE FUNCTION pg_temp.gridex_wipe_blocked_v1(p_set regclass, p_rel regclass, p_ctx text) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $blk$
BEGIN
  RETURN format('test_customer_wipe_delete_blocked %s (%s)',
    coalesce((SELECT n.nspname || '.' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = p_rel), p_set::text),
    coalesce(pg_temp.gridex_wipe_triggers_v1(p_set, p_rel, p_ctx), 'ingen trigger identifierad'));
END
$blk$;

CREATE FUNCTION pg_temp.gridex_wipe_delete_set_v1(p_set regclass) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $del$
DECLARE
  r record;
  v_ctes text[] := '{}';
  v_sel text[] := '{}';
  v_i int := 0;
  v_out jsonb;
  v_state text;
  v_msg text;
  v_cons text;
  v_schema text;
  v_table text;
  v_ctx text;
BEGIN
  FOR r IN EXECUTE format('SELECT DISTINCT s.rel FROM %s s ORDER BY 1', p_set) LOOP
    v_i := v_i + 1;
    v_ctes := v_ctes || format('d%s AS (DELETE FROM %s x WHERE %s RETURNING 1)',
      v_i, r.rel, pg_temp.gridex_wipe_key_pred_v1(r.rel, p_set));
    v_sel := v_sel || format('(%L, (SELECT count(*) FROM d%s))', r.rel::text, v_i);
  END LOOP;
  IF v_i = 0 THEN RETURN '{}'::jsonb; END IF;
  BEGIN
    EXECUTE format('WITH %s SELECT coalesce(jsonb_object_agg(n, c) FILTER (WHERE c > 0), ''{}'') FROM (VALUES %s) v(n, c)',
      array_to_string(v_ctes, ', '), array_to_string(v_sel, ', ')) INTO v_out;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_cons = CONSTRAINT_NAME,
      v_schema = SCHEMA_NAME, v_table = TABLE_NAME, v_ctx = PG_EXCEPTION_CONTEXT;
    RAISE EXCEPTION USING ERRCODE = v_state,
      MESSAGE = pg_temp.gridex_wipe_blocked_v1(p_set, NULL, v_ctx) || ': ' || pg_temp.gridex_wipe_safe_error_v1(v_state, v_msg, v_cons, v_schema, v_table);
  END;
  RETURN v_out;
END
$del$;

CREATE FUNCTION pg_temp.gridex_wipe_flagged_test_customers_v1(
  p_expected_customers jsonb,          -- {"<customer id>": "<company id>", ...}
  p_expected_count integer,           -- exakt antal kunder i listan och i databasen
  p_sanctioned_customer_ids uuid[],    -- körs via public.gridex_delete_test_customer_v1
  p_guard_triggers text[],             -- {"schema.table:trigger", ...}
  p_nonfk_refs text[],                 -- {"schema.table:column[:entity_type_column=value|value]", ...}
  p_storage_refs text[],               -- {"schema.table:bucket_column_or_'literal':path_column", ...}
  p_retained_tables text[],            -- undantas från referenskontrollen (nu tomt; inga tabeller bevaras)
  p_audit_purge_tables text[],         -- revisionstabeller där rader som rör målmängden RADERAS
  p_orphan_buckets text[]             -- buckets där orefererade objekt under målbolagens prefix köas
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
  v_uuid_re text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_res jsonb;
  v_state text;
  v_msg text;
  v_ctx text;
  v_key_text text[];
  v_hits text[] := '{}';
  v_mode_keys boolean;
  v_filter text;
  v_a record;
  v_h record;
  v_ids uuid[];
  v_ids_text text[];
  v_root_re text;
  v_keytext text[];
  v_substring regclass[];
  v_dummy text := ' OR (false AND $1 IS NOT NULL AND $2 IS NOT NULL AND $3::text IS NOT NULL AND $4 IS NOT NULL)';
  v_xid_text text := (mod((pg_current_xact_id()::text)::numeric, 4294967296)::bigint)::text;
  v_xmin_pred text;
  v_cons text;
  v_schema text;
  v_table text;
  r record;
  v_sql text;
  v_pred text;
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
  v_forced regclass[] := '{}';
BEGIN
  -- xmin-regeln för revisionspurgen: raden skrevs i denna transaktion på toppnivå, eller i kroppen (som körs
  -- i ett EXCEPTION-block, alltså i subtransaktioner). Subtransaktions-xid tilldelas stigande; markören ger
  -- kroppens första xid. En synlig rad vars xmin är "in progress" kan bara vara skriven av oss.
  CREATE TEMP TABLE wipe_xid_marker ON COMMIT DROP AS SELECT 1 AS m;
  SELECT format('(x.xmin = %1$L::xid OR (x.xmin::text::bigint >= %2$s AND pg_xact_status((%3$s + x.xmin::text::bigint)::text::xid8) = ''in progress''))',
      v_xid_text, w.xmin::text,
      ((pg_current_xact_id()::text)::numeric - mod((pg_current_xact_id()::text)::numeric, 4294967296))::text)
    INTO v_xmin_pred FROM wipe_xid_marker w;
  DROP TABLE wipe_xid_marker;

  -- 1. Ägarkontroll.
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND NOT coalesce((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false) THEN
    RAISE EXCEPTION 'test_customer_wipe_owner_required' USING ERRCODE = '42501';
  END IF;

  -- 2. Målmängd = exakt lista (ägarbeslut: alla kunder i produktion är testdata).
  --    Ingen annan kund får finnas i databasen; listan måste ha exakt p_expected_count kunder.
  IF cardinality(v_expected) <> p_expected_count THEN
    RAISE EXCEPTION 'test_customer_wipe_expected_list_invalid';
  END IF;
  PERFORM 1 FROM public.customers FOR UPDATE;
  -- Ingen av de listade kunderna finns (staging, ren replay, omkörning): no-op oavsett andra kunder.
  -- Inget köas och inget raderas; tabellen och funktionerna ovan skapas ändå.
  IF EXISTS (SELECT 1 FROM public.customers) AND NOT EXISTS (SELECT 1 FROM public.customers WHERE id = ANY (v_expected)) THEN
    RETURN jsonb_build_object('noop', true, 'reason', 'no_listed_customers_present');
  END IF;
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
  -- Ägarbekräftade testkunder som saknar flaggan flaggas först (ingen revisionsrad skrivs).
  FOR r IN SELECT id, company_id FROM public.customers WHERE is_test_data IS NOT TRUE ORDER BY id LOOP
    UPDATE public.customers SET is_test_data = true WHERE id = r.id;
  END LOOP;
  SELECT coalesce(array_agg(id ORDER BY id), '{}') INTO v_targets FROM public.customers WHERE is_test_data IS TRUE;
  IF cardinality(v_targets) <> p_expected_count THEN
    RAISE EXCEPTION 'test_customer_wipe_target_not_flagged';
  END IF;

  -- Utgångsläge: triggertillstånd och FORCE-flaggor.
  CREATE TEMP TABLE wipe_trigger_before ON COMMIT DROP AS
    SELECT tgrelid, tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal;
  CREATE TEMP TABLE wipe_force_before ON COMMIT DROP AS
    SELECT oid AS rel, relforcerowsecurity FROM pg_class;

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
         WHERE i.indrelid = c.oid AND i.indisprimary), 'jsonb_build_object(''ctid'', %1$s.ctid::text)') AS expr,
      (SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
         WHERE i.indrelid = c.oid AND i.indisprimary AND i.indnkeyatts = 1) AS pkcol,
      (SELECT format_type(a.atttypid, a.atttypmod) FROM pg_index i JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
         WHERE i.indrelid = c.oid AND i.indisprimary AND i.indnkeyatts = 1) AS pktype
    FROM pg_class c WHERE c.relkind IN ('r', 'p') AND c.relnamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace);

  CREATE TEMP TABLE wipe_fkcols ON COMMIT DROP AS
    SELECT DISTINCT c.conrelid AS rel, a.attname
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.contype = 'f';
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
    -- Namngivna icke-FK-referenser. Format "schema.tabell:kolumn[:keys][:typkolumn=värde|värde]".
    -- Utan ":keys" matchas rot-id (kund, anläggning, mätpunkt); med ":keys" matchas varje raderad rads egen
    -- identitet (id eller enkolumns-PK, aldrig sammansatta nyckelkomponenter eller målbolagens id).
    v_key_text := ARRAY(
      SELECT DISTINCT lower(q.v) FROM (SELECT w.rel, w.k ->> i.col AS v FROM wipe_rows w
        CROSS JOIN LATERAL (SELECT CASE WHEN w.k ? 'id' THEN 'id'
          WHEN NOT w.k ? 'ctid' AND (SELECT count(*) FROM jsonb_object_keys(w.k)) = 1 THEN (SELECT o FROM jsonb_object_keys(w.k) o) END AS col) i
        WHERE i.col IS NOT NULL AND NOT EXISTS (SELECT 1 FROM wipe_fkcols f WHERE f.rel = w.rel AND f.attname = i.col)) q
      WHERE lower(q.v) ~ ('^' || v_uuid_re || '$') AND lower(q.v) <> ALL (v_companies::text[])) || v_root_ids::text[];
    v_added := 0;
    FOREACH v_sql IN ARRAY p_nonfk_refs LOOP
      v_entry := string_to_array(v_sql, ':');
      IF to_regclass(v_entry[1]) IS NULL THEN RAISE EXCEPTION 'test_customer_wipe_nonfk_table_missing %', v_entry[1]; END IF;
      v_mode_keys := v_entry[3] IS NOT DISTINCT FROM 'keys';
      v_filter := CASE WHEN v_mode_keys THEN v_entry[4] ELSE v_entry[3] END;
      EXECUTE format('INSERT INTO wipe_rows SELECT %s, %s, %s FROM %s x WHERE lower(x.%I::text) = ANY ($1::text[]) %s ON CONFLICT DO NOTHING',
        v_entry[1]::regclass::oid, format((SELECT expr FROM wipe_key WHERE rel = v_entry[1]::regclass), 'x'), v_depth,
        v_entry[1]::regclass, v_entry[2],
        CASE WHEN v_filter IS NULL THEN '' ELSE format('AND x.%I = ANY (%L::text[])', split_part(v_filter, '=', 1),
          '{' || replace(split_part(v_filter, '=', 2), '|', ',') || '}') END)
        USING CASE WHEN v_mode_keys THEN v_key_text ELSE v_root_ids::text[] END;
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
  -- Bolagsspärr: varje kolumn som heter company_id eller slutar på company_id (source_company_id,
  -- target_company_id ...), uuid eller text, måste vara NULL eller ett av målbolagen.
  FOR r IN SELECT w.rel, kc.expr, string_agg(format('(x.%I IS NOT NULL AND lower(x.%I::text) <> ALL ($2))', a.attname, a.attname), ' OR ') AS cond
           FROM (SELECT DISTINCT rel FROM wipe_rows) w JOIN wipe_key kc ON kc.rel = w.rel
           JOIN pg_attribute a ON a.attrelid = w.rel AND a.attnum > 0 AND NOT a.attisdropped AND a.attname LIKE '%company\_id'
             AND a.atttypid = ANY (ARRAY['uuid', 'text', 'character varying']::regtype[])
           GROUP BY w.rel, kc.expr LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE %s IN (SELECT k FROM wipe_rows WHERE rel = %s) AND (%s)',
      r.rel, format(r.expr, 'x'), r.rel::oid, r.cond) INTO v_n USING v_companies, v_companies::text[];
    IF v_n > 0 THEN
      RAISE EXCEPTION 'test_customer_wipe_foreign_company_row %',
        (SELECT n.nspname || '.' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = r.rel);
    END IF;
  END LOOP;

  -- Bevarade tabeller (nu tomt) får aldrig ligga i raderingsmängden.
  IF EXISTS (SELECT 1 FROM wipe_rows WHERE rel::text = ANY (p_retained_tables) OR rel = ANY (ARRAY(SELECT to_regclass(t) FROM unnest(p_retained_tables) t))) THEN
    RAISE EXCEPTION 'test_customer_wipe_retained_table_in_set';
  END IF;

  -- Nyckelmängd (se steg 7): radernas egen identitet och rot-id, utan målbolagens id.
  -- Endast radernas egen identitet: kolumnen id, eller värdet i en enkolumns-PK. Komponenter i
  -- sammansatta nycklar räknas aldrig (de kan vara utåtpekande referenser utan FK, t.ex. meddelande-id);
  -- sådana rader fångas via rot-id i sina andra komponenter och via FK-höljet.
  -- Lånad identitet räknas inte: är PK-/id-kolumnen själv en FK-kolumn (t.ex. PK = source_message_id med FK
  -- mot ediel_messages) är värdet förälderns identitet. Ligger föräldern i wipe_rows kommer värdet med därifrån.
  CREATE TEMP TABLE wipe_keyvals ON COMMIT DROP AS
    SELECT DISTINCT q.rel AS src, q.v FROM (SELECT w.rel, w.k ->> i.col AS v FROM wipe_rows w
        CROSS JOIN LATERAL (SELECT CASE WHEN w.k ? 'id' THEN 'id'
          WHEN NOT w.k ? 'ctid' AND (SELECT count(*) FROM jsonb_object_keys(w.k)) = 1 THEN (SELECT o FROM jsonb_object_keys(w.k) o) END AS col) i
        WHERE i.col IS NOT NULL AND NOT EXISTS (SELECT 1 FROM wipe_fkcols f WHERE f.rel = w.rel AND f.attname = i.col)) q
    WHERE q.v IS NOT NULL;
  -- Källrelation per id (bara för diagnostik i förkontrollen).
  CREATE TEMP TABLE wipe_idsrc ON COMMIT DROP AS
    SELECT DISTINCT lower(v) AS id, src FROM wipe_keyvals
    WHERE lower(v) ~ ('^' || v_uuid_re || '$') AND lower(v) <> ALL (v_companies::text[]);
  CREATE TEMP TABLE wipe_ids (id text PRIMARY KEY) ON COMMIT DROP;
  INSERT INTO wipe_ids SELECT DISTINCT lower(v) FROM wipe_keyvals WHERE lower(v) ~ ('^' || v_uuid_re || '$') ON CONFLICT DO NOTHING;
  INSERT INTO wipe_ids SELECT id::text FROM unnest(v_root_ids) id ON CONFLICT DO NOTHING;
  DELETE FROM wipe_ids WHERE id = ANY (v_companies::text[]);
  CREATE TEMP TABLE wipe_keytext (v text PRIMARY KEY) ON COMMIT DROP;
  INSERT INTO wipe_keytext SELECT DISTINCT v FROM wipe_keyvals
    WHERE lower(v) !~ ('^' || v_uuid_re || '$') AND length(v) >= 8 AND v !~ '^[0-9.+-]+$' ON CONFLICT DO NOTHING;

  v_ids := ARRAY(SELECT id::uuid FROM wipe_ids);
  v_ids_text := ARRAY(SELECT id FROM wipe_ids);
  v_root_re := (SELECT string_agg(DISTINCT id::text, '|') FROM unnest(v_root_ids) id);
  v_keytext := ARRAY(SELECT v FROM wipe_keytext);

  -- Förkontroll, innan något raderas: varje tabell (samma urval som slutverifieringen, revisionstabellerna
  -- undantagna eftersom de purgas) får inte ha en rad UTANFÖR raderingsmängden med en uuid-kolumn vars värde
  -- ligger i nyckelmängden. Alla träffar samlas och listas som schema.tabell.kolumn=antal (inga id).
  FOR r IN SELECT c.oid::regclass AS rel
           FROM pg_class c
           WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND c.relpersistence = 'p'
             AND c.relnamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace, 'pg_toast'::regnamespace)
             AND c.relnamespace::regnamespace::text NOT IN ('auth', 'storage', 'vault', 'supabase_migrations', 'realtime', 'net', 'cron', 'extensions', 'graphql', 'pgsodium', 'supabase_functions')
             AND NOT (c.oid = ANY (ARRAY(SELECT to_regclass(t) FROM unnest(p_retained_tables) t)))
             AND NOT (c.oid = ANY (ARRAY(SELECT to_regclass(t) FROM unnest(p_audit_purge_tables) t)))
             AND c.oid <> 'gridex_private.customer_test_wipe_storage_queue_v1'::regclass
             AND (c.oid IN (SELECT DISTINCT rel FROM wipe_rows)
               OR c.oid = ANY (ARRAY(SELECT to_regclass(split_part(t, ':', 1)) FROM unnest(p_nonfk_refs) t))
               OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                          AND a.attname IN ('company_id', 'customer_id', 'site_id', 'customer_site_id', 'metering_point_id',
                                            'entity_id', 'resource_id', 'aggregate_id', 'external_customer_id'))
               OR EXISTS (SELECT 1 FROM wipe_fk f WHERE f.child = c.oid AND f.parent IN (SELECT DISTINCT rel FROM wipe_rows)))
             AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                         AND a.atttypid = ANY (ARRAY['uuid', 'uuid[]']::regtype[])) LOOP
    SELECT string_agg(CASE WHEN a.atttypid = 'uuid'::regtype THEN format('x.%I = ANY ($1)', a.attname) ELSE format('x.%I && $1', a.attname) END, ' OR ')
      INTO v_pred FROM pg_attribute a
      WHERE a.attrelid = r.rel AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = ANY (ARRAY['uuid', 'uuid[]']::regtype[]);
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s x WHERE (%s)%s)', r.rel, v_pred,
      CASE WHEN EXISTS (SELECT 1 FROM wipe_rows WHERE rel = r.rel) THEN ' AND NOT (' || pg_temp.gridex_wipe_key_pred_v1(r.rel, 'wipe_rows'::regclass) || ')' ELSE '' END)
      INTO v_progress USING v_ids;
    IF v_progress THEN
      -- Diagnostik: målrel.kolumn<-källrel=antal (källrel = raderad tabell vars identitet träffades), inga id.
      FOR v_a IN SELECT at.attname, at.atttypid,
                 (SELECT format('%s.%s', n.nspname, c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = r.rel) AS name
               FROM pg_attribute at
               WHERE at.attrelid = r.rel AND at.attnum > 0 AND NOT at.attisdropped AND at.atttypid = ANY (ARRAY['uuid', 'uuid[]']::regtype[])
               ORDER BY at.attnum LOOP
        FOR v_h IN EXECUTE format('SELECT (SELECT format(''%%s.%%s'', n.nspname, c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = s.src) AS src, count(*) AS n
                                 FROM %s x JOIN wipe_idsrc s ON %s WHERE true%s GROUP BY s.src ORDER BY 1',
                   r.rel,
                   CASE WHEN v_a.atttypid = 'uuid'::regtype THEN format('s.id = x.%I::text', v_a.attname) ELSE format('s.id = ANY (x.%I::text[])', v_a.attname) END,
                   CASE WHEN EXISTS (SELECT 1 FROM wipe_rows WHERE rel = r.rel) THEN ' AND NOT (' || pg_temp.gridex_wipe_key_pred_v1(r.rel, 'wipe_rows'::regclass) || ')' ELSE '' END) LOOP
          v_hits := v_hits || format('%s.%s<-%s=%s', v_a.name, v_a.attname, v_h.src, v_h.n);
        END LOOP;
      END LOOP;
    END IF;
  END LOOP;
  IF cardinality(v_hits) > 0 THEN
    RAISE EXCEPTION 'test_customer_wipe_unknown_references %', array_to_string(v_hits, ', ');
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
                    AND nullif(x.%I, %L) IS NOT NULL AND %s IS NOT NULL
                    AND (split_part(x.%I, ''/'', 1) = ANY ($2::text[]) OR %s = ANY ($2)) ON CONFLICT DO NOTHING',
      CASE WHEN EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v_entry[1]::regclass AND attname = 'company_id') THEN 'x.company_id::uuid' ELSE 'NULL::uuid' END,
      v_entry[1], format((SELECT expr FROM wipe_key WHERE rel = v_entry[1]::regclass), 'x'),
      CASE WHEN left(v_entry[2], 1) IN ('''', '(') THEN v_entry[2] ELSE format('x.%I', v_entry[2]) END,
      v_entry[3], v_entry[1]::regclass, format((SELECT expr FROM wipe_key WHERE rel = v_entry[1]::regclass), 'x'), v_entry[1]::regclass::oid,
      v_entry[3], '', CASE WHEN left(v_entry[2], 1) IN ('''', '(') THEN v_entry[2] ELSE format('x.%I', v_entry[2]) END,
      v_entry[3], CASE WHEN EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v_entry[1]::regclass AND attname = 'company_id') THEN 'x.company_id::uuid' ELSE 'NULL::uuid' END)
      USING v_run, v_companies;
  END LOOP;

  -- 5. Lyft namngivna spärrar. ALTER TABLE vägrar (55006) om tabellen har köade fördröjda
  --    triggerhändelser; SET CONSTRAINTS ALL IMMEDIATE avfyrar dem först. Gäller bara denna transaktion.
  SET CONSTRAINTS ALL IMMEDIATE;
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
      EXCEPTION
        WHEN foreign_key_violation THEN NULL;
        WHEN OTHERS THEN
          GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_cons = CONSTRAINT_NAME,
            v_schema = SCHEMA_NAME, v_table = TABLE_NAME, v_ctx = PG_EXCEPTION_CONTEXT;
          RAISE EXCEPTION USING ERRCODE = v_state,
            MESSAGE = pg_temp.gridex_wipe_blocked_v1('wipe_rows'::regclass, r.rel, v_ctx) || ': '
              || pg_temp.gridex_wipe_safe_error_v1(v_state, v_msg, v_cons, v_schema, v_table);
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
  -- Reservväg: inga framsteg men rader kvar (t.ex. en cykel av RESTRICT-FK:er, som inte kan fördröjas).
  -- Allt som återstår i raderingsmängden (utom sanktionerade rötter) raderas i en enda sats.
  IF v_left > cardinality(p_sanctioned_customer_ids) THEN
    CREATE TEMP TABLE wipe_rest ON COMMIT DROP AS
      SELECT rel, k FROM wipe_rows
      WHERE NOT (rel = 'public.customers'::regclass AND (k ->> 'id') = ANY (p_sanctioned_customer_ids::text[]));
    v_res := pg_temp.gridex_wipe_delete_set_v1('wipe_rest'::regclass);
    SELECT v_counts || coalesce(jsonb_object_agg(e.key, coalesce((v_counts ->> e.key)::bigint, 0) + e.value::bigint), '{}')
      INTO v_counts FROM jsonb_each_text(v_res) e;
    DROP TABLE wipe_rest;
  END IF;

  -- 6. Sanktionerad väg för kvarvarande rotrad(er); funktionens revisionsrad raderas direkt.
  IF cardinality(p_sanctioned_customer_ids) > 0 THEN
    v_saved_claims := current_setting('request.jwt.claims', true);
    PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
    FOR r IN SELECT id, company_id FROM public.customers WHERE id = ANY (p_sanctioned_customer_ids) LOOP
      -- Funktionen kräver ett aktörs-uuid. Ingen användare utför åtgärden: ett slumpat uuid som inte
      -- finns i auth.users skickas och den revisionsrad funktionen skriver RADERAS i samma transaktion.
      -- Uuid:t blir aldrig synligt efter commit (raden är borta, ingen handling tillskrivs en person).
      LOOP
        v_placeholder := gen_random_uuid();
        EXIT WHEN NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_placeholder);
      END LOOP;
      PERFORM public.gridex_delete_test_customer_v1(r.company_id, r.id, v_placeholder);
      DELETE FROM public.audit_logs
      WHERE actor_user_id = v_placeholder AND entity_id = r.id::text AND action = 'customer.deleted_test';
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 OR EXISTS (SELECT 1 FROM public.audit_logs WHERE actor_user_id = v_placeholder) THEN
        RAISE EXCEPTION 'test_customer_wipe_sanctioned_audit_actor_unresolved';
      END IF;
      v_counts := jsonb_set(v_counts, '{public.customers}', to_jsonb(coalesce((v_counts ->> 'public.customers')::bigint, 0) + 1));
    END LOOP;
    PERFORM set_config('request.jwt.claims', coalesce(v_saved_claims, ''), true);
  END IF;

  -- 7. Purga revisionstabellerna. Rader som rör målmängden raderas (inga rader bevaras, ingen maskning).
  --    Id-mängd (wipe_ids) = varje raderad rads egen identitet (kolumnen id eller en enkolumns-PK) plus
  --    rot-id, aldrig målbolagens id och aldrig komponenter i sammansatta nycklar. Övriga textidentiteter
  --    (>= 8 tecken, ej numeriska) matchas exakt mot textkolumner. Jämförelsen är skiftlägesokänslig.
  --    En revisionsrad rör målmängden om någon uuid-/text-/jsonb-kolumn innehåller ett id ur wipe_ids,
  --    om en textkolumn är lika med ett textnyckelvärde, eller om raden skrevs på toppnivå i denna
  --    transaktion (xmin = toppnivåns xid, eller en xid >= kroppens markör som är "in progress", dvs.
  --    rader som triggers skriver i subtransaktioner under själva körningen). Textnyckelvärden träffar
  --    bara rader med company_id i målbolagen.
  --    Barnrader till träffarna (t.ex. gaps/witnesses mot facts, FK utan ON DELETE) tas med via FK-höljet
  --    och allt raderas i en sats. Tabeller med FORCE ROW LEVEL SECURITY får FORCE tillfälligt av;
  --    policyer ändras aldrig och FORCE slås på igen nedan.
  -- Varje revisionstabell skannas EN gång: likhet (uuid-kolumner, text-id-kolumner) plus ett enda
  -- skiftlägesokänsligt regex mot rot-id över alla text-/jsonb-kolumner, plus xmin. Träffarnas nyckel och
  -- company_id samlas i wipe_audit; bolagsspärren och raderingen går sedan mot den (efter id).
  CREATE TEMP TABLE wipe_audit (rel regclass, k jsonb, company_id uuid, PRIMARY KEY (rel, k)) ON COMMIT DROP;
  FOREACH v_sql IN ARRAY p_audit_purge_tables LOOP
    IF to_regclass(v_sql) IS NULL THEN CONTINUE; END IF;
    v_pred := concat_ws(' OR ', pg_temp.gridex_wipe_equality_pred_v1(to_regclass(v_sql), true),
      CASE WHEN v_root_re IS NOT NULL THEN pg_temp.gridex_wipe_substring_pred_v1(to_regclass(v_sql)) END);
    EXECUTE format('INSERT INTO wipe_audit SELECT %s, %s, %s FROM %s x WHERE %s OR %s %s ON CONFLICT DO NOTHING',
      to_regclass(v_sql)::oid, format((SELECT expr FROM wipe_key WHERE rel = to_regclass(v_sql)), 'x'),
      CASE WHEN EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass(v_sql) AND attname = 'company_id' AND NOT attisdropped)
        THEN 'x.company_id::uuid' ELSE 'NULL::uuid' END,
      to_regclass(v_sql), coalesce(nullif(v_pred, ''), 'false'), v_xmin_pred, v_dummy)
      USING v_ids, v_ids_text, v_root_re, v_keytext, v_companies;
  END LOOP;
  -- FK-hölje från träffarna (barn som annars blockerar raderingen, t.ex. gaps/witnesses -> facts).
  v_depth := 0;
  LOOP
    v_added := 0;
    FOR r IN SELECT f.*, kc.expr AS ckey, kp.expr AS pkey FROM wipe_fk f
             JOIN wipe_key kc ON kc.rel = f.child JOIN wipe_key kp ON kp.rel = f.parent
             WHERE f.parent IN (SELECT DISTINCT rel FROM wipe_audit) LOOP
      EXECUTE format('INSERT INTO wipe_audit SELECT %s, %s, %s FROM %s x WHERE (%s) IN (SELECT %s FROM %s y WHERE %s IN (SELECT k FROM wipe_audit WHERE rel = %s)) ON CONFLICT DO NOTHING',
        r.child::oid, format(r.ckey, 'x'),
        CASE WHEN EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = r.child AND attname = 'company_id' AND NOT attisdropped)
          THEN 'x.company_id::uuid' ELSE 'NULL::uuid' END,
        r.child::regclass, r.ccols, r.pcols, r.parent::regclass, format(r.pkey, 'y'), r.parent::oid);
      GET DIAGNOSTICS v_n = ROW_COUNT; v_added := v_added + v_n;
    END LOOP;
    v_depth := v_depth + 1;
    EXIT WHEN v_added = 0;
    IF v_depth > 64 THEN RAISE EXCEPTION 'test_customer_wipe_audit_closure_unbounded'; END IF;
  END LOOP;
  -- Ingen träff får tillhöra ett annat bolag (tenant-isolering): då avbryts allt (mot temptabellen).
  SELECT w.rel INTO r FROM wipe_audit w WHERE w.company_id IS NOT NULL AND w.company_id <> ALL (v_companies) LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'test_customer_wipe_foreign_company_audit_row %', r.rel; END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
  FOR r IN SELECT DISTINCT w.rel FROM wipe_audit w JOIN pg_class c ON c.oid = w.rel WHERE c.relforcerowsecurity LOOP
    EXECUTE format('ALTER TABLE %s NO FORCE ROW LEVEL SECURITY', r.rel);
    v_forced := v_forced || r.rel;
  END LOOP;
  v_res := pg_temp.gridex_wipe_delete_set_v1('wipe_audit'::regclass);
  SELECT v_counts || coalesce(jsonb_object_agg('purged:' || e.key, e.value::bigint), '{}') INTO v_counts FROM jsonb_each_text(v_res) e;
  -- Köade fördröjda händelser från raderingarna avfyras innan ALTER TABLE (annars 55006).
  SET CONSTRAINTS ALL IMMEDIATE;
  FOR v_pass IN 1 .. cardinality(v_forced) LOOP
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', v_forced[v_pass]);
  END LOOP;

  -- Slå på spärrarna igen.
  SET CONSTRAINTS ALL IMMEDIATE;
  FOREACH v_sql IN ARRAY p_guard_triggers LOOP
    v_entry := string_to_array(v_sql, ':');
    EXECUTE format('ALTER TABLE %s ENABLE TRIGGER %I', v_entry[1]::regclass, v_entry[2]);
  END LOOP;

  -- 8. Verifiering.
  -- Alla kvarvarande rader samlas först och listas som schema.tabell=antal (inga id).
  v_hits := '{}';
  FOR r IN SELECT DISTINCT w.rel, format('%s.%s', n.nspname, c.relname) AS name FROM wipe_rows w
           JOIN pg_class c ON c.oid = w.rel JOIN pg_namespace n ON n.oid = c.relnamespace LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE %s', r.rel, pg_temp.gridex_wipe_key_pred_v1(r.rel, 'wipe_rows'::regclass)) INTO v_n;
    IF v_n > 0 THEN v_hits := v_hits || format('%s=%s', r.name, v_n); END IF;
  END LOOP;
  FOR r IN SELECT DISTINCT w.rel, format('%s.%s', n.nspname, c.relname) AS name FROM wipe_audit w
           JOIN pg_class c ON c.oid = w.rel JOIN pg_namespace n ON n.oid = c.relnamespace LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE %s', r.rel, pg_temp.gridex_wipe_key_pred_v1(r.rel, 'wipe_audit'::regclass)) INTO v_n;
    IF v_n > 0 THEN v_hits := v_hits || format('%s=%s', r.name, v_n); END IF;
  END LOOP;
  IF cardinality(v_hits) > 0 THEN
    RAISE EXCEPTION 'test_customer_wipe_rows_remaining %', array_to_string(v_hits, ', ');
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_guard_triggers) g
             WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = to_regclass(split_part(g, ':', 1)) AND t.tgname = split_part(g, ':', 2) AND t.tgenabled = 'O')) THEN
    RAISE EXCEPTION 'test_customer_wipe_guard_not_reenabled';
  END IF;
  IF EXISTS (SELECT 1 FROM wipe_trigger_before b JOIN pg_trigger t ON t.tgrelid = b.tgrelid AND t.tgname = b.tgname WHERE t.tgenabled <> b.tgenabled)
     OR EXISTS (SELECT 1 FROM wipe_trigger_before b WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = b.tgrelid AND t.tgname = b.tgname))
     OR (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal) <> (SELECT count(*) FROM wipe_trigger_before) THEN
    RAISE EXCEPTION 'test_customer_wipe_trigger_state_changed';
  END IF;
  IF EXISTS (SELECT 1 FROM wipe_force_before b JOIN pg_class c ON c.oid = b.rel WHERE c.relforcerowsecurity <> b.relforcerowsecurity) THEN
    RAISE EXCEPTION 'test_customer_wipe_force_rls_changed';
  END IF;
  FOR r IN SELECT o.*, f.child, f.parent, f.ccols, f.pcols, f.ncols FROM wipe_other_counts o JOIN wipe_fk f ON f.oid = o.fk LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE num_nonnulls(%s) = %s AND (%s) NOT IN (SELECT %s FROM %s y WHERE y.id = ANY ($1))',
      r.child::regclass, r.ccols, r.ncols, r.ccols, r.pcols, r.parent::regclass) INTO v_n USING v_root_ids;
    IF v_n <> r.before THEN RAISE EXCEPTION 'test_customer_wipe_other_customer_rows_changed %', r.child::regclass; END IF;
  END LOOP;
  -- Katalogdriven referenskontroll (se rubriken för urvalet). Tabeller utan tenant-/referenskolumner
  -- (global geodata, global prisdata) hoppas över. Likhet: uuid-kolumner och text-id-kolumner (id, *_id).
  -- Substring: ett skiftlägesokänsligt regex mot rot-id, en skanning per tabell, bara i raderingsmängdens
  -- tabeller och p_nonfk_refs-tabellerna. Revisionstabellerna substringskannas INTE igen: deras träffar är
  -- redan raderade efter id i denna transaktion; här kontrolleras bara likhetskolumnerna.
  v_hits := '{}';
  v_substring := ARRAY(SELECT DISTINCT rel FROM wipe_rows)
    || ARRAY(SELECT to_regclass(split_part(t, ':', 1)) FROM unnest(p_nonfk_refs) t WHERE to_regclass(split_part(t, ':', 1)) IS NOT NULL);
  v_substring := ARRAY(SELECT u FROM unnest(v_substring) u
                       WHERE u <> ALL (ARRAY(SELECT to_regclass(t) FROM unnest(p_audit_purge_tables) t WHERE to_regclass(t) IS NOT NULL)));
  FOR r IN SELECT c.oid::regclass AS rel, c.oid = ANY (v_substring) AS sub,
                  c.oid = ANY (ARRAY(SELECT to_regclass(t) FROM unnest(p_audit_purge_tables) t)) AS audit
           FROM pg_class c
           WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND c.relpersistence = 'p'
             AND c.relnamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace, 'pg_toast'::regnamespace)
             AND c.relnamespace::regnamespace::text NOT IN ('auth', 'storage', 'vault', 'supabase_migrations', 'realtime', 'net', 'cron', 'extensions', 'graphql', 'pgsodium', 'supabase_functions')
             AND NOT (c.oid = ANY (ARRAY(SELECT to_regclass(t) FROM unnest(p_retained_tables) t)))
             AND c.oid <> 'gridex_private.customer_test_wipe_storage_queue_v1'::regclass
             AND (c.oid = ANY (v_substring)
               OR c.oid = ANY (ARRAY(SELECT to_regclass(t) FROM unnest(p_audit_purge_tables) t))
               OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                          AND a.attname IN ('company_id', 'customer_id', 'site_id', 'customer_site_id', 'metering_point_id',
                                            'entity_id', 'resource_id', 'aggregate_id', 'external_customer_id'))
               OR EXISTS (SELECT 1 FROM wipe_fk f WHERE f.child = c.oid AND f.parent IN (SELECT DISTINCT rel FROM wipe_rows))) LOOP
    v_pred := concat_ws(' OR ', pg_temp.gridex_wipe_equality_pred_v1(r.rel, r.audit),
      CASE WHEN r.sub AND v_root_re IS NOT NULL THEN pg_temp.gridex_wipe_substring_pred_v1(r.rel) END);
    CONTINUE WHEN coalesce(v_pred, '') = '';
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s x WHERE %s %s)', r.rel, v_pred, v_dummy)
      INTO v_progress USING v_ids, v_ids_text, v_root_re, v_keytext, v_companies;
    IF v_progress THEN
      v_hits := v_hits || pg_temp.gridex_wipe_ref_hits_v1(r.rel, r.sub, false, NULL, v_ids, v_ids_text, v_root_re, v_keytext,
        CASE WHEN r.audit THEN v_companies END);
    END IF;
  END LOOP;
  IF cardinality(v_hits) > 0 THEN
    RAISE EXCEPTION 'test_customer_wipe_reference_remaining %', array_to_string(v_hits, ', ');
  END IF;

  -- Delade lagringsobjekt: ett köat radobjekt som en kvarvarande rad fortfarande refererar (samma skanning
  -- av sökvägskolumner som för föräldralösa objekt nedan) avköas och räknas som storage_shared_skipped.
  -- Inget avbrott: objektet ska då inte bort.
  v_n := 0;
  FOR r IN SELECT a.attrelid::regclass AS rel, a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
           WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped
             AND a.atttypid = 'text'::regtype AND a.attname ~ '(path|file_name|object_name|storage_key)$'
             AND c.relnamespace::regnamespace::text NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'storage', 'auth', 'vault', 'supabase_migrations')
             AND c.relpersistence = 'p' AND c.oid <> 'gridex_private.customer_test_wipe_storage_queue_v1'::regclass LOOP
    EXECUTE format('DELETE FROM gridex_private.customer_test_wipe_storage_queue_v1 q WHERE q.run_id = $1
                    AND EXISTS (SELECT 1 FROM %s x WHERE x.%I = q.storage_path)', r.rel, r.attname) USING v_run;
    GET DIAGNOSTICS v_added = ROW_COUNT;
    v_n := v_n + v_added;
  END LOOP;
  v_counts := v_counts || jsonb_build_object('storage_shared_skipped', v_n);

  -- Föräldralösa lagringsobjekt: objekt i p_orphan_buckets som ingen kvarvarande rad refererar (någon
  -- sökvägskolumn i något användarschema) köas. Första sökvägssegmentet måste vara ett av målbolagens id;
  -- annars avbrott. SQL läser bara storage.objects, raderar aldrig där.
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

  v_result := jsonb_build_object('noop', false, 'run_id', v_run, 'customers', cardinality(v_targets),
    'sites', cardinality(v_sites), 'metering_points', cardinality(v_points), 'deleted', v_counts,
    'storage_queued', (SELECT count(*) FROM gridex_private.customer_test_wipe_storage_queue_v1 WHERE run_id = v_run));
  DROP TABLE wipe_rows, wipe_fk, wipe_key, wipe_other_counts, wipe_trigger_before, wipe_force_before,
    wipe_fkcols, wipe_keyvals, wipe_idsrc, wipe_ids, wipe_keytext, wipe_audit;
  RETURN v_result;
EXCEPTION WHEN OTHERS THEN
  -- Yttre spärr (PII): samma SQLSTATE, bara egen kod eller värdefritt MESSAGE plus tabell/trigger.
  -- Aldrig DETAIL, HINT eller radvärden. Allt i kroppen rullas tillbaka (även triggerlyft och FORCE).
  GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_cons = CONSTRAINT_NAME,
    v_schema = SCHEMA_NAME, v_table = TABLE_NAME, v_ctx = PG_EXCEPTION_CONTEXT;
  v_sql := pg_temp.gridex_wipe_safe_error_v1(v_state, v_msg, v_cons, v_schema, v_table);
  IF v_sql NOT LIKE 'test\_customer\_wipe\_%' THEN
    v_sql := concat_ws(' ', v_sql, '(' || pg_temp.gridex_wipe_triggers_v1(NULL, NULL, v_ctx) || ')');
  END IF;
  RAISE EXCEPTION USING ERRCODE = v_state, MESSAGE = v_sql;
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
    'public.grid_owner_information_requests:gridex_manual_request_provenance_v1',
    'gridex_correction_process.facts:immutable',
    'gridex_correction_process.facts:zz_process_retention_target',
    'gridex_correction_process.gaps:immutable',
    'gridex_correction_process.witnesses:immutable',
    'gridex_ediel_technical_ack.sources:immutable_rows',
    'gridex_ediel_inbound_context.receipts:immutable_receipts',
    'gridex_received_sources.sources:no_evidence_update_delete'
  ]::text[],
  p_nonfk_refs => ARRAY[
    'public.platform_usage_events:customer_id',
    'public.customer_consumption_cache_revisions:customer_id',
    'public.customer_portal_write_idempotency:customer_id',
    'public.platform_reconciliation_findings:entity_id',
    'public.data_quality_issues:entity_id',
    'public.customer_portal_api_access_logs:external_customer_id',
    'public.customer_portal_identities:external_customer_id',
    'public.domain_events:aggregate_id:keys',
    'public.communication_logs:site_id',
    'public.customer_authorization_documents:site_id',
    'public.customer_info_requests:site_id',
    'public.customer_operation_tasks:site_id',
    'public.power_of_attorney_scopes:site_id',
    'public.powers_of_attorney:site_id',
    'public.customer_contracts:site_id',
    'public.canonical_energy_flow_events:site_id',
    'public.normalized_metering_values:site_id',
    'public.metering_points:customer_site_id',
    'public.canonical_domain_events:aggregate_id:keys',
    -- Speglade händelser och evidensrader utan FK som bär id:n från raderade rader.
    'public.domain_events:id:keys',
    'public.event_outbox:id:keys',
    'gridex_received_sources.sources:source_message_id:keys',
    'gridex_ediel_inbound_context.receipts:source_message_id:keys',
    'gridex_ediel_technical_ack.sources:source_message_id:keys'
  ]::text[],
  p_storage_refs => ARRAY[
    'public.customer_authorization_documents:storage_bucket:file_path',
    'public.customer_contract_documents:storage_bucket:storage_path',
    'public.powers_of_attorney:''customer-documents'':document_path',
    'public.customer_invoices:(x.metadata->>''bucket''):pdf_path',
    'public.customer_invoice_documents:(coalesce(x.storage_bucket, x.metadata->>''bucket'')):file_path'
  ]::text[],
  p_retained_tables => ARRAY[]::text[],
  p_audit_purge_tables => ARRAY['public.audit_logs', 'public.masterdata_audit_log', 'public.canonical_audit_events', 'gridex_correction_process.facts']::text[],
  p_orphan_buckets => ARRAY['customer-contract-documents']::text[]
);

DROP FUNCTION pg_temp.gridex_wipe_flagged_test_customers_v1(jsonb, integer, uuid[], text[], text[], text[], text[], text[], text[]);
DROP FUNCTION pg_temp.gridex_wipe_delete_set_v1(regclass);
DROP FUNCTION pg_temp.gridex_wipe_blocked_v1(regclass, regclass, text);
DROP FUNCTION pg_temp.gridex_wipe_triggers_v1(regclass, regclass, text);
DROP FUNCTION pg_temp.gridex_wipe_safe_error_v1(text, text, text, text, text);
DROP FUNCTION pg_temp.gridex_wipe_ref_hits_v1(regclass, boolean, boolean, regclass, uuid[], text[], text, text[], uuid[]);
DROP FUNCTION pg_temp.gridex_wipe_key_pred_v1(regclass, regclass);
DROP FUNCTION pg_temp.gridex_wipe_substring_pred_v1(regclass);
DROP FUNCTION pg_temp.gridex_wipe_equality_pred_v1(regclass, boolean);
