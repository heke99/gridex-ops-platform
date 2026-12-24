-- r4456: NY.24, R5.24, F11
-- Saknas 209 eller 226 ska kund-id anges i A905, även för fel 40. Prövningen krävde den
-- föreskrivna texten ordagrant, så ett sådant svar nekades. Den godtar nu samma text följd av
-- ', kundid=<värde>'. Allt annat är oförändrat, även gränsen på 70 tecken.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $migration$
DECLARE
 target record;source text;properties jsonb;definition text;revised text;
 old constant text:=$a$literal IS DISTINCT FROM cfg#>>ARRAY['applicationTexts',reference])$a$;
 new constant text:=$b$(literal IS DISTINCT FROM cfg#>>ARRAY['applicationTexts',reference] AND (left(literal,length((cfg#>>ARRAY['applicationTexts',reference])||', kundid=')) IS DISTINCT FROM (cfg#>>ARRAY['applicationTexts',reference])||', kundid=' OR btrim(substr(literal,length((cfg#>>ARRAY['applicationTexts',reference])||', kundid=')+1))='')))$b$;
BEGIN
 FOR target IN SELECT * FROM (VALUES
  ('gridex_ediel_ack_guide.validate_before_registered_responses_v1(text,text,jsonb)','df9f7eb0c4c9febd98c4ce015a259c3aa2dfe87d5aebe551731aa0cce4b475b9'),
  ('gridex_ediel_ack_guide.validate_prodat_planned_v1(text,text,jsonb,jsonb)','fc4e3716205fbe2862e2cccf02cebea62aa03c74f763927aaf86fd1ce9e83c4a')
 ) v(signature,predecessor) LOOP
  SELECT p.prosrc,to_jsonb(p)-'prosrc',pg_get_functiondef(p.oid) INTO STRICT source,properties,definition FROM pg_catalog.pg_proc p WHERE p.oid=target.signature::regprocedure;
  IF encode(sha256(convert_to(source,'UTF8')),'hex') IS DISTINCT FROM target.predecessor OR cardinality(string_to_array(source,old))<>2
  THEN RAISE EXCEPTION 'application_error_text_predecessor_changed:%',target.signature;END IF;
  revised:=replace(source,old,new);
  EXECUTE replace(definition,source,revised);
  IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target.signature::regprocedure AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=properties)
  THEN RAISE EXCEPTION 'application_error_text_properties_changed:%',target.signature;END IF;
 END LOOP;
END $migration$;
COMMIT;
