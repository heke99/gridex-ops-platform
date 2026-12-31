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
 AND NOT EXISTS (SELECT FROM public.ediel_production_state WHERE company_id=$2 AND state IN ('live','paused'))
 ) IS TRUE AS potential_inbound_only
FROM caps WHERE cap->>'messageFamily'='UTILTS' ORDER BY role
