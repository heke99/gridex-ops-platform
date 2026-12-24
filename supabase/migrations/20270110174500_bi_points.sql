-- NY.32, R5.25. Intern radprövning för DGI. Anroparen styrker handläggaren
-- och nätföretaget. Använd identiteten före ändringen i BI-raden.
BEGIN;
CREATE FUNCTION gridex_ai_processing.bi_point_v1(
  c uuid, env text, recipient text, network_id text, at_time timestamptz,
  area text, point text, agency text
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path TO pg_catalog
AS $$
DECLARE
  legal_actor uuid;
  approval record;
  wire jsonb;
BEGIN
  IF (c IS NOT NULL AND env IN ('test','production') AND isfinite(at_time)
      AND recipient ~ '^[0-9]{5}$' AND network_id ~ '^[0-9]{5}$'
      AND area ~ '^[A-Z0-9]{3}$'
      AND ((agency='9' AND point ~ '^[0-9]{18}$')
        OR (agency='89' AND length(point) BETWEEN 1 AND 25 AND btrim(point)=point))) IS NOT TRUE THEN
    RETURN false;
  END IF;

  SELECT min(i.actor_id::text)::uuid INTO legal_actor
  FROM public.tenant_actor_identifiers i
  WHERE i.company_id=c AND i.environment=env AND i.identifier_type='EdielId'
    AND i.valid_from<=at_time AND (i.valid_to IS NULL OR at_time<i.valid_to)
  HAVING count(DISTINCT i.actor_id)=1 AND bool_and(i.identifier_value=recipient);

  IF legal_actor IS NULL OR NOT EXISTS (
    SELECT FROM public.tenant_actor_roles r
    WHERE r.company_id=c AND r.environment=env AND r.actor_id=legal_actor
      AND r.role_code='energy_service_company' AND r.valid_from<=at_time
      AND (r.valid_to IS NULL OR at_time<r.valid_to)
  ) THEN RETURN false; END IF;

  -- Ett delvis godkänt tillstånd måste styrkas för just denna plats.
  -- Historikuttag ger ingen löpande rätt. Pröva 327 även före dygnsjobbet.
  FOR approval IN
    SELECT p.id, coalesce(p.inbound_z14_message_id,p.source_z14_message_id) AS source_id,
      p.rff_li_reference, s.metadata->>'permissionId' AS external_id, m.raw_payload
    FROM public.metering_permission_sites s
    JOIN public.metering_permissions p ON p.company_id=s.company_id
      AND p.id=s.metering_permission_id AND p.customer_id=s.customer_id
    JOIN public.ediel_messages m ON m.company_id=p.company_id
      AND m.id::text=s.metadata->>'edielMessageId'
      AND m.environment=env AND m.direction='inbound' AND m.message_standard='edifact'
      AND m.message_family='PRODAT' AND m.message_code='Z14' AND m.message_received_at<=at_time
    WHERE s.company_id=c AND s.facility_id=point AND s.grid_area_code=area
      AND s.status IN ('approved','active') AND s.start_at<=at_time
      AND (s.end_at IS NULL OR at_time<s.end_at)
      AND (s.permission_end_at IS NULL OR at_time<public.gridex_stockholm_next_day_boundary_v1(s.permission_end_at))
      AND s.metadata->>'source'='inbound_prodat_z14' AND s.metadata->>'mode'='S17'
      AND nullif(s.metadata->>'permissionId','') IS NOT NULL
      AND p.status IN ('active','approved','partially_approved')
      AND p.grid_owner_ediel_id=network_id AND p.data_erased_at IS NULL
  LOOP
    IF public.ediel_permission_source_is_current_v1(c,approval.id,approval.source_id) IS NOT TRUE THEN
      CONTINUE;
    END IF;
    -- Kodorganet finns på LIN i det styrkta originalet, inte på platsraden.
    wire:=gridex_received_sources.permission_partition_wire_v1(approval.raw_payload);
    IF wire->>'code'='Z14' AND wire->>'sender'=network_id AND wire->>'receiver'=recipient
      AND EXISTS (
        SELECT FROM jsonb_array_elements(wire->'objects') obj
        WHERE obj->>'projectionHeld' IS DISTINCT FROM 'true' AND obj->>'status'='A74'
          AND obj->>'point'=point AND obj->>'identityAgency'=agency AND obj->>'gridArea'=area
          AND obj->>'reason'='S17' AND obj->>'li'=approval.rff_li_reference
          AND obj->>'permissionId'=approval.external_id
      ) THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_ai_processing.bi_point_v1(uuid,text,text,text,timestamptz,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
