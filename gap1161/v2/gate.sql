   -- Vid gemensamt första PRODAT-intyg krävs ett faktiskt kvitto per roll.
   -- När ett sådant saknas tar verified_grid_owner_targets_v1 hand om förberedelsen.
   -- Ställ kravet oberoende av läsarens behörighet; endast intygaren får räkna kvittot.
   AND CASE WHEN item.family='PRODAT' AND item.role IN ('supplier','esco')
     AND NOT EXISTS(SELECT FROM public.ediel_production_state st
       WHERE st.company_id=p_company_id AND st.state IN ('live','paused'))
     AND (SELECT count(DISTINCT joint.actor_role)=2 FROM gridex_ediel_readiness.production_attestations joint
       WHERE joint.company_id=p_company_id AND joint.message_family='PRODAT' AND joint.actor_role IN ('supplier','esco')
        AND joint.identity @> '{"approvalFormVersion":2}' AND joint.ended_at IS NULL AND joint.settled_at IS NULL)
    THEN approval_route.prepared IS TRUE AND decision->>'basis'='attested'
     AND r.is_production_route AND r.receiver_source='fixed_counterparty'
     AND r.application_reference=CASE item.role WHEN 'supplier' THEN '23-DDQ-PRODAT' WHEN 'esco' THEN '23-DGI-PRODAT' END
     AND r.receiver_certificate_id IS NOT NULL AND r.tls_required AND r.certificate_required
     AND r.encryption_mode='smime' AND r.transport_security_mode='required_encrypted' AND NOT r.allow_unencrypted_production
     AND r.security_policy_status='approved'
     AND cr.environment_type='production' AND cr.grid_owner_id IS NOT NULL
     AND (registry.valid_from IS NULL OR registry.valid_from<=current_date)
     AND (registry.valid_to IS NULL OR registry.valid_to>=current_date)
     AND registry.registry_market='EL' AND r.receiver_ediel_id=registry.party_id AND registry.interchange_party_id=registry.party_id
     AND r.receiver_email=registry.communication_address AND r.smtp_to=r.receiver_email AND cr.target_email=r.receiver_email
     AND r.receiver_subaddress IS NOT DISTINCT FROM nullif(registry.subaddress,'')
     AND EXISTS(SELECT FROM gridex_registry_import.route_market_current bound
       JOIN gridex_registry_import.route_market_sources current_source
        ON current_source.route_id=bound.route_id AND current_source.source_sha256=bound.source_sha256
       JOIN gridex_registry_import.route_market_sources prior
        ON prior.route_id=current_source.route_id AND prior.actor_id=current_source.actor_id AND prior.market=current_source.market
         AND prior.wire_tuple=current_source.wire_tuple
       WHERE bound.route_id=registry.id AND current_source.actor_id=registry.actor_id AND current_source.market='EL'
        AND current_source.wire_tuple=gridex_registry_import.route_tuple_v1(registry)
        AND prior.source_sha256=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'sourceSha256'
        AND registry.id::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'platform_actor_route_id'
        AND r.actor_setting_id::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'sender_settings_id'
        AND registry.actor_id::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'platform_market_actor_id'
        AND cr.grid_owner_id::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'owner'
        AND cr.route_scope::text=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'scope'
        AND r.message_code IS NOT DISTINCT FROM (coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata)->>'message_code'))
    ELSE true END
