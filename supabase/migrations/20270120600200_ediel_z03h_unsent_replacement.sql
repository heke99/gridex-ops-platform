-- R44.5.6 AV05. Ärendet behåller sitt första LI tills köbytet lyckas.
-- Kontrollera det bundna originalet både inför utkastet och under lås vid själva bytet.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_bilateral_prodat.unsent_start_h_v1(s public.supplier_switch_requests, env text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.ediel_messages m
    JOIN gridex_received_sources.switch_originals b ON b.message_id = m.id AND b.company_id = m.company_id
      AND b.switch_id = s.id AND b.intent_id = m.intent_id AND b.outbound_request_id = m.outbound_request_id
      AND b.recovery_operation_id IS NULL AND b.payload_hash = m.immutable_payload_hash
    JOIN public.customer_contracts c ON c.id = b.contract_id AND c.company_id = m.company_id
      AND c.customer_id = s.customer_id AND c.metering_point_id = s.metering_point_id
      AND c.id = coalesce(s.contract_id,s.customer_contract_id) AND c.id = coalesce(s.customer_contract_id,s.contract_id)
      AND b.contract_hash = gridex_received_sources.production_contract_hash_v1(c)
    JOIN gridex_bilateral_prodat.outbound_operations op ON op.message_id = m.id AND op.company_id = m.company_id
      AND op.environment = env AND op.payload_hash = b.payload_hash AND op.actor_user_id = m.created_by
    JOIN gridex_bilateral_prodat.outbound_receipts receipt ON receipt.message_id = m.id
      AND receipt.company_id = m.company_id AND receipt.payload_hash = b.payload_hash
    JOIN public.outbound_requests r ON r.id = m.outbound_request_id AND r.company_id = m.company_id
      AND r.source_type = 'supplier_switch_request' AND r.source_id = s.id AND r.operation_id = s.id
      AND r.request_type = 'supplier_switch' AND r.payload->>'environment' = env AND r.sent_at IS NULL
      AND r.status IN ('queued','prepared','failed','waiting_attention')
    WHERE m.id = s.outbound_z03_message_id AND m.company_id = s.company_id AND m.environment = env
      AND s.prodat_variant = 'H' AND s.prodat_reason = 'Z25' AND s.status IN ('prepared','queued')
      AND s.inbound_z04_message_id IS NULL AND NOT s.lifecycle_blocked AND s.paused_at IS NULL
      AND m.direction = 'outbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z03'
      AND m.original_message_id IS NULL AND m.switch_request_id = s.id AND m.source_operation_id = s.id::text
      AND m.customer_id = s.customer_id AND m.site_id = coalesce(s.site_id,s.customer_site_id)
      AND m.metering_point_id = s.metering_point_id AND m.message_sent_at IS NULL AND m.acknowledged_at IS NULL
      AND m.status IN ('draft','prepared','queued','failed','validation_failed')
      AND m.immutable_payload_hash = encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
      AND b.original_object->>'li' = s.rff_li_reference AND b.original_object->>'reason' = 'Z25'
      AND op.capability->>'messageCode' = 'Z03' AND jsonb_array_length(op.capability->'objects') = 1
      AND op.capability#>>'{objects,0,process}' = 'normal_start_h'
      AND op.capability#>>'{objects,0,lineItemReference}' = s.rff_li_reference
      AND op.capability#>>'{objects,0,switchId}' = s.id::text
      AND op.capability#>>'{objects,0,pointId}' = s.metering_point_id::text
      AND op.capability#>>'{objects,0,contractId}' = c.id::text
      AND op.capability#>>'{objects,0,contractHash}' = b.contract_hash
      AND NOT EXISTS (SELECT FROM gridex_ediel_transport.attempts WHERE message_id = m.id)
      AND NOT EXISTS (SELECT FROM gridex_outbound_dispatch.attempts WHERE message_id = m.id)
      AND NOT EXISTS (SELECT FROM gridex_outbound_dispatch.events WHERE message_id = m.id)
      AND NOT EXISTS (SELECT FROM public.ediel_outbox o WHERE o.ediel_message_id = m.id AND
        (o.company_id IS DISTINCT FROM m.company_id OR o.environment IS DISTINCT FROM env OR o.sent_at IS NOT NULL
          OR o.status NOT IN ('draft','prepared','queued','failed','blocked','blocked_tenant_state')
          OR o.attempts <> 0 OR o.send_attempt_count <> 0 OR o.current_send_attempt_id IS NOT NULL
          OR o.locked_by IS NOT NULL OR o.locked_at IS NOT NULL))
  )
$$;

