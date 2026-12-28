-- Samma bolagsprövning för vallistan, sparat kundval och avtalets nät-id.
-- Ger enbart ett registerval, aldrig rätt att sända eller byta leverantör.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.ediel_verified_intake_grid_owners_v1(p_company_id uuid,p_grid_owner_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'ediel_registry_service_required' USING ERRCODE='42501';
 END IF;
 IF p_company_id IS NULL OR NOT EXISTS(SELECT FROM public.companies c
   WHERE c.id=p_company_id AND c.is_active AND c.status='active' AND NOT c.is_paused) THEN
  RETURN '[]'::jsonb;
 END IF;

 WITH candidates AS MATERIALIZED (
  SELECT g.id,g.name,g.ediel_id,g.company_id,g.created_at,a.id actor_id,translate(a.org_number,' -','') org,
    public.gridex_grid_owner_name_key(a.name) name_key,g.verification_metadata,
    g.verified_for_customer_flow AND g.prodat_ready_for_customer_flow AND g.supplier_switch_ready
     AND g.verification_status='verified' switch_ready,g.utilts_ready_for_metering_flow,
    g.communication_email,g.default_prodat_subaddress
  FROM public.grid_owners g JOIN public.platform_market_actors a ON a.id=g.platform_market_actor_id
  WHERE (g.company_id=p_company_id OR g.company_id IS NULL) AND g.environment='production'
   AND (p_grid_owner_id IS NULL OR g.id=p_grid_owner_id)
   AND g.is_active AND g.lifecycle_status='active' AND g.actor_registry_status='verified'
   AND NOT g.excluded_from_electricity_scope AND NOT g.not_seen_in_latest_import
   AND NOT g.manual_review_required AND g.manual_review_reason IS NULL
   AND a.status='active' AND a.match_status='verified' AND NOT a.not_seen_in_latest_import
   AND a.country_code='SE' AND g.country=a.country_code AND g.ediel_id ~ '^[0-9]{5}$'
   AND g.ediel_id NOT IN ('91100','91109') AND NOT gridex_unattributed_intake.own_party_v1(g.ediel_id)
   AND nullif(btrim(g.name),'') IS NOT NULL AND nullif(btrim(a.name),'') IS NOT NULL
   AND translate(a.org_number,' -','') ~ '^[0-9]{10}$'
   AND NOT EXISTS(SELECT FROM unnest(ARRAY[g.org_number,g.organization_number]) n
     WHERE nullif(btrim(n),'') IS NOT NULL AND translate(n,' -','')<>translate(a.org_number,' -',''))
   AND gridex_registry_import.verified_grid_owner_group_v1(g)
   AND (SELECT count(*) FROM public.platform_actor_identifiers i WHERE i.actor_id=a.id
      AND lower(i.identifier_type) IN ('edielid','ediel_id'))=1
   AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=a.id
     AND i.identifier_type='EdielId' AND i.identifier_value=g.ediel_id AND i.is_verified
     AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date))
 ), owner_keys AS MATERIALIZED (
  -- Beräkna varje söknyckel en gång. Ta med alla spärrade rader.
  SELECT g AS owner_row,g.id,g.company_id,g.platform_market_actor_id,btrim(g.ediel_id) ediel_id,
    translate(g.org_number,' -','') org,translate(g.organization_number,' -','') org_alt,
    public.gridex_grid_owner_name_key(g.name) name_key
  FROM public.grid_owners g WHERE g.environment='production' AND (g.company_id=p_company_id OR g.company_id IS NULL)
 ), qualified AS MATERIALIZED (
  -- En spärrad bolagsrad ska aldrig kunna kringgås med ett delat id.
  SELECT c.* FROM candidates c WHERE NOT EXISTS(SELECT FROM owner_keys other
    WHERE other.id<>c.id AND (other.company_id=p_company_id OR (other.company_id IS NULL AND c.company_id IS NULL))
      AND (other.platform_market_actor_id=c.actor_id OR other.ediel_id=c.ediel_id
        OR other.name_key=c.name_key OR (c.org IN (other.org,other.org_alt)
          AND NOT gridex_registry_import.distinct_grid_owner_identities_v1(c.actor_id,c.ediel_id,c.org,other.owner_row))))
 ), declarations AS MATERIALIZED (
  -- En avvisad källrad kan sakna aktörskoppling. Den får ändå aldrig
  -- låta en tidigare uppgift om elnät gå före en ny roll eller marknad.
  SELECT b.created_at,b.source_sha256,x->>'edielId' legal,translate(x->>'orgNumber',' -','') org,
    public.gridex_grid_owner_name_key(x->>'name') name_key
  FROM gridex_registry_import.normalized_batches n JOIN gridex_registry_import.batches b USING(source_sha256)
  CROSS JOIN LATERAL jsonb_array_elements(n.records) x WHERE b.source_kind='companies_xml'
 ), utilts_candidates AS MATERIALIZED (
  -- Pröva bara vägar som kan användas utan PRODAT. Håll urvalet
  -- separat så att kontrollen av originalet inte körs för varje par
  -- av nätägare när intaget hämtar hela listan.
  SELECT q.id owner_id,r.id FROM qualified q
  JOIN public.platform_actor_routes r ON r.actor_id=q.actor_id AND r.message_family='UTILTS'
  WHERE q.utilts_ready_for_metering_flow AND r.registry_market='EL' AND r.environment='production'
   AND r.status='active' AND r.is_verified AND r.party_id=q.ediel_id AND r.interchange_party_id=r.party_id
   AND lower(r.communication_type)='smtp' AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
   AND (r.valid_from IS NULL OR r.valid_from<=current_date) AND (r.valid_to IS NULL OR r.valid_to>=current_date)
   AND (r.application_reference IS NULL OR gridex_registry_import.utilts_request_application_v1(r.application_reference))
   AND NOT EXISTS(SELECT FROM public.platform_actor_routes p WHERE p.actor_id=q.actor_id AND p.environment='production'
     AND (p.message_family='PRODAT' OR (p.message_family='UTILTS' AND p.id<>r.id AND p.status='active')))
 ), original AS MATERIALIZED (
  SELECT t.grid_owner_id id,t.platform_actor_id actor_id,t.registry_route_id route_id
  FROM gridex_ediel_readiness.verified_grid_owner_switch_targets_v1(p_company_id,p_grid_owner_id) t
  UNION ALL
  -- Ett elnät med enbart verifierad UTILTS kan identifieras vid intaget.
  -- En spärrad eller felaktig PRODAT-väg får aldrig falla tillbaka hit.
  SELECT q.id,q.actor_id,r.id FROM utilts_candidates r
  JOIN qualified q ON q.id=r.owner_id
  JOIN public.actor_readiness_status v ON v.platform_market_actor_id=q.actor_id AND v.ediel_id=q.ediel_id
  WHERE translate(v.org_number,' -','')=q.org
   AND gridex_ediel_readiness.verified_grid_owner_family_v1(v,p_company_id,'UTILTS')
   AND gridex_ediel_readiness.verified_grid_owner_binding_v1(p_company_id,r.id,q.id)
 ), approved AS (
  SELECT q.id FROM original o JOIN qualified q ON q.id=o.id AND q.actor_id=o.actor_id
  JOIN gridex_registry_import.route_market_current c ON c.route_id=o.route_id
  JOIN gridex_registry_import.batches b ON b.source_sha256=c.source_sha256 AND b.source_kind='companies_xml'
  JOIN gridex_registry_import.market_records m ON m.actor_id=q.actor_id AND m.market='EL' AND m.source_sha256=c.source_sha256
  JOIN public.platform_actor_routes r ON r.id=o.route_id
  WHERE NOT EXISTS(SELECT FROM declarations d WHERE d.created_at>=b.created_at AND d.source_sha256<>b.source_sha256
    AND (d.legal=q.ediel_id OR d.org=q.org OR d.name_key=q.name_key))
   AND (r.message_family<>'UTILTS' OR NOT EXISTS(SELECT FROM jsonb_array_elements(m.record->'routes') p
     WHERE p->>'environment'='production' AND p->>'messageFamily'='PRODAT'))
  UNION ALL
  -- Behåll äldre verifierade val fram till import, utan sändningsundantag.
  -- Aldrig vid känt original, ändrad roll, annan marknad eller tidigare XML.
  SELECT q.id FROM qualified q
  JOIN public.platform_actor_routes r ON r.actor_id=q.actor_id AND r.message_family='PRODAT'
  JOIN public.actor_readiness_status v ON v.platform_market_actor_id=q.actor_id AND v.ediel_id=q.ediel_id
  WHERE q.switch_ready AND r.registry_market IS NULL AND r.environment='production' AND r.is_verified AND r.status='active'
   AND NOT q.verification_metadata ? 'verified_registry_routes'
   -- Importens rollurval kan ha uteslutit en hel testaktör. En äldre
   -- registrering får därför inte vara undantag efter nästa XML-import.
   AND NOT EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.source_kind='companies_xml' AND b.created_at>=q.created_at)
   AND NOT EXISTS(SELECT FROM declarations d WHERE d.legal=q.ediel_id OR d.org=q.org OR d.name_key=q.name_key)
   AND NOT EXISTS(SELECT FROM gridex_registry_import.market_records m WHERE m.actor_id=q.actor_id)
   AND NOT EXISTS(SELECT FROM gridex_registry_import.route_market_sources z WHERE z.actor_id=q.actor_id)
   AND NOT EXISTS(SELECT FROM public.platform_actor_routes p WHERE p.actor_id=q.actor_id AND p.environment='production'
     AND (p.registry_market IS NOT NULL OR (p.message_family='PRODAT' AND p.id<>r.id AND p.status='active')))
   AND NOT EXISTS(SELECT FROM public.grid_owners g WHERE g.company_id IS NULL AND q.company_id IS NOT NULL
     AND g.environment='production' AND (g.platform_market_actor_id=q.actor_id OR btrim(g.ediel_id)=q.ediel_id))
   AND translate(v.org_number,' -','')=q.org AND gridex_ediel_readiness.verified_grid_owner_family_v1(v,p_company_id,'PRODAT')
   AND r.party_id=q.ediel_id AND r.interchange_party_id=r.party_id AND lower(r.communication_type)='smtp'
   AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
   AND (r.valid_from IS NULL OR r.valid_from<=current_date) AND (r.valid_to IS NULL OR r.valid_to>=current_date)
   AND (nullif(btrim(q.communication_email),'') IS NULL OR lower(q.communication_email)=lower(r.communication_address))
   AND (nullif(btrim(q.default_prodat_subaddress),'') IS NULL OR q.default_prodat_subaddress=r.subaddress)
   AND (nullif(btrim(r.subaddress),'') IS NOT NULL OR r.metadata->>'subaddress_status'='not_required_confirmed')
   AND (r.metadata->>'market' IS NULL OR r.metadata->>'market'='EL')
   AND coalesce(r.metadata->>'sourceTargetConflict','false')='false'
   AND coalesce(r.metadata->>'representation_requires_mandate','false')='false'
   AND coalesce(r.metadata->>'blank_subaddress_requires_review','false')='false'
   AND NOT EXISTS(SELECT FROM public.actor_registry_conflicts x WHERE (x.actor_id=q.actor_id OR x.grid_owner_id=q.id)
     AND (x.company_id IS NULL OR x.company_id=p_company_id) AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
   AND NOT EXISTS(SELECT FROM public.grid_owner_verification_reviews x WHERE (x.platform_market_actor_id=q.actor_id OR x.grid_owner_id=q.id)
     AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
   AND NOT EXISTS(SELECT FROM public.platform_actor_import_issues x WHERE x.actor_id=q.actor_id AND x.severity='blocking'
     AND x.status IN ('open','acknowledged'))
   AND EXISTS(SELECT FROM public.platform_actor_certificates x WHERE x.actor_id=q.actor_id AND (x.ediel_id=q.ediel_id OR x.ediel_id IS NULL)
     AND x.environment='production' AND x.purpose='encryption' AND x.status IN ('valid','expires_soon')
     AND nullif(btrim(x.raw_certificate_pem),'') IS NOT NULL AND nullif(btrim(x.fingerprint_sha256),'') IS NOT NULL
     AND (x.valid_from IS NULL OR x.valid_from<=clock_timestamp()) AND x.valid_to>clock_timestamp())
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'name',q.name,'edielId',q.ediel_id) ORDER BY q.id),'[]'::jsonb)
 INTO result FROM qualified q JOIN (SELECT id FROM approved GROUP BY id HAVING count(*)=1) ok ON ok.id=q.id;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.ediel_verified_intake_grid_owners_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_verified_intake_grid_owners_v1(uuid,uuid) TO service_role;
COMMIT;
