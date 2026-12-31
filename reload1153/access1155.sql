BEGIN;
CREATE TEMP TABLE subjects AS SELECT actor_user_id as assigned, id as preview, gen_random_uuid() as additional,gen_random_uuid() as employee FROM gridex_registry_import.xml_previews;
INSERT INTO auth.users(id) SELECT additional FROM subjects UNION SELECT employee FROM subjects;
INSERT INTO public.user_profiles(id) SELECT additional FROM subjects UNION SELECT employee FROM subjects;
INSERT INTO public.admin_users(user_id,role) SELECT additional,'super_admin' FROM subjects;
GRANT SELECT ON subjects TO service_role;
SET LOCAL ROLE service_role;
DO $$
DECLARE t record; v jsonb; e record; denied int:=0;
BEGIN
SELECT * INTO STRICT t FROM subjects;
FOR e IN SELECT * FROM (VALUES(t.additional,t.preview,'ediel_registry_preview_unavailable'),(t.assigned,gen_random_uuid(),'ediel_registry_preview_unavailable'),(t.employee,t.preview,'ediel_registry_preview_super_admin_required'),(null::uuid,t.preview,'ediel_registry_preview_super_admin_required')) AS cases(uid,pid,expected) LOOP
 BEGIN
   PERFORM public.ediel_registry_file_decision_v1(e.uid,e.pid);
   RAISE EXCEPTION 'expected denial';
 EXCEPTION WHEN insufficient_privilege THEN
   IF SQLERRM<>e.expected THEN RAISE; END IF;
   denied:=denied+1;
 END;
END LOOP;
v:=public.ediel_registry_file_decision_v1(t.assigned,t.preview);
IF denied<>4 OR (v#>>'{registerReadback,receiptId}') IS NULL OR v->>'published' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'invalid receipt'; END IF;
END $$;
RESET ROLE;
SELECT 'PASS 4 refused, 1 rightful owner read, transaction rolled back';
ROLLBACK;
