-- En nätägarväg kan vara kopplad till registret på profilen, kanalen
-- eller i bolagets koppling till marknadsparten. Ett byte av mottagarens
-- certifikat får inte stänga bolagets övriga vägar.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'::regprocedure)
   IS DISTINCT FROM '9805d072298c977eefdcb899921b75fb' THEN RAISE EXCEPTION 'own_configuration_changes_predecessor_required'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION gridex_ediel_readiness.own_configuration_changes_v1(p_company_id uuid, p_before jsonb, p_after jsonb) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 WITH
 -- Behåll profilens uttryckliga koppling. Om den saknas krävs en entydig
 -- koppling för samma bolag, kanal, miljö, meddelandetyp och mottagare.
 profiles AS (
  SELECT r.id,r.metadata->>'platform_actor_route_id' AS direct_id,r.communication_route_id,r.message_family,
   btrim(r.receiver_ediel_id) AS receiver,nullif(btrim(coalesce(r.receiver_sub_address,r.receiver_subaddress)),'') AS sub,
   r.receiver_certificate_id
  FROM public.ediel_route_profiles r WHERE r.company_id=p_company_id AND r.environment='production'
 ), alternatives AS (
  SELECT r.id,min(ref.id) AS registry_id,bool_or(ref.channel) AS from_channel
  FROM profiles r JOIN public.communication_routes cr ON cr.company_id=p_company_id AND cr.id=r.communication_route_id
   AND cr.environment_type='production' AND cr.route_type='ediel_partner'
  CROSS JOIN LATERAL (
   SELECT cr.auth_config->>'platform_actor_route_id' AS id,true AS channel
   UNION ALL
   SELECT m.platform_actor_route_id::text,false FROM public.company_market_party_routes m
   WHERE m.company_id=p_company_id AND m.route_profile_id=r.id AND m.communication_route_id=cr.id
    AND m.active AND m.environment='production' AND m.message_family=r.message_family
  ) ref
  WHERE r.direct_id IS NULL AND ref.id IS NOT NULL AND r.message_family IN ('PRODAT','UTILTS')
   AND (cr.counterparty_ediel_id IS NULL OR cr.counterparty_ediel_id=r.receiver)
  GROUP BY r.id HAVING count(DISTINCT ref.id)=1
 ), linked AS (
  SELECT r.id::text AS id,lower(btrim(p.communication_address)) AS address,
   p.is_verified AND p.status='active' AND r.sub IS NOT DISTINCT FROM nullif(btrim(p.subaddress),'') AS verified,
   EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=r.receiver_certificate_id AND c.owner_ediel_id=r.receiver
    AND c.environment='production' AND (c.company_id=p_company_id OR (c.company_id IS NULL AND c.scope='platform_shared'))
    AND gridex_ediel_readiness.certificate_is_fetched_v1(c)) AS certified,
   r.direct_id IS NOT NULL AS direct,a.from_channel,r.receiver_certificate_id
  FROM profiles r LEFT JOIN alternatives a ON a.id=r.id
  JOIN public.platform_actor_routes p ON p.id::text=coalesce(r.direct_id,a.registry_id)
  WHERE p.environment='production' AND r.receiver IN (btrim(p.party_id),btrim(p.interchange_party_id))
   AND (r.direct_id IS NOT NULL OR (p.registry_market='EL' AND p.message_family=r.message_family AND r.receiver=btrim(p.party_id)
    AND EXISTS(SELECT FROM public.platform_actor_roles role WHERE role.actor_id=p.actor_id AND role.actor_role='grid_owner' AND role.is_active)
    AND r.receiver=btrim(p.interchange_party_id) AND NOT EXISTS (
      SELECT FROM public.company_market_party_routes m WHERE m.company_id=p_company_id AND m.route_profile_id=r.id
       AND m.active AND (m.market_party_id IS DISTINCT FROM p.actor_id OR m.platform_actor_route_id IS DISTINCT FROM p.id
        OR m.message_family IS DISTINCT FROM r.message_family OR m.environment IS DISTINCT FROM 'production'
        OR m.communication_route_id IS DISTINCT FROM r.communication_route_id))))
 ),
 -- Enbart bolagets koppling kan styrka en förnyelse på en befintlig väg,
 -- men får inte räcka för att öppna en väg utan registerkoppling vid sändning.
 registry AS (SELECT * FROM linked WHERE verified AND (direct OR (from_channel AND (receiver_certificate_id IS NULL OR certified)))),
 rows AS (SELECT side.n,part.name,x.item->>'id' AS id,x.item->'receiver_certificate_fetched'='true' AS fetched,
   -- Märkningen läses ur varje bild. Ett eget certifikat som märks om räknas därför som borttaget.
   (x.item||CASE WHEN x.item->'receiver_certificate_fetched'='true' THEN '{"receiver_certificate_id":null}'::jsonb ELSE '{}' END)-ARRAY['receiver_certificate_fetched','fetched'] AS item
  FROM (VALUES (1,p_before),(2,p_after)) side(n,payload) CROSS JOIN (VALUES ('actor_profiles'),('routes'),('mailboxes'),('certificates')) part(name)
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(side.payload->part.name,'[]')) x(item)
  WHERE x.item->>'environment' IS DISTINCT FROM 'test' AND (part.name='certificates' AND x.item->'fetched'='true') IS NOT TRUE),
 -- Avsändare som bolaget redan använde.
 senders AS (SELECT item->>'ediel_id' AS id,item->>'sender_subaddress' AS sub FROM rows WHERE n=1 AND name='actor_profiles'
  UNION SELECT item->>'sender_ediel_id',item->>'sender_subaddress' FROM rows WHERE n=1 AND name='routes'),
 pairs AS (SELECT coalesce(b.name,a.name) AS name,coalesce(b.id,a.id) AS id,l.id IS NOT NULL AS linked,
   -- Ett hämtat mottagarcertifikat som ersätter ett äldre är en förnyelse, om det är utfärdat till samma mottagare.
   b.item||CASE WHEN a.fetched AND l.certified THEN '{"receiver_certificate_id":null}'::jsonb ELSE '{}' END AS b,a.item AS a
  FROM (SELECT * FROM rows WHERE n=1) b FULL JOIN (SELECT * FROM rows WHERE n=2) a ON a.name=b.name AND a.id=b.id
  LEFT JOIN linked l ON coalesce(b.name,a.name)='routes' AND l.id=coalesce(b.id,a.id)),
 changed AS (
  SELECT 'company' AS name WHERE (p_before->'company')-ARRAY['test_ediel_id','test_application_reference','test_sender_sub_address','test_mailbox','primary_test_route_id']
   IS DISTINCT FROM (p_after->'company')-ARRAY['test_ediel_id','test_application_reference','test_sender_sub_address','test_mailbox','primary_test_route_id']
  UNION SELECT p.name FROM pairs p LEFT JOIN registry g ON p.name='routes' AND g.id=p.id WHERE p.b IS DISTINCT FROM p.a
   -- Att bara stänga en registerväg spärrar den nätägaren och kan aldrig öppna något. Det är inte bolagets egen ändring.
   AND NOT (p.linked AND p.a IS NOT NULL AND p.b IS NOT NULL AND p.a-ARRAY['is_active','is_enabled']=p.b-ARRAY['is_active','is_enabled']
    AND (p.a->'is_active'='true' AND p.b->'is_active' IS DISTINCT FROM 'true') IS NOT TRUE AND (p.a->'is_enabled'='true' AND p.b->'is_enabled' IS DISTINCT FROM 'true') IS NOT TRUE)
   AND NOT (g.id IS NOT NULL AND p.a IS NOT NULL AND CASE
   -- Rutten fanns: bara mottagaren, dess adress och om rutten är på hör till registret. Avsändare, brevlåda, transport och eget certifikat är bolagets.
   WHEN p.b IS NOT NULL THEN p.a-ARRAY['receiver_ediel_id','receiver_subaddress','receiver_addresses','is_active','is_enabled'] = p.b-ARRAY['receiver_ediel_id','receiver_subaddress','receiver_addresses','is_active','is_enabled']
    -- En ny adress måste vara registrets.
    AND (p.a->'receiver_addresses'=p.b->'receiver_addresses' OR p.a->'receiver_addresses'->>0 IN (g.address,p.b->'receiver_addresses'->>0)
     AND NOT EXISTS(SELECT FROM jsonb_array_elements_text(p.a->'receiver_addresses') x(address) WHERE x.address IS DISTINCT FROM g.address AND NOT p.b->'receiver_addresses' ? x.address))
   -- Ny rutt: avsändaren ska vara en som bolaget redan använde, adressen registrets, och inget annat eget får följa med.
   ELSE EXISTS(SELECT FROM senders s WHERE s.id=p.a->>'sender_ediel_id' AND s.sub IS NOT DISTINCT FROM p.a->>'sender_subaddress')
    AND p.a->'receiver_addresses'=jsonb_build_array(g.address) AND p.a->>'transport_profile_id' IS NULL AND p.a->>'mailbox_id' IS NULL
    AND p.a->>'certificate_id' IS NULL AND p.a->>'receiver_certificate_id' IS NULL END IS TRUE))
 SELECT coalesce(array_agg(name ORDER BY name),'{}') FROM changed
$$;
COMMIT;
