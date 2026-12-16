-- R44.3 P27. Extend the existing 0062 profile table without replacing its callers or grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex')
     FROM pg_proc WHERE oid = 'gridex_ediel_ack_guide.message_reference_profile_violation_v1(text)'::regprocedure)
     IS DISTINCT FROM 'bb9d36d8f3ef3889e9f69b64aa3063e722fc2c1d688e505e383ac5f5bac07ced'
 THEN RAISE EXCEPTION 'Unexpected predecessor for Ediel 0062 profile bounds'; END IF;
END $guard$;
-- BEGIN CANONICAL MESSAGE REFERENCE PROJECTION
-- {"sourceVersion":"e7f136557434125146f6188490e9eaffbd4ad4cee640f11dea3d6d31f6b47405","inputManifest":{"lib/ediel/core/edifactReferenceConstraints.ts":"26a533dfe9850e58e1b26329d9aa081da3e063f2dd3858b36f4e193b0dbd4e6b","docs/ediel/masterplan-v2/registers/source_manifest.json":"ae5561799f6c81d78a139e4f5f82e74228bb765369fc6876668ae99ac338892d","scripts/generate-ediel-message-reference-projection.cjs":"ef61ac29db8d7091a67be5d126ce6e71036b96e42bad4f500381a702c794cca5"},"projection":{"version":1,"field":"0062","maximumDecodedLength":14,"profiles":[{"technicalProfile":["PRODAT","D","97A","UN","E2SE6A"],"source":{"id":"P","filename":"260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B(6).pdf","sha256":"83c2f1d2915851d2e670731f6ab404ef06c9b9def282afbafdfa0eda836a6e95","pages":[41,84]}},{"technicalProfile":["APERAK","D","96A","UN","E2SE6A"],"source":{"id":"P","filename":"260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B(6).pdf","sha256":"83c2f1d2915851d2e670731f6ab404ef06c9b9def282afbafdfa0eda836a6e95","pages":[97,105]}},{"technicalProfile":["PRODAT","D","97A","UN","E2SE6B"],"source":{"id":"P","filename":"260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B(6).pdf","sha256":"83c2f1d2915851d2e670731f6ab404ef06c9b9def282afbafdfa0eda836a6e95","pages":[41,84]}},{"technicalProfile":["APERAK","D","96A","UN","E2SE6B"],"source":{"id":"P","filename":"260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B(6).pdf","sha256":"83c2f1d2915851d2e670731f6ab404ef06c9b9def282afbafdfa0eda836a6e95","pages":[97,105]}},{"technicalProfile":["UTILTS","D","02B","UN","E5SE5A"],"source":{"id":"U","filename":"260331_Ediel_UTILTS-APERAK_Anvisning_version_25-A-4.pdf","sha256":"0524c18f38864ebe081dec9d3d53f1797b224ef0af7b01986627e895f47d99be","pages":[71,100]}},{"technicalProfile":["APERAK","D","04A","UN","E5SE5A"],"source":{"id":"U","filename":"260331_Ediel_UTILTS-APERAK_Anvisning_version_25-A-4.pdf","sha256":"0524c18f38864ebe081dec9d3d53f1797b224ef0af7b01986627e895f47d99be","pages":[112,120]}},{"technicalProfile":["PRODAT","D","97A","UN","E2SE7A"],"source":{"id":"P27","filename":"Version_27-A_261104_Ediel_PRODAT_APERAK_Anvisning_version_27-A_16-B (1).pdf","sha256":"ef2e066f307bce0ece2190cade990ea19bacb2f58b56f0cf8071edceebd4376e","pages":[42,86]}},{"technicalProfile":["APERAK","D","96A","UN","E2SE7A"],"source":{"id":"P27","filename":"Version_27-A_261104_Ediel_PRODAT_APERAK_Anvisning_version_27-A_16-B (1).pdf","sha256":"ef2e066f307bce0ece2190cade990ea19bacb2f58b56f0cf8071edceebd4376e","pages":[99,107]}}]}}
-- END CANONICAL MESSAGE REFERENCE PROJECTION
-- Compile the immutable wire constants from the pinned edition once.
DO $compile$
DECLARE
  rules CONSTANT jsonb := gridex_ediel_rules.current_edition();
  utilts CONSTANT text := rules#>>'{regler,UTILTS-VERSION,perioder,2,params,versioner,0}';
  p26 CONSTANT text := rules#>>'{regler,PRODAT-VERSION-SAND,perioder,0,params,versioner,0}';
  p27 CONSTANT text := rules#>>'{regler,PRODAT-VERSION-SAND,perioder,1,params,versioner,0}';
  definition text := $definition$
