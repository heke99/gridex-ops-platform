-- Del 32. Bara antal och ålder för hela kön i den hämtade miljön, även andra körningars reservationer.
-- Samma urval, ordning, lås och behörigheter som förut.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  target regprocedure := 'public.gridex_claim_inbound_answers_v1(text,uuid[],integer)'::regprocedure;
  body text := pg_get_functiondef(target);
  old_return text := $s$RETURN jsonb_build_object('token',token,'sources',to_jsonb(picked));$s$;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
    IS DISTINCT FROM '943d17014f6648cbe251ad5537b508652e876362232142638a6b546ac35f2f3a'
    OR position(old_return IN body)=0 THEN
    RAISE EXCEPTION 'inbound_answer_claim_source_changed';
  END IF;
  EXECUTE replace(body,old_return,$s$RETURN (
    SELECT jsonb_build_object('token',token,'sources',to_jsonb(picked),'waiting',count(*),
      'oldestSeconds',greatest(0,floor(extract(epoch FROM
        (clock_timestamp()-min(least(w.queued_at,coalesce(m.message_received_at,m.created_at))))))))
    FROM gridex_inbound_answers.waiting w
    JOIN public.ediel_messages m ON m.id=w.ediel_message_id
    WHERE w.environment=p_environment
  );$s$);
END
$patch$;
COMMIT;
