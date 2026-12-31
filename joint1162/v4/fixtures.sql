CREATE TEMP TABLE ctx AS SELECT gen_random_uuid() co,gen_random_uuid() actor,gen_random_uuid() snapshot,repeat('b',64) h,gen_random_uuid() batch;
CREATE TEMP TABLE attempts AS
 SELECT co,actor,snapshot,h,batch,role,gen_random_uuid() AS id,gen_random_uuid() AS check_id,
 gen_random_uuid() AS trial, ord, jsonb_build_object('routeProfileId',gen_random_uuid(),'routeVersion','3','messageCode',code,'evidenceReference','intyg:'||gen_random_uuid(),'approvedAt',now()-interval '3 minutes') expected
 FROM ctx CROSS JOIN (values ('supplier','Z03',1),('esco','Z13',2)) x(role,code,ord);
UPDATE attempts SET expected=expected||jsonb_build_object('actorRole',role,'messageFamily','PRODAT','senderSubAddress',null,'receiverSubAddress',case when ord=1 then 'SCH' else null end,'edielId','88881','productionMailboxId',co);
INSERT INTO public.ediel_production_readiness_checks(id,company_id,status,checked_by,checked_at,configuration_snapshot_id,configuration_hash)
 SELECT check_id,co,'ready',actor,now()-interval '2 minutes',snapshot,h FROM attempts;
INSERT INTO public.ediel_go_live_events(id,company_id,event_type,actor_user_id,readiness_check_id,to_status,created_at,expires_at,configuration_snapshot_id,configuration_hash,metadata)
 SELECT id,co,'production_dry_run',actor,check_id,'allowed',now()-interval '1 minute'+ord*interval '1 second',now()+interval '22 hours',snapshot,h,
 jsonb_build_object('status','allowed','success',true,'blockingIssues','[]'::jsonb,'edifactPreview',null,'previewMetadata',
  jsonb_build_object('companyId',co,'environment','production','dryRunOnly',true,'wouldSend',false,'wouldBeBlocked',false,
  'senderSubAddress',expected->'senderSubAddress','receiverSubAddress',expected->'receiverSubAddress',
  'edielId',expected->'edielId','productionMailboxId',expected->'productionMailboxId',
  'productionRouteProfileId',expected->'routeProfileId','productionProdatRouteProfileId',expected->'routeProfileId',
  'excludedCapabilities','[]'::jsonb,'approvedCapabilities',(SELECT jsonb_agg(jsonb_build_object('actorRole',a.role,'messageFamily','PRODAT','approvedAt',a.expected->>'approvedAt','evidenceReference',a.expected->>'evidenceReference')) FROM attempts a),
  'selection',(expected-'approvedAt'-'evidenceReference'-'receiverSubAddress'-'senderSubAddress'-'edielId'-'productionMailboxId')||jsonb_build_object('actorRole',role,'messageFamily','PRODAT','trialId',trial,'trialGroupId',batch)))
 FROM attempts;
