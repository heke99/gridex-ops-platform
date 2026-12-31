-- Bolagets egen lagtext publiceras och arkiveras bara av plattformens administratör. Tidigare prövade bara appen det.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.patch_function(target regprocedure,edits text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text:=replace(pg_get_functiondef(target),E'\r',''); edit text[];
BEGIN
  FOREACH edit SLICE 1 IN ARRAY edits LOOP
    IF (length(definition)-length(replace(definition,edit[1],'')))/length(edit[1])<>1 THEN
      RAISE EXCEPTION 'predecessor_changed: %: %',target,left(edit[1],60);
    END IF;
    definition:=replace(definition,edit[1],edit[2]);
  END LOOP;
  EXECUTE definition;
END $$;

SELECT pg_temp.patch_function('public.gridex_publish_tenant_legal_override(uuid,uuid,uuid)',ARRAY[
  ARRAY[$a$begin
  update public.tenant_legal_overrides$a$,$b$begin
  if public.canonical_actor_is_platform_admin(p_actor_user_id) is not true then
    raise exception using errcode='42501',message='tenant_legal_actor_forbidden';
  end if;
  update public.tenant_legal_overrides$b$]
]);

-- Den gamla arkiveringen vet inte vem som gör det. Den nås därför bara genom den nya.
CREATE FUNCTION public.gridex_archive_draft_tenant_legal_override_v2(p_company_id uuid,p_override_id uuid,p_actor_user_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
begin
  if public.canonical_actor_is_platform_admin(p_actor_user_id) is not true then
    raise exception using errcode='42501',message='tenant_legal_actor_forbidden';
  end if;
  return public.gridex_archive_draft_tenant_legal_override(p_company_id,p_override_id);
end $$;
REVOKE ALL ON FUNCTION public.gridex_archive_draft_tenant_legal_override_v2(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_archive_draft_tenant_legal_override_v2(uuid,uuid,uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.gridex_archive_draft_tenant_legal_override(uuid,uuid) FROM service_role;

DROP FUNCTION pg_temp.patch_function(regprocedure,text[]);
COMMIT;
