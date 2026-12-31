BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='8000ms';
SELECT octet_length(pg_get_viewdef(vw.oid)),encode(sha256(convert_to(pg_get_viewdef(vw.oid),'UTF8')),'hex'),
       vw.reloptions,EXISTS(SELECT FROM pg_catalog.pg_class vw
   WHERE vw.oid='public.gridex_o6_3_safe_blank_subaddress_candidates_v'::regclass AND vw.relkind='v'
    AND vw.reloptions=ARRAY['security_invoker=true']::text[]
    AND pg_catalog.has_column_privilege(vw.oid,'actor_id','SELECT')
    AND pg_catalog.has_column_privilege(vw.oid,'route_id','SELECT')
    AND pg_catalog.has_column_privilege(vw.oid,'can_auto_confirm','SELECT')
    AND encode(sha256(convert_to(pg_catalog.pg_get_viewdef(vw.oid),'UTF8')),'hex')='3d20f5cfe8a48b1c3eea8379c73e0f1ea69e9e861936e1165886744b2f63c35d'
    AND (SELECT count(DISTINCT dep.refobjid)=4 AND bool_and(dep.refobjid IN (
              'public.platform_actor_identifiers'::regclass,
              'public.platform_actor_roles'::regclass,
              'public.platform_actor_routes'::regclass,
              'public.platform_market_actors'::regclass))
         FROM pg_catalog.pg_rewrite rw JOIN pg_catalog.pg_depend dep
           ON dep.classid='pg_catalog.pg_rewrite'::regclass AND dep.objid=rw.oid
         WHERE rw.ev_class=vw.oid AND rw.rulename='_RETURN' AND dep.refclassid='pg_catalog.pg_class'::regclass
           AND dep.refobjid<>vw.oid))
 FROM pg_catalog.pg_class vw WHERE vw.oid='public.gridex_o6_3_safe_blank_subaddress_candidates_v'::regclass;
ROLLBACK;
