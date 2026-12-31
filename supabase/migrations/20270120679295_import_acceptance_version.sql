-- Private forward candidate for newly recorded signed PDF imports after 79208.
-- Preserve separate terms metadata and the canonical evidence. No data backfill.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $guard$
DECLARE
 target constant regprocedure := 'public.gridex_finalize_admin_imported_signed_agreement_v1()'::regprocedure;
 anchor constant text := $old$signed_version = coalesce(terms_version, contract_version, 'v1'),$old$;
 replacement constant text := $new$signed_version = case when energy_direction='consumption' then contract_version else coalesce(terms_version, contract_version, 'v1') end,$new$;
 definition text;
 body text;
 owner_id oid;
 rights aclitem[];
BEGIN
 SELECT pg_get_functiondef(oid),prosrc,proowner,proacl INTO STRICT definition,body,owner_id,rights
 FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='trigger'::regtype
   AND proconfig=ARRAY['search_path=public, private, extensions, pg_catalog, pg_temp'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql');
 IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM
    'ae440f981366020ae3823828146370819e7ebf56432d7be76938519d2223816b'
    OR cardinality(string_to_array(definition,anchor))<>2 THEN
   RAISE EXCEPTION 'import_signed_version_source_changed' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(definition,anchor,replacement);
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND proowner=owner_id AND proacl IS NOT DISTINCT FROM rights
   AND prosecdef AND proconfig=ARRAY['search_path=public, private, extensions, pg_catalog, pg_temp']
   AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='7bcfc2d8f7dd732e5a7c474a69ba199434c50534ef57c46fb7b1a7f573f04539') THEN
   RAISE EXCEPTION 'import_signed_version_result_changed' USING ERRCODE='55000';
 END IF;
END $guard$;
COMMIT;
