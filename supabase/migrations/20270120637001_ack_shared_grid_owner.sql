-- r4456: 24.9
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $shared_grid$
DECLARE
  target regprocedure;
  definition text;
  previous CONSTANT text := $old$EXECUTE format('SELECT to_jsonb(r) FROM public.%I r WHERE r.id=$1 AND r.company_id=$2 FOR SHARE',resource.table_name) INTO resource_json USING resource.id,c;
   IF resource_json IS NULL THEN RAISE EXCEPTION 'ediel_ack_atomic_foreign_source_resource';END IF;$old$;
  replacement CONSTANT text := $new$IF resource.table_name='grid_owners' THEN
    SELECT to_jsonb(g) INTO resource_json FROM public.grid_owners g
      WHERE g.id=resource.id AND (g.company_id=c OR g.company_id IS NULL) FOR SHARE;
   ELSE
    EXECUTE format('SELECT to_jsonb(r) FROM public.%I r WHERE r.id=$1 AND r.company_id=$2 FOR SHARE',resource.table_name) INTO resource_json USING resource.id,c;
   END IF;
   IF resource_json IS NULL THEN RAISE EXCEPTION 'ediel_ack_atomic_foreign_source_resource';END IF;$new$;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'gridex_ediel_ack_replay.create_scope_v2(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)'::regprocedure,
    'gridex_ediel_ack_replay.create_v1(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(target);
    IF array_length(string_to_array(definition,previous),1) IS DISTINCT FROM 2
       OR position('(''grid_owners'',s.grid_owner_id)' in definition)=0 THEN
      RAISE EXCEPTION 'ack_grid_owner_predecessor_changed: %',target USING ERRCODE='55000';
    END IF;
    EXECUTE replace(definition,previous,replacement);
  END LOOP;
END $shared_grid$;
COMMIT;
