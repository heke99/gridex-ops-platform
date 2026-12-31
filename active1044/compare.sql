BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='8000ms';
DO $guard$
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
    OR current_setting('server_version_num')::integer/10000<>17
    OR current_database() NOT IN ('case_negative','case_positive') OR current_setting('transaction_read_only')<>'on'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_-]+/data$'
 THEN RAISE EXCEPTION 'isolated_registry_only'; END IF;
 -- Keep the original SELECT authorizations and relation locks. No source rows are evaluated here.
 PERFORM origin.actor_id,origin.route_id,origin.can_auto_confirm FROM public.gridex_o6_3_safe_blank_subaddress_candidates_v AS origin WHERE false;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_class vw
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
 THEN RAISE EXCEPTION 'registry_subaddress_view_source_changed'; END IF;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc fn
      WHERE fn.oid='gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'::regprocedure
        AND NOT fn.prosecdef AND 'search_path=pg_catalog'=ANY(fn.proconfig)
        AND position($inline$ WITH actor_ediel_ids AS (
         SELECT platform_actor_identifiers.actor_id,
            array_agg(DISTINCT platform_actor_identifiers.identifier_value ORDER BY platform_actor_identifiers.identifier_value) FILTER (WHERE ((lower(platform_actor_identifiers.identifier_type) = ANY (ARRAY['edielid'::text, 'ediel_id'::text, 'ediel'::text])) AND (NULLIF(btrim(platform_actor_identifiers.identifier_value), ''::text) IS NOT NULL))) AS ediel_ids,
            array_agg(DISTINCT platform_actor_identifiers.identifier_value ORDER BY platform_actor_identifiers.identifier_value) FILTER (WHERE ((lower(platform_actor_identifiers.identifier_type) = ANY (ARRAY['edielid'::text, 'ediel_id'::text, 'ediel'::text])) AND (COALESCE(platform_actor_identifiers.is_verified, false) = true) AND (NULLIF(btrim(platform_actor_identifiers.identifier_value), ''::text) IS NOT NULL))) AS verified_ediel_ids
           FROM public.platform_actor_identifiers
          GROUP BY platform_actor_identifiers.actor_id
        ), actor_roles AS (
         SELECT platform_actor_roles.actor_id,
            array_agg(DISTINCT lower(platform_actor_roles.actor_role) ORDER BY (lower(platform_actor_roles.actor_role))) FILTER (WHERE (NULLIF(btrim(platform_actor_roles.actor_role), ''::text) IS NOT NULL)) AS actor_roles,
            bool_or((lower(platform_actor_roles.actor_role) = ANY (ARRAY['grid_owner'::text, 'network_owner'::text, 'netowner'::text, 'dso'::text, 'distribution_system_operator'::text, 'nätägare'::text, 'elnatsforetag'::text, 'elnätsföretag'::text]))) AS has_grid_owner_role
           FROM public.platform_actor_roles
          WHERE (COALESCE(platform_actor_roles.is_active, true) = true)
          GROUP BY platform_actor_roles.actor_id
        ), active_routes AS (
         SELECT view_part_r.id,
            view_part_r.actor_id,
            view_part_r.message_family,
            view_part_r.application_reference,
            view_part_r.environment,
            view_part_r.subaddress,
            view_part_r.communication_type,
            view_part_r.communication_address,
            view_part_r.edi_charset,
            view_part_r.edi_syntax,
            view_part_r.party_id,
            view_part_r.party_id_qualifier,
            view_part_r.party_id_responsible,
            view_part_r.interchange_party_id,
            view_part_r.interchange_id_qualifier,
            view_part_r.requires_poa,
            view_part_r.is_verified,
            view_part_r.auto_send_allowed,
            view_part_r.status,
            view_part_r.valid_from,
            view_part_r.valid_to,
            view_part_r.source,
            view_part_r.metadata,
            view_part_r.created_at,
            view_part_r.updated_at,
            upper(COALESCE(view_part_r.message_family, ''::text)) AS family,
            lower(COALESCE(view_part_r.environment, ''::text)) AS env,
            NULLIF(btrim(COALESCE(view_part_r.subaddress, ''::text)), ''::text) AS clean_subaddress,
            NULLIF(btrim(COALESCE(view_part_r.communication_address, ''::text)), ''::text) AS clean_communication_address,
            NULLIF(btrim(COALESCE(view_part_r.party_id, ''::text)), ''::text) AS clean_party_id,
            NULLIF(btrim(COALESCE(view_part_r.interchange_party_id, ''::text)), ''::text) AS clean_interchange_party_id
           FROM public.platform_actor_routes view_part_r
          WHERE view_part_r.actor_id = batch_ediel_verify_registry_grid_owner_v1.p_actor_id AND ((upper(COALESCE(view_part_r.message_family, ''::text)) = ANY (ARRAY['PRODAT'::text, 'UTILTS'::text])) AND (lower(COALESCE(view_part_r.environment, ''::text)) = 'production'::text) AND (lower(COALESCE(view_part_r.status, ''::text)) = 'active'::text))
        ), grouped AS (
         SELECT active_routes.actor_id,
            active_routes.family,
            active_routes.env,
            (count(*))::integer AS active_route_count,
            (count(*) FILTER (WHERE (active_routes.clean_subaddress IS NULL)))::integer AS blank_subaddress_count,
            (count(*) FILTER (WHERE (active_routes.clean_subaddress IS NOT NULL)))::integer AS explicit_subaddress_count,
            (count(DISTINCT active_routes.clean_communication_address) FILTER (WHERE (active_routes.clean_communication_address IS NOT NULL)))::integer AS distinct_communication_address_count,
            array_agg(active_routes.id ORDER BY active_routes.created_at, active_routes.id) AS route_ids,
            array_agg(DISTINCT active_routes.clean_communication_address) FILTER (WHERE (active_routes.clean_communication_address IS NOT NULL)) AS communication_addresses,
            array_agg(DISTINCT active_routes.clean_party_id) FILTER (WHERE (active_routes.clean_party_id IS NOT NULL)) AS party_ids,
            array_agg(DISTINCT active_routes.clean_interchange_party_id) FILTER (WHERE (active_routes.clean_interchange_party_id IS NOT NULL)) AS interchange_party_ids,
            bool_and(COALESCE(active_routes.is_verified, false)) AS all_active_routes_verified
           FROM active_routes
          GROUP BY active_routes.actor_id, active_routes.family, active_routes.env
        ), route_rows AS (
         SELECT view_part_r.id AS route_id,
            view_part_r.actor_id,
            view_part_r.family AS message_family,
            view_part_r.env AS environment,
            view_part_r.clean_subaddress,
            view_part_r.clean_communication_address,
            view_part_r.clean_party_id,
            view_part_r.clean_interchange_party_id,
            view_part_r.metadata,
            view_part_g.active_route_count,
            view_part_g.blank_subaddress_count,
            view_part_g.explicit_subaddress_count,
            view_part_g.distinct_communication_address_count,
            view_part_g.route_ids,
            view_part_g.communication_addresses,
            view_part_g.party_ids,
            view_part_g.interchange_party_ids,
            view_part_g.all_active_routes_verified
           FROM (active_routes view_part_r
             JOIN grouped view_part_g ON (((view_part_g.actor_id = view_part_r.actor_id) AND (view_part_g.family = view_part_r.family) AND (view_part_g.env = view_part_r.env))))
        )
 SELECT view_part_a.name AS actor_name,
    rr.actor_id,
    rr.route_id,
    COALESCE(rr.clean_party_id, ai.verified_ediel_ids[1], ai.ediel_ids[1]) AS ediel_id,
    ai.ediel_ids,
    ai.verified_ediel_ids,
    COALESCE(ar.actor_roles, '{}'::text[]) AS actor_roles,
    COALESCE(ar.has_grid_owner_role, false) AS has_grid_owner_role,
    rr.message_family,
    rr.environment,
    rr.active_route_count,
    rr.blank_subaddress_count,
    rr.explicit_subaddress_count,
    rr.distinct_communication_address_count,
    rr.communication_addresses,
    rr.party_ids,
    rr.interchange_party_ids,
    COALESCE((rr.metadata ->> 'subaddress_status'::text), 'missing'::text) AS current_subaddress_status,
        CASE
            WHEN (COALESCE(ar.has_grid_owner_role, false) IS NOT TRUE) THEN false
            WHEN (rr.active_route_count <> 1) THEN false
            WHEN (rr.blank_subaddress_count <> 1) THEN false
            WHEN (rr.explicit_subaddress_count <> 0) THEN false
            WHEN (rr.clean_subaddress IS NOT NULL) THEN false
            WHEN (rr.clean_communication_address IS NULL) THEN false
            WHEN (rr.all_active_routes_verified IS NOT TRUE) THEN false
            WHEN (rr.clean_party_id IS NULL) THEN false
            WHEN (rr.clean_interchange_party_id IS NULL) THEN false
            WHEN (rr.clean_party_id <> rr.clean_interchange_party_id) THEN false
            WHEN ((COALESCE(array_length(ai.verified_ediel_ids, 1), 0) > 0) AND (NOT (rr.clean_party_id = ANY (ai.verified_ediel_ids)))) THEN false
            WHEN (COALESCE((rr.metadata ->> 'subaddress_status'::text), ''::text) = ANY (ARRAY['verified'::text, 'not_required_confirmed'::text])) THEN true
            ELSE true
        END AS can_auto_confirm,
    array_remove(ARRAY[
        CASE
            WHEN (COALESCE(ar.has_grid_owner_role, false) IS NOT TRUE) THEN 'actor_not_grid_owner'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.active_route_count <> 1) THEN 'not_unique_active_route'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.blank_subaddress_count <> 1) THEN 'blank_route_count_not_one'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.explicit_subaddress_count <> 0) THEN 'explicit_subaddress_exists'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_subaddress IS NOT NULL) THEN 'subaddress_already_explicit'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_communication_address IS NULL) THEN 'missing_communication_address'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.all_active_routes_verified IS NOT TRUE) THEN 'route_not_verified'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_party_id IS NULL) THEN 'missing_party_id'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_interchange_party_id IS NULL) THEN 'missing_interchange_party_id'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((rr.clean_party_id IS NOT NULL) AND (rr.clean_interchange_party_id IS NOT NULL) AND (rr.clean_party_id <> rr.clean_interchange_party_id)) THEN 'party_id_interchange_mismatch'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((COALESCE(array_length(ai.verified_ediel_ids, 1), 0) > 0) AND (rr.clean_party_id IS NOT NULL) AND (NOT (rr.clean_party_id = ANY (ai.verified_ediel_ids)))) THEN 'party_id_not_verified_ediel_id'::text
            ELSE NULL::text
        END], NULL::text) AS skip_reasons
   FROM (((route_rows rr
     JOIN public.platform_market_actors view_part_a ON ((view_part_a.id = rr.actor_id)))
     LEFT JOIN actor_ediel_ids ai ON ((ai.actor_id = rr.actor_id)))
     LEFT JOIN actor_roles ar ON ((ar.actor_id = rr.actor_id)))$inline$ IN fn.prosrc)>0)
 THEN RAISE EXCEPTION 'inline_view_required'; END IF;
