-- R44.5.6 PB.03, NY.53, NY.63: kunduppgifter ur avtalet får ha en första dag som inte är inne än.
--
-- Vid en inflyttning skrivs avtalet och sänds Z03LK före inflyttningsdagen, med den adress som gäller
-- från den dagen. Uppgiften måste därför gå att registrera och godkänna i förväg.
-- Den används aldrig för något före sin första dag: vilken version som gäller vid en tidpunkt räknas
-- ut i declaration_at_v1 och basis_v1, som bara ser versioner vars första dag är inne vid tidpunkten.
--
-- Enda ändringen i funktionen är att villkoret att validFrom ska ha passerat är borttaget. Alla andra
-- krav är kvar, även kravet på en annan person som granskar. Inget sänds härifrån.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION gridex_contract_source_intake.claims_valid_v1(a gridex_contract_source_intake.artifacts) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE p jsonb:=a.claims;s jsonb;previous uuid;boundary timestamptz;kind text;tuple jsonb;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR nullif(p->>'sourceReference','') IS NULL OR nullif(p->>'sourceVersion','') IS NULL THEN RETURN false;END IF;
 IF a.kind='masterdata_declaration' THEN
  RETURN (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p)x)=ARRAY['customerIdentity','endUserMasterdata','sourceReference','sourceVersion','validFrom','validTo']::text[]
  AND gridex_customer_masterdata.identity_v1(p->'customerIdentity') IS TRUE AND gridex_customer_masterdata.literal_masterdata_v1(p->'endUserMasterdata') IS TRUE
  AND isfinite((p->>'validFrom')::timestamptz) AND (p->>'validTo' IS NULL OR isfinite((p->>'validTo')::timestamptz) AND(p->>'validTo')::timestamptz>(p->>'validFrom')::timestamptz);
 ELSIF a.kind='contract_requested_method' THEN
  previous:=(p->>'previousDeclarationId')::uuid;
  RETURN (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p)x)=ARRAY['previousDeclarationId','requestedMethod','sourceReference','sourceVersion']::text[]
  AND gridex_metering_method_changes.requested_method_supported_v1(p->>'requestedMethod') IS TRUE
  AND(previous IS NULL OR EXISTS(SELECT FROM gridex_metering_method_changes.contract_request_declarations d WHERE id=previous AND company_id=a.company_id AND environment=a.environment AND contract_id=a.contract_id AND gridex_ediel_retention.contract_copy_source_current_v1(a.company_id,'gridex_metering_method_changes','contract_request_declarations',d.id) IS TRUE));
 ELSIF a.kind='metering_method_event' THEN
  boundary:=(p->>'effectiveAt')::timestamptz;tuple:=gridex_metering_method_changes.canonical_tuple_projection_v1()->(p->>'subtype');
  s:=gridex_received_sources.supply_period_source_at_v1(a.company_id,(p->>'supplyPeriodId')::uuid,boundary);
  RETURN (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p)x)=ARRAY['effectiveAt','requestedMethodDeclarationId','sourceReference','sourceVersion','subtype','supplyPeriodId']::text[]
  AND isfinite(boundary) AND extract(second FROM boundary)=0 AND tuple IS NOT NULL AND s->>'qualified'='true'
  AND s->>'customerId'=a.native_scope->>'customerId' AND s->>'meteringPointId'=a.native_scope->>'meteringPointId' AND s->>'siteId'=a.native_scope->>'siteId' AND s->>'legalActorId'=a.native_scope->>'legalActorId' AND s->>'dsoEdielId'=a.native_scope->>'legalReceiverId'
  AND(SELECT count(*) FROM jsonb_array_elements(s->'sourceObjects') own WHERE own->>'point'=a.native_scope->>'pointId' AND own->>'identityAgency'=a.native_scope->>'identityAgency' AND own->>'gridArea'=a.native_scope->>'gridArea')=1
  AND EXISTS(SELECT FROM gridex_metering_method_changes.contract_request_declarations d WHERE id=(p->>'requestedMethodDeclarationId')::uuid AND company_id=a.company_id AND environment=a.environment AND contract_id=a.contract_id AND requested_method=tuple->>'method' AND gridex_ediel_retention.contract_copy_source_current_v1(a.company_id,'gridex_metering_method_changes','contract_request_declarations',d.id) IS TRUE);
 ELSIF a.kind='production_contract_event' THEN
  boundary:=(p->>'boundaryAt')::timestamptz;kind:=p->>'eventKind';previous:=(p->>'startEventId')::uuid;
  RETURN (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p)x)=ARRAY['boundaryAt','contractReference','eventKind','sourceReference','sourceVersion','startEventId']::text[]
  AND isfinite(boundary) AND extract(second FROM boundary)=0 AND nullif(p->>'contractReference','') IS NOT NULL
  AND(kind='signed' AND previous IS NULL OR kind='ceased' AND EXISTS(SELECT FROM gridex_received_sources.production_contract_events e WHERE id=previous AND company_id=a.company_id AND environment=a.environment AND contract_id=a.contract_id AND customer_id=(a.native_scope->>'customerId')::uuid AND metering_point_id=(a.native_scope->>'meteringPointId')::uuid AND legal_actor_id=(a.native_scope->>'legalActorId')::uuid AND legal_receiver_id=a.native_scope->>'legalReceiverId' AND event_kind='signed' AND boundary_at<boundary AND NOT EXISTS(SELECT FROM gridex_received_sources.production_contract_revocations WHERE event_id=e.id)));
 END IF;RETURN false;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END$$;

REVOKE ALL ON FUNCTION gridex_contract_source_intake.claims_valid_v1(gridex_contract_source_intake.artifacts) FROM PUBLIC, anon, authenticated;
