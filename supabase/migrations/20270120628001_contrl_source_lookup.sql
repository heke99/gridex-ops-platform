-- r4456: NY.54, SC-014. Keep the two existing authority checks, including
-- cross-company ambiguity, unassigned originals and nonstandard wire syntax.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

-- One reply per source (replies_pkey). A match in the existing loop requires
-- originalUNB = envelope and envelope.uciReference = the requested UCI.
-- Bound the index entry even for malformed historical evidence.
CREATE INDEX contrl_reply_uci_idx ON gridex_ediel_technical_ack.replies
 (company_id, environment, ("left"(evidence#>>'{originalUNB,uciReference}',14)));

DO $migration$
DECLARE
 target regprocedure;
 definition text;
 metadata jsonb;
 digest text;
 lookup text;
 old_from constant text := $s$FROM public.ediel_messages o
     WHERE o.direction = 'inbound' AND o.raw_payload IS NOT NULL$s$;
 columns constant text := 'SELECT o.id, o.company_id, o.environment, o.raw_payload, o.inbound_email_message_id ';
 first_arm text;
 second_arm text;
 last_arm constant text := $s$END)))
       -- 2.6.$s$;
 original constant text := $s$WHERE b.status='ready' AND b.company_id=m.company_id AND r.company_id=b.company_id$s$;
BEGIN
 SELECT pg_get_expr(indexprs,indrelid) INTO STRICT lookup FROM pg_index
 WHERE indexrelid='public.ediel_messages_inbound_contrl_lookup_idx'::regclass AND indisvalid;
 -- Reuse the existing B-tree for both equality and IS NULL. No second
 -- index build over the entire message history is needed.
 first_arm:=old_from||E'\n       AND ('||lookup||' = ARRAY[';
 second_arm:='OR ('||lookup||' IS NULL AND (';
 FOREACH target IN ARRAY ARRAY[
  'gridex_ediel_technical_ack.require_contrl_v1(public.ediel_messages)'::regprocedure,
  'gridex_ediel_technical_ack.retained_source_v1(public.ediel_messages,boolean)'::regprocedure
 ] LOOP
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc',encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    INTO STRICT definition,metadata,digest FROM pg_proc p WHERE oid=target;
  IF target='gridex_ediel_technical_ack.require_contrl_v1(public.ediel_messages)'::regprocedure THEN
   IF digest<>'98899790ac1f386ce749e33f194dc0d8ecc487820e0b71678e4efe9d28e0bf59'
      OR cardinality(string_to_array(definition,first_arm))<>2 OR cardinality(string_to_array(definition,second_arm))<>2
      OR cardinality(string_to_array(definition,last_arm))<>2 THEN
    RAISE EXCEPTION 'unexpected_contrl_original_lookup';
   END IF;
   -- Equality and IS NULL are disjoint. Keep the original file, repeat,
   -- envelope and identity checks on their complete union.
   definition:=replace(definition,first_arm,'FROM ('||columns||old_from||' AND '||lookup||' = ARRAY[');
   definition:=replace(definition,second_arm,'UNION ALL '||columns||old_from||' AND '||lookup||' IS NULL AND (');
   definition:=replace(definition,last_arm,$s$END)
     OFFSET 0) o
     WHERE true
       -- 2.6.$s$);
  ELSE
   -- 21.0 (602000) also narrows short UCI lookups. Its only change
   -- here is the lower bound 8 -> 1. Retain the installed expression.
   IF digest NOT IN ('d1aea69e1be9071521bb34c56a4fdbc5695ba0ee88558d6bbba1dec634854f73',
                     'e1ebc969b21da06a61775e096132defc84b854f3b019b64fdddd0c98151ec991')
    OR cardinality(string_to_array(definition,original))<>2 OR strpos(definition,'ORDER BY s.id FOR SHARE OF b,r,s LOOP')=0
    OR strpos(definition,$s$r.evidence->'originalUNB'=h$s$)=0 OR strpos(definition,$s$a->>'uciRef'=h->>'uciReference'$s$)=0 THEN
    RAISE EXCEPTION 'unexpected_retained_source_lookup';
   END IF;
   -- Avoid detoasting payloads before joining to the selected reply, even
   -- when the planner prefers a sequential scan on a few large rows.
   -- Keep the payload hash in that same check: a hash join can otherwise
   -- turn it into a join key and hash every large file before matching IDs.
   definition:=replace(definition,'AND b.payload_sha256=encode(sha256(convert_to(s.raw_payload,',
     'AND CASE WHEN s.id=r.source_message_id THEN b.payload_sha256=encode(sha256(convert_to(s.raw_payload,');
   definition:=replace(definition,$s$>0)
  ORDER BY s.id FOR SHARE OF b,r,s LOOP$s$, $s$>0) ELSE false END
  ORDER BY s.id FOR SHARE OF b,r,s LOOP$s$);
   definition:=replace(definition,original,original||$s$
   AND "left"(r.evidence#>>'{originalUNB,uciReference}',14)="left"(a->>'uciRef',14)$s$);
  END IF;
  EXECUTE definition;
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM metadata THEN
    RAISE EXCEPTION 'contrl_lookup_metadata_changed: %', target;
  END IF;
 END LOOP;
END $migration$;
COMMIT;
