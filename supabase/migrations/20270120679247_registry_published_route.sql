-- Privat tilläggsspärr för en publicerad elnätsväg. Ingen anropare,
-- aktivering eller ny sändrätt. NULL friar bara denna kontroll.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_registry_import.published_route_hold_v1(
 p_company_id uuid,p_route_id uuid,p_owner_id uuid,p_plan_id uuid
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 q jsonb;
 r public.platform_actor_routes%ROWTYPE;
 current_plan uuid;
 reason text;
BEGIN
 IF p_company_id IS NULL OR p_route_id IS NULL OR p_owner_id IS NULL OR p_plan_id IS NULL
    OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN 'current_scope_required'; END IF;

 -- Samma låsordning som importen. Verifierar båda current-kopplingarna,
 -- normaliserad post och batch, originalbytes samt vägens faktiska fält.
 q:=gridex_registry_import.route_source_v1(p_route_id);
 LOCK TABLE gridex_registry_import.electricity_sources IN SHARE MODE;
 SELECT plan_id INTO current_plan FROM gridex_registry_import.electricity_sources ORDER BY file_time DESC LIMIT 1;
 IF current_plan IS NULL THEN RETURN 'source_unavailable'; END IF;
 IF current_plan<>p_plan_id THEN RETURN 'source_changed'; END IF;
 IF (q->>'status'='source_qualified' AND q->>'market'='EL' AND q->>'routeId'=p_route_id::text
    AND q->>'countryCode'='SE' AND jsonb_typeof(q->'roles')='array' AND q->'roles' ? 'grid_owner') IS NOT TRUE
 THEN RETURN 'current_el_source_required'; END IF;

 -- Den granskade registerbilden hör till filbeslutet. En äkta import
 -- ändrar bilden. Efteråt krävs i stället samma oföränderliga original,
 -- samma delplan och ett importkvitto som faktiskt innehåller vägen.
 IF NOT EXISTS(
   SELECT FROM gridex_registry_import.electricity_sources s
   JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
   JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id
     AND d.actor_user_id=s.installed_by AND d.generated_at=s.file_time
   JOIN gridex_registry_import.xml_previews v ON v.id=d.preview_id AND v.actor_user_id=d.actor_user_id
     AND v.source_sha256=d.source_sha256 AND v.plan_sha256=d.plan_sha256
     AND v.generated_at=d.generated_at AND v.snapshot_sha256=d.snapshot_sha256
   JOIN gridex_registry_import.batches b ON b.source_sha256=d.source_sha256 AND b.source_kind='companies_xml'
     AND b.source_bytes=v.source_bytes AND b.actor_user_id=d.actor_user_id
   WHERE s.plan_id=current_plan AND b.source_sha256=q->>'sourceSha256'
     AND v.generated_at>=timestamptz '2026-12-27 15:52:55+00' AND v.generated_at<=v.received_at
     AND v.received_at<=d.approved_at AND d.approved_at<=p.recorded_at
     AND p.recorded_at<=s.installed_at AND s.installed_at<=clock_timestamp()
     -- batches.created_at använder now() (transaktionsstart), inte klockan för installationen.
     AND b.created_at>=d.approved_at
     AND v.plan_sha256=encode(sha256(convert_to(v.review_plan::text,'UTF8')),'hex')
     AND v.review_plan->'version'='1'::jsonb AND v.review_plan->'publication'=p.publication
     AND p.publication_sha256=encode(sha256(convert_to(p.publication::text,'UTF8')),'hex')
     AND b.result->>'importRunId'=b.import_run_id::text AND b.result->>'uiRunId'=b.ui_run_id::text
     AND jsonb_typeof(b.result->'routeIds')='array' AND b.result->'routeIds' ? p_route_id::text
     AND NOT EXISTS(SELECT FROM gridex_registry_import.batches newer WHERE newer.source_kind='companies_xml'
       AND newer.created_at>=b.created_at AND newer.source_sha256<>b.source_sha256)
 ) THEN RETURN 'publication_binding_required'; END IF;

 -- 79093 kräver entydig verifierad produktionsväg och offentlig nätägare.
 -- I 79084 gäller fortfarande lokala spärrar för just det prövade bolaget.
 SELECT pr.* INTO r
 FROM gridex_certificate_trust.platform_recipient_routes_v1(q->>'legalEdielId',p_company_id) x
 JOIN public.platform_actor_routes pr ON pr.id=x.route_id AND pr.actor_id=x.actor_id
 JOIN public.platform_market_actors a ON a.id=x.actor_id AND a.name=q->>'legalName'
 WHERE x.route_id=p_route_id AND x.owner_id=p_owner_id AND x.actor_id::text=q->>'actorId'
   AND EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id)
   AND lower(pr.communication_address) NOT LIKE '%@ediel.se'
   AND NOT EXISTS(SELECT FROM public.platform_actor_identifiers i
     WHERE lower(i.identifier_type) IN ('edielid','ediel_id') AND btrim(i.identifier_value)=pr.party_id
       AND i.actor_id<>pr.actor_id AND (i.valid_from IS NULL OR i.valid_from<=current_date)
       AND (i.valid_to IS NULL OR current_date<=i.valid_to));
 IF NOT FOUND THEN RETURN 'verified_public_owner_required'; END IF;
 reason:=gridex_registry_import.electricity_source_hold_v1(current_plan,q->>'legalEdielId','grid_owner',
   r.message_family,gridex_certificate_trust.ca_route_digest_v1(q->>'legalEdielId',r));
 IF reason IS NOT NULL THEN RETURN reason; END IF;

 -- Kontrollera även att den normaliserade raden uttryckligen innehåller
 -- exakt en sådan produktionsväg. Enbart en koppling till aktören räcker inte.
 IF NOT EXISTS(
   SELECT FROM gridex_registry_import.market_records m
   JOIN public.platform_market_actors a ON a.id=m.actor_id
     AND a.legal_name=coalesce(m.record->>'legalName',m.record->>'name')
   CROSS JOIN LATERAL jsonb_array_elements(m.record->'routes') t(item)
   WHERE m.actor_id=r.actor_id AND m.market='EL' AND m.source_sha256=q->>'sourceSha256'
     AND t.item->>'environment'='production' AND upper(t.item->>'messageFamily')=r.message_family
   HAVING count(*)=1 AND bool_and((
     t.item @> '{"market":"EL","status":"active","isVerified":true}'::jsonb AND
     ROW(t.item->>'messageFamily',t.item->>'communicationType',t.item->>'communicationAddress',
       t.item->>'subaddress',t.item->>'partyId',t.item->>'partyIdQualifier',t.item->>'partyIdResponsible',
       t.item->>'interchangePartyId',t.item->>'interchangeIdQualifier',t.item->>'applicationReference',
       t.item->>'ediCharset',t.item->>'ediSyntax')
     IS NOT DISTINCT FROM ROW(r.message_family,r.communication_type,r.communication_address,
       r.subaddress,r.party_id,r.party_id_qualifier,r.party_id_responsible,
       r.interchange_party_id,r.interchange_id_qualifier,r.application_reference,r.edi_charset,r.edi_syntax)
   ) IS TRUE)
 ) THEN RETURN 'normalized_route_required'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.published_route_hold_v1(uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
