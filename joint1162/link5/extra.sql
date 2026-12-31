SAVEPOINT overlapping_runs;
-- One earlier check from the same pair, followed by a newer first role check
-- from a competing run. Each event points at the matching readiness entry.
DO $$
DECLARE d public.ediel_go_live_events; k public.ediel_production_readiness_checks; other jsonb;
BEGIN
 SELECT * INTO STRICT d FROM public.ediel_go_live_events ORDER BY created_at LIMIT 1;
 SELECT * INTO STRICT k FROM public.ediel_production_readiness_checks WHERE id=d.readiness_check_id;
 other:=jsonb_set(d.metadata,'{previewMetadata,selection,trialGroupId}',to_jsonb(gen_random_uuid()));
 UPDATE public.ediel_production_readiness_checks SET readiness_snapshot=jsonb_set(readiness_snapshot,'{latestDryRun,metadata}',other)
  WHERE readiness_snapshot#>>'{latestDryRun,id}'=d.id::text;
 UPDATE public.ediel_go_live_events SET metadata=other WHERE id=d.id;
 k.id:=gen_random_uuid(); k.checked_at:=k.checked_at-interval '2 seconds'; k.created_at:=k.checked_at;
 INSERT INTO public.ediel_production_readiness_checks SELECT k.*;
 d.id:=gen_random_uuid(); d.readiness_check_id:=k.id; d.created_at:=k.checked_at+interval '1 second';
 INSERT INTO public.ediel_go_live_events SELECT d.*;
 IF (SELECT v FROM ok) IS DISTINCT FROM false THEN RAISE EXCEPTION 'two competing trial groups'; END IF;
END $$;
ROLLBACK TO SAVEPOINT overlapping_runs;
RELEASE SAVEPOINT overlapping_runs;
DO $$BEGIN RAISE NOTICE 'PASS interleaved check from another group blocked'; END$$;
