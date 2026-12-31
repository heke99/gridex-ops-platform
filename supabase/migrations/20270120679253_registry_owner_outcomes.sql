-- Anropas internt efter den atomiska XML-importen, med importlåsen kvar.
-- Samma funktion i simuleringen och vid tillämpning efter separat beslut.
-- Ingen publik ingång. Inga beslut, utskick eller ändringar vid installation.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_registry_import.verify_owner_outcomes_v1(
 p_actor uuid,p_run uuid,p_source text,p_records jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 preview jsonb; confirmed jsonb; expected text[]; actual text[];
 eligible integer; initial_auto uuid[]; items jsonb;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF current_setting('transaction_isolation')<>'read committed' OR jsonb_typeof(p_records) IS DISTINCT FROM 'array'
    OR (p_source ~ '^[0-9a-f]{64}$') IS NOT TRUE OR NOT EXISTS(
      SELECT FROM gridex_registry_import.batches b
      WHERE b.ui_run_id=p_run AND b.actor_user_id=p_actor AND b.source_kind='companies_xml'
       AND b.source_sha256=p_source AND b.normalized_sha256=encode(sha256(convert_to(p_records::text,'UTF8')),'hex')
       AND b.result @> '{"errors":0,"conflicts":0,"reusedExistingRun":false}'::jsonb)
 THEN RAISE EXCEPTION 'ediel_registry_owner_batch_required'; END IF;

 SELECT coalesce(array_agg(r->>'edielId' ORDER BY r->>'edielId'),'{}') INTO expected
 FROM jsonb_array_elements(p_records) r WHERE r->'roles' ? 'grid_owner';
 IF EXISTS(SELECT FROM jsonb_array_elements(p_records) r
           WHERE r->>'market' IS DISTINCT FROM 'EL' OR (r->>'edielId' ~ '^[0-9]{5}$') IS NOT TRUE
              OR r->>'edielId' IN ('91100','91109','91999','65999'))
    OR cardinality(expected)<>(SELECT count(DISTINCT id) FROM unnest(expected) id)
 THEN RAISE EXCEPTION 'ediel_registry_owner_scope_changed'; END IF;

 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO initial_auto FROM public.platform_actor_routes WHERE auto_send_allowed;
 preview:=public.ediel_verify_imported_grid_owners_v1(p_actor,p_run,false,NULL);
 items:=preview->'items';
 IF (preview->>'uiRunId'=p_run::text AND preview->>'sourceSha256'=p_source
     AND preview->'applied'='false'::jsonb AND preview->'receiptId'='null'::jsonb
     AND preview->>'previewDigest' ~ '^[0-9a-f]{64}$' AND jsonb_typeof(items)='array') IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_owner_preview_invalid'; END IF;

 SELECT coalesce(array_agg(i->>'edielId' ORDER BY i->>'edielId'),'{}'),
        count(*) FILTER(WHERE i->'reason'='null'::jsonb)
 INTO actual,eligible FROM jsonb_array_elements(items) i;
 IF actual IS DISTINCT FROM expected OR preview->'eligible' IS DISTINCT FROM to_jsonb(eligible)
    OR preview->'blocked' IS DISTINCT FROM to_jsonb(cardinality(expected)-eligible)
    OR EXISTS(SELECT FROM jsonb_array_elements(items) i WHERE (
      jsonb_typeof(i->'newOwner')='boolean' AND
      ((i->'reason'='null'::jsonb AND i->'families' IN ('["PRODAT"]'::jsonb,'["UTILTS"]'::jsonb,'["PRODAT","UTILTS"]'::jsonb))
       OR (i->>'reason' IN ('identity','manual_review','own_actor','scope','multiple_roles','certificate',
             'ambiguous','binding','route','contact','readiness')
           AND i->'newOwner'='false'::jsonb AND i->'families'='[]'::jsonb))
     ) IS NOT TRUE)
 THEN RAISE EXCEPTION 'ediel_registry_owner_coverage_invalid'; END IF;

 -- Lokalt kvitto från samma körning. Det får inte bli ett nytt filbeslut.
 IF eligible>0 THEN
   confirmed:=public.ediel_verify_imported_grid_owners_v1(p_actor,p_run,true,preview->>'previewDigest');
   IF (confirmed-'receiptId'-'applied') IS DISTINCT FROM (preview-'receiptId'-'applied')
      OR confirmed->'applied' IS DISTINCT FROM 'true'::jsonb
      OR NOT EXISTS(SELECT FROM public.audit_logs l WHERE l.id::text=confirmed->>'receiptId'
         AND l.company_id IS NULL AND l.actor_user_id=p_actor AND l.entity_type='platform_actor_import_run'
         AND l.entity_id=p_run::text AND l.action='imported_grid_owners_verified'
         AND l.metadata->>'previewDigest'=preview->>'previewDigest')
   THEN RAISE EXCEPTION 'ediel_registry_owner_verification_changed'; END IF;
 END IF;
 IF initial_auto IS DISTINCT FROM (SELECT coalesce(array_agg(id ORDER BY id),'{}')
                                    FROM public.platform_actor_routes WHERE auto_send_allowed)
 THEN RAISE EXCEPTION 'ediel_registry_owner_send_right_changed'; END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 RETURN (SELECT coalesce(jsonb_agg(i ORDER BY i->>'edielId'),'[]'::jsonb) FROM jsonb_array_elements(items) i);
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
