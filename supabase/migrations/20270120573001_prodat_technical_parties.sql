-- r4456: 12.4b, R5.22, NY.54. A missing country prevents APERAK but
-- does not prevent identifying the envelope for CONTRL. Preserve the bytes.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Reuse the qualified Z04/Z14 lexer in a separate, technical reader.
-- The business reader, reply checks and original source hashes stay unchanged.
DO $change$
DECLARE
 p record; target regprocedure; src text; props jsonb; revised text;
BEGIN
 SELECT prosrc INTO STRICT src FROM pg_proc WHERE oid='gridex_received_sources.received_prodat_spacing_v1(text)'::regprocedure;
 IF encode(sha256(convert_to(src,'UTF8')),'hex') <> '09b1fad851603539c48f2cd5646f36e25ef621abb77e516006b49c216cb39482'
 THEN RAISE EXCEPTION 'prodat_technical_spacing_predecessor_changed'; END IF;
 EXECUTE format('CREATE FUNCTION gridex_received_sources.technical_prodat_spacing_v1(source_text text)
   RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS %L',
   replace(src,'(?:UD|IT|IV)','(?:UD|IT|IV|FR|DO)'));
 REVOKE ALL ON FUNCTION gridex_received_sources.technical_prodat_spacing_v1(text) FROM PUBLIC,anon,authenticated,service_role;

 FOR p IN SELECT * FROM (VALUES
  ('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)',
   '07b9491f3d631fde7af2ea1f77552274740fbf93b7e77d275f283801a45967e1'),
  ('gridex_ediel_technical_ack.capture_source()',
   '5860ee086c1b553223f2ff9ccb7469180dca5d10fb65323318b26153009b27ff'),
  ('gridex_unattributed_intake.prodat_receiver_v1(text)',
   '67a5259b112c570064fe597978463623fb9fd237ade7b00800a57a28e5195820'),
  ('gridex_ediel_inbound_context.derive_before_received_err_response_v1(public.ediel_messages,timestamp with time zone)',
   'c003f20243d8f7758c2084ca32f76eed404ae9f7b3bfe263fa5920914f493c92')
 ) AS patches(signature,expected) LOOP
  target:=p.signature::regprocedure;
  SELECT f.prosrc,to_jsonb(f)-'prosrc' INTO STRICT src,props FROM pg_proc f WHERE oid=target;
  IF encode(sha256(convert_to(src,'UTF8')),'hex') IS DISTINCT FROM p.expected
     OR cardinality(string_to_array(src,'gridex_received_sources.received_prodat_spacing_v1('))<>2
  THEN RAISE EXCEPTION 'technical_intake_predecessor_changed: %',p.signature; END IF;
  revised:=replace(src,'gridex_received_sources.received_prodat_spacing_v1(','gridex_received_sources.technical_prodat_spacing_v1(');
  EXECUTE replace(pg_get_functiondef(target),src,revised);
  IF NOT EXISTS(SELECT FROM pg_proc f WHERE f.oid=target AND f.prosrc=revised AND to_jsonb(f)-'prosrc'=props)
  THEN RAISE EXCEPTION 'technical_intake_properties_changed: %',p.signature; END IF;
 END LOOP;
END $change$;
COMMIT;
