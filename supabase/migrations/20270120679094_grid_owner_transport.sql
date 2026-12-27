-- Svenska kraftnät 24.A rev 7 §3.1 and A.2. The normal TLS profile for
-- a registered grid owner is independent of PRODAT incident handling.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_ediel_readiness.grid_owner_utilts_tls_v1(p public.ediel_route_profiles, r public.communication_routes)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT (
  p.id IS NOT NULL AND p.company_id=r.company_id AND p.communication_route_id=r.id
  AND p.environment='production' AND p.environment_type='production' AND r.environment_type='production'
  AND p.is_active AND p.is_enabled AND r.is_active AND p.default_test_flag=0 AND p.is_test_route IS NOT TRUE
  AND r.grid_owner_id IS NOT NULL AND r.route_scope='meter_values' AND r.route_type='ediel_partner'
  AND r.target_system='production_ediel' AND r.market_party_role='grid_owner'
  AND p.message_family='UTILTS' AND p.transport_type='smtp' AND p.message_standard='edifact' AND p.payload_format='edifact'
  AND (p.direction IS NULL OR p.direction='outbound')
  AND p.sender_ediel_id ~ '^[0-9]{5}$' AND p.receiver_ediel_id ~ '^[0-9]{5}$'
  AND (p.own_ediel_id IS NULL OR p.own_ediel_id=p.sender_ediel_id)
  AND (p.counterparty_ediel_id IS NULL OR p.counterparty_ediel_id=p.receiver_ediel_id)
  AND p.receiver_ediel_id=r.counterparty_ediel_id AND p.sender_ediel_id<>p.receiver_ediel_id
  AND p.receiver_email=r.target_email AND p.smtp_to=r.target_email
  AND r.target_email ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+[.][^[:space:]@<>;,]+$'
  AND p.security_policy_status='approved' AND p.tls_required AND p.transport_security_mode='unencrypted'
  AND p.encryption_mode='none' AND coalesce(p.signing_mode,'none')='none'
  AND p.certificate_required IS FALSE AND p.certificate_id IS NULL AND p.receiver_certificate_id IS NULL
  AND p.allow_unencrypted_production IS NOT TRUE AND p.subaddress_required IS NOT TRUE
  AND nullif(btrim(p.own_subaddress),'') IS NULL AND nullif(btrim(p.counterparty_subaddress),'') IS NULL
  AND nullif(btrim(p.receiver_subaddress),'') IS NULL AND nullif(btrim(p.receiver_sub_address),'') IS NULL
  AND nullif(btrim(p.receiver_message_subaddress),'') IS NULL AND nullif(btrim(p.sender_sub_address),'') IS NULL
  AND nullif(btrim(p.sender_subaddress),'') IS NULL
  AND (p.application_reference IS NULL OR (gridex_registry_import.utilts_request_application_v1(p.application_reference)
   AND (split_part(p.application_reference,'-',2)='DDQ' OR p.application_reference='23-DGI-E66-T')))
  AND (p.message_code IS NULL OR p.message_code='E73') AND (p.business_code IS NULL OR p.business_code='E73')
 ) IS TRUE
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.grid_owner_utilts_tls_v1(public.ediel_route_profiles,public.communication_routes)
 FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