-- Ett nytt LI får höra till ärendet bara för en validerad avsikt som pekar ut just det gamla originalet.
CREATE FUNCTION gridex_bilateral_prodat.start_h_replacement_v1(
  s public.supplier_switch_requests, env text, actor uuid, li text, intent_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.ediel_message_intents i
    JOIN public.metering_points p ON p.company_id = i.company_id AND p.id = s.metering_point_id
      AND p.ediel_metering_point_id = i.metering_point_id
    WHERE i.company_id = s.company_id AND i.environment = env AND i.created_by = actor
      AND i.operation_id = s.id AND i.supplier_switch_request_id = s.id
      AND i.customer_id = s.customer_id AND i.customer_site_id = coalesce(s.site_id,s.customer_site_id)
      AND i.direction = 'outbound' AND i.message_family = 'PRODAT' AND i.message_code = 'Z03'
      AND i.business_process = 'supplier_switch' AND i.validation_status = 'validated'
      AND i.payload @> '{"forceRegenerate":true,"transactionSubtype":"H","reasonForTransaction":"Z25"}'
      AND i.payload->>'replacesMessageId' = s.outbound_z03_message_id::text
      AND i.transaction_reference = li AND li <> s.rff_li_reference
      AND (intent_id IS NULL OR i.id = intent_id) AND i.ediel_message_id IS NULL AND i.outbound_request_id IS NULL
  ) AND gridex_bilateral_prodat.unsent_start_h_v1(s,env)
