-- SIM-02B. Uppgiften "Svara på PRODAT" sa bara "Avgör svaret för varje rad" när ombudet inte var godkänt.
-- Nu står det vilket ombud det gäller, för vem, och vad handläggaren ska göra. Texten byts när frågan om ombudet är avgjord.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $m$
DECLARE own constant regprocedure:='gridex_received_sources.record_prodat_answer_review_v1(uuid,uuid,boolean)';
 body text:=pg_get_functiondef(own);grants aclitem[];settings text[];pair text[];
BEGIN
 SELECT proacl,proconfig INTO grants,settings FROM pg_proc WHERE oid=own;
 FOREACH pair SLICE 1 IN ARRAY ARRAY[
  ['written jsonb;'||chr(10)||'BEGIN','written jsonb;agent text;'||chr(10)||'BEGIN'],
  [' v_title:=''Svara på PRODAT ''',$n$ IF lines<>'[]'::jsonb AND EXISTS(SELECT FROM public.ediel_manual_review_items r WHERE r.company_id=m.company_id AND r.ediel_message_id=m.id
   AND r.issue_type='PRODAT_SENDER_TRANSPORT_UNDECIDED' AND r.status IN('open','in_review')) THEN
  SELECT 'Avsändarens ombud '||coalesce(nullif(btrim(w#>>'{sender,0}'),''),'(okänt id)')||' är inte godkänt för '||coalesce(nullif(btrim(w->>'legalSender'),''),'(okänt id)')
    ||'. Inget är ändrat. Kontrollera uppdraget, godkänn ombudet i aktörsregistret och kör sedan om meddelandet. ' INTO agent FROM gridex_ack_authority.wire_v1(m.raw_payload)w;
 END IF;
$n$||' v_title:=''Svara på PRODAT '''],
  ['CASE WHEN held IS NULL THEN ''Avgör svaret för varje rad. ''','CASE WHEN agent IS NOT NULL THEN agent WHEN held IS NULL THEN ''Avgör svaret för varje rad. '''],
  ['(t.metadata->''openLines'' IS DISTINCT FROM lines OR','(t.metadata->>''writtenText'' IS DISTINCT FROM v_text OR t.metadata->''openLines'' IS DISTINCT FROM lines OR']] LOOP
  IF (length(body)-length(replace(body,pair[1],'')))/length(pair[1])<>1 THEN RAISE EXCEPTION 'prodat_answer_task_anchor:%',pair[1];END IF;
  body:=replace(body,pair[1],pair[2]);
 END LOOP;
 EXECUTE body;
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=own AND p.proacl IS NOT DISTINCT FROM grants AND p.proconfig IS NOT DISTINCT FROM settings AND p.prosecdef) THEN RAISE EXCEPTION 'prodat_answer_task_rights';END IF;
END $m$;
COMMIT;
