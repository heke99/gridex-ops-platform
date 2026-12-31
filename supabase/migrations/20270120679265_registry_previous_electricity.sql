-- Privat utkast utan publik anropsrätt. Förutsätter 79263 och dess lås.
-- Kör INTE innan v4 anropar samma hjälpare i simulering och tillämpning
-- och testspärren bevarar äldre produktionsadresser.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_registry_import.previous_electricity_stops (
 prior_plan uuid NOT NULL REFERENCES gridex_registry_import.electricity_sources(plan_id),
 route_id uuid NOT NULL REFERENCES public.platform_actor_routes(id),
 actor_id uuid NOT NULL REFERENCES public.platform_market_actors(id),
 previous_sha256 text NOT NULL CHECK(previous_sha256 ~ '^[0-9a-f]{64}$'),
 incoming_sha256 text NOT NULL CHECK(incoming_sha256 ~ '^[0-9a-f]{64}$' AND incoming_sha256<>previous_sha256),
 old_wire text NOT NULL CHECK(old_wire ~ '^[0-9a-f]{64}$'),
 old_address text NOT NULL,
 reason text NOT NULL CHECK(reason IN('missing_owner','held_owner','held_family','changed_wire')),
 PRIMARY KEY(prior_plan,route_id)
);
ALTER TABLE gridex_registry_import.previous_electricity_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.previous_electricity_stops FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_registry_import.previous_electricity_stops FROM PUBLIC,anon,authenticated,service_role;
DO $$BEGIN
 IF EXISTS(SELECT FROM pg_publication_tables WHERE schemaname='gridex_registry_import'
    AND tablename='previous_electricity_stops') THEN RAISE EXCEPTION 'ediel_registry_private_storage_required'; END IF;
END $$;
CREATE TRIGGER previous_el_stops_immutable BEFORE UPDATE OR DELETE ON gridex_registry_import.previous_electricity_stops
 FOR EACH ROW EXECUTE FUNCTION gridex_registry_import.immutable_v1();
CREATE TRIGGER previous_el_stops_no_truncate BEFORE TRUNCATE ON gridex_registry_import.previous_electricity_stops
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_registry_import.immutable_v1();

-- Ett undantag från sökningen efter aktuell väg kräver mer än needs_review.
-- Samma gamla väg får inte undantas om importören återanvänder dess id.
-- Gamla manuella spärrar lämnas till 79256. Ingen inaktuell adress kvalificeras.
CREATE FUNCTION gridex_registry_import.retired_el_route_v1(r public.platform_actor_routes)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS(
   SELECT FROM gridex_registry_import.previous_electricity_stops s
   JOIN gridex_registry_import.route_market_current c ON c.route_id=s.route_id AND c.source_sha256=s.previous_sha256
   JOIN gridex_registry_import.route_market_sources z ON z.route_id=c.route_id AND z.source_sha256=c.source_sha256
     AND z.actor_id=s.actor_id AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r)
   JOIN gridex_registry_import.market_current m ON m.actor_id=s.actor_id AND m.market='EL' AND m.source_sha256<>s.previous_sha256
   JOIN gridex_registry_import.batches b ON b.source_sha256=m.source_sha256 AND b.source_kind='companies_xml'
   WHERE s.route_id=r.id AND s.actor_id=r.actor_id AND r.registry_market='EL' AND r.environment='production'
     AND NOT r.auto_send_allowed AND NOT r.is_verified AND r.status='needs_review'
     AND s.old_wire=gridex_certificate_trust.ca_route_digest_v1(r.party_id,r)
     AND jsonb_typeof(b.result->'routeIds')='array' AND NOT (b.result->'routeIds' ? r.id::text)
 )
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.retired_el_route_v1(public.platform_actor_routes)
 FROM PUBLIC,anon,authenticated,service_role;

