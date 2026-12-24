-- PM.14 / NY.61: an answer with several transactions is matched to its request value by value.
-- The reader accepted consumption only, so fed-in energy never answered the request for it.
-- The direction belongs to the requested metering point, never to the received value.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $r4456_mixed_evidence$
DECLARE
 target CONSTANT regprocedure:='gridex_e66_intake.read_mixed_e73_evidence_v1(uuid,text,uuid,uuid,text)';
 predecessor CONSTANT text:='02b049a65cb7a949cb82d8be955fd1348eeb7709ffbfba495e4c2e36110863d1';
 successor CONSTANT text:='5fc6e9a860f6f4e7e7864ab5c0746ab26c7216ea3dacc7652ac3b1e9d641cf86';
 old_text CONSTANT text:=$old$v.reading_type='consumption' AND v.direction='consumption'$old$;
 new_text CONSTANT text:=$new$(v.reading_type,v.direction)=(SELECT d.direction,d.direction FROM (SELECT CASE WHEN coalesce(mp.product_direction,mp.measurement_type)='production'
        THEN 'production' ELSE 'consumption' END AS direction FROM public.metering_points mp WHERE (mp.company_id,mp.id)=(p_company,request.metering_point_id)) d)$new$;
 before_metadata jsonb;before_source text;definition text;
BEGIN
 SELECT to_jsonb(p)-'prosrc',p.prosrc,pg_get_functiondef(p.oid) INTO before_metadata,before_source,definition FROM pg_catalog.pg_proc p WHERE p.oid=target;
 IF encode(sha256(convert_to(before_source,'UTF8')),'hex')=successor THEN RETURN;END IF;
 IF encode(sha256(convert_to(before_source,'UTF8')),'hex') IS DISTINCT FROM predecessor THEN RAISE EXCEPTION 'mixed_e73_production_predecessor_changed' USING ERRCODE='55000';END IF;
 -- CREATE OR REPLACE keeps the signature, the owner and the grants.
 EXECUTE replace(definition,before_source,replace(before_source,old_text,new_text));
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target AND to_jsonb(p)-'prosrc'=before_metadata
   AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=successor) THEN
  RAISE EXCEPTION 'mixed_e73_production_postimage_changed' USING ERRCODE='55000';
 END IF;
END
$r4456_mixed_evidence$;