CREATE TEMP VIEW result AS SELECT pg_temp.proven(co,actor,snapshot,h,(SELECT id FROM attempts WHERE ord=2),(SELECT jsonb_object_agg(role,expected) FROM attempts)) ok FROM ctx;
DO $$
DECLARE q text;n int:=0;
BEGIN
 IF NOT (SELECT ok FROM result) THEN RAISE EXCEPTION 'positive blocked'; END IF;
 FOREACH q IN ARRAY ARRAY[
 'company_id=gen_random_uuid()', 'actor_user_id=gen_random_uuid()', 'readiness_check_id=gen_random_uuid()',
 'configuration_snapshot_id=gen_random_uuid()', 'configuration_hash=null','created_at=now()+interval ''1 minute''',
 'is_stale=true','expires_at=now()-interval ''1 minute''','expires_at=null','to_status=''blocked''','event_type=''other''',
 'metadata=metadata-''success''','metadata=metadata||''{"blockingIssues":[{}]}''',
 'metadata=metadata#-''{previewMetadata,wouldSend}''','metadata=jsonb_set(metadata,''{previewMetadata,wouldSend}'',''true'')',
 'metadata=jsonb_set(metadata,''{previewMetadata,wouldBeBlocked}'',''true'')',
 'metadata=jsonb_set(metadata,''{previewMetadata,dryRunOnly}'',''false'')',
 'metadata=jsonb_set(metadata,''{previewMetadata,approvedCapabilities}'',''[]'')',
 'metadata=jsonb_set(metadata,''{previewMetadata,selection,trialId}'',to_jsonb((SELECT trial FROM attempts WHERE ord=2)))',
 'metadata=jsonb_set(metadata,''{previewMetadata,selection,trialGroupId}'',to_jsonb(gen_random_uuid()))',
 'metadata=jsonb_set(metadata,''{previewMetadata,selection,actorRole}'',''"esco"'')',
 'metadata=jsonb_set(metadata,''{previewMetadata,selection,messageCode}'',''"Z01"'')',
 'metadata=jsonb_set(metadata,''{previewMetadata,selection,routeProfileId}'',to_jsonb(gen_random_uuid()))',
 'metadata=jsonb_set(metadata,''{previewMetadata,selection,routeVersion}'',''"4"'')',
 'metadata=jsonb_set(metadata,''{previewMetadata,selection,routeVersion}'',''3'')',
 'metadata=metadata#-''{previewMetadata,selection,trialId}''',
 'metadata=metadata#-''{previewMetadata,selection,routeVersion}'''
 ] LOOP
  BEGIN
   EXECUTE 'UPDATE public.ediel_go_live_events SET '||q||' WHERE id=(SELECT id FROM attempts WHERE ord=1)';
   IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'unblocked %',q; END IF;
   RAISE EXCEPTION USING ERRCODE='Z9001';
  EXCEPTION WHEN SQLSTATE 'Z9001' THEN n:=n+1; END;
 END LOOP;
 FOREACH q IN ARRAY ARRAY[
 'is_stale=true','company_id=gen_random_uuid()','checked_by=null','status=''not_ready''',
 'configuration_snapshot_id=gen_random_uuid()','configuration_hash=null','blocking_issues=''[{}]''','checked_at=now()'
 ] LOOP
  BEGIN
   EXECUTE 'UPDATE public.ediel_production_readiness_checks SET '||q||' WHERE id=(SELECT check_id FROM attempts WHERE ord=2)';
   IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'unblocked %',q; END IF;
   RAISE EXCEPTION USING ERRCODE='Z9001';
  EXCEPTION WHEN SQLSTATE 'Z9001' THEN n:=n+1; END;
 END LOOP;
 IF NOT (SELECT ok FROM result) OR n<>35 THEN RAISE EXCEPTION 'restore %',n; END IF;
 RAISE NOTICE 'PASS valid pair, % inconsistent receipts blocked, valid pair restored',n;
END $$;

DO $$
DECLARE bad text; n int:=0;
BEGIN
 FOREACH bad IN ARRAY ARRAY['','0','-1','01','2147483648','100000000000000'] LOOP
  BEGIN
   UPDATE attempts SET expected=jsonb_set(expected,'{routeVersion}',to_jsonb(bad)) WHERE ord=1;
   UPDATE public.ediel_go_live_events SET metadata=jsonb_set(metadata,'{previewMetadata,selection,routeVersion}',to_jsonb(bad)) WHERE id=(SELECT id FROM attempts WHERE ord=1);
   IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'invalid version %',bad; END IF;
   RAISE EXCEPTION USING ERRCODE='Z9001';
  EXCEPTION WHEN SQLSTATE 'Z9001' THEN n:=n+1; END;
 END LOOP;
 FOREACH bad IN ARRAY ARRAY['expires_at=''infinity''','created_at=now()-interval ''2 days''',
 'metadata=jsonb_set(metadata,''{previewMetadata,excludedCapabilities}'',''null'')',
 'metadata=jsonb_set(metadata,''{previewMetadata,excludedCapabilities}'',''[{"actorRole":"esco","messageFamily":"PRODAT"}]'')',
 'metadata=jsonb_set(metadata,''{previewMetadata,approvedCapabilities,0,approvedAt}'',''"unrelated"'')'
 ] LOOP
  BEGIN
   EXECUTE 'UPDATE public.ediel_go_live_events SET '||bad||' WHERE id=(SELECT id FROM attempts WHERE ord=2)';
   IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'inconsistent %',bad; END IF;
   RAISE EXCEPTION USING ERRCODE='Z9001';
  EXCEPTION WHEN SQLSTATE 'Z9001' THEN n:=n+1; END;
 END LOOP;
 IF n<>11 THEN RAISE EXCEPTION 'count'; END IF;
 RAISE NOTICE 'PASS 11 invalid versions, time and capability cases';
