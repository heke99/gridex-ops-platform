-- Två skilda transaktioner bakom samma aktiva val. Båda kontrollerar
-- behörigheten, arkivfilen och den beräknade effekten för samma visning.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.ediel_confirm_registry_changes_v1(
 p_actor_user_id uuid,p_preview_id uuid,p_recomputed_plan jsonb,p_records jsonb,p_binding text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 checked jsonb;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_commit_scope_required'; END IF;
 checked:=gridex_registry_import.review_effects_v1(
   p_actor_user_id,p_preview_id,p_recomputed_plan,p_records,'confirm',p_binding);
 IF (checked#>'{effects,0,version}'='4'::jsonb AND checked->>'bindingSha256'=p_binding
    AND checked->>'previewId'=p_preview_id::text AND checked->'published'='false'::jsonb
    AND (checked->>'decisionId')::uuid IS NOT NULL) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_review_receipt_mismatch'; END IF;
 RETURN jsonb_build_object('previewId',p_preview_id,'bindingSha256',p_binding,
   'decisionId',checked->>'decisionId','published',false);
END $$;

CREATE FUNCTION public.ediel_commit_registry_changes_v1(
 p_actor_user_id uuid,p_preview_id uuid,p_recomputed_plan jsonb,p_records jsonb,p_binding text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 RETURN gridex_registry_import.commit_registry_write_v1(
   p_actor_user_id,p_preview_id,p_recomputed_plan,p_records,p_binding);
END $$;

REVOKE ALL ON FUNCTION public.ediel_confirm_registry_changes_v1(uuid,uuid,jsonb,jsonb,text)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ediel_commit_registry_changes_v1(uuid,uuid,jsonb,jsonb,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_confirm_registry_changes_v1(uuid,uuid,jsonb,jsonb,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ediel_commit_registry_changes_v1(uuid,uuid,jsonb,jsonb,text) TO service_role;
COMMIT;
