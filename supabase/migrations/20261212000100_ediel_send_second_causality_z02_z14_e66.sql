-- EDIEL steg 8 / uppföljning av #1361 (20261208840000): samma sekundprecisionsfel i fler kausalitetsjämförelser.
-- En mottagen källa bär IMAP INTERNALDATE (hela sekunder, RFC 3501). Sändningens tid (message_sent_at, eller
-- transportförsökets observed_at för Z02) har mikrosekunder. Ett svar som kom inom samma sekund som sändningen
-- räknades som mottaget före originalet och fick ingen källa, medan samma svar en sekund senare godtogs.
-- Sändningens tid trunkeras nu till sekund i just dessa kausala jämförelser:
--   Z14  gridex_received_sources.received_z14_reporting_source_basis_v1   z.message_sent_at > s.source_received_at
--   E66  gridex_e66_intake.offset_rejection_request_v1                   received.message_received_at < outgoing.message_sent_at
--   Z02  gridex_received_sources.gridex_apply_exact_z02_core_before_current_source_v1  a.observed_at <= v_source.source_received_at
--   Z02  gridex_received_sources.z02_address_source_basis_v1             a.observed_at <= s.source_received_at
-- De äldre raderna 20260930154552:181, 20260922205926:206, 20260923074910:106, 20260923114703:160 och
-- 20260923124645:161 finns inte längre i de gällande förkropparna (Z02 läser transportförsöket, Z06e och
-- closure har ersatts); deras gällande motsvarighet för Z02 är de två Z02-funktionerna ovan.
-- Skyddat förkroppsmönster (som 20261208840000): nuvarande prosrc-sha256, prolang, prorettype, prosecdef och
-- proconfig pinnas; varje predikat måste förekomma exakt en gång; endast prosrc ändras, ACL och övriga
-- pg_proc-kolumner är oförändrade.
DO $migration$
DECLARE
  target record;
  function_id pg_catalog.regprocedure;
  before_update pg_catalog.pg_proc%ROWTYPE;
  after_update pg_catalog.pg_proc%ROWTYPE;
  definition text;
  updated_body text;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('gridex_received_sources.received_z14_reporting_source_basis_v1(uuid,uuid)',
      'c6f0ed4c0d94de0a1e828bf1cbd4aea536fceb4b950272c69595d946628efca2', true,
      ARRAY['search_path=pg_catalog', 'TimeZone=UTC'],
      'OR z.message_sent_at>s.source_received_at OR',
      'OR pg_catalog.date_trunc(''second'',z.message_sent_at)>s.source_received_at OR'),
    ('gridex_e66_intake.offset_rejection_request_v1(uuid,text,uuid,uuid)',
      'a98d203b2d8caed93a0100d7cfbb0b871cc89429d578e0d6ae2201766649eddc', false,
      ARRAY['search_path=pg_catalog', 'TimeZone=UTC'],
      'OR received.message_received_at<outgoing.message_sent_at',
      'OR received.message_received_at<pg_catalog.date_trunc(''second'',outgoing.message_sent_at)'),
    ('gridex_received_sources.gridex_apply_exact_z02_core_before_current_source_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid)',
      'b0f3c17dd3fc013bdad0c1ab5d8f67a71bdd2fbbd4cfc502a1b0c051e4d9de74', true,
      ARRAY['search_path=pg_catalog'],
      'AND a.observed_at<=v_source.source_received_at',
      'AND pg_catalog.date_trunc(''second'',a.observed_at)<=v_source.source_received_at'),
    ('gridex_received_sources.z02_address_source_basis_v1(uuid,uuid)',
      'cf8ace655c528478e0bcd5e21e9442dd1923938b043603c91e51c7011442f9bb', true,
      ARRAY['search_path=pg_catalog', 'TimeZone=UTC'],
      'AND a.observed_at<=s.source_received_at',
      'AND pg_catalog.date_trunc(''second'',a.observed_at)<=s.source_received_at')
  ) AS targets(signature, body_sha256, security_definer, config, old_predicate, new_predicate)
  LOOP
    function_id := pg_catalog.to_regprocedure(target.signature);
    IF function_id IS NULL THEN
      RAISE EXCEPTION 'ediel_send_second_causality_prerequisite_missing: %', target.signature USING ERRCODE = '55000';
    END IF;
    SELECT * INTO STRICT before_update FROM pg_catalog.pg_proc WHERE oid = function_id;
    IF before_update.prokind IS DISTINCT FROM 'f'
      OR before_update.prolang IS DISTINCT FROM (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
      OR before_update.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
      OR before_update.prosecdef IS DISTINCT FROM target.security_definer
      OR before_update.proconfig IS DISTINCT FROM target.config
      OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(before_update.prosrc, 'UTF8')), 'hex')
        IS DISTINCT FROM target.body_sha256
    THEN
      RAISE EXCEPTION 'ediel_send_second_causality_prerequisite_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    IF length(before_update.prosrc) - length(replace(before_update.prosrc, target.old_predicate, ''))
      <> length(target.old_predicate) THEN
      RAISE EXCEPTION 'ediel_send_second_causality_predicate_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    updated_body := replace(before_update.prosrc, target.old_predicate, target.new_predicate);
    definition := pg_catalog.pg_get_functiondef(function_id);
    IF length(definition) - length(replace(definition, before_update.prosrc, '')) <> length(before_update.prosrc) THEN
      RAISE EXCEPTION 'ediel_send_second_causality_definition_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, before_update.prosrc, updated_body);
    SELECT * INTO STRICT after_update FROM pg_catalog.pg_proc WHERE oid = function_id;
    IF after_update.prosrc IS DISTINCT FROM updated_body
      OR (to_jsonb(after_update) - 'prosrc') IS DISTINCT FROM (to_jsonb(before_update) - 'prosrc') THEN
      RAISE EXCEPTION 'ediel_send_second_causality_authority_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$migration$;
