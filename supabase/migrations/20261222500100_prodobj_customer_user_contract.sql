-- r443: prod-objekt i main (kundärenden, dokumenttolkning, användare). Ägarbeslut 2026-12-21,
-- "Main 72" i Codex granskning av de 2034 prod-only-objekten, plus två verifierade kolumner:
--   * lib/operations/switchLifecycleBlocks.ts: customer_lifecycle_decisions.received_at,
--     received_channel, notes, source_customer_case_id;
--   * lib/customer-portal/admin.ts: customer_portal_accounts.notes;
--   * lib/customers/documentAiExtraction.ts: 13 tolkningskolumner i document_ai_extractions;
--   * lib/tenant/passwordResetEmail.ts, lib/auth/directAccountProvisioning.ts:
--     user_profiles.active_company_id, must_change_password, password_changed_at;
--   * lib/rbac/getAdminUserById.ts: user_permission_overrides.granted_at, expires_at (select).
-- Tillägg: auth_email_events.message och user_profiles.temporary_password_set_at har värden
-- i prod och förs in så att ingen framtida migrering tar bort dem (ägarbeslut 2026-12-21).
-- Behörighetsdatum: valid_from/valid_to är de datum som main upprätthåller (alla
-- behörighetsfunktioner filtrerar på dem, canonical_manage_platform_user_access skriver
-- dem). granted_at (default now()) och expires_at är prods äldre visningskolumner;
-- getAdminUserById visar valid_from/valid_to i första hand och markerar utgångna
-- begränsningar. Prod har 0 rader i user_permission_overrides.
-- user_profiles.active_company_id får prods FK mot companies (ON DELETE SET NULL).
-- user_roles.role_id får prods FK mot roles (ON DELETE CASCADE): getAdminUserById bäddar in
-- roles(id, key, name) och PostgREST kräver relationen; staging har 0 föräldralösa rader.
-- Varje definition är prods katalogvärde (read-only-avläsning 2026-12-21). Inga nya tabeller,
-- ingen RLS-ändring, ingen data ändras. Exakt prods definition -> no-op (prod); saknas ->
-- införs (main); finns men avviker -> stopp. Idempotent.

SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.gridex_prodobj_repr(p_kind text, p_rel text, p_obj text)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO public
AS $repr$
DECLARE
  v_rel oid := pg_catalog.to_regclass(pg_catalog.format('public.%I', p_rel));
  v_out text;
BEGIN
  IF v_rel IS NULL THEN RETURN NULL; END IF;
  IF p_kind IN ('col', 'dflt') THEN
    SELECT CASE WHEN p_kind = 'dflt' THEN coalesce(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid), '')
                ELSE concat_ws('|', pg_catalog.format_type(a.atttypid, a.atttypmod),
                               CASE WHEN a.attnotnull THEN 't' ELSE 'f' END,
                               coalesce(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid), ''),
                               a.attgenerated::text) END
      INTO v_out
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
     WHERE a.attrelid = v_rel AND a.attname = p_obj AND a.attnum > 0 AND NOT a.attisdropped;
  ELSIF p_kind = 'con' THEN
    SELECT con.contype::text || '|' || pg_catalog.pg_get_constraintdef(con.oid) INTO v_out
      FROM pg_catalog.pg_constraint con WHERE con.conrelid = v_rel AND con.conname = p_obj;
  ELSIF p_kind = 'idx' THEN
    SELECT pg_catalog.pg_get_indexdef(i.indexrelid) INTO v_out
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
     WHERE i.indrelid = v_rel AND ic.relname = p_obj;
  ELSE
    RAISE EXCEPTION 'r443_prodobj_unknown_kind: %', p_kind;
  END IF;
  RETURN v_out;
END
$repr$;


