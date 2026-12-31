-- Läser en enda mottagare ur den senaste publikationen, för kontrollen inför
-- ett uppslag. Prövningen görs av den sidvisa funktionen i 79274, som är
-- oförändrad: superadmin, bolag, publikation, väg, certifikat och utfärdarbeslut.
-- Publikationens egen dubblettkontroll omfattar alla rader, även spärrade.
-- En väg och en ägare hör till ett enda Ediel-id. Bara aktören kan delas.
-- Därför läses även varje annan mottagare i publikationen med samma aktör,
-- så att servern stoppar samma dubbletter som när hela listan läses.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.ediel_registry_recipient_row_v1(
 p_actor_user_id uuid,p_company_id uuid,p_receiver text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC'
 SET lock_timeout='2s' SET statement_timeout='60s' AS $$
DECLARE
 plan uuid; content jsonb; receivers text[]; wanted text[]; related text[]; one text; place integer;
 block jsonb; head jsonb; own jsonb; hit jsonb; found_rows jsonb:='[]'; keys constant text[]:=
   ARRAY['companyId','planId','rootsDigest','hasPriorPublication','total'];
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$') IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT s.plan_id,p.publication INTO STRICT plan,content
 FROM gridex_registry_import.electricity_sources s
 JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
 WHERE s.file_time=(SELECT max(t.file_time) FROM gridex_registry_import.electricity_sources t);
 SELECT array_agg(t->>'edielId' ORDER BY n) INTO receivers
 FROM jsonb_array_elements(content->'routes') WITH ORDINALITY AS r(t,n) WHERE t->>'family'='PRODAT';

 wanted:=ARRAY[p_receiver];
 WHILE cardinality(wanted)>0 LOOP
   one:=wanted[1]; wanted:=wanted[2:];
   place:=array_position(receivers,one)-1;
   IF place IS NULL THEN RETURN NULL; END IF;
   place:=place-place%8;
   block:=public.ediel_registry_recipient_preview_v1(p_actor_user_id,p_company_id,
     CASE WHEN place>0 THEN plan END,place);
   IF block IS NULL OR block->>'planId' IS DISTINCT FROM plan::text THEN RETURN NULL; END IF;
   IF head IS NULL THEN head:=block;
   ELSIF EXISTS(SELECT FROM unnest(keys) k WHERE head->k IS DISTINCT FROM block->k) THEN RETURN NULL; END IF;
   SELECT t INTO STRICT hit FROM jsonb_array_elements(block->'rows') t
     WHERE one=coalesce(t#>>'{route,receiverEdielId}',t->>'receiverEdielId');
   found_rows:=found_rows||jsonb_build_array(hit);
   IF own IS NULL THEN
     own:=hit;
     SELECT array_agg(DISTINCT r.party_id) INTO related
     FROM public.platform_actor_routes r
     WHERE own->>'state'='selected' AND r.actor_id=(own#>>'{route,actorId}')::uuid
       AND r.message_family='PRODAT' AND r.environment='production'
       AND r.party_id<>p_receiver AND r.party_id=ANY(receivers);
     wanted:=coalesce(related,'{}');
     -- Så många delade mottagare ska granskas i hela listan, inte här.
     IF cardinality(wanted)>7 THEN RETURN NULL; END IF;
   END IF;
 END LOOP;
 RETURN (SELECT jsonb_object_agg(k,head->k) FROM unnest(keys) k)
   ||jsonb_build_object('startedAtMs',head->'startedAtMs','finishedAtMs',block->'finishedAtMs','rows',found_rows);
EXCEPTION WHEN no_data_found OR too_many_rows OR lock_not_available OR data_exception THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_row_v1(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_row_v1(uuid,uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
