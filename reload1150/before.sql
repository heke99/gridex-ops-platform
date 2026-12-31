CREATE FUNCTION public.ediel_registry_file_decision_v1(p_actor_user_id uuid, p_preview_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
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
