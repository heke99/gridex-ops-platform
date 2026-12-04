-- Staging realignment after the HELD 20261125100139 (sha256 9fbb444b…) and, where it also ran,
-- the HELD 20261202060000 (sha256 f257f95f…). Owner decision 2026-12-02: neither is released to
-- production; the price-series inspection moves to its own read RPC (20261203050200).
-- Forward only: no migration file or schema_migrations row is rewritten or removed.
--
-- public.ediel_finance_copy_retention_basis_v1 is returned to its exact pre-100139 body
-- (prosrc sha256 f18961afa6ffdb1bc42462ee33caa04e9f820e33d8f793b87172f6b940042b1f) and
-- gridex_billing_source.price_series_invoice_inspection_basis_v1 (exact 100139 body, prosrc sha256
-- 947d71db5229bdf1ce4f913facf11dbd79a85309a695ffd020257964faba27d1) is dropped.
-- Accepted predecessors of the finance body, nothing else:
--   f18961af… production (never received 100139)          -> unchanged (no-op)
--   171f0560… already re-based by 20261203050100           -> unchanged (no-op)
--   400795bb… 100139 only                                  -> f18961af…
--   431f3574… 100139 + 20261202060000 (current staging)    -> f18961af…
-- Only prosrc changes: OID, owner, ACL, SECURITY DEFINER, search_path and all other pg_proc
-- fields are verified unchanged. The re-based F-RET-01 (20261203050100) then takes both
-- environments from f18961af… to the same post-image.
BEGIN;
-- DB05_INSTALL_OWNER_SCOPE_BEGIN
-- Same guarded atomic install capability as 20261019180500 (DB-05 audit19).
-- No role/owner/application capability persists outside this transaction.
DO $db05_install_preflight$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='postgres' AND NOT rolsuper AND rolinherit AND rolcreaterole AND rolbypassrls)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='gridex_ediel_retention_owner' AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND rolbypassrls)
 OR (SELECT nspowner FROM pg_namespace WHERE nspname='gridex_ediel_retention') IS DISTINCT FROM 'gridex_ediel_retention_owner'::regrole::oid
 OR EXISTS(SELECT FROM pg_auth_members WHERE roleid='gridex_ediel_retention_owner'::regrole AND member<>'postgres'::regrole)
 OR (SELECT jsonb_agg(jsonb_build_array(g.rolname,m.admin_option,m.inherit_option,m.set_option) ORDER BY g.rolname COLLATE "C") FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.grantor WHERE m.roleid='gridex_ediel_retention_owner'::regrole AND m.member='postgres'::regrole)
 IS DISTINCT FROM '[["postgres",false,false,true],["supabase_admin",true,false,false]]'::jsonb
 OR pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') IS DISTINCT FROM false
 OR pg_has_role('postgres','gridex_ediel_retention_owner','SET') IS DISTINCT FROM true
 OR pg_has_role('postgres','gridex_ediel_retention_owner','MEMBER') IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'db05_qualified_non_super_migration_owner_profile_required' USING ERRCODE='42501';END IF;
 IF to_regclass('pg_temp.gridex_held_inspection_realign_install_scope') IS NOT NULL THEN RAISE EXCEPTION 'db05_unexpected_existing_install_scope';END IF;
END $db05_install_preflight$;
CREATE TEMPORARY TABLE gridex_held_inspection_realign_install_scope ON COMMIT DROP AS
 SELECT (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_auth_members m) AS memberships,
 (SELECT jsonb_agg(to_jsonb(r)-'rolpassword' ORDER BY r.oid) FROM pg_roles r) AS roles,
 (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.oid) FROM pg_namespace n WHERE n.nspname IN('public','gridex_ediel_retention')) AS namespaces,
 has_schema_privilege('gridex_ediel_retention_owner','public','CREATE') AS owner_public_create;
GRANT gridex_ediel_retention_owner TO postgres WITH ADMIN FALSE, INHERIT TRUE, SET TRUE GRANTED BY postgres;
DO $db05_install_capability$ BEGIN
 IF NOT pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') THEN RAISE EXCEPTION 'db05_atomic_owner_inheritance_unavailable';END IF;
 -- No new public-function owner transfer; no temporary public CREATE.
