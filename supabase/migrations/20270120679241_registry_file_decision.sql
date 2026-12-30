-- Beslut om en granskad källa. Inga ändringar i registret eller i utskicksbehörigheter.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Samma lås, ordning, läsrätt och registerbild som i 79240. Kärnan
-- ligger privat. Behåll den publika funktionens identitet för alla anrop
-- inklusive arkivering och beslutsprövning i redan öppna anslutningar.
CREATE FUNCTION gridex_registry_import.review_snapshot_core_v1(p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE ids text[]; items jsonb; missing jsonb; result jsonb; owners jsonb;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 PERFORM public.ediel_read_registry_preview_snapshot_v1(p_actor_user_id,ARRAY[]::text[]);
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 SELECT coalesce(array_agg(DISTINCT identifier_value ORDER BY identifier_value),'{}'::text[])
 INTO ids FROM public.platform_actor_identifiers
 WHERE lower(identifier_type) IN('edielid','ediel_id') AND nullif(btrim(identifier_value),'') IS NOT NULL;
 IF cardinality(ids)>4096 THEN RAISE EXCEPTION 'ediel_registry_review_snapshot_limit'; END IF;
 items:=public.ediel_read_registry_preview_snapshot_v1(p_actor_user_id,ids)->'actors';
 IF jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) IS DISTINCT FROM
    (SELECT count(*) FROM public.platform_actor_identifiers i
     WHERE lower(i.identifier_type) IN('edielid','ediel_id') AND i.identifier_value=ANY(ids))
 THEN RAISE EXCEPTION 'ediel_registry_review_snapshot_incomplete'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('actorId',a.id,'name',a.name) ORDER BY a.id),'[]'::jsonb)
 INTO missing FROM public.platform_market_actors a
 WHERE NOT EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=a.id
   AND lower(i.identifier_type) IN('edielid','ediel_id') AND nullif(btrim(i.identifier_value),'') IS NOT NULL);
 -- Även en bolagsspecifik nätägare kan förhindra en dubblett. Lämna
 -- aldrig hela denna interna serverbild till webbläsaren.
 LOCK TABLE public.grid_owners IN SHARE MODE;
 SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY g.id),'[]'::jsonb) INTO owners FROM (
  SELECT id,name,company_id,ediel_id,org_number,communication_email,default_prodat_subaddress,
    default_utilts_subaddress,is_active,verified_for_customer_flow,environment FROM public.grid_owners
 ) g;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 result:=jsonb_build_object('actors',items,'unidentified',missing,'gridOwners',owners);
 RETURN result||jsonb_build_object('snapshotHash',encode(sha256(convert_to(result::text,'UTF8')),'hex'));
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.review_snapshot_core_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- created_at i batches är transaktionens starttid. Bind även den exakta
-- mängden importer, så att samma fil kan granskas på nytt efter en import
-- även när registeruppgifterna i sig är oförändrade. Inga import-id exponeras.
CREATE OR REPLACE FUNCTION public.ediel_registry_review_snapshot_v1(p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE result jsonb; imports jsonb;
BEGIN
 result:=gridex_registry_import.review_snapshot_core_v1(p_actor_user_id);
 SELECT coalesce(jsonb_agg(jsonb_build_array(import_run_id,ui_run_id,source_sha256,normalized_sha256)
                ORDER BY source_sha256 COLLATE "C"),'[]'::jsonb)
 INTO imports FROM gridex_registry_import.batches;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 RETURN result||jsonb_build_object('snapshotHash',encode(sha256(convert_to(
   jsonb_build_array(result->>'snapshotHash',imports)::text,'UTF8')),'hex'));
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_review_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_registry_review_snapshot_v1(uuid) TO service_role;

CREATE TABLE gridex_registry_import.xml_file_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 preview_id uuid NOT NULL UNIQUE REFERENCES gridex_registry_import.xml_previews(id),
 actor_user_id uuid NOT NULL,
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[0-9a-f]{64}$'),
 snapshot_sha256 text NOT NULL CHECK(snapshot_sha256 ~ '^[0-9a-f]{64}$'),
 plan_sha256 text NOT NULL CHECK(plan_sha256 ~ '^[0-9a-f]{64}$'),
 generated_at timestamptz NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(isfinite(generated_at) AND generated_at<=approved_at),
 UNIQUE(source_sha256)
);
ALTER TABLE gridex_registry_import.xml_file_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.xml_file_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_registry_import.xml_file_decisions FROM PUBLIC,anon,authenticated,service_role;
DO $guard$
BEGIN
 IF EXISTS(SELECT FROM pg_publication_tables WHERE schemaname='gridex_registry_import'
    AND tablename IN('xml_previews','xml_file_decisions')) THEN
  RAISE EXCEPTION 'ediel_registry_preview_private_storage_required';
 END IF;
END $guard$;
CREATE TRIGGER xml_file_decision_immutable BEFORE UPDATE OR DELETE ON gridex_registry_import.xml_file_decisions
 FOR EACH ROW EXECUTE FUNCTION gridex_registry_import.immutable_v1();
CREATE TRIGGER xml_file_decision_no_truncate BEFORE TRUNCATE ON gridex_registry_import.xml_file_decisions
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_registry_import.immutable_v1();

