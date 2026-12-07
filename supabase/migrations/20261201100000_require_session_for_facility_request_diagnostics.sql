-- F-DB1: the platform diagnostics reader must also require an allowed current
-- session, like gridex_list_legacy_facility_domain_events_v1. Only the guard is
-- added; signature, SECURITY DEFINER, search_path, owner and grants are kept.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $owner$
DECLARE
  owner regprocedure := 'public.gridex_read_facility_request_diagnostics_v1(uuid[])'::regprocedure;
  original text;
  definition text;
  metadata jsonb;
  acl aclitem[];
  candidate text;
  marker constant text := E'  BEGIN\n    IF NOT public.gridex_user_is_platform_admin() THEN';
BEGIN
  SELECT p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc',p.proacl
    INTO STRICT original,definition,metadata,acl FROM pg_proc p WHERE p.oid=owner;
  IF encode(sha256(convert_to(original,'UTF8')),'hex')<>'bb4d9544f1b5d89d9a1c5e437418cd64758cb103a974571bdcbfc1864cd398b3'
    OR strpos(original,marker)=0
  THEN RAISE EXCEPTION 'facility_request_diagnostics_owner_source_changed'; END IF;

  candidate:=replace(original,marker,E'  BEGIN\n'
    ||E'    IF public.gridex_is_current_session_allowed() IS NOT TRUE THEN\n'
    ||E'      RAISE EXCEPTION ''facility_request_diagnostics_session_required'' USING ERRCODE=''42501'';\n'
    ||E'    END IF;\n'
    ||E'    IF NOT public.gridex_user_is_platform_admin() THEN');
  EXECUTE replace(definition,original,candidate);

  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=owner AND to_jsonb(p)-'prosrc'=metadata
      AND p.prosrc=candidate AND p.proacl IS NOT DISTINCT FROM acl)
  THEN RAISE EXCEPTION 'facility_request_diagnostics_owner_metadata_changed'; END IF;
END
$owner$;
COMMIT;
