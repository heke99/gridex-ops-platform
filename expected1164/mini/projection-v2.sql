-- Private PG17 exercise. No API entry and no rights changes. Use gap1161/v2.
-- The caller must run guard_prepared_grid_owner_activation_v1 in the same locked
-- transaction before the final comparison. This read is not an approval.
-- NULL or an error means STOP. Neither a form nor a dry-run event selects a route.
CREATE FUNCTION pg_temp.joint_expected(p_company_id uuid,p_actor_user_id uuid,p_capability_fingerprint text)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $expected$
WITH options AS MATERIALIZED (
  SELECT public.ediel_production_activation_options_v1(p_actor_user_id,p_company_id,p_capability_fingerprint) AS data
), pending AS MATERIALIZED (
  SELECT a.id,a.actor_role,a.attested_by,a.attested_at,a.held_digest,a.identity
  FROM gridex_ediel_readiness.production_attestations a
  WHERE a.company_id=p_company_id AND a.message_family='PRODAT' AND a.actor_role IN ('supplier','esco')
    AND a.identity @> '{"approvalFormVersion":2}' AND a.ended_at IS NULL AND a.settled_at IS NULL
), selected AS MATERIALIZED (
  -- First prepared recipient in server order, just as choice1160/v3. Check it
  -- after selection so a rejected first candidate never silently falls back.
  SELECT a.actor_role AS role_key,a.id AS attestation_id,a.identity->>'legalEdielId' AS legal,
    cap.value AS capability,chosen.route AS selected_route
  FROM options o CROSS JOIN LATERAL jsonb_array_elements(o.data->'capabilities') cap(value)
  JOIN pending a ON a.actor_role=cap.value->>'actorRole'
  CROSS JOIN LATERAL (
    SELECT r.value AS route
    FROM jsonb_array_elements(cap.value->'routes') WITH ORDINALITY r(value,ord)
    WHERE r.value->'preparedForApproval'='true'::jsonb AND nullif(r.value->>'receiverEdielId','') IS NOT NULL
    ORDER BY r.ord LIMIT 1
  ) chosen
  WHERE (SELECT count(*) FROM pending)=2
    AND o.data->>'companyId'=p_company_id::text AND o.data->'mayActivate'='true'::jsonb
    AND cap.value @> '{"messageFamily":"PRODAT","actorTestApproved":true,"basis":"attested","ready":true}'::jsonb
    AND cap.value->'missing'='[]'::jsonb AND jsonb_array_length(cap.value->'codes')>0
    AND cap.value->>'evidenceReference'='intyg:'||a.id::text
    AND isfinite(a.attested_at) AND a.attested_at<=statement_timestamp()
    AND cap.value->'approvedAt'=to_jsonb(a.attested_at)
    AND a.attested_by=p_actor_user_id AND a.held_digest IS NOT DISTINCT FROM (o.data->>'heldDigest')
), profiles AS MATERIALIZED (
  SELECT s.*,p.id AS profile_id,p.actor_setting_id,p.route_version,p.mailbox_id,
    reg.id AS registry_id,p.receiver_ediel_id,p.receiver_subaddress,p.sender_subaddress,p.receiver_certificate_id,
    p.receiver_email,p.mailbox,p.application_reference,p.message_code AS declared_code,
    coalesce(p.message_code,s.capability#>>'{codes,0}') AS code,
    coalesce(p.metadata->'verifiedGridOwnerProof',p.metadata-'preparedForApproval') AS proof
  FROM selected s
  JOIN public.ediel_route_profiles p ON p.company_id=p_company_id AND p.id::text=s.selected_route->>'id'
  JOIN public.platform_actor_routes reg ON reg.id::text=p.metadata->>'platform_actor_route_id'
  JOIN public.ediel_actor_settings st ON st.id=p.actor_setting_id AND st.company_id=p_company_id
   AND st.environment='production' AND st.is_active AND st.actor_ediel_id=s.legal AND coalesce(st.ediel_id,st.actor_ediel_id)=s.legal
   AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)=s.role_key
  JOIN public.ediel_mailboxes m ON m.id=p.mailbox_id AND m.environment='production' AND m.is_active
   AND (m.company_id=p_company_id OR (m.company_id IS NULL AND m.is_shared_platform_mailbox))
   AND lower(btrim(m.email_address))=p.mailbox
  WHERE p.environment='production' AND p.message_family='PRODAT' AND p.production_mode='shadow'
    AND p.is_active AND p.is_enabled AND p.is_production_route AND NOT p.is_test_route AND NOT p.is_production_ready
    AND p.metadata->'preparedForApproval'='true'::jsonb AND p.route_version>0
    AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now())
    AND p.receiver_source='fixed_counterparty' AND p.receiver_ediel_id=s.selected_route->>'receiverEdielId'
    AND p.sender_ediel_id=s.legal AND p.own_ediel_id=s.legal
    AND (nullif(p.receiver_message_subaddress,'') IS NULL OR p.receiver_message_subaddress=p.receiver_subaddress)
    AND p.receiver_sub_address IS NOT DISTINCT FROM p.receiver_subaddress
    AND p.sender_sub_address IS NOT DISTINCT FROM p.sender_subaddress
    AND p.metadata->>'sender_settings_id'=p.actor_setting_id::text
    AND coalesce(p.metadata->>'actor_setting_id',p.actor_setting_id::text)=p.actor_setting_id::text
    AND (s.role_key<>'supplier' OR p.message_code IS NOT NULL OR jsonb_array_length(s.capability->'codes')=1)
), validated AS (
  SELECT p.* FROM profiles p
  CROSS JOIN LATERAL gridex_ediel_readiness.verified_grid_owner_targets_v1(
    p_company_id,p_actor_user_id,p_capability_fingerprint,p.registry_id,p.profile_id) candidate(t)
  WHERE t->'live'='false'::jsonb AND t->>'company'=p_company_id::text AND t->>'approver'=p_actor_user_id::text
    AND t->>'family'='PRODAT' AND t->>'role'=p.role_key AND t->>'setting'=p.actor_setting_id::text
    AND t->>'prepared'=p.profile_id::text AND t->>'version'=p.route_version::text
    AND t->>'registry'=p.registry_id::text AND t->>'owner'=p.proof->>'owner'
    AND t->>'actor'=p.proof->>'platform_market_actor_id' AND t->'senderProof'=p.proof->'senderProof'
    AND t->>'attestation'=p.capability->>'evidenceReference' AND t->>'attestation'=p.proof->>'attestation'
    AND t->>'sender'=p.legal AND t->>'receiver'=p.receiver_ediel_id
    AND t->>'mailbox'=p.mailbox AND t->>'address'=p.receiver_email
    AND t ?& ARRAY['senderSubaddress','subaddress','code']
    AND (t->>'subaddress') IS NOT DISTINCT FROM p.receiver_subaddress
    AND (t->>'senderSubaddress') IS NOT DISTINCT FROM p.sender_subaddress
    AND (t->>'code') IS NOT DISTINCT FROM p.declared_code
    AND t->'codes'=p.capability->'codes' AND t->'codes' ? p.code
    AND gridex_ediel_readiness.verified_grid_owner_applications_v1(p.role_key,'PRODAT')->p.code ? p.application_reference
    AND t->'receiverScopes'->>p.receiver_certificate_id::text=p.proof->>'receiverScope'
    AND EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=p.receiver_certificate_id
      AND c.id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(p_company_id,'production',p.receiver_ediel_id))
      AND gridex_certificate_trust.certificate_fingerprint_v1(c)=p.proof->>'receiverFingerprint'
      AND gridex_ediel_readiness.certificate_is_fetched_v1(c))
)
SELECT CASE WHEN count(*)=2 AND count(DISTINCT role_key)=2 AND count(DISTINCT attestation_id)=2
 AND count(DISTINCT profile_id)=2 AND count(DISTINCT actor_setting_id)=2 AND count(DISTINCT legal)=1
 THEN jsonb_object_agg(role_key,jsonb_build_object(
   'actorRole',role_key,'messageFamily','PRODAT','routeProfileId',profile_id,'messageCode',code,'routeVersion',route_version::text,
   'evidenceReference',capability->>'evidenceReference','approvedAt',capability->>'approvedAt',
   'receiverSubAddress',receiver_subaddress,'senderSubAddress',sender_subaddress,'edielId',legal,'productionMailboxId',mailbox_id))
 END FROM validated
$expected$;