END $db05_install_capability$;
-- DB05_INSTALL_OWNER_SCOPE_END

DO $realign_held_inspection$
DECLARE
 f constant regprocedure:='public.ediel_finance_copy_retention_basis_v1(uuid,uuid,text,text)'::regprocedure;
 pre_image constant text:='f18961afa6ffdb1bc42462ee33caa04e9f820e33d8f793b87172f6b940042b1f';
 target constant text:=$pre$BEGIN PERFORM gridex_ediel_retention.finance_actor_v1(p_company_id,p_actor_user_id,p_retention_class,CASE WHEN gridex_ediel_retention.permission_v1(p_company_id,p_actor_user_id,'ediel.retention.read') THEN 'ediel.retention.read' ELSE 'ediel.retention.review' END);RETURN gridex_ediel_retention.finance_basis_v1(p_company_id,p_retention_class,p_target_id);END$pre$;
 post_image constant text:='171f056055cacb7d37a1c29be711d0d81fb474dae4ffe1ddca07560a3703c495';
 body text;definition text;before_catalog jsonb;h text;expected text;held regprocedure;
BEGIN
 IF encode(sha256(convert_to(target,'UTF8')),'hex') IS DISTINCT FROM pre_image THEN RAISE EXCEPTION 'realign_held_inspection_target_body_changed';END IF;
 SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT body,before_catalog FROM pg_catalog.pg_proc p WHERE p.oid=f;
 h:=encode(sha256(convert_to(body,'UTF8')),'hex');
 IF h IN(pre_image,post_image) THEN
  expected:=h;
 ELSIF h IN('400795bb64d765c3abbc1057c3ee14625eb575525376e43d4cb4d62bfd533e85','431f3574d4cc42942f797890699333db0cfcf29af4976f84f3c71983ab38268b') THEN
  definition:=pg_catalog.pg_get_functiondef(f);
  IF (length(definition)-length(replace(definition,body,'')))/length(body)<>1 THEN RAISE EXCEPTION 'realign_held_inspection_definition_anchor_required';END IF;
  EXECUTE replace(definition,body,target);
  expected:=pre_image;
 ELSE
  RAISE EXCEPTION 'realign_held_inspection_unexpected_predecessor:%',h;
 END IF;
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_catalog.pg_proc p WHERE p.oid=f) IS DISTINCT FROM before_catalog
 OR (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=f) IS DISTINCT FROM expected
 THEN RAISE EXCEPTION 'realign_held_inspection_catalog_or_body_changed';END IF;
 held:=to_regprocedure('gridex_billing_source.price_series_invoice_inspection_basis_v1(uuid,uuid,uuid,text[])');
 IF held IS NOT NULL THEN
  IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=held)
     IS DISTINCT FROM '947d71db5229bdf1ce4f913facf11dbd79a85309a695ffd020257964faba27d1'
  THEN RAISE EXCEPTION 'realign_held_inspection_reader_body_changed';END IF;
  DROP FUNCTION gridex_billing_source.price_series_invoice_inspection_basis_v1(uuid,uuid,uuid,text[]);
 END IF;
 IF to_regprocedure('gridex_billing_source.price_series_invoice_inspection_basis_v1(uuid,uuid,uuid,text[])') IS NOT NULL
 THEN RAISE EXCEPTION 'realign_held_inspection_reader_must_be_absent';END IF;
END $realign_held_inspection$;
-- DB05_INSTALL_OWNER_RESTORE_BEGIN
DO $db05_install_restore$
DECLARE before_row record;BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_held_inspection_realign_install_scope;
 -- No temporary public CREATE was introduced.
 GRANT gridex_ediel_retention_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_auth_members m) IS DISTINCT FROM before_row.memberships
 OR (SELECT jsonb_agg(to_jsonb(r)-'rolpassword' ORDER BY r.oid) FROM pg_roles r) IS DISTINCT FROM before_row.roles
 OR (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.oid) FROM pg_namespace n WHERE n.nspname IN('public','gridex_ediel_retention')) IS DISTINCT FROM before_row.namespaces
 OR pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'db05_install_roles_memberships_namespaces_must_restore';END IF;
END $db05_install_restore$;
-- DB05_INSTALL_OWNER_RESTORE_END
COMMIT;
