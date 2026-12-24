-- r4456: NY.19, NY.35, SV.08
BEGIN;
SET LOCAL check_function_bodies = on;
CREATE TABLE gridex_regulated_supply.late_links (
  company_id uuid NOT NULL, message_id uuid NOT NULL, line_index integer NOT NULL,
  ground_id uuid NOT NULL, artifact_id uuid NOT NULL, actor_id uuid NOT NULL,
  payload_hash text NOT NULL, reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(company_id,message_id,line_index), UNIQUE(company_id,ground_id)
);
ALTER TABLE gridex_regulated_supply.late_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_regulated_supply.late_links FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_regulated_supply.late_links FROM PUBLIC, anon, authenticated, service_role;

-- Samma tidsvillkor i båda urvalen och i själva verkställigheten.
-- En senare prövning gäller enbart den mottagna raden med oförändrat original.
CREATE FUNCTION gridex_regulated_supply.late_link_matches_v1(m public.ediel_messages, own jsonb, ground_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(
   SELECT FROM gridex_regulated_supply.late_links link
    JOIN gridex_received_sources.supply_reception_receipts r ON r.company_id=link.company_id
      AND r.source_message_id=link.message_id AND r.first_line_index=link.line_index AND r.payload_hash=link.payload_hash
   WHERE link.company_id=m.company_id AND link.message_id=m.id AND link.ground_id=$3
     AND r.environment=m.environment AND r.object_scope->>'objectId'=own->>'point'
     AND r.object_scope->>'identityAgency'=own->>'identityAgency'
     AND gridex_received_sources.supply_wire_for_scope_v1(m.raw_payload,r.object_scope)#>>'{objects,0,li}'=own->>'li'
     AND link.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'))
$$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.late_link_matches_v1(public.ediel_messages,jsonb,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE
 target regprocedure;
 definition text;
 ground_alias text;
 marker text;
BEGIN
 FOR target,ground_alias IN VALUES
  ('gridex_regulated_supply.source_capability_v1(public.ediel_messages)'::regprocedure,'ground'),
  ('gridex_bilateral_prodat.own_source_capability_v1(public.ediel_messages,jsonb,jsonb)'::regprocedure,'ground'),
  ('gridex_received_sources.apply_supply_before_legal_context_v1(uuid,uuid,uuid)'::regprocedure,'g'),
  ('gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure,'g')
 LOOP
  definition:=pg_get_functiondef(target);
  marker:=ground_alias||'.approved_at<=m.message_received_at';
  IF array_length(string_to_array(definition,marker),1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'regulated_supply_approval_check_changed: %',target;
  END IF;
  EXECUTE replace(definition,marker,
    '('||marker||' OR gridex_regulated_supply.late_link_matches_v1(m,own,'||ground_alias||'.id))');
 END LOOP;
END $patch$;

CREATE FUNCTION public.gridex_link_received_supply_ground_v1(p_company_id uuid,p_actor_user_id uuid,
  p_source_message_id uuid,p_artifact_id uuid,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE
 scope jsonb;
 m public.ediel_messages;
 g gridex_received_sources.regulated_supply_ground_versions;
 wire jsonb; own jsonb; selected jsonb; line integer; digest text; result jsonb;
BEGIN
 IF nullif(btrim(p_reason),'') IS NULL OR length(p_reason)>1000 THEN RAISE EXCEPTION 'supply_link_reason_required'; END IF;
 PERFORM gridex_supply_rescission.lock_original_v1();
 IF gridex_regulated_supply.actor_v1(p_company_id,p_actor_user_id,'review') IS NOT TRUE THEN
   RAISE EXCEPTION 'supply_link_forbidden' USING ERRCODE='42501';
 END IF;
 SELECT * INTO m FROM public.ediel_messages WHERE company_id=p_company_id AND id=p_source_message_id
  AND direction='inbound' AND message_family='PRODAT' AND message_code='Z04' AND raw_payload IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'supply_link_source_missing'; END IF;
 SELECT v.* INTO STRICT g FROM gridex_regulated_supply.origins o
   JOIN gridex_received_sources.regulated_supply_ground_versions v ON v.id=o.ground_id AND v.company_id=o.company_id
  WHERE o.company_id=p_company_id AND o.artifact_id=p_artifact_id AND v.environment=m.environment
    AND v.ground_kind='reviewed' AND v.process='assigned_supply' AND v.revoked_at IS NULL
    AND v.approved_at>m.message_received_at AND v.approved_at<=clock_timestamp();
 digest:=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');
 IF EXISTS (SELECT FROM gridex_regulated_supply.late_links l WHERE l.company_id=m.company_id AND l.message_id=m.id
    AND l.payload_hash=digest AND l.ground_id=g.id AND l.artifact_id=p_artifact_id) THEN RETURN true; END IF;
 wire:=gridex_received_sources.normal_switch_wire_v1(m.raw_payload);
 SELECT object INTO STRICT own FROM jsonb_array_elements(wire->'objects') object
  WHERE object->>'reason'='Z26' AND EXISTS (
   SELECT FROM public.metering_points mp WHERE mp.company_id=m.company_id AND mp.ediel_metering_point_id=object->>'point'
    AND mp.grid_owner_ediel_id=wire->>'sender' AND mp.grid_area_code=object->>'gridArea'
    AND gridex_regulated_supply.ground_wire_current_v1(g.id,m.company_id,mp.id,
      gridex_received_sources.permission_time_v1(object->>'start'),object) IS TRUE);
 -- The capability uses an object ordinal. The receipt and partition
 -- identify their first register by its physical segment position.
 SELECT r.first_line_index,r.object_scope INTO STRICT line,scope FROM gridex_received_sources.supply_reception_receipts r
   WHERE r.company_id=p_company_id AND r.source_message_id=m.id AND r.environment=m.environment AND r.payload_hash=digest
    AND r.object_scope->>'objectId'=own->>'point' AND r.object_scope->>'identityAgency'=own->>'identityAgency'
    AND r.reception_text::jsonb->'object'=r.object_scope
    AND gridex_received_sources.supply_wire_for_scope_v1(m.raw_payload,r.object_scope)#>>'{objects,0,li}'=own->>'li';
 IF EXISTS (SELECT FROM gridex_received_sources.supply_object_effect_receipts e WHERE e.company_id=m.company_id
    AND e.source_message_id=m.id AND e.object_scope#>>'{registers,0,segmentIndex}'=line::text)
  OR EXISTS (SELECT FROM public.ediel_messages a WHERE a.company_id=m.company_id AND a.environment=m.environment
    AND a.direction='outbound' AND a.related_message_id=m.id AND a.message_family='APERAK' AND a.ack_outcome='negative')
 THEN RAISE EXCEPTION 'supply_link_receipt_unavailable'; END IF;
 INSERT INTO gridex_regulated_supply.late_links(company_id,message_id,line_index,ground_id,artifact_id,actor_id,payload_hash,reason)
 VALUES (m.company_id,m.id,line,g.id,p_artifact_id,p_actor_user_id,digest,btrim(p_reason));
 selected:=gridex_bilateral_prodat.own_source_capability_v1(m,wire,own);
 IF selected->>'profileVersionId' IS DISTINCT FROM g.id::text THEN RAISE EXCEPTION 'supply_link_scope_mismatch'; END IF;
 result:=public.ediel_apply_supply_source_v1(p_company_id,m.id,p_actor_user_id);
 IF result->>'applied' IS DISTINCT FROM 'true' OR result->>'idempotent'='true'
    OR jsonb_array_length(result->'effectReceiptIds') IS DISTINCT FROM 1
    OR NOT EXISTS (
     SELECT FROM jsonb_array_elements(result->'partition') part
      JOIN gridex_received_sources.supply_object_effect_receipts e ON e.id::text=part->>'effectReceiptId'
     WHERE part->>'disposition'='applied' AND part->'object'=scope
      AND e.id::text=result#>>'{effectReceiptIds,0}' AND e.object_scope=scope AND e.first_line_index=line
      AND e.company_id=m.company_id AND e.environment=m.environment AND e.source_message_id=m.id AND e.payload_hash=digest) THEN RAISE EXCEPTION 'supply_link_not_applied'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gridex_link_received_supply_ground_v1 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_link_received_supply_ground_v1 TO service_role;
COMMIT;
