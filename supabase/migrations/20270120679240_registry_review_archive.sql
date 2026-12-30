-- Ett förhandsarkiv är inte en import eller ett sändgodkännande.
-- De ordinarie batches- och verifieringsfunktionerna lämnas orörda.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_registry_import.xml_previews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_user_id uuid NOT NULL,
 source_bytes bytea NOT NULL CHECK(octet_length(source_bytes) BETWEEN 1 AND 16777216),
 source_sha256 text NOT NULL CHECK(source_sha256=encode(sha256(source_bytes),'hex')),
 generated_at timestamptz NOT NULL,
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 snapshot_sha256 text NOT NULL CHECK(snapshot_sha256 ~ '^[0-9a-f]{64}$'),
 review_plan jsonb NOT NULL CHECK(jsonb_typeof(review_plan)='object' AND review_plan<>'{}'::jsonb),
 plan_sha256 text NOT NULL CHECK(plan_sha256=encode(sha256(convert_to(review_plan::text,'UTF8')),'hex')),
 CHECK(isfinite(generated_at) AND generated_at<=received_at),
 UNIQUE(actor_user_id,source_sha256,snapshot_sha256,plan_sha256)
);
ALTER TABLE gridex_registry_import.xml_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.xml_previews FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_registry_import.xml_previews FROM PUBLIC,anon,authenticated,service_role;
-- Inga rådata eller planer får publiceras genom logisk replikering.
DO $guard$
BEGIN
 IF EXISTS(SELECT FROM pg_publication_tables
    WHERE schemaname='gridex_registry_import' AND tablename='xml_previews') THEN
  RAISE EXCEPTION 'ediel_registry_preview_private_storage_required';
 END IF;
END $guard$;
CREATE TRIGGER xml_preview_immutable BEFORE UPDATE OR DELETE ON gridex_registry_import.xml_previews
 FOR EACH ROW EXECUTE FUNCTION gridex_registry_import.immutable_v1();
CREATE TRIGGER xml_preview_no_truncate BEFORE TRUNCATE ON gridex_registry_import.xml_previews
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_registry_import.immutable_v1();

CREATE FUNCTION gridex_registry_import.require_preview_admin_v1(p_actor_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role')
    OR p_actor_user_id IS NULL
    OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_preview_super_admin_required' USING ERRCODE='42501';
 END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.require_preview_admin_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- Samma låsordning och fält som ordinarie förhandsgranskning. Tomt urval
-- tar först de befintliga låsen så att listan inte kan ändras däremellan.
CREATE FUNCTION public.ediel_registry_review_snapshot_v1(p_actor_user_id uuid)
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
REVOKE ALL ON FUNCTION public.ediel_registry_review_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_registry_review_snapshot_v1(uuid) TO service_role;

CREATE FUNCTION public.ediel_read_registry_preview_v1(p_actor_user_id uuid,p_preview_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 SELECT jsonb_build_object('previewId',id,'sourceSha256',source_sha256,'generatedAt',generated_at,
  'receivedAt',received_at,'snapshotSha256',snapshot_sha256,'planSha256',plan_sha256,'reviewPlan',review_plan)
 INTO result FROM gridex_registry_import.xml_previews WHERE id=p_preview_id AND actor_user_id=p_actor_user_id;
 IF result IS NULL THEN RAISE EXCEPTION 'ediel_registry_preview_unavailable' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.ediel_read_registry_preview_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_read_registry_preview_v1(uuid,uuid) TO service_role;

CREATE FUNCTION public.ediel_archive_registry_preview_v1(p_actor_user_id uuid,p_source_base64 text,
 p_source_sha256 text,p_snapshot_sha256 text,p_review_plan jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE raw bytea; body text; doc xml; stamp text; generated timestamptz;
 digest text; preview uuid;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 IF p_source_base64 IS NULL OR octet_length(p_source_base64) NOT BETWEEN 4 AND 22369624
   OR (p_snapshot_sha256 ~ '^[0-9a-f]{64}$') IS NOT TRUE
   OR jsonb_typeof(p_review_plan) IS DISTINCT FROM 'object' OR p_review_plan='{}'::jsonb
 THEN RAISE EXCEPTION 'ediel_registry_review_input_required'; END IF;
 raw:=decode(p_source_base64,'base64');
 IF octet_length(raw) NOT BETWEEN 1 AND 16777216
   OR p_source_sha256 IS DISTINCT FROM encode(sha256(raw),'hex')
 THEN RAISE EXCEPTION 'ediel_registry_exact_source_hash_required'; END IF;

 -- Använd alltid den uppladdade filens eget datum. Konstruera ingen
 -- källtid från mottagningstid, aktuellt register eller webbläsarklocka.
 BEGIN
  body:=convert_from(raw,'UTF8');
  IF body ~* '<![[:space:]]*(DOCTYPE|ENTITY)' THEN RAISE EXCEPTION 'unsafe_declaration'; END IF;
  doc:=xmlparse(document body);
  IF cardinality(xpath('/CompanyListMessage/Header',doc))<>1
   OR cardinality(xpath('/CompanyListMessage/Market[@Code="EL"]/Company',doc))=0
  THEN RAISE EXCEPTION 'invalid_source'; END IF;
  stamp:=(xpath('/CompanyListMessage/Header/@GeneratedAt',doc))[1]::text;
  IF (stamp ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-5][0-9])$') IS NOT TRUE
  THEN RAISE EXCEPTION 'invalid_stamp'; END IF;
  generated:=stamp::timestamptz;
 EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'ediel_registry_review_xml_or_generated_at_invalid';
 END;
 IF generated>clock_timestamp() THEN RAISE EXCEPTION 'ediel_registry_review_future_source'; END IF;
 digest:=encode(sha256(convert_to(p_review_plan::text,'UTF8')),'hex');
 IF p_snapshot_sha256 IS DISTINCT FROM (public.ediel_registry_review_snapshot_v1(p_actor_user_id)->>'snapshotHash')
 THEN RAISE EXCEPTION 'ediel_registry_review_snapshot_changed'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 INSERT INTO gridex_registry_import.xml_previews
  (actor_user_id,source_bytes,source_sha256,generated_at,snapshot_sha256,review_plan,plan_sha256)
 VALUES(p_actor_user_id,raw,p_source_sha256,generated,p_snapshot_sha256,p_review_plan,digest)
 ON CONFLICT(actor_user_id,source_sha256,snapshot_sha256,plan_sha256) DO NOTHING
 RETURNING id INTO preview;
 IF preview IS NULL THEN
  SELECT id INTO STRICT preview FROM gridex_registry_import.xml_previews
   WHERE actor_user_id=p_actor_user_id AND source_sha256=p_source_sha256 AND snapshot_sha256=p_snapshot_sha256
    AND plan_sha256=digest AND source_bytes=raw AND review_plan=p_review_plan AND generated_at=generated;
 END IF;
 RETURN public.ediel_read_registry_preview_v1(p_actor_user_id,preview)-'reviewPlan';
END $$;
REVOKE ALL ON FUNCTION public.ediel_archive_registry_preview_v1(uuid,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_archive_registry_preview_v1(uuid,text,text,text,jsonb) TO service_role;
COMMIT;