CREATE OR REPLACE FUNCTION gridex_ediel_ack_guide.message_reference_profile_violation_v1(p_raw text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE cfg jsonb:='{"version":1,"field":"0062","maximumDecodedLength":14,"profiles":[{"technicalProfile":["PRODAT","D","97A","UN","@p26@"],"source":{"id":"P","filename":"260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B(6).pdf","sha256":"83c2f1d2915851d2e670731f6ab404ef06c9b9def282afbafdfa0eda836a6e95","pages":[41,84]}},{"technicalProfile":["APERAK","D","96A","UN","@p26@"],"source":{"id":"P","filename":"260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B(6).pdf","sha256":"83c2f1d2915851d2e670731f6ab404ef06c9b9def282afbafdfa0eda836a6e95","pages":[97,105]}},{"technicalProfile":["PRODAT","D","97A","UN","E2SE6B"],"source":{"id":"P","filename":"260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B(6).pdf","sha256":"83c2f1d2915851d2e670731f6ab404ef06c9b9def282afbafdfa0eda836a6e95","pages":[41,84]}},{"technicalProfile":["APERAK","D","96A","UN","E2SE6B"],"source":{"id":"P","filename":"260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B(6).pdf","sha256":"83c2f1d2915851d2e670731f6ab404ef06c9b9def282afbafdfa0eda836a6e95","pages":[97,105]}},{"technicalProfile":["UTILTS","D","02B","UN","@utilts@"],"source":{"id":"U","filename":"260331_Ediel_UTILTS-APERAK_Anvisning_version_25-A-4.pdf","sha256":"0524c18f38864ebe081dec9d3d53f1797b224ef0af7b01986627e895f47d99be","pages":[71,100]}},{"technicalProfile":["APERAK","D","04A","UN","@utilts@"],"source":{"id":"U","filename":"260331_Ediel_UTILTS-APERAK_Anvisning_version_25-A-4.pdf","sha256":"0524c18f38864ebe081dec9d3d53f1797b224ef0af7b01986627e895f47d99be","pages":[112,120]}},{"technicalProfile":["PRODAT","D","97A","UN","@p27@"],"source":{"id":"P27","filename":"Version_27-A_261104_Ediel_PRODAT_APERAK_Anvisning_version_27-A_16-B (1).pdf","sha256":"ef2e066f307bce0ece2190cade990ea19bacb2f58b56f0cf8071edceebd4376e","pages":[42,86]}},{"technicalProfile":["APERAK","D","96A","UN","@p27@"],"source":{"id":"P27","filename":"Version_27-A_261104_Ediel_PRODAT_APERAK_Anvisning_version_27-A_16-B (1).pdf","sha256":"ef2e066f307bce0ece2190cade990ea19bacb2f58b56f0cf8071edceebd4376e","pages":[99,107]}}]}'::jsonb;tokens jsonb:=gridex_utilts_binding.wire_tokens_v1(p_raw);token jsonb;profile jsonb;maximum integer;reference jsonb;
BEGIN
 IF tokens IS NULL THEN RETURN false;END IF; -- Existing syntax owner handles unreadable wire.
 FOR token IN SELECT t FROM jsonb_array_elements(tokens)t LOOP
  IF token->>'tag'='UNH' THEN
   maximum:=NULL;
   FOR profile IN SELECT p FROM jsonb_array_elements(cfg->'profiles')p LOOP
    IF NOT EXISTS(SELECT FROM jsonb_array_elements_text(profile->'technicalProfile')WITH ORDINALITY part(value,position)
     WHERE token#>>ARRAY['elements','2',(part.position-1)::text] IS DISTINCT FROM part.value) THEN maximum:=(cfg->>'maximumDecodedLength')::integer;EXIT;END IF;
   END LOOP;
   reference:=token#>'{elements,1}';
  ELSIF token->>'tag'='UNT' THEN reference:=token#>'{elements,2}';
  ELSE CONTINUE;END IF;
  IF maximum IS NOT NULL AND EXISTS(SELECT FROM jsonb_array_elements_text(coalesce(reference,'[]'::jsonb))part WHERE char_length(part)>maximum) THEN RETURN true;END IF;
  IF token->>'tag'='UNT' THEN maximum:=NULL;END IF;
 END LOOP;
 RETURN false;
END $$;
$definition$;
BEGIN
  IF rules->>'editionDataHash' IS DISTINCT FROM 'a5eb8d65d1609f4db44807fea4d0cfaa8a85d6a56004477dacbd899064920866'
     OR utilts IS NULL OR utilts !~ '^[A-Z0-9]{6}$'
     OR p26 IS NULL OR p26 !~ '^[A-Z0-9]{6}$'
     OR p27 IS NULL OR p27 !~ '^[A-Z0-9]{6}$'
  THEN RAISE EXCEPTION 'Unexpected Ediel wire profile edition'; END IF;
  definition := replace(definition, '@utilts@', utilts);
  definition := replace(definition, '@p26@', p26);
  definition := replace(definition, '@p27@', p27);
  EXECUTE definition;
END
$compile$;
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