-- Endast servern läser originalet för att på nytt räkna fram planen med aktuell kod.
-- Klienten ska aldrig skicka nya byte, en användaridentitet eller en normaliserad postlista.
CREATE FUNCTION public.ediel_registry_review_source_v1(p_actor_user_id uuid,p_preview_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 SELECT jsonb_build_object('sourceBase64',replace(encode(source_bytes,'base64'),E'\n',''),'sourceSha256',source_sha256)
 INTO result FROM gridex_registry_import.xml_previews
 WHERE id=p_preview_id AND actor_user_id=p_actor_user_id AND source_sha256=encode(sha256(source_bytes),'hex');
 IF result IS NULL THEN RAISE EXCEPTION 'ediel_registry_preview_unavailable' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_review_source_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_registry_review_source_v1(uuid,uuid) TO service_role;

-- Historikkvittot tillhör den egna kopian. Det bevisar ett filbeslut,
-- aldrig att filen fortfarande är aktuell eller att den får publiceras.
CREATE FUNCTION public.ediel_registry_file_decision_v1(p_actor_user_id uuid,p_preview_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 IF NOT EXISTS (SELECT FROM gridex_registry_import.xml_previews
                WHERE id=p_preview_id AND actor_user_id=p_actor_user_id) THEN
  RAISE EXCEPTION 'ediel_registry_preview_unavailable' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object('decisionId',id,'previewId',preview_id,'sourceSha256',source_sha256,
  'snapshotSha256',snapshot_sha256,'planSha256',plan_sha256,'generatedAt',generated_at,
  'approvedAt',approved_at,'status','file_approved','published',false)
 INTO result FROM gridex_registry_import.xml_file_decisions
 WHERE preview_id=p_preview_id AND actor_user_id=p_actor_user_id;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_file_decision_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_registry_file_decision_v1(uuid,uuid) TO service_role;

-- Tre återsända summor binder det användaren såg. Den sjätte parametern är
-- serverns nyräknade plan, aldrig hämtad från ett formulär eller från lagrad JSON.
CREATE FUNCTION public.ediel_approve_registry_preview_v1(
 p_actor_user_id uuid,p_preview_id uuid,p_source_sha256 text,p_snapshot_sha256 text,
 p_plan_sha256 text,p_recomputed_plan jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 v gridex_registry_import.xml_previews%ROWTYPE;
 existing_preview uuid;
 current_sha text;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'ediel_registry_current_snapshot_required';
 END IF;
 -- Först den installerade låsordningen. Samma mutex används av import och arkiv.
 current_sha:=public.ediel_registry_review_snapshot_v1(p_actor_user_id)->>'snapshotHash';
 SELECT * INTO v FROM gridex_registry_import.xml_previews WHERE id=p_preview_id AND actor_user_id=p_actor_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_preview_unavailable' USING ERRCODE='42501'; END IF;
 IF p_source_sha256 IS DISTINCT FROM v.source_sha256 OR p_snapshot_sha256 IS DISTINCT FROM v.snapshot_sha256
    OR p_plan_sha256 IS DISTINCT FROM v.plan_sha256 OR v.snapshot_sha256 IS DISTINCT FROM current_sha
    OR v.source_sha256 IS DISTINCT FROM encode(sha256(v.source_bytes),'hex')
    OR v.plan_sha256 IS DISTINCT FROM encode(sha256(convert_to(v.review_plan::text,'UTF8')),'hex')
    OR p_recomputed_plan IS DISTINCT FROM v.review_plan OR v.review_plan->'version' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(v.review_plan->'rows') IS DISTINCT FROM 'array' OR jsonb_array_length(v.review_plan->'rows')=0
 THEN RAISE EXCEPTION 'ediel_registry_review_changed'; END IF;
 -- Ägarens ersättningsfil är genererad 27 december kl. 16.52.55 svensk tid.
 -- Äldre källor inklusive den återkallade junikällan är enbart historik.
 -- Sju-dagarsvarningen i sidan är fortsatt rådgivande. Tid i registret är inte källtid.
 IF v.generated_at < timestamptz '2026-12-27 15:52:55+00'
    OR v.generated_at>v.received_at OR v.received_at>clock_timestamp()
    OR EXISTS (SELECT FROM gridex_registry_import.xml_previews n
       WHERE n.generated_at>v.generated_at OR (n.generated_at=v.generated_at AND n.source_sha256<>v.source_sha256))
    OR EXISTS (SELECT FROM gridex_registry_import.batches b WHERE b.created_at>=v.received_at OR b.source_sha256=v.source_sha256)
 THEN RAISE EXCEPTION 'ediel_registry_review_superseded'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 -- En fil kan finnas i flera privata arkiv men beslutas bara en gång.
 -- Samma knapptryckning får tillbaka sitt eget kvitto, ingen annans.
 SELECT preview_id INTO existing_preview FROM gridex_registry_import.xml_file_decisions
 WHERE source_sha256=v.source_sha256;
 IF NOT FOUND THEN
  INSERT INTO gridex_registry_import.xml_file_decisions
    (preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at)
   VALUES(v.id,p_actor_user_id,v.source_sha256,v.snapshot_sha256,v.plan_sha256,v.generated_at);
 ELSIF existing_preview<>v.id THEN
  RAISE EXCEPTION 'ediel_registry_file_already_approved';
 END IF;
 RETURN public.ediel_registry_file_decision_v1(p_actor_user_id,p_preview_id);
END $$;
REVOKE ALL ON FUNCTION public.ediel_approve_registry_preview_v1(uuid,uuid,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_approve_registry_preview_v1(uuid,uuid,text,text,text,jsonb) TO service_role;
COMMIT;
