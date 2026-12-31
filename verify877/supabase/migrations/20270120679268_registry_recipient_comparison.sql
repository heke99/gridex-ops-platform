-- En skrivskyddad jämförelse för superadministratören efter publicering.
-- Bolag, registerväg, Ediel-id och familj måste stämma samtidigt. Adress,
-- underadress, nätägare, plan och avtryck härleds från aktuellt underlag.
-- Inga certifikat, tillitsbeslut eller sändrätter registreras här.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.ediel_registry_recipient_comparison_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_family text,p_snapshot jsonb,p_expected jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 scope jsonb;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_route_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$'
     AND p_receiver NOT IN ('91100','91109','91999','65999') AND p_family IN ('PRODAT','UTILTS')
     AND ((p_snapshot IS NULL AND p_expected IS NULL) OR
       (jsonb_typeof(p_snapshot)='object' AND jsonb_typeof(p_expected)='object'
        AND octet_length(p_snapshot::text)<=20971520 AND octet_length(p_expected::text)<=20971520))
 ) IS NOT TRUE THEN RETURN NULL; END IF;

 -- 79247 och 79262 låser och omprövar samma väg, källa och bolag.
 -- Byts ett värde mellan uppslag och lås leder avvikelsen till stopp.
 SELECT jsonb_build_object('environment','production','companyId',p_company_id,
    'ownerId',x.owner_id,'planId',s.plan_id,'routeId',x.route_id,'receiverEdielId',r.party_id,
    'family',x.family,'address',x.address,'subaddress',x.subaddress,
    'routeSha256',gridex_certificate_trust.ca_route_digest_v1(p_receiver,r))
 INTO STRICT scope
 FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 JOIN public.platform_actor_routes r ON r.id=x.route_id AND r.actor_id=x.actor_id
 JOIN public.companies c ON c.id=p_company_id AND c.status='active' AND c.is_active AND NOT c.is_paused
   AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL
 CROSS JOIN gridex_registry_import.electricity_sources s
 WHERE x.route_id=p_route_id AND x.family=p_family AND r.party_id=p_receiver AND r.interchange_party_id=p_receiver
   AND r.message_family=p_family AND r.environment='production' AND r.registry_market='EL'
   AND r.status='active' AND r.is_verified AND lower(r.communication_address)=x.address
   AND nullif(r.subaddress,'') IS NOT DISTINCT FROM x.subaddress
   AND s.file_time=(SELECT max(e.file_time) FROM gridex_registry_import.electricity_sources e);
 IF p_snapshot IS NULL THEN
    RETURN gridex_certificate_trust.registry_ca_evidence_v1(scope);
 END IF;
 IF p_snapshot->'scope' IS DISTINCT FROM scope THEN RETURN NULL; END IF;
 RETURN gridex_certificate_trust.registry_ca_compare_v1(p_snapshot,p_expected);
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception OR lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_comparison_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_comparison_v1(uuid,uuid,uuid,text,text,jsonb,jsonb) TO service_role;
COMMIT;
