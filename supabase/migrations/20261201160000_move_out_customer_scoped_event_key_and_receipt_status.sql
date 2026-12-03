-- API-60: the move-out domain event key omitted the customer while the API
-- ledger and the completion receipt are scoped per customer. Two customers of
-- the same API client using the same Idempotency-Key collided on
-- domain_events_idempotency_key_idx and the second submission rolled back.
-- New events use a versioned key that includes the customer; existing event
-- keys are kept unchanged (the v2 prefix cannot collide with them).
--
-- API-62: a SQL replay returned the completion's current workflow status
-- (e.g. in_review) while the receipt contract only allows the original
-- 'submitted'. Every completion is created as 'submitted', so the replay
-- returns that original receipt value, like the active-submission replay.
--
-- Only these two exact fragments change; everything else in the definition
-- (tenant scope, locks, validation, audit) is preserved byte for byte.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_submit_customer_move_out_v1(jsonb)'::regprocedure);
  old_event_key text := $old_key$    'customer-move-out:' || v_company_id::text || ':' ||
      v_api_client_id::text || ':' || v_idempotency_key,$old_key$;
  new_event_key text := $new_key$    'customer-move-out:v2:' || v_company_id::text || ':' ||
      v_api_client_id::text || ':' || v_customer_id::text || ':' || v_idempotency_key,$new_key$;
  old_replay_status text := $old_status$      'status', v_existing.status,$old_status$;
  new_replay_status text := $new_status$      'status', 'submitted',$new_status$;
BEGIN
  IF length(definition) - length(replace(definition, old_event_key, '')) <> length(old_event_key)
     OR length(definition) - length(replace(definition, old_replay_status, '')) <> length(old_replay_status)
     OR strpos(definition, 'customer_move_out_idempotency_conflict') = 0
     OR strpos(definition, old_replay_status) <= strpos(definition, 'customer_move_out_idempotency_conflict') THEN
    RAISE EXCEPTION 'Unexpected move-out command definition';
  END IF;
  EXECUTE replace(replace(definition, old_event_key, new_event_key), old_replay_status, new_replay_status);
END;
$migration$;
