-- Private derived observation only. Do not edit ready, missing, codes, routes or inclusion.
-- $1 actor uuid, $2 company uuid, $3 capability fingerprint.
WITH options AS MATERIALIZED (
 SELECT public.ediel_production_activation_options_v1($1,$2,$3) obj
), caps AS MATERIALIZED (
 SELECT value cap FROM options CROSS JOIN LATERAL jsonb_array_elements(obj->'capabilities')
), targets AS MATERIALIZED (
 SELECT * FROM gridex_ediel_technical_ack.reply_route_targets_v1($2) WHERE reply_family='UTILTS'
), requests AS MATERIALIZED (
 SELECT message_code FROM public.tenant_message_capabilities WHERE company_id=$2 AND environment='production' AND message_family='UTILTS'
 AND direction IN ('both','outbound') AND is_enabled AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now()) AND message_code IS DISTINCT FROM 'ERR'
)
SELECT cap->>'actorRole' role, cap, (
 cap->>'actorRole' IN ('supplier','esco') AND cap @> '{"actorTestApproved":true,"ready":false}' AND cap->'routes'='[]'::jsonb
 AND ((cap->'codes'='["E73"]'::jsonb AND cap->'missing'='["production_route_missing"]'::jsonb)
 OR (cap->'codes'='[]'::jsonb AND cap->'missing'='["message_code_missing","production_route_missing"]'::jsonb AND NOT EXISTS (SELECT FROM requests)))
 AND NOT EXISTS (SELECT FROM requests WHERE message_code IS DISTINCT FROM 'E73')
 AND EXISTS (SELECT FROM caps p WHERE p.cap->>'actorRole'=caps.cap->>'actorRole' AND p.cap @> '{"messageFamily":"PRODAT","ready":true}' AND jsonb_array_length(p.cap->'routes')>0)
 AND NOT EXISTS (SELECT FROM public.ediel_route_profiles p WHERE p.company_id=$2 AND p.environment='production' AND upper(btrim(p.message_family))='UTILTS'
    AND (p.is_enabled OR p.is_production_ready OR p.production_mode IN ('shadow','live') OR p.metadata->'preparedForApproval'='true'::jsonb))
 AND nullif(gridex_ediel_technical_ack.reply_sender_v1($2,'UTILTS')->>'sender','') IS NOT NULL
 AND EXISTS(SELECT FROM targets) AND NOT EXISTS(SELECT FROM targets WHERE state IS DISTINCT FROM 'open')
 AND NOT EXISTS (SELECT FROM targets t WHERE NOT EXISTS (
   SELECT FROM public.ediel_route_profiles p JOIN public.communication_routes cr ON cr.company_id=p.company_id AND cr.id=p.communication_route_id
    WHERE p.company_id=$2 AND p.id=t.profile_id AND p.message_family='EDIEL_ACK' AND p.metadata->>'replyFamily'='UTILTS'
     AND cr.route_scope='ediel_ack' AND p.environment='production' AND cr.environment_type='production'
     AND p.is_active AND p.is_enabled AND cr.is_active AND p.is_production_ready AND p.production_mode='live'
     AND NOT coalesce(p.is_test_route,false) AND p.message_standard='edifact' AND p.payload_format='edifact'
     AND (p.direction IS NULL OR p.direction='outbound') AND coalesce(p.signing_mode,'none')='none'
     AND p.certificate_required IS NOT TRUE AND p.certificate_id IS NULL AND p.receiver_certificate_id IS NULL
     AND p.receiver_ediel_id=t.receiver AND cr.target_email=t.address
     AND (nullif(p.smtp_to,'') IS NULL OR p.smtp_to=t.address) AND (nullif(p.receiver_email,'') IS NULL OR p.receiver_email=t.address)
     AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now())
     AND p.sender_ediel_id=gridex_ediel_technical_ack.reply_sender_v1($2,'UTILTS')->>'sender'
     AND nullif(coalesce(p.sender_sub_address,''),'') IS NULL AND nullif(coalesce(p.sender_subaddress,''),'') IS NULL
     AND nullif(coalesce(p.receiver_sub_address,''),'') IS NULL AND nullif(coalesce(p.receiver_subaddress,''),'') IS NULL
     AND gridex_ediel_technical_ack.reply_reference_matches_v1(p,cr.target_email,NULL,'UTILTS')))
 AND NOT EXISTS (SELECT FROM targets GROUP BY receiver HAVING count(*)<>1)
 AND NOT EXISTS (SELECT FROM public.ediel_production_state WHERE company_id=$2 AND state IN ('live','paused'))
 ) IS TRUE AS potential_inbound_only
FROM caps WHERE cap->>'messageFamily'='UTILTS' ORDER BY role
