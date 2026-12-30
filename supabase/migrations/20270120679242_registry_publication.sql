-- Privat omprövning av ett redan fattat filbeslut. En kandidat ger aldrig
-- rätt att välja en aktör, använda en väg eller skicka ett meddelande.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_registry_import.publication_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 decision_id uuid NOT NULL UNIQUE REFERENCES gridex_registry_import.xml_file_decisions(id),
 publication jsonb NOT NULL CHECK(jsonb_typeof(publication)='object' AND publication @> '{"version":1}'),
 publication_sha256 text NOT NULL CHECK(publication_sha256=encode(sha256(convert_to(publication::text,'UTF8')),'hex')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gridex_registry_import.publication_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.publication_plans FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_registry_import.publication_plans FROM PUBLIC,anon,authenticated,service_role;
DO $guard$
BEGIN
 IF EXISTS(SELECT FROM pg_publication_tables WHERE schemaname='gridex_registry_import'
    AND tablename IN('xml_previews','xml_file_decisions','publication_plans')) THEN
  RAISE EXCEPTION 'ediel_registry_preview_private_storage_required';
 END IF;
END $guard$;
CREATE TRIGGER publication_plan_immutable BEFORE UPDATE OR DELETE ON gridex_registry_import.publication_plans
 FOR EACH ROW EXECUTE FUNCTION gridex_registry_import.immutable_v1();
CREATE TRIGGER publication_plan_no_truncate BEFORE TRUNCATE ON gridex_registry_import.publication_plans
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_registry_import.immutable_v1();

-- Nya fält och statusvärden kräver en ny version. En nätägare har ett
-- uttryckligt utfall per familj även när båda vägarna är spärrade.
CREATE FUNCTION gridex_registry_import.validate_publication_plan_v1(p_plan jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE item jsonb; eid text;
BEGIN
 IF jsonb_typeof(p_plan) IS DISTINCT FROM 'object'
    OR p_plan->'version' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(p_plan->'entries') IS DISTINCT FROM 'array' OR p_plan->'entries'='[]'::jsonb
    OR jsonb_typeof(p_plan->'routes') IS DISTINCT FROM 'array'
    OR p_plan-ARRAY['version','entries','routes'] <> '{}'::jsonb
 THEN RAISE EXCEPTION 'ediel_registry_publication_invalid'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_plan->'entries') LOOP
  eid:=item->>'edielId';
  IF (jsonb_typeof(item)='object' AND item-ARRAY['edielId','role','status','reasons']='{}'::jsonb
      AND jsonb_typeof(item->'edielId')='string' AND btrim(eid)<>''
      AND item->>'role' IN('grid_owner','electricity_supplier','balance_responsible')
      AND jsonb_typeof(item->'reasons')='array'
      AND ((item->>'status'='candidate' AND item->'reasons'='[]'::jsonb
         AND eid ~ '^[0-9]{5}$' AND eid NOT IN('91100','91109','91999','123456','65999'))
        OR (item->>'status'='held' AND item->'reasons'<>'[]'::jsonb))) IS NOT TRUE
  THEN RAISE EXCEPTION 'ediel_registry_publication_entry_invalid'; END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(item->'reasons')
            WHERE jsonb_typeof(value)<>'string' OR btrim(value#>>'{}')='') THEN
   RAISE EXCEPTION 'ediel_registry_publication_entry_invalid';
  END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(p_plan->'routes') LOOP
  IF (jsonb_typeof(item)='object' AND item-ARRAY['edielId','family','status','reason','routeSha256']='{}'::jsonb
      AND jsonb_typeof(item->'edielId')='string' AND item->>'family' IN('PRODAT','UTILTS')
      AND ((item->>'status'='candidate' AND item->'reason'='null'::jsonb
         AND jsonb_typeof(item->'routeSha256')='string' AND item->>'routeSha256' ~ '^[0-9a-f]{64}$')
        OR (item->>'status'='held' AND jsonb_typeof(item->'reason')='string'
         AND btrim(item->>'reason')<>'' AND item->'routeSha256'='null'::jsonb))) IS NOT TRUE
  THEN RAISE EXCEPTION 'ediel_registry_publication_route_invalid'; END IF;
 END LOOP;
 IF EXISTS(SELECT FROM jsonb_array_elements(p_plan->'entries')
           GROUP BY value->>'edielId',value->>'role' HAVING count(*)>1)
    OR EXISTS(SELECT FROM jsonb_array_elements(p_plan->'routes')
           GROUP BY value->>'edielId',value->>'family' HAVING count(*)>1)
 THEN RAISE EXCEPTION 'ediel_registry_publication_duplicate'; END IF;
 IF EXISTS(
    WITH expected AS (
     SELECT value->>'edielId' AS id,family,value->>'status' AS owner_status
     FROM jsonb_array_elements(p_plan->'entries') CROSS JOIN (VALUES('PRODAT'),('UTILTS')) AS families(family)
     WHERE value->>'role'='grid_owner'
    ), actual AS (
     SELECT value->>'edielId' AS id,value->>'family' AS family,value->>'status' AS route_status
     FROM jsonb_array_elements(p_plan->'routes')
    )
    SELECT FROM expected e FULL JOIN actual a USING(id,family)
    WHERE e.id IS NULL OR a.id IS NULL OR (a.route_status='candidate' AND e.owner_status<>'candidate')
 ) THEN RAISE EXCEPTION 'ediel_registry_publication_route_scope_invalid'; END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.validate_publication_plan_v1(jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Endast intern anropare. p_publication ska vara serverns nya beräkning.
-- Varken ett äldre filbeslut utan delplan eller ett tidigare kvitto räcker.
CREATE FUNCTION gridex_registry_import.record_publication_plan_v1(
 p_actor_user_id uuid,p_decision_id uuid,p_publication jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 d gridex_registry_import.xml_file_decisions%ROWTYPE;
 v gridex_registry_import.xml_previews%ROWTYPE;
 current_sha text;
 digest text;
 receipt uuid;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'ediel_registry_current_snapshot_required';
 END IF;
 -- Samma mutex, användarlås och registerlås som arkiv, import och filbeslut.
 current_sha:=public.ediel_registry_review_snapshot_v1(p_actor_user_id)->>'snapshotHash';
 SELECT * INTO d FROM gridex_registry_import.xml_file_decisions
 WHERE id=p_decision_id AND actor_user_id=p_actor_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_decision_unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO v FROM gridex_registry_import.xml_previews
 WHERE id=d.preview_id AND actor_user_id=p_actor_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_preview_unavailable' USING ERRCODE='42501'; END IF;
 IF d.source_sha256<>v.source_sha256 OR d.snapshot_sha256<>v.snapshot_sha256 OR d.plan_sha256<>v.plan_sha256
    OR d.generated_at<>v.generated_at OR d.approved_at<v.received_at OR d.approved_at>clock_timestamp()
    OR v.snapshot_sha256 IS DISTINCT FROM current_sha
    OR v.source_sha256<>encode(sha256(v.source_bytes),'hex')
    OR v.plan_sha256<>encode(sha256(convert_to(v.review_plan::text,'UTF8')),'hex')
    OR v.review_plan->'version' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(v.review_plan->'rows') IS DISTINCT FROM 'array' OR v.review_plan->'rows'='[]'::jsonb
 THEN RAISE EXCEPTION 'ediel_registry_review_changed'; END IF;
 IF v.generated_at < timestamptz '2026-12-27 15:52:55+00'
    OR EXISTS(SELECT FROM gridex_registry_import.xml_previews n
       WHERE n.generated_at>v.generated_at OR (n.generated_at=v.generated_at AND n.source_sha256<>v.source_sha256)
          OR (n.source_sha256=v.source_sha256 AND n.received_at>=v.received_at
             AND (n.snapshot_sha256<>v.snapshot_sha256 OR n.plan_sha256<>v.plan_sha256)))
    OR EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.created_at>=v.received_at OR b.source_sha256=v.source_sha256)
 THEN RAISE EXCEPTION 'ediel_registry_review_superseded'; END IF;
 IF jsonb_typeof(v.review_plan->'publication') IS DISTINCT FROM 'object'
    OR (v.review_plan->'publication')::text IS DISTINCT FROM p_publication::text
 THEN RAISE EXCEPTION 'ediel_registry_publication_changed'; END IF;
 PERFORM gridex_registry_import.validate_publication_plan_v1(p_publication);
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 digest:=encode(sha256(convert_to(p_publication::text,'UTF8')),'hex');
 INSERT INTO gridex_registry_import.publication_plans(decision_id,publication,publication_sha256)
 VALUES(d.id,p_publication,digest) ON CONFLICT(decision_id) DO NOTHING RETURNING id INTO receipt;
 IF receipt IS NULL THEN
  SELECT id INTO STRICT receipt FROM gridex_registry_import.publication_plans
  WHERE decision_id=d.id AND publication_sha256=digest AND publication=p_publication;
 END IF;
 RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.record_publication_plan_v1(uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
