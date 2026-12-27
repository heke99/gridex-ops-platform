-- Läsning för kundflödet. Ändrar inga nätägare, bolag eller sändtillstånd.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Räkna bara den globala verifierade aktören och det egna bolagets
-- eventuella rad. En egen avstängning får aldrig döljas av den globala.
-- Själva intaget kräver inte att bolaget redan får sända.
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_switch_targets_v1(p_company_id uuid,p_grid_owner_id uuid)
RETURNS TABLE(grid_owner_id uuid,platform_actor_id uuid,registry_route_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT g.id,a.id,r.id
 FROM public.companies c
 JOIN public.grid_owners g ON (g.company_id IS NULL OR g.company_id=c.id) AND g.environment='production'
 JOIN public.platform_market_actors a ON a.id=g.platform_market_actor_id AND a.status='active' AND a.match_status='verified'
 JOIN public.actor_readiness_status v ON v.platform_market_actor_id=a.id AND v.ediel_id=g.ediel_id
  AND translate(v.org_number,' -','') IS NOT DISTINCT FROM translate(a.org_number,' -','')
  AND gridex_ediel_readiness.verified_grid_owner_family_v1(v,c.id,'PRODAT')
 JOIN public.platform_actor_routes r ON r.actor_id=a.id AND r.message_family='PRODAT' AND r.environment='production'
  AND r.status='active' AND r.is_verified AND r.registry_market='EL' AND r.party_id=g.ediel_id AND r.interchange_party_id=r.party_id
  AND (r.valid_from IS NULL OR r.valid_from<=current_date) AND (r.valid_to IS NULL OR r.valid_to>=current_date)
 WHERE c.id=p_company_id AND c.is_active AND c.status='active' AND (p_grid_owner_id IS NULL OR g.id=p_grid_owner_id)
  AND g.verified_for_customer_flow AND g.verification_status='verified' AND g.prodat_ready_for_customer_flow AND g.supplier_switch_ready
  AND NOT v.is_gas_actor AND NOT v.is_dummy_or_test_actor AND NOT v.is_system_supplier_only AND v.has_grid_owner_role
  AND g.ediel_id ~ '^[0-9]{5}$' AND g.ediel_id NOT IN ('91100','91109') AND NOT gridex_unattributed_intake.own_party_v1(g.ediel_id)
  AND translate(a.org_number,' -','') ~ '^[0-9]{10}$'
  AND nullif(btrim(g.name),'') IS NOT NULL AND nullif(btrim(a.name),'') IS NOT NULL
  AND NOT EXISTS(SELECT FROM public.tenant_actor_identifiers i WHERE i.company_id=c.id AND i.environment='production'
   AND i.identifier_type='EdielId' AND i.identifier_value=g.ediel_id)
  AND NOT EXISTS(SELECT FROM public.tenant_counterparty_relations t WHERE t.company_id=c.id AND t.environment='production'
   AND t.relation_type='ediel_transport_agent' AND t.is_enabled AND t.counterparty_actor_id=a.id)
  AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=a.id AND i.identifier_type='EdielId'
   AND i.identifier_value=g.ediel_id AND i.is_verified AND (i.valid_from IS NULL OR i.valid_from<=current_date)
   AND (i.valid_to IS NULL OR i.valid_to>=current_date))
  AND lower(r.communication_type)='smtp' AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
  AND (nullif(r.subaddress,'') IS NULL OR (r.subaddress=btrim(r.subaddress) AND nullif(btrim(r.subaddress),'') IS NOT NULL))
  AND NOT EXISTS(SELECT FROM public.platform_actor_routes x WHERE x.actor_id=a.id AND x.id<>r.id
   AND x.message_family='PRODAT' AND x.environment='production' AND x.status='active' AND x.is_verified
   AND (x.valid_from IS NULL OR x.valid_from<=current_date) AND (x.valid_to IS NULL OR x.valid_to>=current_date))
  AND EXISTS(SELECT FROM public.grid_owners x WHERE x.company_id IS NULL AND x.environment='production'
   AND x.platform_market_actor_id=a.id AND x.ediel_id=g.ediel_id AND x.verification_status='verified')
  AND (g.company_id=c.id OR NOT EXISTS(SELECT FROM public.grid_owners x WHERE x.company_id=c.id AND x.environment='production'
   AND (x.platform_market_actor_id=a.id OR btrim(x.ediel_id)=g.ediel_id)))
  AND gridex_ediel_readiness.verified_grid_owner_binding_v1(c.id,r.id,g.id)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.verified_grid_owner_switch_targets_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Läs den godkända Z03-vägen, aldrig en Z01-mall som råkar få samma