DO $prodobj$
DECLARE
  v_items constant text[][] := ARRAY[
    ARRAY[$q$col$q$, $q$customer_lifecycle_decisions$q$, $q$source_customer_case_id$q$, $q$uuid|f||$q$, $q$ALTER TABLE public.customer_lifecycle_decisions ADD COLUMN source_customer_case_id uuid$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$customer_lifecycle_decisions$q$, $q$received_at$q$, $q$timestamp with time zone|f||$q$, $q$ALTER TABLE public.customer_lifecycle_decisions ADD COLUMN received_at timestamp with time zone$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$customer_lifecycle_decisions$q$, $q$received_channel$q$, $q$text|f||$q$, $q$ALTER TABLE public.customer_lifecycle_decisions ADD COLUMN received_channel text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$customer_lifecycle_decisions$q$, $q$notes$q$, $q$text|f||$q$, $q$ALTER TABLE public.customer_lifecycle_decisions ADD COLUMN notes text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$customer_portal_accounts$q$, $q$notes$q$, $q$text|f||$q$, $q$ALTER TABLE public.customer_portal_accounts ADD COLUMN notes text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$parser_version$q$, $q$text|f||$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN parser_version text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$ocr_status$q$, $q$text|f||$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN ocr_status text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$normalized_rows$q$, $q$jsonb|t|'[]'::jsonb|$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN normalized_rows jsonb DEFAULT '[]'::jsonb NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$parser_warnings$q$, $q$jsonb|t|'[]'::jsonb|$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN parser_warnings jsonb DEFAULT '[]'::jsonb NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$parser_vendor$q$, $q$text|f||$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN parser_vendor text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$source_file_sha256$q$, $q$text|f||$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN source_file_sha256 text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$storage_path$q$, $q$text|f||$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN storage_path text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$mime_type$q$, $q$text|f||$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN mime_type text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$raw_extracted_json$q$, $q$jsonb|t|'{}'::jsonb|$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN raw_extracted_json jsonb DEFAULT '{}'::jsonb NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$bounding_boxes$q$, $q$jsonb|t|'{}'::jsonb|$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN bounding_boxes jsonb DEFAULT '{}'::jsonb NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$conflict_reasons$q$, $q$jsonb|t|'[]'::jsonb|$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN conflict_reasons jsonb DEFAULT '[]'::jsonb NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$approved_by$q$, $q$uuid|f||$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN approved_by uuid$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$document_ai_extractions$q$, $q$approved_at$q$, $q$timestamp with time zone|f||$q$, $q$ALTER TABLE public.document_ai_extractions ADD COLUMN approved_at timestamp with time zone$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$auth_email_events$q$, $q$message$q$, $q$text|f||$q$, $q$ALTER TABLE public.auth_email_events ADD COLUMN message text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$user_profiles$q$, $q$must_change_password$q$, $q$boolean|t|false|$q$, $q$ALTER TABLE public.user_profiles ADD COLUMN must_change_password boolean DEFAULT false NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$user_profiles$q$, $q$password_changed_at$q$, $q$timestamp with time zone|f||$q$, $q$ALTER TABLE public.user_profiles ADD COLUMN password_changed_at timestamp with time zone$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$user_profiles$q$, $q$active_company_id$q$, $q$uuid|f||$q$, $q$ALTER TABLE public.user_profiles ADD COLUMN active_company_id uuid$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$user_profiles$q$, $q$temporary_password_set_at$q$, $q$timestamp with time zone|f||$q$, $q$ALTER TABLE public.user_profiles ADD COLUMN temporary_password_set_at timestamp with time zone$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$user_profiles$q$, $q$user_profiles_active_company_id_fkey$q$, $q$f|FOREIGN KEY (active_company_id) REFERENCES companies(id) ON DELETE SET NULL$q$, $q$ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_active_company_id_fkey FOREIGN KEY (active_company_id) REFERENCES companies(id) ON DELETE SET NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$user_permission_overrides$q$, $q$granted_at$q$, $q$timestamp with time zone|t|now()|$q$, $q$ALTER TABLE public.user_permission_overrides ADD COLUMN granted_at timestamp with time zone DEFAULT now() NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$user_permission_overrides$q$, $q$expires_at$q$, $q$timestamp with time zone|f||$q$, $q$ALTER TABLE public.user_permission_overrides ADD COLUMN expires_at timestamp with time zone$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$user_roles$q$, $q$user_roles_role_id_fkey$q$, $q$f|FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE$q$, $q$ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_role_id_fkey FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE$q$, $q$$q$]
  ];
  v_n constant integer := array_length(v_items, 1);
  v_cur text;
  v_apply integer[] := '{}';
  v_bad text[] := '{}';
  v_cnt bigint;
  i integer;
BEGIN
  -- 1. Klassificera: exakt prods definition -> no-op; saknas -> införs; annat -> stopp.
  FOR i IN 1 .. v_n LOOP
    IF pg_catalog.to_regclass(pg_catalog.format('public.%I', v_items[i][2])) IS NULL THEN
      v_bad := v_bad || pg_catalog.format('%s.%s: tabellen saknas', v_items[i][2], v_items[i][3]);
      CONTINUE;
    END IF;
    v_cur := pg_temp.gridex_prodobj_repr(v_items[i][1], v_items[i][2], v_items[i][3]);
    IF v_cur = v_items[i][4] THEN
      CONTINUE;
    ELSIF v_items[i][1] = 'dflt' AND v_cur = '' THEN
      v_apply := v_apply || i;
    ELSIF v_items[i][1] <> 'dflt' AND v_cur IS NULL THEN
      v_apply := v_apply || i;
    ELSE
      v_bad := v_bad || pg_catalog.format('%s %s.%s: finns men avviker (%s)', v_items[i][1], v_items[i][2], v_items[i][3], coalesce(v_cur, '<saknas>'));
    END IF;
  END LOOP;
  IF cardinality(v_bad) > 0 THEN
    RAISE EXCEPTION 'r443_prodobj_customer_user_unexpected_definition (% objekt): %', cardinality(v_bad), array_to_string(v_bad, E'\n');
  END IF;

  -- 2. Inför saknade objekt i listans ordning. En NOT NULL-kolumn utan default kräver tom tabell.
  FOREACH i IN ARRAY v_apply LOOP
    IF v_items[i][6] = 'empty' THEN
      EXECUTE pg_catalog.format('SELECT count(*) FROM public.%I', v_items[i][2]) INTO v_cnt;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'r443_prodobj_customer_user_not_null_without_default_on_rows: %.% (% rader)', v_items[i][2], v_items[i][3], v_cnt;
      END IF;
    END IF;
    EXECUTE v_items[i][5];
  END LOOP;

  -- 3. Efterkontroll: varje objekt är nu exakt prods definition.
  FOR i IN 1 .. v_n LOOP
    IF pg_temp.gridex_prodobj_repr(v_items[i][1], v_items[i][2], v_items[i][3]) IS DISTINCT FROM v_items[i][4] THEN
      RAISE EXCEPTION 'r443_prodobj_customer_user_postcondition_failed: % %.%', v_items[i][1], v_items[i][2], v_items[i][3];
    END IF;
  END LOOP;
  RAISE NOTICE 'r443_prodobj_customer_user: % av % objekt införda', cardinality(v_apply), v_n;
END
$prodobj$;

DROP FUNCTION pg_temp.gridex_prodobj_repr(text, text, text);

RESET lock_timeout;
