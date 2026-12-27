-- r4456: 24.3
-- 678001 bygger serieläsaren från den här versionen av kvittensläsaren.
-- Därför måste just den här ändringen kunna köras före 678001 även när 650001 körs sist.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE item record; edit record; body text; definition text; metadata jsonb; wanted text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('public.gridex_read_outbound_acks_for_source_v2(uuid,text,uuid,text)'::regprocedure,'fb435c77b62ca23099bf677e3736f8d63aeb394a4efd6eba4f1035863afafbf8')) v(target,fingerprint) LOOP
  SELECT p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc'-'proargdefaults' INTO STRICT body,definition,metadata FROM pg_catalog.pg_proc p WHERE p.oid=item.target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM item.fingerprint THEN
   RAISE EXCEPTION 'company_scope_prerequisite_changed' USING ERRCODE='55000',DETAIL=item.target::text; END IF;
  wanted:=body;
  FOR edit IN SELECT * FROM (VALUES
   ('gridex_read_outbound_acks_for_source_v2',$t$IF s.id IS NULL THEN RAISE EXCEPTION 'ack_original_inbound_source_required';END IF;$t$,
    $t$-- Samma svar som när handläggaren saknar rätt i det bolag som äger meddelandet.
 IF s.id IS NULL THEN RAISE EXCEPTION 'ediel_ack_replay_actor_not_authorized' USING ERRCODE='42501';END IF;$t$)) v(name,before,after)
   WHERE item.target::text LIKE '%'||v.name||'(%' LOOP
   IF cardinality(string_to_array(wanted,edit.before))<>2 THEN RAISE EXCEPTION 'company_scope_prerequisite_changed' USING ERRCODE='55000',DETAIL=item.target::text; END IF;
   wanted:=replace(wanted,edit.before,edit.after);
  END LOOP;
  EXECUTE replace(definition,body,wanted);
  IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid=item.target AND p.prosrc=wanted AND p.prosrc<>body AND to_jsonb(p)-'prosrc'-'proargdefaults'=metadata) THEN
   RAISE EXCEPTION 'company_scope_function_changed' USING ERRCODE='55000',DETAIL=item.target::text; END IF;
 END LOOP;
END $migration$;

COMMIT;
