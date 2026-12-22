-- r443: prod-objekt i main (Ediel). Ägarbeslut 2026-12-21: "Main 72" i Codex granskning av de
-- 2034 prod-only-objekten. Kod på main använder dessa kolumner och nycklar, men main saknar dem:
--   * lib/ediel/testing/aperakErrorRuleRegistry.ts: upsert i ediel_message_validation_issues och
--     ediel_aperak_error_details (onConflict på de genererade coalesce_*-kolumnerna, dvs. de unika
--     upsert_v1b-indexen), läsning av ediel_aperak_error_rules (rule_key, direction, environment,
--     priority, valid_from/valid_to, application_error, free_text_code, free_text);
--   * app/admin/ediel/system-tests/actions.part-3.ts: upsert i ediel_ack_rules på rule_key;
--   * app/admin/ediel/settings/actions.ts: created_by/updated_by i ediel_message_rules;
--   * lib/ediel/testing/tgtTestDataStore.ts: upsert i ediel_tgt_test_data på
--     (test_suite, role_code, test_case_code); data_key skrivs inte, så prods default
--     'portal_payload' behövs (20261221400300 tar bort den; här återställs den);
--   * lib/ediel/testing/invoiceTestEdifactMaterialization.ts: metering_points.metering_type.
-- Tillägg (ägarbeslut 2026-12-21, Codex granskning av de 246 osäkra objekten):
--   * app/admin/ediel/mailboxes/page.tsx, lib/ediel/productionReadiness.part-2.ts:
--     ediel_mailboxes.last_poll_status (pollstatus utan last_error);
--   * lib/ediel/core/futureCapabilityPolicy.ts, lib/ediel/rulebook/validator.ts:
--     ediel_messages.message_intent (energidelning via intent, inte bara parsed_payload);
--   * lib/website/customerApplicationOnboarding.ts via gridex_insert_jsonb_row:
--     metering_points.installation_date (tappades tyst i main, skilt från start_date);
--   * ediel_aperak_error_rules.rule_description, applies_to_field, source_document,
--     source_reference: har värden i prod och läses som hela regelrader; förs in så att
--     ingen framtida migrering tar bort dem.
-- Varje definition är prods katalogvärde (read-only-avläsning 2026-12-21: format_type, NOT NULL,
-- pg_get_expr, pg_get_constraintdef, pg_get_indexdef). FK- och CHECK-constraints som hör till de
-- nya kolumnerna följer med. Inga nya tabeller, ingen RLS-ändring, ingen data ändras.
-- Per objekt: exakt prods definition -> no-op (prod); saknas -> införs (main); finns men avviker ->
-- hela migreringen stoppas. NOT NULL utan default kräver tom tabell. Idempotent.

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
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$message_id$q$, $q$uuid|t||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN message_id uuid NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$rule_key$q$, $q$text|t||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN rule_key text NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$field_path$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN field_path text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$field_value$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN field_value text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$expected_value$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN expected_value text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$metering_point_id$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN metering_point_id text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$transaction_reference$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN transaction_reference text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$source_order$q$, $q$integer|t|0|$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN source_order integer DEFAULT 0 NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$coalesce_field_path$q$, $q$text|f|COALESCE(field_path, ''::text)|s$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN coalesce_field_path text GENERATED ALWAYS AS (COALESCE(field_path, ''::text)) STORED$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$coalesce_metering_point_id$q$, $q$text|f|COALESCE(metering_point_id, ''::text)|s$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN coalesce_metering_point_id text GENERATED ALWAYS AS (COALESCE(metering_point_id, ''::text)) STORED$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_validation_issues$q$, $q$coalesce_transaction_reference$q$, $q$text|f|COALESCE(transaction_reference, ''::text)|s$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD COLUMN coalesce_transaction_reference text GENERATED ALWAYS AS (COALESCE(transaction_reference, ''::text)) STORED$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$ediel_message_validation_issues$q$, $q$ediel_message_validation_issues_message_id_fkey$q$, $q$f|FOREIGN KEY (message_id) REFERENCES ediel_messages(id) ON DELETE CASCADE$q$, $q$ALTER TABLE public.ediel_message_validation_issues ADD CONSTRAINT ediel_message_validation_issues_message_id_fkey FOREIGN KEY (message_id) REFERENCES ediel_messages(id) ON DELETE CASCADE$q$, $q$$q$],
    ARRAY[$q$idx$q$, $q$ediel_message_validation_issues$q$, $q$ediel_message_validation_issues_upsert_v1b_uidx$q$, $q$CREATE UNIQUE INDEX ediel_message_validation_issues_upsert_v1b_uidx ON public.ediel_message_validation_issues USING btree (message_id, rule_key, coalesce_field_path, coalesce_metering_point_id, coalesce_transaction_reference)$q$, $q$CREATE UNIQUE INDEX ediel_message_validation_issues_upsert_v1b_uidx ON public.ediel_message_validation_issues USING btree (message_id, rule_key, coalesce_field_path, coalesce_metering_point_id, coalesce_transaction_reference)$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$source_message_id$q$, $q$uuid|t||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN source_message_id uuid NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$aperak_message_id$q$, $q$uuid|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN aperak_message_id uuid$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$validation_issue_id$q$, $q$uuid|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN validation_issue_id uuid$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$application_error$q$, $q$text|t||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN application_error text NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$free_text_code$q$, $q$text|t||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN free_text_code text NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$free_text$q$, $q$text|t||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN free_text text NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$source_order$q$, $q$integer|t|0|$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN source_order integer DEFAULT 0 NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$metering_point_id$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN metering_point_id text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$transaction_reference$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN transaction_reference text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$rule_key$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN rule_key text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$coalesce_free_text_code$q$, $q$text|f|COALESCE(free_text_code, ''::text)|s$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN coalesce_free_text_code text GENERATED ALWAYS AS (COALESCE(free_text_code, ''::text)) STORED$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$coalesce_metering_point_id$q$, $q$text|f|COALESCE(metering_point_id, ''::text)|s$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN coalesce_metering_point_id text GENERATED ALWAYS AS (COALESCE(metering_point_id, ''::text)) STORED$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_details$q$, $q$coalesce_transaction_reference$q$, $q$text|f|COALESCE(transaction_reference, ''::text)|s$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD COLUMN coalesce_transaction_reference text GENERATED ALWAYS AS (COALESCE(transaction_reference, ''::text)) STORED$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$ediel_aperak_error_details$q$, $q$ediel_aperak_error_details_source_message_id_fkey$q$, $q$f|FOREIGN KEY (source_message_id) REFERENCES ediel_messages(id) ON DELETE CASCADE$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD CONSTRAINT ediel_aperak_error_details_source_message_id_fkey FOREIGN KEY (source_message_id) REFERENCES ediel_messages(id) ON DELETE CASCADE$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$ediel_aperak_error_details$q$, $q$ediel_aperak_error_details_aperak_message_id_fkey$q$, $q$f|FOREIGN KEY (aperak_message_id) REFERENCES ediel_messages(id) ON DELETE SET NULL$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD CONSTRAINT ediel_aperak_error_details_aperak_message_id_fkey FOREIGN KEY (aperak_message_id) REFERENCES ediel_messages(id) ON DELETE SET NULL$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$ediel_aperak_error_details$q$, $q$ediel_aperak_error_details_validation_issue_id_fkey$q$, $q$f|FOREIGN KEY (validation_issue_id) REFERENCES ediel_message_validation_issues(id) ON DELETE SET NULL$q$, $q$ALTER TABLE public.ediel_aperak_error_details ADD CONSTRAINT ediel_aperak_error_details_validation_issue_id_fkey FOREIGN KEY (validation_issue_id) REFERENCES ediel_message_validation_issues(id) ON DELETE SET NULL$q$, $q$$q$],
    ARRAY[$q$idx$q$, $q$ediel_aperak_error_details$q$, $q$ediel_aperak_error_details_upsert_v1b_uidx$q$, $q$CREATE UNIQUE INDEX ediel_aperak_error_details_upsert_v1b_uidx ON public.ediel_aperak_error_details USING btree (source_message_id, rule_key, application_error, coalesce_free_text_code, coalesce_metering_point_id, coalesce_transaction_reference)$q$, $q$CREATE UNIQUE INDEX ediel_aperak_error_details_upsert_v1b_uidx ON public.ediel_aperak_error_details USING btree (source_message_id, rule_key, application_error, coalesce_free_text_code, coalesce_metering_point_id, coalesce_transaction_reference)$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$rule_key$q$, $q$text|t||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN rule_key text NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$application_error$q$, $q$text|t||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN application_error text NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$free_text_code$q$, $q$text|t||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN free_text_code text NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$free_text$q$, $q$text|t||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN free_text text NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$priority$q$, $q$integer|t|100|$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN priority integer DEFAULT 100 NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$environment$q$, $q$text|t|'all'::text|$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN environment text DEFAULT 'all'::text NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$valid_from$q$, $q$date|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN valid_from date$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$valid_to$q$, $q$date|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN valid_to date$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$direction$q$, $q$text|t|'inbound'::text|$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN direction text DEFAULT 'inbound'::text NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$rule_description$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN rule_description text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$applies_to_field$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN applies_to_field text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$source_document$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN source_document text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_aperak_error_rules$q$, $q$source_reference$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD COLUMN source_reference text$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$ediel_aperak_error_rules$q$, $q$ediel_aperak_error_rules_direction_chk$q$, $q$c|CHECK ((direction = ANY (ARRAY['inbound'::text, 'outbound'::text, 'both'::text])))$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD CONSTRAINT ediel_aperak_error_rules_direction_chk CHECK ((direction = ANY (ARRAY['inbound'::text, 'outbound'::text, 'both'::text])))$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$ediel_aperak_error_rules$q$, $q$ediel_aperak_error_rules_environment_check$q$, $q$c|CHECK ((environment = ANY (ARRAY['all'::text, 'test'::text, 'production'::text])))$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ADD CONSTRAINT ediel_aperak_error_rules_environment_check CHECK ((environment = ANY (ARRAY['all'::text, 'test'::text, 'production'::text])))$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_ack_rules$q$, $q$rule_key$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_ack_rules ADD COLUMN rule_key text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_ack_rules$q$, $q$requires_utilts_err$q$, $q$boolean|t|false|$q$, $q$ALTER TABLE public.ediel_ack_rules ADD COLUMN requires_utilts_err boolean DEFAULT false NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_ack_rules$q$, $q$negative_aperak_on_error$q$, $q$boolean|t|true|$q$, $q$ALTER TABLE public.ediel_ack_rules ADD COLUMN negative_aperak_on_error boolean DEFAULT true NOT NULL$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$ediel_ack_rules$q$, $q$ediel_ack_rules_rule_key_key$q$, $q$u|UNIQUE (rule_key)$q$, $q$ALTER TABLE public.ediel_ack_rules ADD CONSTRAINT ediel_ack_rules_rule_key_key UNIQUE (rule_key)$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_rules$q$, $q$created_by$q$, $q$uuid|f||$q$, $q$ALTER TABLE public.ediel_message_rules ADD COLUMN created_by uuid$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_message_rules$q$, $q$updated_by$q$, $q$uuid|f||$q$, $q$ALTER TABLE public.ediel_message_rules ADD COLUMN updated_by uuid$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_tgt_test_data$q$, $q$title$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_tgt_test_data ADD COLUMN title text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_tgt_test_data$q$, $q$source_note$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_tgt_test_data ADD COLUMN source_note text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_tgt_test_data$q$, $q$raw_text$q$, $q$text|t||$q$, $q$ALTER TABLE public.ediel_tgt_test_data ADD COLUMN raw_text text NOT NULL$q$, $q$empty$q$],
    ARRAY[$q$col$q$, $q$ediel_tgt_test_data$q$, $q$parsed_payload$q$, $q$jsonb|t|'{}'::jsonb|$q$, $q$ALTER TABLE public.ediel_tgt_test_data ADD COLUMN parsed_payload jsonb DEFAULT '{}'::jsonb NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_tgt_test_data$q$, $q$created_by$q$, $q$uuid|f||$q$, $q$ALTER TABLE public.ediel_tgt_test_data ADD COLUMN created_by uuid$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_tgt_test_data$q$, $q$updated_by$q$, $q$uuid|f||$q$, $q$ALTER TABLE public.ediel_tgt_test_data ADD COLUMN updated_by uuid$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$ediel_tgt_test_data$q$, $q$uq_ediel_tgt_test_data_case$q$, $q$u|UNIQUE (test_suite, role_code, test_case_code)$q$, $q$ALTER TABLE public.ediel_tgt_test_data ADD CONSTRAINT uq_ediel_tgt_test_data_case UNIQUE (test_suite, role_code, test_case_code)$q$, $q$$q$],
    ARRAY[$q$dflt$q$, $q$ediel_tgt_test_data$q$, $q$data_key$q$, $q$'portal_payload'::text$q$, $q$ALTER TABLE public.ediel_tgt_test_data ALTER COLUMN data_key SET DEFAULT 'portal_payload'::text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$metering_points$q$, $q$metering_type$q$, $q$text|t|'consumption'::text|$q$, $q$ALTER TABLE public.metering_points ADD COLUMN metering_type text DEFAULT 'consumption'::text NOT NULL$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$metering_points$q$, $q$installation_date$q$, $q$date|f||$q$, $q$ALTER TABLE public.metering_points ADD COLUMN installation_date date$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_mailboxes$q$, $q$last_poll_status$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_mailboxes ADD COLUMN last_poll_status text$q$, $q$$q$],
    ARRAY[$q$col$q$, $q$ediel_messages$q$, $q$message_intent$q$, $q$text|f||$q$, $q$ALTER TABLE public.ediel_messages ADD COLUMN message_intent text$q$, $q$$q$],
    ARRAY[$q$con$q$, $q$metering_points$q$, $q$metering_points_metering_type_check$q$, $q$c|CHECK ((metering_type = ANY (ARRAY['consumption'::text, 'production'::text, 'mixed'::text])))$q$, $q$ALTER TABLE public.metering_points ADD CONSTRAINT metering_points_metering_type_check CHECK ((metering_type = ANY (ARRAY['consumption'::text, 'production'::text, 'mixed'::text])))$q$, $q$$q$]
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
    RAISE EXCEPTION 'r443_prodobj_ediel_unexpected_definition (% objekt): %', cardinality(v_bad), array_to_string(v_bad, E'\n');
  END IF;

  -- 2. Inför saknade objekt i listans ordning. En NOT NULL-kolumn utan default kräver tom tabell.
  FOREACH i IN ARRAY v_apply LOOP
    IF v_items[i][6] = 'empty' THEN
      EXECUTE pg_catalog.format('SELECT count(*) FROM public.%I', v_items[i][2]) INTO v_cnt;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'r443_prodobj_ediel_not_null_without_default_on_rows: %.% (% rader)', v_items[i][2], v_items[i][3], v_cnt;
      END IF;
    END IF;
    EXECUTE v_items[i][5];
  END LOOP;

  -- 3. Efterkontroll: varje objekt är nu exakt prods definition.
  FOR i IN 1 .. v_n LOOP
    IF pg_temp.gridex_prodobj_repr(v_items[i][1], v_items[i][2], v_items[i][3]) IS DISTINCT FROM v_items[i][4] THEN
      RAISE EXCEPTION 'r443_prodobj_ediel_postcondition_failed: % %.%', v_items[i][1], v_items[i][2], v_items[i][3];
    END IF;
  END LOOP;
  RAISE NOTICE 'r443_prodobj_ediel: % av % objekt införda', cardinality(v_apply), v_n;
END
$prodobj$;

DROP FUNCTION pg_temp.gridex_prodobj_repr(text, text, text);

RESET lock_timeout;