END $guard$;
DO $compare$
DECLARE
 actual_count bigint;
 partition_count bigint;
 lost bigint;
 added bigint;
 lost_bytes bigint;
 added_bytes bigint;
BEGIN
 IF (SELECT count(*) FROM public.platform_actor_routes)<>339 OR (SELECT count(DISTINCT actor_id) FROM public.platform_actor_routes)<>173
 THEN RAISE EXCEPTION 'registry_first_file_fixture_required'; END IF;
 WITH actors AS MATERIALIZED (
  SELECT DISTINCT actor_id AS selected_id FROM public.platform_actor_routes
  UNION ALL SELECT NULL::uuid
 ), original AS MATERIALIZED (
  SELECT v.* FROM public.gridex_o6_3_safe_blank_subaddress_candidates_v v
 ), per_owner AS MATERIALIZED (
  SELECT vv.* FROM actors seed_actor
  CROSS JOIN LATERAL (
 WITH actor_ediel_ids AS (
         SELECT platform_actor_identifiers.actor_id,
            array_agg(DISTINCT platform_actor_identifiers.identifier_value ORDER BY platform_actor_identifiers.identifier_value) FILTER (WHERE ((lower(platform_actor_identifiers.identifier_type) = ANY (ARRAY['edielid'::text, 'ediel_id'::text, 'ediel'::text])) AND (NULLIF(btrim(platform_actor_identifiers.identifier_value), ''::text) IS NOT NULL))) AS ediel_ids,
            array_agg(DISTINCT platform_actor_identifiers.identifier_value ORDER BY platform_actor_identifiers.identifier_value) FILTER (WHERE ((lower(platform_actor_identifiers.identifier_type) = ANY (ARRAY['edielid'::text, 'ediel_id'::text, 'ediel'::text])) AND (COALESCE(platform_actor_identifiers.is_verified, false) = true) AND (NULLIF(btrim(platform_actor_identifiers.identifier_value), ''::text) IS NOT NULL))) AS verified_ediel_ids
           FROM public.platform_actor_identifiers
          GROUP BY platform_actor_identifiers.actor_id
        ), actor_roles AS (
         SELECT platform_actor_roles.actor_id,
            array_agg(DISTINCT lower(platform_actor_roles.actor_role) ORDER BY (lower(platform_actor_roles.actor_role))) FILTER (WHERE (NULLIF(btrim(platform_actor_roles.actor_role), ''::text) IS NOT NULL)) AS actor_roles,
            bool_or((lower(platform_actor_roles.actor_role) = ANY (ARRAY['grid_owner'::text, 'network_owner'::text, 'netowner'::text, 'dso'::text, 'distribution_system_operator'::text, 'nätägare'::text, 'elnatsforetag'::text, 'elnätsföretag'::text]))) AS has_grid_owner_role
           FROM public.platform_actor_roles
          WHERE (COALESCE(platform_actor_roles.is_active, true) = true)
          GROUP BY platform_actor_roles.actor_id
        ), active_routes AS (
         SELECT view_part_r.id,
            view_part_r.actor_id,
            view_part_r.message_family,
            view_part_r.application_reference,
            view_part_r.environment,
            view_part_r.subaddress,
            view_part_r.communication_type,
            view_part_r.communication_address,
            view_part_r.edi_charset,
            view_part_r.edi_syntax,
            view_part_r.party_id,
            view_part_r.party_id_qualifier,
            view_part_r.party_id_responsible,
            view_part_r.interchange_party_id,
            view_part_r.interchange_id_qualifier,
            view_part_r.requires_poa,
            view_part_r.is_verified,
            view_part_r.auto_send_allowed,
            view_part_r.status,
            view_part_r.valid_from,
            view_part_r.valid_to,
            view_part_r.source,
            view_part_r.metadata,
            view_part_r.created_at,
            view_part_r.updated_at,
            upper(COALESCE(view_part_r.message_family, ''::text)) AS family,
            lower(COALESCE(view_part_r.environment, ''::text)) AS env,
            NULLIF(btrim(COALESCE(view_part_r.subaddress, ''::text)), ''::text) AS clean_subaddress,
            NULLIF(btrim(COALESCE(view_part_r.communication_address, ''::text)), ''::text) AS clean_communication_address,
            NULLIF(btrim(COALESCE(view_part_r.party_id, ''::text)), ''::text) AS clean_party_id,
            NULLIF(btrim(COALESCE(view_part_r.interchange_party_id, ''::text)), ''::text) AS clean_interchange_party_id
           FROM public.platform_actor_routes view_part_r
          WHERE view_part_r.actor_id = seed_actor.selected_id AND ((upper(COALESCE(view_part_r.message_family, ''::text)) = ANY (ARRAY['PRODAT'::text, 'UTILTS'::text])) AND (lower(COALESCE(view_part_r.environment, ''::text)) = 'production'::text) AND (lower(COALESCE(view_part_r.status, ''::text)) = 'active'::text))
        ), grouped AS (
         SELECT active_routes.actor_id,
            active_routes.family,
            active_routes.env,
            (count(*))::integer AS active_route_count,
            (count(*) FILTER (WHERE (active_routes.clean_subaddress IS NULL)))::integer AS blank_subaddress_count,
            (count(*) FILTER (WHERE (active_routes.clean_subaddress IS NOT NULL)))::integer AS explicit_subaddress_count,
            (count(DISTINCT active_routes.clean_communication_address) FILTER (WHERE (active_routes.clean_communication_address IS NOT NULL)))::integer AS distinct_communication_address_count,
            array_agg(active_routes.id ORDER BY active_routes.created_at, active_routes.id) AS route_ids,
            array_agg(DISTINCT active_routes.clean_communication_address) FILTER (WHERE (active_routes.clean_communication_address IS NOT NULL)) AS communication_addresses,
            array_agg(DISTINCT active_routes.clean_party_id) FILTER (WHERE (active_routes.clean_party_id IS NOT NULL)) AS party_ids,
            array_agg(DISTINCT active_routes.clean_interchange_party_id) FILTER (WHERE (active_routes.clean_interchange_party_id IS NOT NULL)) AS interchange_party_ids,
            bool_and(COALESCE(active_routes.is_verified, false)) AS all_active_routes_verified
           FROM active_routes
          GROUP BY active_routes.actor_id, active_routes.family, active_routes.env
        ), route_rows AS (
         SELECT view_part_r.id AS route_id,
            view_part_r.actor_id,
            view_part_r.family AS message_family,
            view_part_r.env AS environment,
            view_part_r.clean_subaddress,
            view_part_r.clean_communication_address,
            view_part_r.clean_party_id,
            view_part_r.clean_interchange_party_id,
            view_part_r.metadata,
            view_part_g.active_route_count,
            view_part_g.blank_subaddress_count,
            view_part_g.explicit_subaddress_count,
            view_part_g.distinct_communication_address_count,
            view_part_g.route_ids,
            view_part_g.communication_addresses,
            view_part_g.party_ids,
            view_part_g.interchange_party_ids,
            view_part_g.all_active_routes_verified
           FROM (active_routes view_part_r
             JOIN grouped view_part_g ON (((view_part_g.actor_id = view_part_r.actor_id) AND (view_part_g.family = view_part_r.family) AND (view_part_g.env = view_part_r.env))))
        )
 SELECT view_part_a.name AS actor_name,
    rr.actor_id,
    rr.route_id,
    COALESCE(rr.clean_party_id, ai.verified_ediel_ids[1], ai.ediel_ids[1]) AS ediel_id,
    ai.ediel_ids,
    ai.verified_ediel_ids,
    COALESCE(ar.actor_roles, '{}'::text[]) AS actor_roles,
    COALESCE(ar.has_grid_owner_role, false) AS has_grid_owner_role,
    rr.message_family,
    rr.environment,
    rr.active_route_count,
    rr.blank_subaddress_count,
    rr.explicit_subaddress_count,
    rr.distinct_communication_address_count,
    rr.communication_addresses,
    rr.party_ids,
    rr.interchange_party_ids,
    COALESCE((rr.metadata ->> 'subaddress_status'::text), 'missing'::text) AS current_subaddress_status,
        CASE
            WHEN (COALESCE(ar.has_grid_owner_role, false) IS NOT TRUE) THEN false
            WHEN (rr.active_route_count <> 1) THEN false
            WHEN (rr.blank_subaddress_count <> 1) THEN false
            WHEN (rr.explicit_subaddress_count <> 0) THEN false
            WHEN (rr.clean_subaddress IS NOT NULL) THEN false
            WHEN (rr.clean_communication_address IS NULL) THEN false
            WHEN (rr.all_active_routes_verified IS NOT TRUE) THEN false
            WHEN (rr.clean_party_id IS NULL) THEN false
            WHEN (rr.clean_interchange_party_id IS NULL) THEN false
            WHEN (rr.clean_party_id <> rr.clean_interchange_party_id) THEN false
            WHEN ((COALESCE(array_length(ai.verified_ediel_ids, 1), 0) > 0) AND (NOT (rr.clean_party_id = ANY (ai.verified_ediel_ids)))) THEN false
            WHEN (COALESCE((rr.metadata ->> 'subaddress_status'::text), ''::text) = ANY (ARRAY['verified'::text, 'not_required_confirmed'::text])) THEN true
            ELSE true
        END AS can_auto_confirm,
    array_remove(ARRAY[
        CASE
            WHEN (COALESCE(ar.has_grid_owner_role, false) IS NOT TRUE) THEN 'actor_not_grid_owner'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.active_route_count <> 1) THEN 'not_unique_active_route'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.blank_subaddress_count <> 1) THEN 'blank_route_count_not_one'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.explicit_subaddress_count <> 0) THEN 'explicit_subaddress_exists'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_subaddress IS NOT NULL) THEN 'subaddress_already_explicit'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_communication_address IS NULL) THEN 'missing_communication_address'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.all_active_routes_verified IS NOT TRUE) THEN 'route_not_verified'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_party_id IS NULL) THEN 'missing_party_id'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (rr.clean_interchange_party_id IS NULL) THEN 'missing_interchange_party_id'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((rr.clean_party_id IS NOT NULL) AND (rr.clean_interchange_party_id IS NOT NULL) AND (rr.clean_party_id <> rr.clean_interchange_party_id)) THEN 'party_id_interchange_mismatch'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((COALESCE(array_length(ai.verified_ediel_ids, 1), 0) > 0) AND (rr.clean_party_id IS NOT NULL) AND (NOT (rr.clean_party_id = ANY (ai.verified_ediel_ids)))) THEN 'party_id_not_verified_ediel_id'::text
            ELSE NULL::text
        END], NULL::text) AS skip_reasons
   FROM (((route_rows rr
     JOIN public.platform_market_actors view_part_a ON ((view_part_a.id = rr.actor_id)))
     LEFT JOIN actor_ediel_ids ai ON ((ai.actor_id = rr.actor_id)))
     LEFT JOIN actor_roles ar ON ((ar.actor_id = rr.actor_id)))
  ) vv
 ), base_bytes AS MATERIALIZED (
  SELECT convert_to(row_to_json(old_row)::text,'UTF8') rowbytes FROM original old_row
 ), fast_bytes AS MATERIALIZED (
  SELECT convert_to(row_to_json(new_row)::text,'UTF8') rowbytes FROM per_owner new_row
 )
 SELECT (SELECT count(*) FROM original),(SELECT count(*) FROM per_owner),
    (SELECT count(*) FROM (TABLE original EXCEPT ALL TABLE per_owner) diff),
    (SELECT count(*) FROM (TABLE per_owner EXCEPT ALL TABLE original) diff),
    (SELECT count(*) FROM (TABLE base_bytes EXCEPT ALL TABLE fast_bytes) diff),
    (SELECT count(*) FROM (TABLE fast_bytes EXCEPT ALL TABLE base_bytes) diff)
 INTO actual_count,partition_count,lost,added,lost_bytes,added_bytes;
 IF actual_count=0 OR actual_count<>partition_count OR lost<>0 OR added<>0 OR lost_bytes<>0 OR added_bytes<>0
 THEN RAISE EXCEPTION 'registry_partition_mismatch %/% missing % extra % bytes -%/+%',actual_count,partition_count,lost,added,lost_bytes,added_bytes; END IF;
END $compare$;
SELECT '339|173|0|0|0|0';
ROLLBACK;
