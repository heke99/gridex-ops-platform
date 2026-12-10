-- EDIEL E21 / native F2 flake: an inbound ACK's received time is the IMAP INTERNALDATE, which has
-- whole-second precision (RFC 3501), while the original's message_sent_at has microsecond precision.
-- A receipt that arrived within the same second as the send was treated as received *before* the send:
-- the ACK read returned no original (receipt left unmatched, ACK authority never applied) while a receipt
-- one second later was applied. The same negative CONTRL therefore ended in two different states
-- depending only on the wall-clock second boundary.
-- Causality is now compared at the receipt evidence's own precision: the send's second must not be later
-- than the receipt time. Only these causal comparisons change; every other predicate, the global candidate
-- set, tenant checks, locks, grants and committed replay are byte-identical.
DO $migration$
DECLARE
  target record;
  function_id pg_catalog.regprocedure;
  before_update pg_catalog.pg_proc%ROWTYPE;
  after_update pg_catalog.pg_proc%ROWTYPE;
  definition text;
  updated_body text;
  pairs CONSTANT text[][] := ARRAY[
    ARRAY['AND m.message_sent_at <= captured.source_received_at',
          'AND pg_catalog.date_trunc(''second'',m.message_sent_at) <= captured.source_received_at'],
    ARRAY['source.message_sent_at>captured.source_received_at',
          'pg_catalog.date_trunc(''second'',source.message_sent_at)>captured.source_received_at']];
BEGIN
  -- Bodies pinned to the current definitions: read = 20260930175005 + 20261123212500 causal filter,
  -- apply = 20261202160020 (byte-identical to the pg_dump capture 7c99ca55).
  FOR target IN SELECT * FROM (VALUES
    ('gridex_ediel_source_rules.read_ack_source_before_basis_v1(uuid,text,uuid)',
      '9f25485af5addc93c427e7762b18ae68525dd5fa5da165e8b960d56f979746a3'),
    ('gridex_ack_authority.apply_before_committed_replay_v1(uuid,text,uuid,uuid,uuid)',
      'f191bee70dc08f147174e0b1c680f24156a6e0b9d4ecfdf89c14004c0cbda0a9')
  ) AS targets(signature, body_sha256)
  LOOP
    function_id := pg_catalog.to_regprocedure(target.signature);
    IF function_id IS NULL THEN
      RAISE EXCEPTION 'ediel_ack_second_causality_prerequisite_missing: %', target.signature USING ERRCODE = '55000';
    END IF;
    SELECT * INTO STRICT before_update FROM pg_catalog.pg_proc WHERE oid = function_id;
    IF before_update.prokind IS DISTINCT FROM 'f'
      OR before_update.prolang IS DISTINCT FROM (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
      OR before_update.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
      OR before_update.prosecdef IS DISTINCT FROM true
      OR before_update.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog', 'TimeZone=UTC']
      OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(before_update.prosrc, 'UTF8')), 'hex')
        IS DISTINCT FROM target.body_sha256
    THEN
      RAISE EXCEPTION 'ediel_ack_second_causality_prerequisite_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    updated_body := before_update.prosrc;
    FOR i IN 1..pg_catalog.array_length(pairs, 1) LOOP
      IF length(updated_body) - length(replace(updated_body, pairs[i][1], '')) <> length(pairs[i][1]) THEN
        RAISE EXCEPTION 'ediel_ack_second_causality_predicate_changed: % / %', target.signature, pairs[i][1] USING ERRCODE = '55000';
      END IF;
      updated_body := replace(updated_body, pairs[i][1], pairs[i][2]);
    END LOOP;
    definition := pg_catalog.pg_get_functiondef(function_id);
    IF length(definition) - length(replace(definition, before_update.prosrc, '')) <> length(before_update.prosrc) THEN
      RAISE EXCEPTION 'ediel_ack_second_causality_definition_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, before_update.prosrc, updated_body);
    SELECT * INTO STRICT after_update FROM pg_catalog.pg_proc WHERE oid = function_id;
    IF after_update.prosrc IS DISTINCT FROM updated_body
      OR (to_jsonb(after_update) - 'prosrc') IS DISTINCT FROM (to_jsonb(before_update) - 'prosrc') THEN
      RAISE EXCEPTION 'ediel_ack_second_causality_authority_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$migration$;
