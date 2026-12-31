from pathlib import Path
sql=Path('v3/check.sql').read_text()
a=sql.index("    AND s->>'routeProfileId'=")
sql=sql[:a]+"""    AND (s->'actorRole')=expected->'actorRole' AND (s->'messageFamily')=expected->'messageFamily'
    AND v->'productionRouteProfileId'=expected->'routeProfileId'
    AND v->'productionProdatRouteProfileId'=expected->'routeProfileId'
    AND jsonb_typeof(expected->'routeProfileId')='string' AND length(expected->>'routeProfileId')>0
    AND jsonb_typeof(expected->'productionMailboxId')='string' AND length(expected->>'productionMailboxId')>0
    AND jsonb_typeof(expected->'edielId')='string' AND expected->>'edielId' ~ '^[0-9]{5}$'
    AND v->'productionMailboxId'=expected->'productionMailboxId' AND v->'edielId'=expected->'edielId'
    AND jsonb_typeof(expected->'senderSubAddress') IN ('string','null')
    AND jsonb_typeof(expected->'receiverSubAddress') IN ('string','null')
    AND v->'senderSubAddress'=expected->'senderSubAddress'
    AND v->'receiverSubAddress'=expected->'receiverSubAddress'
""" +sql[a:]
Path('v4/check.sql').write_text(sql)
tests=Path('v3/fixtures.sql').read_text().replace('INSERT INTO public.ediel_production_readiness_checks','''UPDATE attempts SET expected=expected||jsonb_build_object('actorRole',role,'messageFamily','PRODAT','senderSubAddress',null,'receiverSubAddress',case when ord=1 then 'SCH' else null end,'edielId','88881','productionMailboxId',co);
INSERT INTO public.ediel_production_readiness_checks''',1).replace("'excludedCapabilities','[]'","""'senderSubAddress',expected->'senderSubAddress','receiverSubAddress',expected->'receiverSubAddress',
  'edielId',expected->'edielId','productionMailboxId',expected->'productionMailboxId',
  'productionRouteProfileId',expected->'routeProfileId','productionProdatRouteProfileId',expected->'routeProfileId',
  'excludedCapabilities','[]'""").replace("expected-'approvedAt'-'evidenceReference'", """expected-'approvedAt'-'evidenceReference'-'receiverSubAddress'-'senderSubAddress'-'edielId'-'productionMailboxId'""")
tests=tests.replace('-- Remove each side',"""DO $$
DECLARE i integer; k text; n int:=0;
BEGIN
 FOR i IN 1..2 LOOP
  FOREACH k IN ARRAY ARRAY['productionRouteProfileId','productionProdatRouteProfileId','senderSubAddress','receiverSubAddress','productionMailboxId','edielId'] LOOP
   BEGIN
    UPDATE public.ediel_go_live_events SET metadata=jsonb_set(metadata,ARRAY['previewMetadata',k],to_jsonb('WRONG'::text)) WHERE id=(SELECT id FROM attempts WHERE ord=i);
    IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'changed %',k; END IF;
    RAISE EXCEPTION USING ERRCODE='Z9001';
   EXCEPTION WHEN SQLSTATE 'Z9001' THEN n:=n+1; END;
   BEGIN
    UPDATE public.ediel_go_live_events SET metadata=metadata #- ARRAY['previewMetadata',k] WHERE id=(SELECT id FROM attempts WHERE ord=i);
    IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'missing %',k; END IF;
    RAISE EXCEPTION USING ERRCODE='Z9001';
   EXCEPTION WHEN SQLSTATE 'Z9001' THEN n:=n+1; END;
  END LOOP;
 END LOOP;
 IF n<>24 THEN RAISE EXCEPTION 'field count'; END IF;
 RAISE NOTICE 'PASS 24 incorrect or missing sender, receiver, mailbox and route fields, explicit null preserved';
END $$;
-- Remove each side""")
Path('v4/fixtures.sql').write_text(tests)
for n in ('run.py','run.sh'):Path('v4/'+n).write_bytes(Path('v3/'+n).read_bytes())
