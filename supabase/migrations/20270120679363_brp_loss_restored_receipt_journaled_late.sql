-- E04, PROD-113: kvittensen på återställt balansansvar kan ha kommit i tid men sparats först efter fristen.
-- Bortfallet låstes då som försenat. Mottagningstiden avgör: med bevisad mottagning senast vid fristens slut
-- blir bortfallet återställt och uppgifterna stängs. En sen kvittens och ett bortfall utan bevis förblir försenade.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $m$
DECLARE own regprocedure;body text;grants aclitem[];settings text[];pair text[];
BEGIN
 FOREACH own IN ARRAY ARRAY['public.gridex_brp_loss_watch_candidates_v1(integer)',
  'public.gridex_record_brp_loss_outcome_v1(uuid,uuid,text,timestamptz,timestamptz,uuid,text)']::regprocedure[] LOOP
  body:=pg_get_functiondef(own);SELECT proacl,proconfig INTO grants,settings FROM pg_proc WHERE oid=own;
  FOREACH pair SLICE 1 IN ARRAY CASE WHEN own='public.gridex_brp_loss_watch_candidates_v1(integer)'::regprocedure THEN ARRAY[
    ['WHERE l.status = ''open''','WHERE l.status = ''open'' OR (l.status = ''overdue'' AND r.received_at <= l.restore_due_at)']]
   ELSE ARRAY[
    ['OR loss.status <> ''open'' THEN','OR NOT (loss.status = ''open'' OR (loss.status = ''overdue'' AND p_outcome = ''restored'')) THEN'],
    ['AND t.task_type = ''ediel_brp_loss_restore'' AND','AND t.task_type IN (''ediel_brp_loss_restore'',''ediel_brp_loss_overdue'') AND'],
    ['''ediel_brp_loss_restored'', ''open'', ''restored''','''ediel_brp_loss_restored'', loss.status, ''restored''']] END LOOP
   IF (length(body)-length(replace(body,pair[1],'')))/length(pair[1])<>1 THEN RAISE EXCEPTION 'brp_loss_late_journal_anchor:%:%',own,pair[1];END IF;
   body:=replace(body,pair[1],pair[2]);
  END LOOP;
  EXECUTE body;
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=own AND p.proacl IS NOT DISTINCT FROM grants AND p.proconfig IS NOT DISTINCT FROM settings AND p.prosecdef) THEN RAISE EXCEPTION 'brp_loss_late_journal_rights:%',own;END IF;
 END LOOP;
END $m$;
COMMIT;
