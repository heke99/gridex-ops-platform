-- Privat arbetsnummer. Hämta endast en offentlig sökning till TR.15-loggen.
-- Ingen registrering eller ändring av tillit, aktör, väg eller sändrätt.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.ediel_registry_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_existing uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 hit record; pinned_owner uuid; pinned_plan uuid; roots jsonb; answer jsonb; checked_at timestamptz;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_route_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$'
     AND p_receiver NOT IN ('91100','91109','91999','65999')) IS NOT TRUE THEN RETURN NULL; END IF;
 LOCK TABLE gridex_certificate_trust.ca_root_revocations IN SHARE MODE NOWAIT;
 SELECT x.owner_id,s.plan_id INTO STRICT hit
 FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 CROSS JOIN gridex_registry_import.electricity_sources s
 WHERE x.route_id=p_route_id AND x.family='PRODAT'
   AND s.file_time=(SELECT max(e.file_time) FROM gridex_registry_import.electricity_sources e);
 IF gridex_registry_import.published_route_hold_v1(p_company_id,p_route_id,hit.owner_id,hit.plan_id) IS NOT NULL
 THEN RETURN NULL; END IF;
 pinned_owner:=hit.owner_id;
 pinned_plan:=hit.plan_id;
 LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
   public.ediel_certificates,public.ediel_parties IN SHARE MODE NOWAIT;
 SELECT x.*,s.plan_id,gridex_certificate_trust.ca_route_digest_v1(p_receiver,r) AS wire
 INTO STRICT hit
 FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 JOIN public.actor_electricity_scope_classification_v a ON a.platform_market_actor_id=x.actor_id
   AND a.ediel_id=p_receiver AND a.is_electricity_grid_owner_scope AND a.has_grid_owner_role
   AND NOT a.is_dummy_or_test_actor AND NOT a.is_gas_actor
 JOIN public.platform_actor_routes r ON r.id=x.route_id AND r.actor_id=x.actor_id
 JOIN public.companies c ON c.id=p_company_id AND c.status='active' AND c.is_active AND NOT c.is_paused
   AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL
 CROSS JOIN gridex_registry_import.electricity_sources s
 WHERE x.route_id=p_route_id AND x.family='PRODAT'
   AND r.message_family='PRODAT' AND r.environment='production' AND r.registry_market='EL'
   AND r.party_id=p_receiver AND r.interchange_party_id=p_receiver AND r.status='active' AND r.is_verified
   AND x.address=lower(r.communication_address) AND nullif(r.subaddress,'') IS NOT DISTINCT FROM x.subaddress
   AND s.file_time=(SELECT max(e.file_time) FROM gridex_registry_import.electricity_sources e)
   AND x.owner_id=pinned_owner AND s.plan_id=pinned_plan FOR SHARE OF c NOWAIT;
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=p_receiver
       AND (c.company_id IS NULL OR c.company_id=p_company_id)
       AND c.environment='production' AND c.usage='outbound_recipient')
 THEN RETURN NULL; END IF;
 checked_at:=clock_timestamp();
 SELECT jsonb_agg(jsonb_build_object('decisionId',d.id,'version',d.version,'rootSha256',d.root_sha256) ORDER BY d.version)
 INTO roots FROM gridex_certificate_trust.ca_root_decisions d
 WHERE d.environment='production' AND d.approved_at<=checked_at AND d.valid_from<=checked_at AND d.valid_to>checked_at
   AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations t WHERE t.decision_id=d.id)
 HAVING count(*) BETWEEN 1 AND 2 AND count(*)=count(DISTINCT d.version) AND count(*)=count(DISTINCT d.root_sha256)
   AND bool_and((d.version IN ('v2','v3') AND d.root_sha256=encode(sha256(d.root_der),'hex')
     AND gridex_certificate_trust.ca_root_fields_v1(d.root_der,d.valid_from,d.valid_to,d.version)) IS TRUE);
 IF roots IS NULL THEN RETURN NULL; END IF;

 IF p_existing IS NULL THEN
    -- Bara den offentliga plattformssökningen. Inget klientvalt sökvillkor.
    answer:=gridex_certificate_trust.directory_search_claim_v1(hit.address,'missing',NULL);
 ELSE
    -- Kontrollera att sökningen fortfarande är den senaste för adressen.
    -- En annan frågeställares svar kräver alltid plattformens eget kvitto.
    SELECT gridex_certificate_trust.directory_search_answer_v1(a.id) INTO STRICT answer
    FROM gridex_certificate_trust.directory_searches a
    WHERE a.id=p_existing AND a.address=hit.address AND a.answered_by IS NULL
      AND a.requested_at>checked_at-interval '1 hour' AND a.completed_at BETWEEN a.requested_at AND checked_at
      AND a.result IN ('found','not_found')
      AND NOT EXISTS(SELECT FROM gridex_certificate_trust.directory_searches b
         WHERE b.address=hit.address AND b.answered_by IS NULL AND b.id<>a.id AND b.requested_at>=a.requested_at)
      AND (a.company_id IS NULL OR EXISTS(
         SELECT FROM gridex_certificate_trust.directory_searches r
         WHERE r.company_id IS NULL AND r.address=hit.address AND r.answered_by=a.id AND r.result='reused'
           AND r.requested_at BETWEEN a.requested_at AND checked_at
           AND r.completed_at BETWEEN r.requested_at AND checked_at AND r.certificates='[]'::jsonb));
 END IF;
 RETURN jsonb_build_object('answer',answer,'scope',jsonb_build_object(
   'companyId',p_company_id,'actorId',hit.actor_id,'ownerId',hit.owner_id,'receiverEdielId',p_receiver,
   'routeId',p_route_id,'planId',hit.plan_id,'wire',hit.wire,'roots',roots,
   'address',hit.address,'subaddress',hit.subaddress));
EXCEPTION WHEN no_data_found OR too_many_rows OR lock_not_available OR data_exception THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_lookup_v1(uuid,uuid,uuid,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_lookup_v1(uuid,uuid,uuid,text,uuid) TO service_role;
COMMIT;