-- familjebeteckning. Samma kontroller som för övriga vägar gäller vid
-- sändning. Frågan ändrar ingenting. VOLATILE krävs eftersom det
-- befintliga beviset för sändning låser registerkällan för läsning.
CREATE FUNCTION public.ediel_verified_grid_owner_switch_v1(p_company_id uuid,p_grid_owner_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_company record; v_route record; v_setting uuid; v_cap jsonb; v_build text; v_options jsonb;
 v_identity jsonb; v_unb text; v_mailbox text; v_source jsonb; v_refs jsonb;
BEGIN
 IF p_company_id IS NULL OR p_grid_owner_id IS NULL THEN RETURN NULL; END IF;
 SELECT c.production_ediel_id,c.production_mailbox,coalesce(s.first_live_send_approved_by,s.approved_by) AS approver INTO STRICT v_company
 FROM public.companies c JOIN public.ediel_production_state s ON s.company_id=c.id AND s.state='live'
 WHERE c.id=p_company_id AND c.is_active AND c.status='active' AND NOT c.is_paused AND c.lifecycle_status NOT IN ('suspended','closing','closed')
  AND c.suspended_at IS NULL AND c.archived_at IS NULL AND c.closed_at IS NULL AND s.first_live_send_approved_at IS NOT NULL
  AND EXISTS(SELECT FROM public.ediel_send_locks l WHERE l.company_id=c.id AND l.environment='production' AND NOT l.locked AND l.status<>'active')
  AND NOT EXISTS(SELECT FROM public.ediel_send_locks l WHERE l.company_id=c.id AND l.environment='production' AND l.locked)
  AND EXISTS(SELECT FROM public.canonical_tenant_operation_decision(c.id,'ediel.production.send') d WHERE d.allowed);
 IF public.canonical_actor_is_platform_admin(v_company.approver) IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT r.capability_fingerprint INTO STRICT v_build FROM public.platform_release_receipts r WHERE r.environment='production'
  AND r.status='verified' AND r.verified_at IS NOT NULL AND nullif(r.ci_run_id,'') IS NOT NULL
  AND nullif(r.deployment_id,'') IS NOT NULL AND r.capability_fingerprint IS NOT NULL
  ORDER BY r.verified_at DESC,r.recorded_at DESC,r.id LIMIT 1;
 v_options:=public.ediel_production_activation_options_v1(v_company.approver,p_company_id,v_build);
 IF v_options->'ownChanges' IS DISTINCT FROM '[]'::jsonb THEN RETURN NULL; END IF;
 SELECT k INTO STRICT v_cap FROM jsonb_array_elements(v_options->'capabilities') k WHERE k->>'actorRole'='supplier'
  AND k->>'messageFamily'='PRODAT' AND k->'codes' ? 'Z03' AND k->'ready'='true' AND k->'actorTestApproved'='true';
 SELECT s.profile_id INTO STRICT v_setting FROM gridex_ediel_readiness.sender_profiles_v1(p_company_id,jsonb_build_array(v_cap)) s
  WHERE NOT s.locked AND s.ediel_id=v_company.production_ediel_id AND EXISTS(
    SELECT FROM public.canonical_ediel_profile_identities i WHERE i.company_id=p_company_id AND i.environment='production'
     AND i.profile_id=s.profile_id AND gridex_ediel_readiness.new_business_role_v1(i.actor_role)='supplier');
 v_identity:=gridex_ediel_readiness.current_portal_identity_v1(p_company_id,'supplier','PRODAT');
 v_unb:=v_identity#>>'{unbEdielIds,0}'; v_mailbox:=v_identity#>>'{edielAddresses,0}';
 IF jsonb_array_length(v_identity->'unbEdielIds') IS DISTINCT FROM 1 OR jsonb_array_length(v_identity->'edielAddresses') IS DISTINCT FROM 1
  OR gridex_ediel_readiness.verified_grid_owner_sender_v1(p_company_id,'supplier',v_company.production_ediel_id,split_part(v_unb,':',1)) IS NULL
  OR coalesce(lower(nullif(btrim(v_company.production_mailbox),'')),v_mailbox) IS DISTINCT FROM v_mailbox
 THEN RETURN NULL; END IF;
 v_refs:=gridex_ediel_readiness.verified_grid_owner_applications_v1('supplier','PRODAT')->'Z03';

 SELECT p.id AS profile,cr.id AS channel,m.id AS mapping,r.id AS registry,g.name,a.id AS actor,g.ediel_id,p.application_reference,
  p.ack_mode,src.source_sha256 AS source
 INTO STRICT v_route
 FROM gridex_ediel_readiness.verified_grid_owner_switch_targets_v1(p_company_id,p_grid_owner_id) t
 JOIN public.grid_owners g ON g.id=t.grid_owner_id AND (g.company_id IS NULL OR g.company_id=p_company_id)
 JOIN public.platform_market_actors a ON a.id=t.platform_actor_id
 JOIN public.platform_actor_routes r ON r.id=t.registry_route_id AND r.auto_send_allowed
 JOIN gridex_registry_import.route_market_current src ON src.route_id=r.id
 JOIN public.company_market_party_routes m ON m.company_id=p_company_id AND m.market_party_id=a.id AND m.active
  AND m.platform_actor_route_id=r.id AND m.message_family='PRODAT' AND m.environment='production'
 JOIN public.communication_routes cr ON cr.company_id=m.company_id AND cr.id=m.communication_route_id AND cr.grid_owner_id=g.id
  AND cr.is_active AND cr.route_type='ediel_partner' AND cr.route_scope='supplier_switch' AND cr.environment_type='production'
  AND cr.target_system='production_ediel' AND cr.target_email=r.communication_address AND cr.endpoint=cr.target_email
  AND cr.counterparty_ediel_id=g.ediel_id AND cr.market_party_role='grid_owner' AND cr.route_group='grid_owner'
  AND cr.supported_payload_version='PRODAT' AND cr.supported_message_families='["PRODAT"]'
  AND cr.supported_message_codes IN ('[]'::jsonb,'["Z03"]'::jsonb)
 JOIN public.ediel_route_profiles p ON p.company_id=m.company_id AND p.id=m.route_profile_id AND p.communication_route_id=cr.id
  AND p.is_active AND p.is_enabled AND p.is_production_ready AND p.production_mode='live' AND p.is_production_route IS NOT FALSE
  AND p.environment='production' AND p.environment_type='production' AND NOT p.is_test_route AND p.default_test_flag=0
  AND p.message_standard='edifact' AND p.payload_format='edifact' AND p.message_family='PRODAT'
  AND (p.direction IS NULL OR p.direction IN ('outbound','both')) AND p.actor_setting_id=v_setting
  AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now())
  AND p.sender_ediel_id=v_company.production_ediel_id AND p.own_ediel_id=p.sender_ediel_id AND p.mailbox=v_mailbox
  AND p.sender_subaddress IS NOT DISTINCT FROM nullif(split_part(v_unb,':',2),'')
  AND p.sender_sub_address IS NOT DISTINCT FROM p.sender_subaddress AND p.own_subaddress IS NOT DISTINCT FROM p.sender_subaddress
  AND p.receiver_ediel_id=g.ediel_id AND p.counterparty_ediel_id=g.ediel_id AND p.receiver_source='fixed_counterparty'
  AND p.receiver_email=r.communication_address AND p.smtp_to=p.receiver_email AND lower(p.smtp_to)<>v_mailbox
  AND p.receiver_subaddress IS NOT DISTINCT FROM nullif(r.subaddress,'') AND p.receiver_sub_address IS NOT DISTINCT FROM p.receiver_subaddress
  AND p.counterparty_subaddress IS NOT DISTINCT FROM p.receiver_subaddress
  AND (p.receiver_message_subaddress IS NULL OR p.receiver_message_subaddress=p.receiver_subaddress)
  AND (NOT p.subaddress_required OR p.receiver_subaddress IS NOT NULL)
  AND v_refs ? p.application_reference AND (r.application_reference IS NULL OR r.application_reference=p.application_reference)
  AND p.ack_mode='contrl_and_aperak' AND p.ack_policy=p.ack_mode AND p.transport_type='smtp'
  AND p.tls_required AND p.encryption_mode='smime' AND p.transport_security_mode='required_encrypted'
  AND p.certificate_required AND NOT p.allow_unencrypted_production AND p.security_policy_status='approved'
 JOIN public.ediel_mailboxes mb ON mb.is_active AND mb.environment='production' AND lower(btrim(mb.email_address))=v_mailbox
  AND (mb.company_id=p.company_id OR (mb.company_id IS NULL AND mb.is_shared_platform_mailbox))
  AND (p.mailbox_id IS NULL OR mb.id=p.mailbox_id)
 JOIN public.ediel_certificates cert ON cert.id=p.receiver_certificate_id
  AND cert.id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(p.company_id,'production',g.ediel_id))
  AND gridex_ediel_readiness.certificate_is_fetched_v1(cert)
  AND gridex_certificate_trust.certificate_fingerprint_v1(cert) ~ '^[0-9a-f]{64}$'
 WHERE v_cap->'routes' @> jsonb_build_array(jsonb_build_object('id',p.id))
  AND p.metadata->>'platform_actor_route_id'=r.id::text AND cr.auth_config->>'platform_actor_route_id'=r.id::text
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[p.metadata,cr.auth_config,m.metadata]) d
   WHERE d->>'platform_market_actor_id' IS DISTINCT FROM a.id::text OR d->>'sender_settings_id' IS DISTINCT FROM v_setting::text
    OR d->>'platform_actor_route_id' IS DISTINCT FROM r.id::text
    OR NOT EXISTS(SELECT FROM gridex_registry_import.route_market_sources h WHERE h.route_id=r.id AND h.actor_id=a.id AND h.market='EL'
      AND h.source_sha256=d->>'sourceSha256' AND h.wire_tuple=gridex_registry_import.route_tuple_v1(r)))
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[p.business_code,p.message_code,m.message_code,p.metadata->>'message_code',m.metadata->>'message_code',
    cr.auth_config->>'message_code',r.metadata->>'message_code']) code WHERE nullif(code,'') IS NOT NULL AND code<>'Z03')
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.owner_subaddress,cert.metadata->>'owner_subaddress',cert.metadata->>'ownerSubaddress']) sub
    WHERE nullif(btrim(sub),'') IS NOT NULL AND upper(btrim(sub)) IS DISTINCT FROM upper(p.receiver_subaddress))
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.message_family,cert.metadata->>'messageFamily']) fam
    WHERE nullif(btrim(fam),'') IS NOT NULL AND upper(btrim(fam))<>'PRODAT')
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[cert.message_type,cert.metadata->>'messageType']) typ
    WHERE nullif(btrim(typ),'') IS NOT NULL AND upper(btrim(typ)) NOT IN ('PRODAT','Z03'))
  AND coalesce(nullif(upper(btrim(cert.metadata->>'businessCode')),''),'*') IN ('*','Z03');
 v_source:=gridex_registry_import.dispatch_source_v1(p_company_id,v_route.channel,v_route.profile,'production','PRODAT',v_route.application_reference);
 IF (v_source->>'routeId'=v_route.registry::text AND v_source->>'sourceSha256'=v_route.source AND v_source->>'market'='EL'
  AND v_source->>'actorId'=v_route.actor::text AND v_source->>'legalEdielId'=v_route.ediel_id AND v_source->'roles' ? 'grid_owner'
  -- En ny deklaration kan ha hunnit in före registerlåset i dispatch_source_v1.
  AND gridex_ediel_readiness.verified_grid_owner_binding_v1(p_company_id,v_route.registry,p_grid_owner_id))
 IS NOT TRUE THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('companyId',p_company_id,'gridOwnerId',p_grid_owner_id,'registryRouteId',v_route.registry,
  'routeProfileId',v_route.profile,'communicationRouteId',v_route.channel,'sourceSha256',v_route.source,
  'capabilityFingerprint',v_build,'applicationReference',v_route.application_reference,'ackMode',v_route.ack_mode,
  'routeReadiness',jsonb_build_object('company_id',p_company_id,'grid_owner_id',p_grid_owner_id,'grid_owner_name',v_route.name,
    'grid_owner_ediel_id',v_route.ediel_id,'platform_market_actor_id',v_route.actor,'platform_actor_route_id',v_route.registry,
    'message_family','PRODAT','message_code','Z03','environment','production','actor_registry_ready',true,'platform_route_ready',true,
    'operational_route_ready',true,'send_ready',true,'blocker_code',NULL,'readiness_message',NULL,'communication_route_id',v_route.channel,
    'ediel_route_profile_id',v_route.profile,'company_market_party_route_id',v_route.mapping,'sender_settings_id',v_setting,'production_send_lock_status','approved'));
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ediel_verified_grid_owner_switch_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_verified_grid_owner_switch_v1(uuid,uuid) TO service_role;

COMMIT;