END $$;
UPDATE public.ediel_go_live_events SET metadata=jsonb_set(metadata,'{previewMetadata,excludedCapabilities}','[{"actorRole":"esco","messageFamily":"UTILTS"}]');
DO $$BEGIN IF (SELECT ok FROM result) IS DISTINCT FROM true THEN RAISE EXCEPTION 'unrelated family'; END IF; END$$;
DO $$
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
-- Remove each side's evidence from each receipt, regardless of iteration order.
DO $$
DECLARE i integer; j text; n int:=0;
BEGIN
 FOR i IN 1..2 LOOP
  FOREACH j IN ARRAY ARRAY['supplier','esco'] LOOP
   BEGIN
    UPDATE public.ediel_go_live_events SET metadata=jsonb_set(metadata,'{previewMetadata,approvedCapabilities}',
     (SELECT jsonb_agg(x) FROM jsonb_array_elements(metadata#>'{previewMetadata,approvedCapabilities}') a(x) WHERE x->>'actorRole'<>j))
      WHERE id=(SELECT id FROM attempts WHERE ord=i);
    IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'missing role %',j; END IF;
    RAISE EXCEPTION USING ERRCODE='Z9001';
   EXCEPTION WHEN SQLSTATE 'Z9001' THEN n:=n+1; END;
   BEGIN
    UPDATE public.ediel_go_live_events SET metadata=jsonb_set(metadata,'{previewMetadata,approvedCapabilities}',
     (metadata#>'{previewMetadata,approvedCapabilities}')||(SELECT jsonb_agg(x) FROM jsonb_array_elements(metadata#>'{previewMetadata,approvedCapabilities}') a(x) WHERE x->>'actorRole'=j))
      WHERE id=(SELECT id FROM attempts WHERE ord=i);
    IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'duplicate role %',j; END IF;
    RAISE EXCEPTION USING ERRCODE='Z9001';
   EXCEPTION WHEN SQLSTATE 'Z9001' THEN n:=n+1; END;
  END LOOP;
 END LOOP;
 IF n<>8 THEN RAISE EXCEPTION 'test count'; END IF;
 RAISE NOTICE 'PASS all 8 duplicate and missing capability cases';
END $$;
UPDATE attempts SET expected=jsonb_set(expected,'{messageCode}','"Z01"') WHERE role='supplier';
DO $$BEGIN IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Z03 must not use a Z01 proof'; END IF; END$$;
UPDATE public.ediel_go_live_events SET metadata=jsonb_set(metadata,'{previewMetadata,selection,messageCode}','"Z01"') WHERE id=(SELECT id FROM attempts WHERE role='supplier');
DO $$BEGIN IF (SELECT ok FROM result) IS DISTINCT FROM true THEN RAISE EXCEPTION 'valid Z01 for Z01'; END IF; END$$;
UPDATE attempts SET ord=3-ord;
UPDATE public.ediel_go_live_events e SET created_at=now()-interval '1 minute'+a.ord*interval '1 second' FROM attempts a WHERE e.id=a.id;
DO $$BEGIN IF (SELECT ok FROM result) IS DISTINCT FROM true THEN RAISE EXCEPTION 'reverse order'; END IF; END$$;
UPDATE public.ediel_go_live_events SET metadata=jsonb_set(metadata,'{previewMetadata,approvedCapabilities}',
 (SELECT jsonb_agg(x) FROM jsonb_array_elements(metadata#>'{previewMetadata,approvedCapabilities}') a(x) WHERE x->>'actorRole'<>'esco'))
 WHERE id=(SELECT id FROM attempts WHERE ord=2);
DO $$BEGIN IF (SELECT ok FROM result) IS DISTINCT FROM false THEN RAISE EXCEPTION 'last misses esco'; END IF;
 RAISE NOTICE 'PASS Z03 denied for Z01 proof, explicit Z01, reverse order, missing ESCO evidence in last event';
END$$;
ROLLBACK;