$$;
REVOKE ALL ON FUNCTION gridex_bilateral_prodat.unsent_start_h_v1(public.supplier_switch_requests,text),
  gridex_bilateral_prodat.start_h_replacement_v1(public.supplier_switch_requests,text,uuid,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Behåll befintlig prövning av avtal, aktör, profil, ägarskap och bevis för varje meddelande.
DO $patch$
DECLARE
  src text;
  anchor text;
BEGIN
  src := pg_get_functiondef('gridex_bilateral_prodat.outbound_capability_v1(uuid,uuid,text,text)'::regprocedure);
  anchor := $a$(s.rff_li_reference=own->>'li' OR s.rff_li_reference IS NULL)$a$;
  IF cardinality(string_to_array(src,anchor)) <> 2 THEN RAISE EXCEPTION 'z03h_li_contract_changed'; END IF;
  EXECUTE replace(src,anchor,$b$(s.rff_li_reference=own->>'li' OR s.rff_li_reference IS NULL
     OR (jsonb_array_length(wire->'objects') = 1 AND gridex_bilateral_prodat.start_h_replacement_v1(s,env,actor,own->>'li',NULL)))$b$);

  -- Ett ersättningsutkast saknar utskick. Det gamla originalet får inte återanvändas eller kopplas loss här.
  src := pg_get_functiondef('public.ediel_create_bilateral_prodat_original_v1(uuid,uuid,jsonb)'::regprocedure);
  anchor := 'DECLARE raw text:=';
  IF cardinality(string_to_array(src,anchor)) <> 2 THEN RAISE EXCEPTION 'z03h_declaration_changed'; END IF;
  src := replace(src,anchor,'DECLARE replacing_h boolean := false; raw text:=');
  anchor := 'IF (SELECT count(*) FROM public.ediel_messages WHERE company_id=p_company_id';
  IF cardinality(string_to_array(src,anchor)) <> 2 THEN RAISE EXCEPTION 'z03h_replay_changed'; END IF;
  src := replace(src,anchor,$b$IF p_draft->>'messageCode' = 'Z03' AND coalesce(p_draft->>'status','draft') = 'draft'
    AND p_draft->>'outboundRequestId' IS NULL AND p_draft->>'originalMessageId' IS NULL THEN
   SELECT * INTO intent FROM public.ediel_message_intents WHERE company_id = p_company_id AND id = (p_draft->>'intentId')::uuid FOR UPDATE;
   replacing_h := EXISTS (SELECT FROM public.supplier_switch_requests s WHERE s.company_id = p_company_id
     AND s.id::text = p_draft->>'sourceOperationId'
     AND gridex_bilateral_prodat.start_h_replacement_v1(s,env,p_actor_user_id,intent.transaction_reference,intent.id)
     AND NOT EXISTS (SELECT FROM public.ediel_messages x WHERE x.company_id = s.company_id AND x.environment = env
       AND x.switch_request_id = s.id AND x.direction = 'outbound' AND x.message_family = 'PRODAT'
       AND x.message_code = 'Z03' AND x.id <> s.outbound_z03_message_id AND x.status <> 'cancelled'));
 END IF;
 IF NOT replacing_h THEN
   -- Vid återspelning anger avsikten vilket av ärendets original som avses.
   IF intent.payload->>'replacesMessageId' IS NOT NULL AND intent.ediel_message_id IS NOT NULL THEN
     SELECT x.* INTO m FROM public.ediel_messages x
       JOIN public.supplier_switch_requests s ON s.id = x.switch_request_id AND s.company_id = x.company_id
       WHERE x.company_id = p_company_id AND x.environment = env AND x.direction = 'outbound'
         AND x.source_operation_id = p_draft->>'sourceOperationId' AND s.id::text = p_draft->>'switchRequestId'
         AND x.id = intent.ediel_message_id AND x.intent_id = intent.id AND x.created_by = p_actor_user_id
         AND x.status <> 'cancelled' AND (s.outbound_z03_message_id = x.id OR
           (x.status = 'draft' AND x.outbound_request_id IS NULL AND s.outbound_z03_message_id::text = intent.payload->>'replacesMessageId'))
       FOR SHARE OF x;
     IF NOT FOUND THEN RAISE EXCEPTION 'bilateral_prodat_outbound_operation_conflict'; END IF;
   ELSE
 $b$ || anchor);
  anchor := $a$source_operation_id=p_draft->>'sourceOperationId' FOR SHARE;$a$;
  IF cardinality(string_to_array(src,anchor)) <> 2 THEN RAISE EXCEPTION 'z03h_replay_lookup_changed'; END IF;
  src := replace(src,anchor,anchor || ' END IF;');
  anchor := 'cap:=gridex_bilateral_prodat.outbound_capability_v1(p_company_id,p_actor_user_id,env,raw);';
  IF cardinality(string_to_array(src,anchor)) <> 2 THEN RAISE EXCEPTION 'z03h_capability_changed'; END IF;
  src := replace(src,anchor,'END IF; ' || anchor || $b$
 IF replacing_h AND intent.transaction_reference IS DISTINCT FROM cap#>>'{objects,0,lineItemReference}' THEN
   RAISE EXCEPTION 'bilateral_prodat_outbound_current_profile_required';
 END IF;$b$);
  anchor := $a$IF m.message_code='Z03' THEN$a$;
  IF cardinality(string_to_array(src,anchor)) <> 2 THEN RAISE EXCEPTION 'z03h_binding_changed'; END IF;
  -- Ordinarie köbyte binder ersättningsutkastet först när utskicket finns och allt kan återställas tillsammans.
  src := replace(src,anchor,$b$IF m.message_code='Z03' AND NOT replacing_h THEN$b$);
  anchor := 'PERFORM gridex_bilateral_prodat.require_outbound_original_v1(m,false);';
  IF cardinality(string_to_array(src,anchor)) <> 2 THEN RAISE EXCEPTION 'z03h_original_changed'; END IF;
  EXECUTE replace(src,anchor,anchor || $b$
 IF replacing_h THEN
   UPDATE public.ediel_message_intents SET ediel_message_id=m.id,render_status='rendered',updated_at=now()
     WHERE id=m.intent_id AND company_id=m.company_id;
 END IF;$b$);

  src := pg_get_functiondef('gridex_received_sources.release_unsent_switch_z03_v1(uuid,uuid,text,uuid,uuid)'::regprocedure);
  anchor := 'FOR m IN SELECT * FROM public.ediel_messages x WHERE x.company_id = p_company_id';
  IF cardinality(string_to_array(src,anchor)) <> 2 THEN RAISE EXCEPTION 'z03h_release_changed'; END IF;
  EXECUTE replace(src,anchor,$b$IF s.prodat_variant = 'H' OR s.prodat_reason = 'Z25' THEN
    IF (s.outbound_z03_message_id IS NOT NULL OR p_new_message_id IS NOT NULL)
        AND NOT gridex_bilateral_prodat.unsent_start_h_v1(s,p_environment)
      OR EXISTS (SELECT FROM public.ediel_messages x WHERE x.company_id = p_company_id AND x.switch_request_id = s.id
        AND x.environment = p_environment AND x.direction = 'outbound' AND x.message_family = 'PRODAT'
        AND x.message_code = 'Z03' AND x.original_message_id IS NULL AND x.id IS DISTINCT FROM p_new_message_id
        AND x.id IS DISTINCT FROM s.outbound_z03_message_id AND x.status IN ('draft','prepared','queued','failed','validation_failed'))
      OR p_new_message_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM public.ediel_messages d JOIN public.ediel_message_intents i
          ON i.id = d.intent_id AND i.company_id = d.company_id AND i.ediel_message_id = d.id
        JOIN gridex_bilateral_prodat.outbound_operations op ON op.message_id = d.id AND op.company_id = d.company_id
        WHERE d.id = p_new_message_id AND d.company_id = p_company_id AND d.environment = p_environment
          AND d.switch_request_id = s.id AND d.metering_point_id = s.metering_point_id AND d.original_message_id IS NULL
          AND i.payload->>'replacesMessageId' = s.outbound_z03_message_id::text AND i.created_by = p_actor_user_id
          AND op.capability#>>'{objects,0,process}' = 'normal_start_h'
          AND op.capability#>>'{objects,0,switchId}' = s.id::text
          AND op.capability#>>'{objects,0,contractId}' = bound.contract_id::text
          AND op.capability#>>'{objects,0,contractHash}' = bound.contract_hash) THEN
      RETURN jsonb_build_object('status','kept','reason','h_original');
    END IF;
  END IF;

  $b$ || anchor);
END $patch$;
COMMIT;
