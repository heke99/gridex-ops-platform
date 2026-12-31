-- En systemtestkörning rensas i ett steg: status, kopplingar, steg, filer och revisionsrad. Går något fel är allt orört.
-- Testinställningar för flera testpaket byts också i ett steg.
BEGIN;
SET LOCAL lock_timeout='5s';

-- En körning som redan är avbruten kan rensas klart. En körning med bevis eller intyg rensas aldrig.
CREATE FUNCTION public.canonical_cancel_and_clear_system_test_run(p_company_id uuid,p_actor_user_id uuid,p_test_run_id uuid,p_reason text,p_test_case_code text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE v_run public.ediel_test_runs%rowtype; v_messages bigint; v_steps bigint; v_artifacts bigint; v_result jsonb;
BEGIN
 IF p_company_id IS NULL OR p_actor_user_id IS NULL OR nullif(btrim(p_reason),'') IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='system_test_cleanup_invalid';
 END IF;
 IF NOT public.canonical_actor_is_authorized(p_company_id,p_actor_user_id,'ediel_testing.write',false) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='system_test_cleanup_not_authorized';
 END IF;
 SELECT r.* INTO v_run FROM public.ediel_test_runs r WHERE r.id=p_test_run_id AND r.company_id=p_company_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='system_test_run_not_found'; END IF;
 IF v_run.environment IS DISTINCT FROM 'test' OR v_run.environment_type IS DISTINCT FROM 'tgt_test'::public.ediel_environment_type OR v_run.is_stale
    OR NOT (v_run.status='cancelled' OR (v_run.status IN ('draft','running') AND v_run.completed_at IS NULL)) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='system_test_run_not_clearable';
 END IF;
 IF EXISTS(SELECT FROM public.actor_test_attempts a WHERE a.test_run_id=v_run.id) OR EXISTS(SELECT FROM public.actor_test_manual_attestations m WHERE m.test_run_id=v_run.id) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='system_test_run_has_evidence';
 END IF;

 UPDATE public.ediel_test_runs r SET status='cancelled',failure_reason=btrim(p_reason),completed_at=now(),updated_by=p_actor_user_id,updated_at=now()
  WHERE r.id=v_run.id AND r.status<>'cancelled';
 DELETE FROM public.ediel_test_run_messages m WHERE m.test_run_id=v_run.id AND m.company_id=p_company_id;
 GET DIAGNOSTICS v_messages=ROW_COUNT;
 DELETE FROM public.ediel_test_run_steps s WHERE s.test_run_id=v_run.id AND s.company_id=p_company_id;
 GET DIAGNOSTICS v_steps=ROW_COUNT;
 DELETE FROM public.ediel_test_artifacts a WHERE a.test_run_id=v_run.id AND a.company_id=p_company_id;
 GET DIAGNOSTICS v_artifacts=ROW_COUNT;

 v_result:=jsonb_build_object('previousStatus',v_run.status,'messages',v_messages,'steps',v_steps,'artifacts',v_artifacts);
 INSERT INTO public.audit_logs(company_id,actor_user_id,action,entity_type,entity_id,metadata)
 VALUES(p_company_id,p_actor_user_id,'ediel.system_test.cancel_and_clear_run','ediel_system_test',v_run.id::text,
  jsonb_build_object('testRunId',v_run.id,'edielMessageId',null,'reason',btrim(p_reason),'testCaseCode',p_test_case_code,'cleared',v_result));
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.canonical_cancel_and_clear_system_test_run(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_cancel_and_clear_system_test_run(uuid,uuid,uuid,text,text) TO service_role;

-- Varje del går genom samma prövning som ett enskilt byte. Nekas en del ändras ingen.
CREATE FUNCTION public.canonical_switch_ediel_test_settings_batch(p_items jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE v_item jsonb; v_result jsonb:='[]';
BEGIN
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR p_items='[]'::jsonb OR jsonb_array_length(p_items)>20
    OR (SELECT count(DISTINCT item#>>'{settings,company_id}')<>1 OR bool_or(item#>>'{settings,company_id}' IS NULL) FROM jsonb_array_elements(p_items) item) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='test_settings_incomplete';
 END IF;
 FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  v_result:=v_result||jsonb_build_array(public.canonical_switch_ediel_test_settings(v_item->'settings',v_item->>'configuration_role',v_item->>'reason'));
 END LOOP;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.canonical_switch_ediel_test_settings_batch(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_switch_ediel_test_settings_batch(jsonb) TO service_role;
COMMIT;