-- Anrop före installation. Beräkna alltid från föregående kvitto och den
-- aktuella serverbundna delplanen. Inga id från en ny simulering visas.
CREATE FUNCTION gridex_registry_import.previous_electricity_plan_v1(p_publication jsonb,p_new text,p_installed uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 pid uuid; old_source text; ids jsonb; rid uuid; r public.platform_actor_routes%ROWTYPE;
 eid text; old_hash text; candidate jsonb; owner jsonb; why text; stops jsonb:='[]'; newest uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' OR (p_new ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_current_snapshot_required'; END IF;
 PERFORM gridex_registry_import.validate_publication_plan_v1(p_publication);
 LOCK TABLE gridex_registry_import.electricity_sources IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE gridex_registry_import.previous_electricity_stops IN SHARE ROW EXCLUSIVE MODE;
 SELECT plan_id INTO newest FROM gridex_registry_import.electricity_sources ORDER BY file_time DESC LIMIT 1;
 IF p_installed IS NOT NULL AND (newest IS DISTINCT FROM p_installed OR NOT EXISTS(
   SELECT FROM gridex_registry_import.publication_plans p JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id
    WHERE p.id=p_installed AND d.source_sha256=p_new AND p.publication=p_publication))
 THEN RAISE EXCEPTION 'ediel_registry_transition_install_required'; END IF;
 SELECT plan_id INTO pid FROM gridex_registry_import.electricity_sources
   WHERE plan_id IS DISTINCT FROM p_installed ORDER BY file_time DESC LIMIT 1;
 IF pid IS NOT NULL THEN
   SELECT d.source_sha256,b.result->'routeIds' INTO STRICT old_source,ids
   FROM gridex_registry_import.publication_plans p
   JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id
   JOIN gridex_registry_import.xml_previews v ON v.id=d.preview_id AND v.actor_user_id=d.actor_user_id
   JOIN gridex_registry_import.batches b ON b.source_sha256=d.source_sha256 AND b.source_bytes=v.source_bytes
     AND b.source_kind='companies_xml' AND b.actor_user_id=d.actor_user_id
   WHERE p.id=pid AND p.publication=v.review_plan->'publication' AND d.source_sha256<>p_new
     AND v.source_sha256=d.source_sha256 AND v.source_sha256=encode(sha256(v.source_bytes),'hex')
     AND b.result @> '{"errors":0,"conflicts":0,"reusedExistingRun":false}'::jsonb;
   IF jsonb_typeof(ids) IS DISTINCT FROM 'array' OR jsonb_array_length(ids)=0
      OR jsonb_array_length(ids)<>(SELECT count(DISTINCT id::uuid) FROM jsonb_array_elements_text(ids) id)
   THEN RAISE EXCEPTION 'ediel_registry_previous_batch_ambiguous'; END IF;
   FOR rid IN SELECT x::uuid FROM jsonb_array_elements_text(ids) x ORDER BY 1 LOOP
     SELECT * INTO STRICT r FROM public.platform_actor_routes WHERE id=rid;
     BEGIN
       SELECT m.record->>'edielId' INTO STRICT eid
         FROM gridex_registry_import.route_market_current c
         JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
         JOIN gridex_registry_import.market_current a ON a.actor_id=z.actor_id AND a.market='EL' AND a.source_sha256=z.source_sha256
         JOIN gridex_registry_import.market_records m ON m.actor_id=a.actor_id AND m.market=a.market AND m.source_sha256=a.source_sha256
            AND m.record_sha256=z.record_sha256
         WHERE c.route_id=rid AND c.source_sha256=old_source AND z.actor_id=r.actor_id AND z.market='EL'
           AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r) AND m.record->'roles' ? 'grid_owner'
           AND r.environment='production' AND r.registry_market='EL' AND r.message_family IN ('PRODAT','UTILTS')
           AND m.record->>'edielId'=r.party_id AND r.party_id=r.interchange_party_id
           AND (SELECT count(*) FROM public.platform_actor_identifiers i WHERE i.actor_id=r.actor_id
               AND lower(i.identifier_type) IN('edielid','ediel_id'))=1
           AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=r.actor_id
               AND lower(i.identifier_type) IN('edielid','ediel_id') AND i.identifier_value=r.party_id);
     EXCEPTION WHEN no_data_found OR too_many_rows THEN
       RAISE EXCEPTION 'ediel_registry_previous_source_changed';
     END;
     old_hash:=gridex_certificate_trust.ca_route_digest_v1(eid,r);
     IF NOT EXISTS(SELECT FROM gridex_registry_import.publication_plans p,
           LATERAL jsonb_array_elements(p.publication->'routes') t WHERE p.id=pid
           AND t->>'edielId'=eid AND t->>'family'=r.message_family AND t->>'status'='candidate'
           AND t->>'routeSha256'=old_hash) THEN RAISE EXCEPTION 'ediel_registry_previous_wire_changed'; END IF;
     SELECT x INTO owner FROM jsonb_array_elements(p_publication->'entries') x
        WHERE x->>'edielId'=eid AND x->>'role'='grid_owner';
     SELECT x INTO candidate FROM jsonb_array_elements(p_publication->'routes') x
        WHERE x->>'edielId'=eid AND x->>'family'=r.message_family;
     why:=CASE WHEN owner IS NULL OR owner->'reasons' ? 'missing_actor' THEN 'missing_owner'
       WHEN owner->>'status' IS DISTINCT FROM 'candidate' THEN 'held_owner'
       WHEN candidate->>'status' IS DISTINCT FROM 'candidate' THEN 'held_family'
       WHEN candidate->>'routeSha256' IS DISTINCT FROM old_hash THEN 'changed_wire' END;
     IF why IS NULL THEN CONTINUE; END IF;
     stops:=stops||jsonb_build_array(jsonb_build_object('routeId',r.id,'actorId',r.actor_id,'edielId',eid,
       'family',r.message_family,'address',r.communication_address,'subaddress',r.subaddress,'reference',r.application_reference,
       'reason',why,'oldWireSha256',old_hash,'candidateWireSha256',candidate->'routeSha256',
       'before',jsonb_build_object('status',r.status,'autoSend',r.auto_send_allowed,'verified',r.is_verified),
       'held',jsonb_build_object('status',CASE WHEN r.status IN ('inactive','blocked') THEN r.status ELSE 'needs_review' END,
         'autoSend',false,'verified',false),
       'rowSha256',encode(sha256(convert_to((to_jsonb(r)-'updated_at')::text,'UTF8')),'hex')));
   END LOOP;
 END IF;
 RETURN jsonb_build_object('priorPlanId',pid,'previousSha256',old_source,'newSha256',p_new,'stops',stops);
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.previous_electricity_plan_v1(jsonb,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- I simuleringen inom återställd deltransaktion med p_installed=NULL.
-- Vid tillämpningen direkt efter install_electricity_source_v1 med dess plan-id.
CREATE FUNCTION gridex_registry_import.apply_previous_electricity_stops_v1(
 p_publication jsonb,p_new text,p_installed uuid,p_expected jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE s jsonb; rid uuid; expected text; actual text;
BEGIN
 IF p_expected IS DISTINCT FROM gridex_registry_import.previous_electricity_plan_v1(p_publication,p_new,p_installed)
 THEN RAISE EXCEPTION 'ediel_registry_previous_plan_changed'; END IF;
 SELECT encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(
    CASE WHEN d.id IS NULL THEN to_jsonb(t)::text ELSE
      ((to_jsonb(t)-'updated_at')||jsonb_build_object('auto_send_allowed',false,
        'status',d.status,'is_verified',false))::text END,'UTF8')),'hex'),
    '' ORDER BY t.id),''),'UTF8')),'hex') INTO expected
 FROM public.platform_actor_routes t
 LEFT JOIN (SELECT (e->>'routeId')::uuid id,e#>>'{held,status}' status FROM jsonb_array_elements(p_expected->'stops') e) d ON d.id=t.id;
 FOR s IN SELECT value FROM jsonb_array_elements(p_expected->'stops') LOOP
   rid:=(s->>'routeId')::uuid;
   INSERT INTO gridex_registry_import.previous_electricity_stops(
     prior_plan,route_id,actor_id,previous_sha256,incoming_sha256,old_wire,old_address,reason)
     VALUES((p_expected->>'priorPlanId')::uuid,rid,(s->>'actorId')::uuid,p_expected->>'previousSha256',
       p_new,s->>'oldWireSha256',s->>'address',s->>'reason');
   UPDATE public.platform_actor_routes t SET auto_send_allowed=false,is_verified=false,
      status=s#>>'{held,status}',updated_at=clock_timestamp()
   WHERE t.id=rid AND t.actor_id=(s->>'actorId')::uuid AND t.registry_market='EL' AND t.environment='production'
    AND encode(sha256(convert_to((to_jsonb(t)-'updated_at')::text,'UTF8')),'hex')=s->>'rowSha256';
   IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_previous_route_changed'; END IF;
 END LOOP;
 SELECT encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(
    CASE WHEN d.id IS NULL THEN to_jsonb(t)::text ELSE (to_jsonb(t)-'updated_at')::text END,'UTF8')),'hex'),
    '' ORDER BY t.id),''),'UTF8')),'hex') INTO actual
 FROM public.platform_actor_routes t
 LEFT JOIN (SELECT (e->>'routeId')::uuid id FROM jsonb_array_elements(p_expected->'stops') e) d ON d.id=t.id;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'ediel_registry_previous_hold_side_effect'; END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.apply_previous_electricity_stops_v1(jsonb,text,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Kör efter 79253–54. Det nya id:t ingår inte i resultatet eftersom ett
-- verkligt nyinsatt id kommer att skilja sig mellan omprov och tillämpning.
CREATE FUNCTION gridex_registry_import.previous_electricity_outcome_v1(
 p_plan jsonb,p_receipt jsonb,p_changes jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 s jsonb; old public.platform_actor_routes%ROWTYPE; replacement public.platform_actor_routes%ROWTYPE;
 incoming text; eid text; expected text; picked uuid[]; disposition text; verified boolean;
 result jsonb:='[]'; new_state jsonb; reused boolean;
BEGIN
 incoming:=p_plan->>'newSha256';
 IF jsonb_typeof(p_plan->'stops') IS DISTINCT FROM 'array' OR jsonb_typeof(p_receipt->'routeIds') IS DISTINCT FROM 'array'
    OR NOT EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.source_sha256=incoming
        AND b.source_kind='companies_xml' AND b.result=p_receipt)
 THEN RAISE EXCEPTION 'ediel_registry_transition_batch_required'; END IF;
 FOR s IN SELECT value FROM jsonb_array_elements(p_plan->'stops') LOOP
   eid:=s->>'edielId'; expected:=s->>'candidateWireSha256'; new_state:=NULL;
   SELECT * INTO STRICT old FROM public.platform_actor_routes WHERE id=(s->>'routeId')::uuid;
   IF old.actor_id IS DISTINCT FROM (s->>'actorId')::uuid OR old.environment<>'production'
      OR old.registry_market IS DISTINCT FROM 'EL' OR old.message_family IS DISTINCT FROM s->>'family'
      OR old.auto_send_allowed IS NOT FALSE
      OR NOT EXISTS(SELECT FROM gridex_registry_import.previous_electricity_stops h
         WHERE h.route_id=old.id AND h.actor_id=old.actor_id AND h.prior_plan=(p_plan->>'priorPlanId')::uuid
          AND h.old_wire=s->>'oldWireSha256' AND h.incoming_sha256=incoming)
   THEN RAISE EXCEPTION 'ediel_registry_previous_hold_lost'; END IF;
   reused:=p_receipt->'routeIds' ? old.id::text;
   IF NOT reused AND (old.status IS DISTINCT FROM s#>>'{held,status}' OR old.is_verified IS NOT FALSE
       OR gridex_certificate_trust.ca_route_digest_v1(eid,old) IS DISTINCT FROM s->>'oldWireSha256')
   THEN RAISE EXCEPTION 'ediel_registry_previous_route_reactivated'; END IF;
   SELECT coalesce(array_agg(t.id ORDER BY t.id),'{}') INTO picked
     FROM public.platform_actor_routes t
     WHERE t.actor_id=old.actor_id AND t.environment='production' AND t.registry_market='EL'
       AND t.message_family=old.message_family AND p_receipt->'routeIds' ? t.id::text;
   IF expected IS NULL THEN
     IF reused OR cardinality(picked)<>0 OR EXISTS(SELECT FROM public.platform_actor_routes t
        WHERE t.actor_id=old.actor_id AND t.environment='production' AND t.registry_market='EL'
          AND t.message_family=old.message_family AND (t.auto_send_allowed OR t.status='active'))
     THEN RAISE EXCEPTION 'ediel_registry_missing_route_active'; END IF;
     disposition:='no_replacement';
   ELSE
     IF cardinality(picked)<>1 OR expected=s->>'oldWireSha256' THEN RAISE EXCEPTION 'ediel_registry_ambiguous_replacement'; END IF;
     SELECT * INTO STRICT replacement FROM public.platform_actor_routes t
       WHERE t.id=picked[1] AND t.auto_send_allowed IS FALSE AND t.party_id=eid AND t.interchange_party_id=eid
         AND EXISTS(SELECT FROM gridex_registry_import.route_market_current c
           JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
           JOIN gridex_registry_import.market_current a ON a.actor_id=z.actor_id AND a.market='EL' AND a.source_sha256=z.source_sha256
           WHERE c.route_id=t.id AND c.source_sha256=incoming AND z.actor_id=t.actor_id AND z.market='EL'
             AND z.wire_tuple=gridex_registry_import.route_tuple_v1(t))
         AND gridex_certificate_trust.ca_route_digest_v1(eid,t)=expected;
     verified:=(p_changes->'owners'->eid->'reason'='null'::jsonb AND
       p_changes->'owners'->eid->'families' ? old.message_family AND
       p_changes->'owners'->eid#>'{after,0,routes}' ? expected) IS TRUE;
     IF (verified AND (replacement.status<>'active' OR NOT replacement.is_verified))
       OR (NOT verified AND (replacement.status='active' OR replacement.is_verified))
       OR (s#>>'{before,status}' IN('inactive','blocked') AND replacement.status NOT IN('inactive','blocked'))
       OR EXISTS(SELECT FROM public.platform_actor_routes t WHERE t.actor_id=old.actor_id AND t.environment='production'
          AND t.registry_market='EL' AND t.message_family=old.message_family AND t.id<>replacement.id
          AND (t.auto_send_allowed OR t.status='active'))
     THEN RAISE EXCEPTION 'ediel_registry_replacement_not_reviewed'; END IF;
     disposition:=CASE WHEN reused THEN 'same_id_new_wire' ELSE 'separate_route' END;
     new_state:=jsonb_build_object('status',replacement.status,'verified',replacement.is_verified,
       'address',replacement.communication_address,'subaddress',replacement.subaddress,
       'reference',replacement.application_reference,'autoSend',false,'wireSha256',expected);
   END IF;
   result:=result||jsonb_build_array(jsonb_build_object('routeId',old.id,'disposition',disposition,
       'replacement',new_state,'oldRightRetained',false));
 END LOOP;
 RETURN p_plan||jsonb_build_object('results',result);
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.previous_electricity_outcome_v1(jsonb,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Räkna inte en bevisat ersatt, stängd gammal rad som nuvarande
-- PRODAT/UTILTS. Kraven för varje verklig aktuell väg är oförändrade.
DO $guard$
DECLARE
 one constant regprocedure:='public.ediel_verify_registry_grid_owner_v1(uuid,uuid)'::regprocedure;
 many constant regprocedure:='public.ediel_verify_imported_grid_owners_v1(uuid,uuid,boolean,text)'::regprocedure;
 definition text;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=one)
     IS DISTINCT FROM '8dcb62d8af0fc25076bbabf92bd849148b4e7d6d935df3fc3b71ceba071befb6'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=many)
     IS DISTINCT FROM 'f971ff051cf7d07e881288d26c51df1229a760e121b99d5ebf26764032139eb5'
 THEN RAISE EXCEPTION 'ediel_registry_replacement_prerequisite_changed'; END IF;
 definition:=replace(pg_get_functiondef(one),
   $a$t.registry_market='EL' AND t.message_family IN ('PRODAT','UTILTS')$a$,
   $b$t.registry_market='EL' AND t.message_family IN ('PRODAT','UTILTS')
     AND NOT gridex_registry_import.retired_el_route_v1(t)$b$);
 IF regexp_count(definition,'retired_el_route_v1')<>1 THEN RAISE EXCEPTION 'ediel_registry_single_guard_failed'; END IF;
 EXECUTE definition;
 definition:=replace(pg_get_functiondef(many),
   $a$r.message_family='PRODAT' AND r.status NOT IN ('blocked','inactive')$a$,
   $b$r.message_family='PRODAT' AND r.status NOT IN ('blocked','inactive')
     AND NOT gridex_registry_import.retired_el_route_v1(r)$b$);
 IF regexp_count(definition,'retired_el_route_v1')<>1 THEN RAISE EXCEPTION 'ediel_registry_batch_guard_failed'; END IF;
 EXECUTE definition;
END $guard$;

-- Gemensamt krav även under simuleringen. För en tidigare automatisk
-- nätägarväg krävs både oförändrade villkor och exakt ny källtillhörighet.
CREATE FUNCTION gridex_registry_import.auto_route_image_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
 SELECT coalesce(jsonb_object_agg_unique(r.id::text,jsonb_build_array(
    gridex_registry_import.route_tuple_v1(r),r.is_verified,r.status,r.valid_from,r.valid_to,
    r.requires_poa,r.metadata->'representation_requires_mandate',
    gridex_registry_import.grid_owner_actor_v1(r.actor_id))),'{}'::jsonb)
 FROM public.platform_actor_routes r WHERE r.auto_send_allowed
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.auto_route_image_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_registry_import.require_prior_rights_v1(
 p_prior jsonb,p_new text,p_receipt jsonb,p_publication jsonb,p_changes jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(p_prior) IS DISTINCT FROM 'object' OR EXISTS(
   SELECT FROM jsonb_each(gridex_registry_import.auto_route_image_v1()) f
   WHERE p_prior->f.key IS DISTINCT FROM f.value)
 THEN RAISE EXCEPTION 'ediel_registry_commit_send_right_changed'; END IF;
 IF EXISTS(SELECT FROM public.platform_actor_routes r
    WHERE r.auto_send_allowed AND r.environment='production' AND (r.registry_market IS NULL OR r.registry_market='EL')
      AND r.message_family IN ('PRODAT','UTILTS') AND gridex_registry_import.grid_owner_actor_v1(r.actor_id)
      AND (NOT EXISTS(SELECT FROM public.platform_actor_roles t WHERE t.actor_id=r.actor_id
             AND t.is_active AND lower(t.actor_role)='grid_owner')
        OR (p_receipt->'routeIds' ? r.id::text) IS NOT TRUE
        OR (p_changes->'owners'->r.party_id->'reason') IS DISTINCT FROM 'null'::jsonb
        OR (p_changes->'owners'->r.party_id->'families' ? r.message_family) IS NOT TRUE
        OR NOT EXISTS(SELECT FROM gridex_registry_import.route_market_current c
              JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
              WHERE c.route_id=r.id AND z.source_sha256=p_new AND z.market='EL' AND z.actor_id=r.actor_id
                AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r))
        OR NOT EXISTS(SELECT FROM jsonb_array_elements(p_publication->'routes') t WHERE t->>'edielId'=r.party_id
              AND t->>'family'=r.message_family AND t->>'status'='candidate'
              AND t->>'routeSha256'=gridex_certificate_trust.ca_route_digest_v1(r.party_id,r))))
 THEN RAISE EXCEPTION 'ediel_registry_commit_previous_route_held'; END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.require_prior_rights_v1(jsonb,text,jsonb,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
