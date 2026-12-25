-- r4456: V03, J10, J11, TR.27–30, A-BLANK-CRLF
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Only the token readers need the same view as reception. Keep splitting the
-- original segments for comparison with the register evidence, and keep the
-- exact original for both the custody check and the source hash.
DO $spacing$
DECLARE
  target regprocedure;
  expected text;
  anchor text;
  replacement text;
  body text;
  definition text;
  metadata jsonb;
BEGIN
  FOR target, expected, anchor, replacement IN VALUES
    ('gridex_ack_authority.prodat_original_edition_v1(text,text)'::regprocedure,
     '00365f4d51096fbbc7bdea1d43d13cb1',
     'gridex_received_sources.z02_readable_wire_v1(raw)',
     $sql$gridex_received_sources.z02_readable_wire_v1(
     CASE WHEN family='PRODAT' THEN gridex_received_sources.received_prodat_spacing_v1(raw) ELSE raw END)$sql$),
    ('gridex_prodat_object_batch.raw_segments_v1(text)'::regprocedure,
     'cea1983f546a9a71d4b271c29477a806',
     'gridex_received_sources.closure_wire_tokens_v2(raw)',
     'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.received_prodat_spacing_v1(raw))'),
    ('gridex_prodat_object_batch.require_wire_projection_v1(text,jsonb,jsonb,text,uuid)'::regprocedure,
     '1f6c43ad8648fd863c15d38f20f05d9d',
     'gridex_received_sources.closure_wire_tokens_v2(raw)',
     'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.received_prodat_spacing_v1(raw))')
  LOOP
    SELECT p.prosrc, pg_get_functiondef(p.oid), to_jsonb(p) - 'prosrc'
      INTO STRICT body, definition, metadata FROM pg_catalog.pg_proc p WHERE oid=target;
    IF md5(body) IS DISTINCT FROM expected OR cardinality(string_to_array(body, anchor)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected predecessor for %', target USING ERRCODE='55000';
    END IF;
    EXECUTE replace(definition, anchor, replacement);
    IF NOT EXISTS (
      SELECT FROM pg_catalog.pg_proc p WHERE oid=target
        AND p.prosrc=replace(body, anchor, replacement)
        AND to_jsonb(p) - 'prosrc'=metadata
    ) THEN
      RAISE EXCEPTION 'Unexpected function or privileges after patching %', target USING ERRCODE='55000';
    END IF;
  END LOOP;
END
$spacing$;

COMMIT;
