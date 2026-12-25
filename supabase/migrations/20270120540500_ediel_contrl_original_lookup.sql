-- r4456: NY.54, SC-014
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

-- Vanligt UNB utan specialtecken. Läs högst 512 tecken och ta med avsändare, mottagare,
-- UCI:s första 14 tecken, tillämpning och testindikator. Tom och utelämnad testindikator
-- betyder samma sak. Andra avgränsare, frisättning och långa huvuden ger NULL.
-- De raderna ska alltid kunna prövas av den ordinarie tolken, även utan bolag eller referens.
CREATE INDEX ediel_messages_inbound_contrl_lookup_idx ON public.ediel_messages
  (array_replace(regexp_match(replace(replace(left(raw_payload, 512), E'\r\n', ''), E'\n', ''),
    $wire$^(?:UNA:[+][.,][?] ')?UNB[+][^+?'\r\n]*[+]([^+?'\r\n]*)[+]([^+?'\r\n]*)[+][^+?'\r\n]*[+]([^+?'\r\n]{1,14})[^+?'\r\n]*[+][^+?'\r\n]*[+]([^+?'\r\n]*)(?:(?:[+][^+?'\r\n]*){0,3}|(?:[+][^+?'\r\n]*){3}[+](1?))'$wire$),
    NULL::text, ''::text))
  WHERE direction = 'inbound' AND raw_payload IS NOT NULL;

-- Ändra bara entydighetskontrollen, med samma ägare, rättigheter och övriga prövningar.
DO $migration$
DECLARE
  target regprocedure := 'gridex_ediel_technical_ack.require_contrl_v1(public.ediel_messages)'::regprocedure;
  body text;
  definition text;
  lookup text;
  first_pos integer;
  next_pos integer;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO STRICT body, definition FROM pg_proc WHERE oid = target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> '0f063b70a5154094be4120b9d3e4549b6617c405c9ac5fb17eb25a23ca5fe9c2' THEN
    RAISE EXCEPTION 'ediel_technical_ack_original_lookup_predecessor_changed';
  END IF;
  -- Hämta samma uttryck från indexet så att frågan aldrig får en egen variant.
  SELECT pg_get_expr(indexprs, indrelid) INTO STRICT lookup FROM pg_index
    WHERE indexrelid = 'public.ediel_messages_inbound_contrl_lookup_idx'::regclass;
  first_pos := strpos(body, ' -- Source-prescribed first14');
  next_pos := strpos(body, ' IF EXISTS(SELECT FROM jsonb_array_elements(tokens)cm');
  IF first_pos < 1 OR next_pos <= first_pos OR lookup IS NULL THEN
    RAISE EXCEPTION 'ediel_technical_ack_original_lookup_missing';
  END IF;
  EXECUTE replace(definition, body, left(body, first_pos - 1) || format($guard$
 -- Bara bolagets eget, redan styrkta original i rätt miljö får bära svaret.
 -- Ett likadant UNB även hos ett annat bolag gör fortfarande referensen flertydig.
 IF NOT EXISTS (
   SELECT FROM (
     SELECT o.id, o.company_id, o.environment, gridex_ediel_technical_ack.envelope(o.raw_payload) AS e
     FROM public.ediel_messages o
     WHERE o.direction = 'inbound' AND o.raw_payload IS NOT NULL
       AND (%1$s = ARRAY[
         array_to_string(ARRAY(SELECT jsonb_array_elements_text(evidence#>'{originalUNB,sender}')), ':'),
         array_to_string(ARRAY(SELECT jsonb_array_elements_text(evidence#>'{originalUNB,receiver}')), ':'),
         evidence#>>'{originalUNB,uciReference}', evidence#>>'{originalUNB,applicationReference}',
         evidence#>>'{originalUNB,testIndicator}']
         -- Samma förfilter som tidigare för huvuden som saknar en säker indexnyckel.
         -- Läs till exempel inte en hel XML-fil med tolken för att finna ett UNB.
         OR (%1$s IS NULL AND (
           coalesce(evidence#>>'{originalUNB,uciReference}', '') !~ '^[A-Za-z0-9]+$'
           OR (left(o.raw_payload,3) = 'UNA' AND (substring(o.raw_payload,5,1) <> '+'
             OR substring(o.raw_payload,7,1) <> '?' OR substring(o.raw_payload,9,1) <> ''''))
           OR CASE WHEN char_length(evidence#>>'{originalUNB,uciReference}') = 14
             THEN strpos(translate(o.raw_payload,E'?\r\n',''),'+'||(evidence#>>'{originalUNB,uciReference}')) > 0
             ELSE strpos(translate(o.raw_payload,E'?\r\n',''),'+'||(evidence#>>'{originalUNB,uciReference}')||'+') > 0
               OR strpos(translate(o.raw_payload,E'?\r\n',''),'+'||(evidence#>>'{originalUNB,uciReference}')||'''') > 0
             END)))
       -- 2.6. En upprepad fil har ett eget svar. Den får varken skymma
       -- originalet eller räknas ihop med en annan upprepning.
       AND (o.id=source.id OR (NOT gridex_unattributed_intake.is_repeated_v1(source.id)
         AND NOT gridex_unattributed_intake.is_repeated_v1(o.id)))
       AND (source.inbound_email_message_id IS NULL OR
         gridex_ediel_technical_ack.file_mail_v1(o.inbound_email_message_id) IS DISTINCT FROM source.inbound_email_message_id)
     OFFSET 0
   ) old
   WHERE old.e->>'environment' = m.environment
     AND old.e->'sender' = evidence#>'{originalUNB,sender}'
     AND old.e->'receiver' = evidence#>'{originalUNB,receiver}'
     AND old.e->>'applicationReference' = evidence#>>'{originalUNB,applicationReference}'
     AND old.e->>'uciReference' = evidence#>>'{originalUNB,uciReference}'
   HAVING count(*) = 1 AND bool_and(old.id = source.id AND old.environment = m.environment
     AND (old.company_id = m.company_id OR old.company_id IS NULL))
 ) THEN RAISE EXCEPTION 'ediel_technical_ack_original_ambiguous'; END IF;
$guard$, lookup) || substr(body, next_pos));
END
$migration$;
COMMIT;
