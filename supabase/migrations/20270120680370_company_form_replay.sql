-- ONB-03/05. Bara det anrop som faktiskt skapade bolaget får köra
-- följdstegen och vid fel återkalla inbjudningar eller arkivera.
-- Återanvänd samma lås och begäranskontroll för bolag och arbetsytor.
-- Svarsmarkören lagras aldrig i det sparade resultatet.
BEGIN;
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.canonical_provision_company_v3_pre_invitation_intent(jsonb)'::regprocedure);
  replay constant text := 'return v_existing.result_payload;';
  created constant text := 'return v_result;';
BEGIN
  IF cardinality(string_to_array(definition, replay)) <> 2
     OR cardinality(string_to_array(definition, created)) <> 2
     OR position('form_request_hash' in definition) > 0 THEN
    RAISE EXCEPTION 'company_form_replay_prerequisite_changed';
  END IF;
  EXECUTE replace(replace(definition, replay, $r$
    if p_command ? 'form_request_hash' then
      return v_existing.result_payload || jsonb_build_object('idempotent_replay', true);
    end if;
    return v_existing.result_payload;$r$), created, $c$
  if p_command ? 'form_request_hash' then
    return v_result || jsonb_build_object('idempotent_replay', false);
  end if;
  return v_result;$c$);
END
$migration$;
COMMIT;
