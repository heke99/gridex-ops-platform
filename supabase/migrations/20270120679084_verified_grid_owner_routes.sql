-- En verifierad nätägare ger en egen sändningsväg i varje behörigt bolag.
-- Installationen ändrar inga bolag, intyg, registerrader, sändtillstånd eller köer.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Knyt förberedelsen till den aktuella juridiska aktören. Ett ombud måste
-- dessutom ha en verifierad, giltig transportidentitet för just mandatet.
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_sender_v1(
 p_company_id uuid, p_role text, p_legal text, p_unb text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE legal record; agent record; observed timestamptz:=clock_timestamp(); today date:=(observed AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
 SELECT i.actor_id,i.identifier_value INTO STRICT legal FROM public.tenant_actor_identifiers i
  WHERE i.company_id=p_company_id AND i.environment='production' AND i.identifier_type='EdielId'
   AND i.valid_from<=observed AND (i.valid_to IS NULL OR observed<i.valid_to);
 IF legal.identifier_value IS DISTINCT FROM p_legal OR NOT EXISTS(SELECT FROM public.tenant_actor_roles r
  WHERE r.company_id=p_company_id AND r.actor_id=legal.actor_id AND r.environment='production'
   AND gridex_ediel_readiness.new_business_role_v1(r.role_code)=p_role
   AND r.valid_from<=observed AND (r.valid_to IS NULL OR observed<r.valid_to))
 THEN RETURN NULL; END IF;
 BEGIN
 SELECT r.id,r.counterparty_actor_id,r.mandate_roles,i.identifier_value,i.is_verified INTO STRICT agent
  FROM public.tenant_counterparty_relations r LEFT JOIN public.platform_actor_identifiers i
   ON i.actor_id=r.counterparty_actor_id AND i.identifier_type='EdielId'
    AND (i.valid_from IS NULL OR i.valid_from<=today) AND (i.valid_to IS NULL OR i.valid_to>=today)
  WHERE r.company_id=p_company_id AND r.environment='production' AND r.relation_type='ediel_transport_agent'
   AND r.is_enabled AND r.valid_from<=observed AND (r.valid_to IS NULL OR observed<r.valid_to);
 EXCEPTION WHEN no_data_found THEN
  IF p_unb IS DISTINCT FROM p_legal THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('legal',legal.actor_id,'transport',legal.actor_id);
 END;
 IF agent.is_verified IS NOT TRUE OR agent.identifier_value IS DISTINCT FROM p_unb
  OR agent.counterparty_actor_id=legal.actor_id OR p_unb=p_legal
  OR NOT EXISTS(SELECT FROM unnest(agent.mandate_roles) m WHERE gridex_ediel_readiness.new_business_role_v1(m)=p_role)
 THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('legal',legal.actor_id,'transport',agent.counterparty_actor_id,'mandate',agent.id);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.verified_grid_owner_sender_v1(uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Före drift får bara ett nytt, uttryckligt intyg förbereda en saknad väg.
-- Efter drift används bolagets eget godkännande. Roller, brevlåda, ombud och
-- koder kontrolleras på nytt vid skrivningen, även när två bolag har samma ombud.
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_targets_v1(
 p_company_id uuid, p_actor_user_id uuid, p_capability_fingerprint text, p_route_id uuid, p_check_profile uuid DEFAULT NULL
) RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 company record; cap jsonb; options jsonb; identity_now jsonb; setting public.ediel_actor_settings%rowtype;
 responsible uuid; family text; role_key text; sender_sub text; v_mailbox text; identity_unb text; sender_proof jsonb;
 live boolean:=p_actor_user_id IS NULL;
BEGIN
 IF NOT live AND (p_company_id IS NULL OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE)
 THEN RAISE EXCEPTION 'verified_route_approval_forbidden' USING ERRCODE='42501'; END IF;
 FOR company IN
  SELECT c.id,c.production_ediel_id,c.production_mailbox,s.first_live_send_approved_by,s.approved_by,s.state_version
  FROM public.companies c LEFT JOIN public.ediel_production_state s ON s.company_id=c.id
  WHERE (p_company_id IS NULL OR c.id=p_company_id)
   AND c.status='active' AND c.is_active AND NOT c.is_paused AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.suspended_at IS NULL AND c.archived_at IS NULL AND c.closed_at IS NULL
   AND CASE WHEN live THEN s.state='live' AND s.first_live_send_approved_at IS NOT NULL
     AND NOT EXISTS(SELECT FROM public.ediel_send_locks l WHERE l.company_id=c.id AND l.environment='production' AND l.locked)
    ELSE coalesce(s.state,'disabled') IN ('disabled','blocked','configuring','prepared')
     AND EXISTS(SELECT FROM gridex_ediel_readiness.production_attestations a
       WHERE a.company_id=c.id AND a.attested_by=p_actor_user_id AND a.ended_at IS NULL AND a.settled_at IS NULL
        AND a.identity @> '{"approvalFormVersion":2}') END
 LOOP
  responsible:=coalesce(p_actor_user_id,company.first_live_send_approved_by,company.approved_by);
  IF public.canonical_actor_is_platform_admin(responsible) IS NOT TRUE THEN CONTINUE; END IF;
  IF live AND NOT EXISTS(SELECT FROM public.canonical_tenant_operation_decision(company.id,'ediel.production.send') d WHERE d.allowed) THEN CONTINUE; END IF;
  options:=public.ediel_production_activation_options_v1(responsible,company.id,p_capability_fingerprint);
  IF live AND options->'ownChanges' IS DISTINCT FROM '[]'::jsonb THEN CONTINUE; END IF;
  FOR cap IN SELECT value FROM jsonb_array_elements(options->'capabilities') LOOP
   family:=cap->>'messageFamily'; role_key:=cap->>'actorRole';
   IF cap->'actorTestApproved' IS DISTINCT FROM 'true'::jsonb OR family NOT IN ('PRODAT','UTILTS') THEN CONTINUE; END IF;
   -- En redan godkänd avsändare kan få sin första väg för en ny familj.
   -- Ett nytt giltigt intyg för just familjen är då enda grunden. I ett
   -- bolag i drift kan intyget redan vara markerat som behandlat.
   IF NOT live OR cap->'ready' IS DISTINCT FROM 'true'::jsonb THEN
    IF (CASE WHEN p_check_profile IS NULL THEN cap->'missing' IS DISTINCT FROM '["production_route_missing"]'::jsonb
      ELSE cap->'ready' IS DISTINCT FROM 'true'::jsonb OR NOT cap->'routes' @> jsonb_build_array(jsonb_build_object('id',p_check_profile)) END)
     OR NOT EXISTS(
     SELECT FROM gridex_ediel_readiness.production_attestations a WHERE a.company_id=company.id
      AND a.actor_role=role_key AND a.message_family=family AND a.ended_at IS NULL
      AND cap->>'evidenceReference'='intyg:'||a.id::text AND gridex_ediel_readiness.actor_is_super_admin_v1(a.attested_by)
      AND (live OR (a.attested_by=p_actor_user_id AND a.settled_at IS NULL))
      AND a.identity @> '{"approvalFormVersion":2}' AND a.identity->>'legalEdielId'=company.production_ediel_id
      AND a.held_digest IS NOT DISTINCT FROM options->>'heldDigest') THEN CONTINUE;
    END IF;
   END IF;
   identity_now:=gridex_ediel_readiness.current_portal_identity_v1(company.id,role_key,family);
   IF identity_now->>'legalEdielId' IS DISTINCT FROM company.production_ediel_id
    OR jsonb_array_length(identity_now->'unbEdielIds') IS DISTINCT FROM 1
    OR jsonb_array_length(identity_now->'edielAddresses') IS DISTINCT FROM 1 THEN CONTINUE; END IF;
   identity_unb:=identity_now#>>'{unbEdielIds,0}';
   sender_proof:=gridex_ediel_readiness.verified_grid_owner_sender_v1(company.id,role_key,company.production_ediel_id,split_part(identity_unb,':',1));
   IF sender_proof IS NULL THEN CONTINUE; END IF;
   v_mailbox:=identity_now#>>'{edielAddresses,0}';
   IF (v_mailbox ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$') IS NOT TRUE
    OR (SELECT count(*) FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active
      AND lower(btrim(m.email_address))=v_mailbox AND (m.company_id=company.id OR (m.company_id IS NULL AND m.is_shared_platform_mailbox)))<>1
   THEN CONTINUE; END IF;
   BEGIN
    SELECT a.* INTO STRICT setting FROM public.ediel_actor_settings a WHERE a.company_id=company.id AND a.environment='production'
     AND a.is_active AND (a.valid_from IS NULL OR a.valid_from<=current_date) AND (a.valid_to IS NULL OR a.valid_to>=current_date)
     AND gridex_ediel_readiness.new_business_role_v1(a.actor_role)=role_key;
   EXCEPTION WHEN no_data_found OR too_many_rows THEN CONTINUE;
   END;
   IF NOT EXISTS(SELECT FROM public.canonical_ediel_profile_identities i WHERE i.company_id=company.id
     AND i.environment='production' AND i.profile_id=setting.id AND gridex_ediel_readiness.new_business_role_v1(i.actor_role)=role_key)
    OR gridex_ediel_readiness.new_business_role_v1(coalesce(setting.role,setting.actor_role)) IS DISTINCT FROM role_key
    OR setting.actor_ediel_id IS DISTINCT FROM company.production_ediel_id OR coalesce(setting.ediel_id,setting.actor_ediel_id) IS DISTINCT FROM company.production_ediel_id
    OR (live AND setting.production_send_lock_enabled AND setting.first_production_send_approved IS NOT TRUE)
    OR coalesce(lower(nullif(btrim(setting.mailbox),'')),v_mailbox)<>v_mailbox
    OR (role_key='supplier' AND coalesce(lower(nullif(btrim(company.production_mailbox),'')),v_mailbox)<>v_mailbox)
   THEN CONTINUE; END IF;
   sender_sub:=CASE WHEN family='PRODAT' THEN nullif(split_part(identity_unb,':',2),'') END;

   RETURN QUERY
   WITH eligible AS (
    SELECT r.*,gridex_registry_import.route_tuple_v1(r) AS wire,count(*) OVER (PARTITION BY r.actor_id,r.message_family) AS matches
    FROM public.platform_actor_routes r
    WHERE r.environment='production' AND r.message_family=family AND r.registry_market='EL' AND r.is_verified AND r.status='active'
     AND (r.valid_from IS NULL OR r.valid_from<=current_date) AND (r.valid_to IS NULL OR r.valid_to>=current_date)
     AND (r.application_reference IS NULL OR r.application_reference LIKE CASE role_key WHEN 'supplier' THEN '23-DDQ-%' ELSE '23-DGI-%' END)
   )
   SELECT jsonb_build_object('company',company.id,'owner',g.id,'registry',r.id,'actor',r.actor_id,'sender',company.production_ediel_id,
     'senderProof',sender_proof,'attestation',CASE WHEN cap->>'basis'='attested' THEN cap->>'evidenceReference' END,
     'approver',responsible,'live',live,'stateVersion',company.state_version,'mailbox',v_mailbox,'setting',setting.id,'role',role_key,'family',family,
     'unb',identity_unb,'senderSubaddress',sender_sub,'receiver',r.interchange_party_id,'address',r.communication_address,'subaddress',nullif(r.subaddress,''),
     'application',r.application_reference,'code',coalesce(nullif(r.metadata->>'message_code',''),own.message_code),'codes',cap->'codes',
     'materialized',own.id IS NOT NULL AND own.production_mode='disabled',
     'source',src.source_sha256,'prepared',own.id,'version',own.route_version)
    FROM eligible r
    JOIN public.platform_market_actors a ON a.id=r.actor_id AND a.status='active' AND a.match_status='verified'
    JOIN public.actor_readiness_status v ON v.platform_market_actor_id=r.actor_id AND v.ediel_id=r.party_id
      AND v.is_electricity_grid_owner_scope AND CASE family WHEN 'PRODAT' THEN v.can_start_supplier_switch ELSE v.can_use_for_utilts END
    JOIN gridex_registry_import.route_market_current src ON src.route_id=r.id
    JOIN gridex_registry_import.route_market_sources evidence ON evidence.route_id=r.id AND evidence.source_sha256=src.source_sha256
      AND evidence.actor_id=r.actor_id AND evidence.market='EL' AND evidence.wire_tuple=r.wire
    -- En egen rad går före en plattformsrad. En avstängd egen rad är aldrig
    -- anledning att falla tillbaka på en annan. Andras egna rader syns inte.
    CROSS JOIN LATERAL (
     SELECT x.*,count(*) OVER (PARTITION BY x.company_id) AS n FROM public.grid_owners x
      WHERE x.environment='production' AND (x.company_id=company.id OR x.company_id IS NULL)
        AND (x.platform_market_actor_id=r.actor_id OR x.ediel_id=r.party_id)
      ORDER BY x.company_id NULLS LAST,x.id LIMIT 1
    ) g
    LEFT JOIN public.ediel_route_profiles own ON own.company_id=company.id AND own.environment='production'
     AND own.message_family=family AND own.metadata->>'platform_actor_route_id'=r.id::text
    WHERE (p_route_id IS NULL OR r.id=p_route_id) AND r.matches=1 AND r.auto_send_allowed
     AND g.n=1 AND g.is_active AND g.lifecycle_status='active' AND g.platform_market_actor_id=r.actor_id AND g.ediel_id=r.party_id
     AND NOT g.manual_review_required AND NOT g.excluded_from_electricity_scope
     AND NOT EXISTS(SELECT FROM public.grid_owners x WHERE x.company_id IS NULL AND x.environment='production'
       AND (x.platform_market_actor_id=r.actor_id OR x.ediel_id=r.party_id)
       AND (NOT x.is_active OR x.lifecycle_status IN ('blocked','deprecated') OR x.manual_review_required OR x.excluded_from_electricity_scope))
     AND r.interchange_party_id=r.party_id AND r.party_id ~ '^[0-9]{5}$' AND r.party_id NOT IN ('91100','91109',company.production_ediel_id,split_part(identity_unb,':',1))
     AND lower(r.communication_type)='smtp' AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
     AND lower(r.communication_address)<>v_mailbox
     AND (nullif(r.subaddress,'') IS NOT NULL OR r.metadata->>'subaddress_status'='not_required_confirmed'
       OR r.metadata->'blank_subaddress_requires_review'='false')
     AND CASE WHEN family='UTILTS' THEN nullif(r.subaddress,'') IS NULL
       AND (r.application_reference IS NULL OR gridex_registry_import.utilts_request_application_v1(r.application_reference))
      ELSE nullif(r.subaddress,'') IS NULL OR (r.subaddress=btrim(r.subaddress) AND nullif(btrim(r.subaddress),'') IS NOT NULL) END
     AND (nullif(r.metadata->>'message_code','') IS NULL OR cap->'codes' ? (r.metadata->>'message_code'))
     AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=r.actor_id AND i.identifier_type='EdielId'
       AND i.identifier_value=r.party_id AND i.is_verified AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date))
     AND ((own.id IS NULL AND p_check_profile IS NULL) OR ((live OR own.id=p_check_profile) AND own.is_enabled AND own.is_active AND NOT own.is_production_ready AND
      ((own.metadata->'preparedForApproval'='true' AND own.production_mode='shadow' AND own.actor_setting_id=setting.id)
      OR (own.production_mode='disabled' AND NOT own.metadata ? 'preparedForApproval' AND NOT own.metadata ? 'quarantineReason'
        AND own.metadata->>'sender_settings_id'=setting.id::text AND (own.actor_setting_id IS NULL OR own.actor_setting_id=setting.id)
        AND own.metadata->>'platform_market_actor_id'=r.actor_id::text AND own.receiver_ediel_id=r.interchange_party_id
        AND own.sender_ediel_id=company.production_ediel_id AND own.encryption_mode='smime' AND NOT own.allow_unencrypted_production
        AND (own.message_code IS NULL OR cap->'codes' ? own.message_code)
        AND EXISTS(SELECT FROM public.communication_routes cr JOIN public.company_market_party_routes mr
           ON mr.company_id=cr.company_id AND mr.communication_route_id=cr.id AND mr.active AND mr.route_profile_id=own.id
          WHERE cr.company_id=company.id AND cr.id=own.communication_route_id AND cr.is_active AND cr.target_email=r.communication_address
           AND cr.grid_owner_id=g.id AND cr.auth_config->>'platform_actor_route_id'=r.id::text
           AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
           AND mr.metadata->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
           AND mr.platform_actor_route_id=r.id AND mr.market_party_id=r.actor_id)))))
     AND NOT EXISTS(SELECT FROM public.ediel_route_profiles x WHERE x.company_id=company.id AND x.environment='production' AND x.message_family=family
       AND x.receiver_ediel_id=r.interchange_party_id AND x.id IS DISTINCT FROM own.id)
     AND NOT EXISTS(SELECT FROM public.communication_routes x WHERE x.company_id=company.id AND x.environment_type='production' AND x.route_scope<>'ediel_ack'
       AND x.id IS DISTINCT FROM own.communication_route_id AND (x.auth_config->>'platform_actor_route_id'=r.id::text
       OR (x.grid_owner_id=g.id AND (x.supported_payload_version=family OR x.supported_message_families ? family))))
     AND NOT EXISTS(SELECT FROM public.company_market_party_routes x WHERE x.company_id=company.id AND x.environment='production' AND x.message_family=family
       AND x.market_party_id=r.actor_id AND (x.route_profile_id IS DISTINCT FROM own.id OR NOT x.active));
  END LOOP;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Rotera även när ett certifikat saknas. Ett hinder i en väg får inte ta
-- hela nästa omgång eller hålla tillbaka ett annat bolag.
CREATE FUNCTION public.ediel_verified_grid_owner_routes_v1(
 p_company_id uuid,p_actor_user_id uuid,p_capability_fingerprint text,p_limit integer
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH groups AS (
  SELECT x AS item, floor(extract(epoch FROM statement_timestamp())/600)::bigint slot,
    CASE WHEN x->'materialized'='true' THEN 2 WHEN x->>'prepared' IS NULL THEN 1 ELSE 0 END kind
  FROM gridex_ediel_readiness.verified_grid_owner_targets_v1(p_company_id,p_actor_user_id,p_capability_fingerprint,NULL) x
 ), ranked AS (
  -- Växla mellan nya, förberedda och tidigare skapade vägar. Även med
  -- gränsen ett turas grupperna om. Inom varje grupp flyttas början.
  SELECT item,kind,slot,mod(row_number() OVER (g ORDER BY item->>'registry')-1+slot/3,count(*) OVER g) AS place
   FROM groups WINDOW g AS (PARTITION BY item->>'company',kind)
 ), targets AS (
  SELECT item,row_number() OVER (PARTITION BY item->>'company' ORDER BY place,mod(kind+slot,3)) turn FROM ranked
 ), ordered AS (SELECT item,count(*) OVER () AS total FROM targets
  ORDER BY turn,hashtextextended(item->>'company',floor(extract(epoch FROM statement_timestamp())/600)::bigint)
  LIMIT greatest(1,least(p_limit,100)))
 SELECT jsonb_build_object('targets',coalesce(jsonb_agg(item),'[]'::jsonb),'total',coalesce(max(total),0)) FROM ordered
$$;
REVOKE ALL ON FUNCTION public.ediel_verified_grid_owner_routes_v1(uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_verified_grid_owner_routes_v1(uuid,uuid,text,integer) TO service_role;


-- Den ordinarie knappen för kvittenser prövar ett helt bolag. Här får endast en
-- saknad väg för just det nya paret skapas. En redan stängd väg förblir stängd.
-- Själva öppnandet prövas alltid av den vanliga kvittensfunktionen.
CREATE FUNCTION gridex_ediel_readiness.open_verified_grid_owner_reply_v1(
 p_company_id uuid, p_approver uuid, p_registry uuid, p_family text, p_smtp jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 t record; sender jsonb; channel_id uuid; profile_id uuid; version integer; v_route_name text;
 v_smtp_from text:=p_smtp->>'from'; smtp_host text:=p_smtp->>'host'; smtp_port integer:=(p_smtp->>'port')::integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('ediel_reply_routes:'||p_company_id::text,0)) THEN RETURN false; END IF;
 SELECT * INTO t FROM gridex_ediel_technical_ack.reply_route_targets_v1(p_company_id) x
  WHERE x.reply_family=p_family AND x.registry_route_id=p_registry;
 IF NOT FOUND THEN RETURN false; END IF;
 IF t.state='open' THEN RETURN true; END IF;
 IF t.state<>'missing' OR EXISTS(SELECT FROM public.ediel_route_profiles x
  WHERE x.company_id=p_company_id AND x.environment='production' AND x.message_family='EDIEL_ACK'
   AND x.metadata->>'replyFamily'=p_family AND x.receiver_ediel_id=t.receiver
   AND nullif(coalesce(x.receiver_subaddress,x.receiver_sub_address),'') IS NOT DISTINCT FROM t.subaddress) THEN RETURN false; END IF;
 sender:=gridex_ediel_technical_ack.reply_sender_v1(p_company_id,p_family);
 IF sender ? 'problem' OR nullif(btrim(smtp_host),'') IS NULL OR (smtp_port BETWEEN 1 AND 65535) IS NOT TRUE
  OR NOT EXISTS(SELECT FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active AND lower(btrim(m.email_address))=lower(v_smtp_from)
   AND (m.company_id=p_company_id OR (m.company_id IS NULL AND m.is_shared_platform_mailbox))) THEN RETURN false; END IF;

 v_route_name:=concat_ws(' ','Kvittens',p_family,t.receiver,t.subaddress);
 INSERT INTO public.communication_routes(company_id,route_name,is_active,route_scope,route_type,target_system,target_email,environment_type,
  counterparty_ediel_id,auth_config)
 VALUES(p_company_id,v_route_name,false,'ediel_ack','ediel_partner','production_ediel',t.address,'production',t.receiver,
  jsonb_build_object('platform_actor_route_id',p_registry,'replyFamily',p_family)) RETURNING id INTO channel_id;
 INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,route_name,environment,environment_type,is_production_route,is_test_route,
  is_active,is_enabled,is_production_ready,production_mode,direction,message_standard,payload_format,message_family,application_reference,
  sender_ediel_id,sender_subaddress,sender_sub_address,receiver_ediel_id,receiver_subaddress,receiver_sub_address,receiver_name,receiver_email,
  mailbox,smtp_host,smtp_port,transport_type,encryption_mode,transport_security_mode,tls_required,default_test_flag,ack_mode,metadata)
 VALUES(p_company_id,channel_id,v_route_name,'production','production',true,false,true,false,false,'disabled','outbound','edifact','edifact','EDIEL_ACK',
  NULL,sender->>'sender',sender->>'subaddress',sender->>'subaddress',t.receiver,t.subaddress,t.subaddress,t.receiver_name,t.address,v_smtp_from,smtp_host,smtp_port,
  'smtp','none','unencrypted',true,0,'none',jsonb_build_object('platform_actor_route_id',p_registry,'replyFamily',p_family,'materialized_from','ediel_reply_routes'))
 RETURNING id,route_version INTO profile_id,version;
 RETURN public.ediel_release_reply_route_v1(p_approver,p_company_id,profile_id,version,v_smtp_from,smtp_host,smtp_port)->>'status'='opened';
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.open_verified_grid_owner_reply_v1(uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Hela vägen läggs till i en transaktion. Läs om underlaget efter
-- certifikatkontrollen. Om uppgifterna ändrades får nästa körning pröva på nytt.
CREATE FUNCTION public.ediel_open_verified_grid_owner_route_v1(
 p_company_id uuid, p_actor_user_id uuid, p_capability_fingerprint text, p_candidate jsonb,
 p_certificate_id uuid, p_certificate_fingerprint text, p_projection jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_live boolean:=p_actor_user_id IS NULL;
 v_registry uuid; v_actor uuid; v_owner uuid; v_setting uuid; v_profile uuid; v_channel uuid; v_mailbox_id uuid;
 v_receiver text:=p_candidate->>'receiver'; v_address text:=p_candidate->>'address'; v_sub text:=p_candidate->>'subaddress';
 v_sender text:=p_candidate->>'sender'; v_sender_sub text:=p_candidate->>'senderSubaddress'; v_mailbox text:=p_candidate->>'mailbox';
 v_family text:=p_candidate->>'family'; v_code text:=p_candidate->>'code';
 v_scope text:=p_projection->>'scope'; v_ack text:=p_projection->>'ack'; v_app text:=p_projection->>'application';
 v_meta jsonb; v_source jsonb; v_previous jsonb; v_mapping uuid; v_name text; v_owner_name text;
 held constant jsonb:='{"status":"held"}';
BEGIN
 IF NOT v_live AND (p_company_id IS NULL OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE)
 THEN RAISE EXCEPTION 'verified_route_approval_forbidden' USING ERRCODE='42501'; END IF;
 v_registry:=(p_candidate->>'registry')::uuid; v_actor:=(p_candidate->>'actor')::uuid;
 v_owner:=(p_candidate->>'owner')::uuid; v_setting:=(p_candidate->>'setting')::uuid; v_profile:=(p_candidate->>'prepared')::uuid;
 IF p_company_id IS NULL OR p_company_id::text IS DISTINCT FROM p_candidate->>'company' OR v_registry IS NULL
  OR NOT pg_try_advisory_xact_lock(hashtextextended(p_company_id::text||':ediel.production.first_live_send.approve',0)) THEN RETURN held; END IF;
 v_source:=gridex_registry_import.route_source_v1(v_registry);
 IF (v_source->>'status'='source_qualified' AND v_source->>'market'='EL' AND v_source->>'sourceSha256'=p_candidate->>'source'
   AND v_source->'roles' ? 'grid_owner' AND v_source->>'legalEdielId'=v_receiver AND v_source->>'actorId'=v_actor::text
   AND (p_candidate->>'application' IS NULL OR v_app=p_candidate->>'application')
   AND v_ack IN ('default','contrl_only','contrl_and_aperak','none') AND CASE v_family
    WHEN 'PRODAT' THEN v_scope IN ('supplier_switch','metering_access','customer_masterdata')
     AND v_app=CASE p_candidate->>'role' WHEN 'supplier' THEN '23-DDQ-PRODAT' WHEN 'esco' THEN '23-DGI-PRODAT' END
    WHEN 'UTILTS' THEN v_scope='meter_values' AND v_app IS NOT DISTINCT FROM p_candidate->>'application' END)
   IS NOT TRUE THEN RETURN held; END IF;

 PERFORM 1 FROM public.ediel_production_state WHERE company_id=p_company_id FOR UPDATE;
 PERFORM 1 FROM public.ediel_actor_settings WHERE company_id=p_company_id AND id=v_setting FOR SHARE;
 PERFORM 1 FROM gridex_ediel_readiness.production_attestations WHERE company_id=p_company_id AND ended_at IS NULL FOR SHARE;
 SELECT g.name INTO v_owner_name FROM public.grid_owners g WHERE g.id=v_owner AND (g.company_id=p_company_id OR g.company_id IS NULL) FOR SHARE;
 IF NOT EXISTS(SELECT FROM gridex_ediel_readiness.verified_grid_owner_targets_v1(p_company_id,p_actor_user_id,p_capability_fingerprint,v_registry) x
   WHERE x=p_candidate) THEN RETURN held; END IF;

 PERFORM 1 FROM public.ediel_certificates c WHERE c.id=p_certificate_id
  AND c.id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(p_company_id,'production',v_receiver))
  AND gridex_certificate_trust.certificate_fingerprint_v1(c)=lower(replace(p_certificate_fingerprint,':',''))
  AND gridex_ediel_readiness.certificate_is_fetched_v1(c)
  FOR SHARE;
 IF NOT FOUND THEN RETURN held; END IF;

 SELECT m.id INTO STRICT v_mailbox_id FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active
   AND lower(btrim(m.email_address))=v_mailbox AND (m.company_id=p_company_id OR (m.company_id IS NULL AND m.is_shared_platform_mailbox))
   FOR SHARE;
 v_name:=coalesce(v_owner_name,v_receiver)||' '||v_family;
 v_meta:=jsonb_build_object('platform_actor_route_id',v_registry,'platform_market_actor_id',v_actor,'sender_settings_id',v_setting,
   'materialized_from','platform_actor_routes','environment','production','message_code',v_code,'sourceSha256',v_source->>'sourceSha256',
   'blank_subaddress_requires_review',false,'receiver_subaddress_status',CASE WHEN v_sub IS NULL THEN 'not_required_confirmed' ELSE 'known' END);
 IF NOT v_live OR p_candidate->>'prepared' IS NOT NULL THEN
  v_meta:=v_meta||jsonb_build_object('senderProof',p_candidate->'senderProof','attestation',p_candidate->'attestation',
    'receiverFingerprint',lower(replace(p_certificate_fingerprint,':','')),'owner',v_owner,'scope',v_scope);
 END IF;
 IF v_profile IS NULL THEN
  INSERT INTO public.communication_routes(company_id,route_name,is_active,route_scope,route_type,grid_owner_id,target_system,endpoint,
    target_email,auth_config,supported_payload_version,environment_type,market_party_role,counterparty_ediel_id,route_group,supported_message_families,supported_message_codes)
   VALUES(p_company_id,v_name,true,v_scope,'ediel_partner',v_owner,'production_ediel',v_address,v_address,v_meta,v_family,
    'production','grid_owner',v_receiver,'grid_owner',jsonb_build_array(v_family),CASE WHEN v_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_code) END)
   RETURNING id INTO v_channel;

  INSERT INTO public.ediel_route_profiles(company_id,actor_setting_id,communication_route_id,environment,environment_type,route_name,route_type,
   ack_mode,ack_policy,default_test_flag,sender_ediel_id,own_ediel_id,sender_sub_address,sender_subaddress,own_subaddress,receiver_ediel_id,counterparty_ediel_id,
   receiver_sub_address,receiver_subaddress,counterparty_subaddress,receiver_name,receiver_source,receiver_email,smtp_to,application_reference,message_family,message_code,
   mailbox_id,mailbox,encryption_mode,transport_type,transport_security_mode,tls_required,certificate_required,receiver_certificate_id,security_policy_status,is_active,is_enabled,
   is_test_route,is_production_route,production_mode,is_production_ready,metadata)
  VALUES(p_company_id,v_setting,v_channel,'production','production',v_name,'email',v_ack,v_ack,0,v_sender,v_sender,v_sender_sub,v_sender_sub,v_sender_sub,
   v_receiver,v_receiver,v_sub,v_sub,v_sub,v_owner_name,'fixed_counterparty',v_address,v_address,v_app,v_family,v_code,
   CASE WHEN NOT v_live THEN v_mailbox_id END,v_mailbox,'smime','smtp','required_encrypted',true,true,p_certificate_id,'approved',true,true,false,CASE WHEN NOT v_live THEN true END,
   CASE WHEN v_live THEN 'live' ELSE 'shadow' END,v_live,CASE WHEN v_live THEN v_meta ELSE v_meta||'{"preparedForApproval":true}' END)
  RETURNING id INTO v_profile;

  INSERT INTO public.company_market_party_routes(company_id,market_party_id,message_family,message_code,environment,platform_actor_route_id,
   communication_route_id,route_profile_id,active,metadata)
   VALUES(p_company_id,v_actor,v_family,v_code,'production',v_registry,v_channel,v_profile,true,v_meta) RETURNING id INTO v_mapping;
 ELSIF p_candidate->'materialized'='true' THEN
  -- Både TypeScript-koden och den äldre SQL-generatorn skapade aktiva
  -- profiler med production_mode='disabled'. Manuell avstängning använder
  -- is_enabled eller is_active. Bevara alla id:n och kundens egna uppgifter.
  IF NOT v_live THEN RETURN held; END IF;
  SELECT r.id INTO v_channel FROM public.communication_routes r
   JOIN public.company_market_party_routes m ON m.communication_route_id=r.id AND m.company_id=r.company_id
   WHERE r.company_id=p_company_id AND r.is_active AND r.environment_type='production' AND r.grid_owner_id=v_owner
    AND r.route_type='ediel_partner' AND r.route_scope=v_scope AND r.target_system='production_ediel'
    AND r.target_email=v_address AND r.endpoint=v_address AND r.counterparty_ediel_id=v_receiver
    AND r.auth_config->>'platform_actor_route_id'=v_registry::text AND r.auth_config->>'platform_market_actor_id'=v_actor::text
    AND r.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
    AND m.route_profile_id=v_profile AND m.active AND m.market_party_id=v_actor AND m.platform_actor_route_id=v_registry
    AND m.message_family=v_family AND m.environment='production' AND m.message_code IS NOT DISTINCT FROM v_code
    AND m.metadata->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
    AND m.metadata->>'sender_settings_id'=v_setting::text AND m.metadata->>'target_email'=v_address FOR SHARE;
  IF NOT FOUND THEN RETURN held; END IF;
  UPDATE public.ediel_route_profiles p SET production_mode='live',is_production_ready=true,
    receiver_certificate_id=p_certificate_id,certificate_required=true,security_policy_status='approved',
    smtp_to=v_address,receiver_email=v_address,transport_security_mode='required_encrypted',
    actor_setting_id=v_setting,ack_mode=v_ack,ack_policy=v_ack,metadata=p.metadata||jsonb_build_object('sourceSha256',v_source->>'sourceSha256',
      'receiver_certificate_status','approved','receiver_certificate_problem',NULL,'receiver_certificate_id',p_certificate_id,
      'receiver_certificate_fingerprint',p_certificate_fingerprint,'production_readiness_blockers','[]'::jsonb)
   WHERE p.id=v_profile AND p.company_id=p_company_id AND p.communication_route_id=v_channel AND p.route_version::text=p_candidate->>'version'
    AND p.metadata->>'platform_actor_route_id'=v_registry::text AND p.metadata->>'platform_market_actor_id'=v_actor::text
    AND p.metadata->>'sender_settings_id'=v_setting::text AND (p.actor_setting_id IS NULL OR p.actor_setting_id=v_setting)
    AND p.environment='production' AND coalesce(p.environment_type::text,'production')='production' AND p.is_active AND p.is_enabled
    AND p.is_test_route IS NOT TRUE AND p.is_production_route IS NOT FALSE AND p.production_mode='disabled' AND NOT p.is_production_ready
    AND p.message_family=v_family AND p.message_code IS NOT DISTINCT FROM v_code AND p.application_reference IS NOT DISTINCT FROM v_app
    AND coalesce(p.business_code,v_code) IS NOT DISTINCT FROM v_code AND p.default_test_flag=0 AND p.message_standard='edifact'
    AND p.sender_ediel_id=v_sender AND p.own_ediel_id=v_sender AND p.sender_subaddress IS NOT DISTINCT FROM v_sender_sub
    AND p.sender_sub_address IS NOT DISTINCT FROM v_sender_sub AND (p.mailbox_id IS NULL OR p.mailbox_id=v_mailbox_id)
    AND coalesce(lower(btrim(p.mailbox)),v_mailbox)=v_mailbox AND p.transport_profile_id IS NULL AND p.certificate_id IS NULL
    AND p.receiver_ediel_id=v_receiver AND p.counterparty_ediel_id=v_receiver AND p.receiver_subaddress IS NOT DISTINCT FROM v_sub
    AND p.receiver_sub_address IS NOT DISTINCT FROM v_sub AND (p.receiver_certificate_id IS NULL OR p.receiver_certificate_id=p_certificate_id)
    AND coalesce(p.receiver_email,v_address)=v_address AND coalesce(p.smtp_to,v_address)=v_address
    AND p.ack_mode IN ('contrl_and_aperak',v_ack) AND p.tls_required AND p.encryption_mode='smime' AND p.transport_type='smtp'
    AND coalesce(p.transport_security_mode,'required_encrypted') IN ('encrypted','required_encrypted') AND NOT p.allow_unencrypted_production
    AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now());
  IF NOT FOUND THEN RETURN held; END IF;
 ELSE
  -- Vår oförändrade förberedelse får öppnas först efter bolagets normala godkännande.
  IF NOT v_live THEN RETURN held; END IF;
  -- En ny registerfil får förnya beviset om exakt samma väg fortfarande
  -- gäller. Bind den tidigare källan till samma aktör och hela överföringen.
  SELECT r.id,m.id,r.auth_config INTO v_channel,v_mapping,v_previous FROM public.communication_routes r
   JOIN public.company_market_party_routes m ON m.communication_route_id=r.id AND m.company_id=r.company_id
   JOIN gridex_registry_import.route_market_sources prior ON prior.route_id=v_registry AND prior.actor_id=v_actor
    AND prior.market='EL' AND prior.source_sha256=r.auth_config->>'sourceSha256' AND prior.wire_tuple=v_source->'wire'
   WHERE r.company_id=p_company_id AND r.is_active AND r.environment_type='production' AND r.grid_owner_id=v_owner
    AND r.target_email=v_address AND r.endpoint=v_address AND r.route_scope=v_scope AND r.auth_config-'sourceSha256'=v_meta-'sourceSha256'
    AND m.route_profile_id=v_profile AND m.active AND m.market_party_id=v_actor AND m.platform_actor_route_id=v_registry
    AND r.route_type='ediel_partner' AND r.target_system='production_ediel' AND r.counterparty_ediel_id=v_receiver
    AND r.market_party_role='grid_owner' AND r.route_group='grid_owner' AND r.supported_payload_version=v_family
    AND r.supported_message_families=jsonb_build_array(v_family) AND r.supported_message_codes=CASE WHEN v_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_code) END
    AND m.message_family=v_family AND m.message_code IS NOT DISTINCT FROM v_code AND m.environment='production' AND m.metadata=r.auth_config
    AND EXISTS(SELECT FROM public.audit_logs a WHERE a.company_id=p_company_id AND a.entity_type='ediel_route_profile'
     AND a.entity_id=v_profile::text AND a.action='verified_grid_owner_route_prepared' AND a.metadata->'preparation'=r.auth_config
     AND a.metadata->>'communicationRouteId'=r.id::text AND a.metadata->>'mappingId'=m.id::text)
   FOR UPDATE OF r,m;
  IF NOT FOUND THEN RETURN held; END IF;
  UPDATE public.ediel_route_profiles p SET production_mode='live',is_production_ready=true,metadata=v_meta
   WHERE p.id=v_profile AND p.company_id=p_company_id AND p.communication_route_id=v_channel AND p.route_version=1
    AND p.actor_setting_id=v_setting AND p.environment='production' AND p.is_active AND p.is_enabled
    AND NOT p.is_test_route AND p.is_production_route AND p.production_mode='shadow' AND NOT p.is_production_ready
    AND p.message_family=v_family AND p.message_code IS NOT DISTINCT FROM v_code AND p.application_reference IS NOT DISTINCT FROM v_app
    AND p.sender_ediel_id=v_sender AND p.sender_subaddress IS NOT DISTINCT FROM v_sender_sub AND p.mailbox=v_mailbox AND p.mailbox_id=v_mailbox_id
    AND p.receiver_ediel_id=v_receiver AND p.receiver_subaddress IS NOT DISTINCT FROM v_sub AND p.receiver_certificate_id=p_certificate_id
    AND p.receiver_email=v_address AND p.smtp_to=v_address AND p.ack_mode=v_ack AND p.tls_required AND p.encryption_mode='smime'
    AND p.transport_security_mode='required_encrypted' AND p.certificate_required AND NOT p.allow_unencrypted_production
    AND p.metadata=v_previous||'{"preparedForApproval":true}';
  IF NOT FOUND THEN RETURN held; END IF;
  IF v_previous<>v_meta THEN
   UPDATE public.communication_routes SET auth_config=v_meta WHERE id=v_channel AND company_id=p_company_id;
   UPDATE public.company_market_party_routes SET metadata=v_meta WHERE id=v_mapping AND company_id=p_company_id;
  END IF;
 END IF;
 IF v_live AND gridex_ediel_readiness.open_verified_grid_owner_reply_v1(p_company_id,(p_candidate->>'approver')::uuid,
  v_registry,v_family,p_projection->'smtp') IS NOT TRUE THEN RAISE EXCEPTION 'verified_reply_route_held' USING ERRCODE='GX084'; END IF;
 IF gridex_registry_import.dispatch_source_v1(p_company_id,v_channel,v_profile,'production',v_family,v_app)->>'routeId' IS DISTINCT FROM v_registry::text
  OR (v_live AND NOT EXISTS(SELECT FROM public.ediel_production_state s
   WHERE s.company_id=p_company_id AND s.state='live' AND s.state_version::text=p_candidate->>'stateVersion' AND s.first_live_send_approved_at IS NOT NULL
    AND EXISTS(SELECT FROM public.canonical_tenant_operation_decision(p_company_id,'ediel.production.send') d WHERE d.allowed)))
 THEN RAISE EXCEPTION 'verified_route_state_changed'; END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
  VALUES(p_company_id,p_actor_user_id,'ediel_route_profile',v_profile,CASE WHEN v_live THEN 'verified_grid_owner_route_opened' ELSE 'verified_grid_owner_route_prepared' END,
    jsonb_build_object('platformActorRouteId',v_registry,'communicationRouteId',v_channel,'receiverCertificateId',p_certificate_id,'stateVersion',p_candidate->'stateVersion',
      'mappingId',v_mapping,'preparation',CASE WHEN NOT v_live THEN v_meta END));
 RETURN jsonb_build_object('status',CASE WHEN v_live THEN 'opened' ELSE 'prepared' END,'companyId',p_company_id,'routeProfileId',v_profile);
-- Återställ även huvudvägen när den nya kvittensen inte godkänns.
EXCEPTION WHEN SQLSTATE 'GX084' THEN RETURN held;
END $$;
REVOKE ALL ON FUNCTION public.ediel_open_verified_grid_owner_route_v1(uuid,uuid,text,jsonb,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_open_verified_grid_owner_route_v1(uuid,uuid,text,jsonb,uuid,text,jsonb) TO service_role;

-- Samma lås som vid godkännandet av den första sändningen hålls redan här.
-- Pröva bara vägar skapade av den nya förberedelsen, fram till den första
-- öppningen. Äldre vägar och bolag utan förberedelser påverkas inte.
CREATE FUNCTION gridex_ediel_readiness.guard_prepared_grid_owner_activation_v1(
 p_company_id uuid,p_actor_user_id uuid,p_capability_fingerprint text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE pending record; v_source jsonb; target jsonb;
BEGIN
 FOR pending IN
  SELECT p.id,a.metadata->'preparation' AS proof,a.metadata->>'mappingId' AS mapping,(a.metadata->>'platformActorRouteId')::uuid AS registry,
   (a.metadata->>'communicationRouteId')::uuid AS channel,(a.metadata->>'receiverCertificateId')::uuid AS certificate
  FROM public.ediel_route_profiles p JOIN public.audit_logs a
   ON a.company_id=p.company_id AND a.entity_id=p.id::text AND a.entity_type='ediel_route_profile'
    AND a.action='verified_grid_owner_route_prepared' AND a.metadata->'preparation' IS NOT NULL
  WHERE p.company_id=p_company_id AND p.environment='production' AND p.is_active AND p.is_enabled
   AND NOT EXISTS(SELECT FROM public.audit_logs o WHERE o.company_id=p_company_id AND o.entity_type='ediel_route_profile'
      AND o.entity_id=p.id::text AND o.action='verified_grid_owner_route_opened')
  ORDER BY p.id FOR SHARE OF p
 LOOP
  -- route_source_v1 låser bland annat behörigheter, mandat, identiteter och
  -- registerkällan till transaktionens slut. Pröva intyget först efter låsen.
  v_source:=gridex_registry_import.route_source_v1(pending.registry);
  IF (v_source->>'status'='source_qualified' AND v_source->>'market'='EL' AND v_source->'roles' ? 'grid_owner') IS NOT TRUE
  THEN RAISE EXCEPTION 'verified_route_preparation_changed'; END IF;
  PERFORM 1 FROM gridex_ediel_readiness.production_attestations WHERE company_id=p_company_id AND ended_at IS NULL FOR SHARE;
  PERFORM 1 FROM public.ediel_route_profiles p
   JOIN public.communication_routes cr ON cr.company_id=p.company_id AND cr.id=p.communication_route_id AND cr.id=pending.channel
   JOIN public.company_market_party_routes m ON m.route_profile_id=p.id AND m.company_id=p.company_id
    AND m.communication_route_id=cr.id AND m.active AND m.environment='production' AND m.message_family=p.message_family
    AND m.market_party_id::text=v_source->>'actorId' AND m.platform_actor_route_id=pending.registry
    AND m.message_code IS NOT DISTINCT FROM p.message_code AND m.id::text=pending.mapping
   JOIN gridex_registry_import.route_market_sources prior ON prior.route_id=pending.registry AND prior.actor_id=m.market_party_id
    AND prior.market='EL' AND prior.source_sha256=pending.proof->>'sourceSha256' AND prior.wire_tuple=v_source->'wire'
   JOIN public.ediel_actor_settings st ON st.id=p.actor_setting_id AND st.company_id=p.company_id AND st.is_active AND st.environment='production'
   JOIN public.ediel_mailboxes mb ON mb.id=p.mailbox_id AND mb.is_active AND mb.environment='production'
    AND lower(btrim(mb.email_address))=p.mailbox AND (mb.company_id=p.company_id OR (mb.company_id IS NULL AND mb.is_shared_platform_mailbox))
   JOIN public.grid_owners g ON g.id=cr.grid_owner_id AND (g.company_id=p.company_id OR g.company_id IS NULL)
    AND g.platform_market_actor_id=m.market_party_id AND g.ediel_id=p.receiver_ediel_id
   JOIN public.ediel_certificates c ON c.id=p.receiver_certificate_id AND c.id=pending.certificate
   WHERE p.id=pending.id AND p.company_id=p_company_id AND p.route_version=1 AND p.production_mode='shadow' AND NOT p.is_production_ready
    AND p.metadata=pending.proof||'{"preparedForApproval":true}' AND cr.auth_config=pending.proof AND m.metadata=pending.proof
    AND p.receiver_ediel_id=v_source->>'legalEdielId' AND p.receiver_email=cr.target_email AND p.smtp_to=cr.target_email
    AND cr.endpoint=cr.target_email AND cr.is_active AND cr.environment_type='production' AND cr.market_party_role='grid_owner'
    AND cr.target_email=v_source#>>'{wire,address}' AND cr.counterparty_ediel_id=p.receiver_ediel_id
    AND cr.route_type='ediel_partner' AND cr.target_system='production_ediel' AND cr.route_group='grid_owner'
    AND cr.route_scope=pending.proof->>'scope' AND cr.grid_owner_id::text=pending.proof->>'owner'
    AND cr.supported_payload_version=p.message_family AND cr.supported_message_families=jsonb_build_array(p.message_family)
    AND cr.supported_message_codes=CASE WHEN p.message_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(p.message_code) END
    AND p.tls_required AND p.encryption_mode='smime' AND p.transport_security_mode='required_encrypted' AND p.certificate_required
    AND NOT p.allow_unencrypted_production AND NOT p.is_test_route AND p.is_production_route
    AND c.id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(p_company_id,'production',p.receiver_ediel_id))
    AND gridex_certificate_trust.certificate_fingerprint_v1(c)=pending.proof->>'receiverFingerprint'
    AND gridex_ediel_readiness.certificate_is_fetched_v1(c)
   FOR SHARE OF p,cr,m,st,mb,g,c;
  IF NOT FOUND THEN RAISE EXCEPTION 'verified_route_preparation_changed'; END IF;
  SELECT x INTO target FROM gridex_ediel_readiness.verified_grid_owner_targets_v1(
    p_company_id,p_actor_user_id,p_capability_fingerprint,pending.registry,pending.id) x WHERE x->>'prepared'=pending.id::text;
  IF NOT FOUND OR target->'senderProof' IS DISTINCT FROM pending.proof->'senderProof'
    OR target->'attestation' IS DISTINCT FROM pending.proof->'attestation'
    OR target->'owner' IS DISTINCT FROM pending.proof->'owner'
    OR target->'setting' IS DISTINCT FROM pending.proof->'sender_settings_id'
    OR target->'actor' IS DISTINCT FROM pending.proof->'platform_market_actor_id'
  THEN RAISE EXCEPTION 'verified_route_preparation_changed'; END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.guard_prepared_grid_owner_activation_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Behåll befintliga aktiveringsvillkor, signatur och rättigheter.
DO $install$
DECLARE current_def text := pg_get_functiondef('public.ediel_activate_company_production_v1(text,uuid,uuid,bigint,uuid,uuid,uuid,text,text)'::regprocedure);
 anchor text:='options:=public.ediel_production_activation_options_v1(p_actor_user_id,p_company_id,p_capability_fingerprint);';
BEGIN
 IF cardinality(string_to_array(current_def,anchor))<>2 THEN RAISE EXCEPTION 'verified_grid_owner_activation_unrecognized'; END IF;
 EXECUTE replace(current_def,anchor,
  'PERFORM gridex_ediel_readiness.guard_prepared_grid_owner_activation_v1(p_company_id,p_actor_user_id,p_capability_fingerprint);'||chr(10)||' '||anchor);
END $install$;

COMMIT;
