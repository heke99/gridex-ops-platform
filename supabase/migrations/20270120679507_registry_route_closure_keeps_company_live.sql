-- När en nätägare byter adress spärras den gamla registerraden och vägen dit stängs. Det spärrade tidigare hela bolaget
-- och därmed alla nätägare. Nu berörs bara den vägen. Avsändare, brevlåda, transport, eget certifikat, okända
-- adresser och öppning av en väg som registret inte har verifierat spärrar som förut.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_ediel_readiness.own_configuration_changes_v1(uuid,jsonb,jsonb)'::pg_catalog.regprocedure)
   NOT IN ('406b73c3d01aa88fe1e5706ad7d39ef7','9805d072298c977eefdcb899921b75fb') THEN RAISE EXCEPTION 'own_configuration_changes_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_ediel_readiness.pending_own_changes_v1(uuid)'::pg_catalog.regprocedure)
   NOT IN ('346b12b4b185ee187f11018c240ca5a8','031eede915db36cb0fddec578f729b6c') THEN RAISE EXCEPTION 'pending_own_changes_predecessor_required'; END IF;
END $$;

CREATE OR REPLACE FUNCTION gridex_ediel_readiness.own_configuration_changes_v1(p_company_id uuid, p_before jsonb, p_after jsonb) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 WITH
 -- Rutter som går till en verifierad mottagare i registret, med registrets id och subadress.
 registry AS (SELECT r.id::text AS id,lower(btrim(p.communication_address)) AS address FROM public.ediel_route_profiles r JOIN public.platform_actor_routes p ON p.id::text=r.metadata->>'platform_actor_route_id'
  WHERE r.company_id=p_company_id AND r.environment='production' AND p.environment='production' AND p.is_verified AND p.status='active'
   AND btrim(r.receiver_ediel_id) IN (btrim(p.party_id),btrim(p.interchange_party_id))
   AND nullif(btrim(coalesce(r.receiver_sub_address,r.receiver_subaddress)),'') IS NOT DISTINCT FROM nullif(btrim(p.subaddress),'')),
 -- Vägar som skapades ur nätägarregistret, även när registerraden just nu är spärrad eller ersatt av en ny.
 linked AS (SELECT r.id::text AS id,EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=r.receiver_certificate_id AND c.owner_ediel_id=btrim(r.receiver_ediel_id)) AS certified FROM public.ediel_route_profiles r JOIN public.platform_actor_routes p ON p.id::text=r.metadata->>'platform_actor_route_id'
  WHERE r.company_id=p_company_id AND r.environment='production' AND p.environment='production'
   AND btrim(r.receiver_ediel_id) IN (btrim(p.party_id),btrim(p.interchange_party_id))),
 rows AS (SELECT side.n,part.name,x.item->>'id' AS id,x.item->'receiver_certificate_fetched'='true' AS fetched,
   -- Märkningen läses ur varje bild. Ett eget certifikat som märks om räknas därför som borttaget.
   (x.item||CASE WHEN x.item->'receiver_certificate_fetched'='true' THEN '{"receiver_certificate_id":null}'::jsonb ELSE '{}' END)-ARRAY['receiver_certificate_fetched','fetched'] AS item
  FROM (VALUES (1,p_before),(2,p_after)) side(n,payload) CROSS JOIN (VALUES ('actor_profiles'),('routes'),('mailboxes'),('certificates')) part(name)
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(side.payload->part.name,'[]')) x(item)
  WHERE x.item->>'environment' IS DISTINCT FROM 'test' AND (part.name='certificates' AND x.item->'fetched'='true') IS NOT TRUE),
 -- Avsändare som bolaget redan använde.
 senders AS (SELECT item->>'ediel_id' AS id FROM rows WHERE n=1 AND name='actor_profiles' UNION SELECT item->>'sender_ediel_id' FROM rows WHERE n=1 AND name='routes'),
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
   ELSE p.a->>'sender_ediel_id' IN (SELECT id FROM senders) AND p.a->'receiver_addresses'=jsonb_build_array(g.address) AND p.a->>'transport_profile_id' IS NULL AND p.a->>'mailbox_id' IS NULL
    AND p.a->>'certificate_id' IS NULL AND p.a->>'receiver_certificate_id' IS NULL END IS TRUE))
 SELECT coalesce(array_agg(name ORDER BY name),'{}') FROM changed
$$;

CREATE OR REPLACE FUNCTION gridex_ediel_readiness.pending_own_changes_v1(p_company_id uuid) RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE approved public.ediel_configuration_snapshots%rowtype; first_payload jsonb; latest jsonb; made text[];
BEGIN
 approved:=gridex_ediel_readiness.approved_snapshot_v1(p_company_id);
 IF approved.id IS NULL THEN RETURN '{}'; END IF;
 SELECT array_agg(DISTINCT c.name) INTO made FROM public.ediel_configuration_snapshots x CROSS JOIN LATERAL unnest(x.own_changes) c(name)
  WHERE x.company_id=p_company_id AND x.snapshot_version>approved.snapshot_version;
 IF made IS NULL THEN RETURN '{}'; END IF;
 SELECT x.payload INTO first_payload FROM public.ediel_configuration_snapshots x WHERE x.company_id=p_company_id AND x.payload ? 'own_fields_version' ORDER BY x.snapshot_version LIMIT 1;
 SELECT x.payload INTO latest FROM public.ediel_configuration_snapshots x WHERE x.company_id=p_company_id AND x.payload ? 'active_rule_packs' ORDER BY x.snapshot_version DESC LIMIT 1;
 RETURN ARRAY(SELECT d.name FROM unnest(gridex_ediel_readiness.own_configuration_changes_v1(p_company_id,gridex_ediel_readiness.with_own_fields_v1(approved.payload,first_payload),latest)) d(name)
  WHERE d.name=ANY(made)
  -- En registerväg som stängts och öppnats igen ser ut som i den godkända bilden. Öppnades den medan registret inte hade
  -- verifierat den är det ändå en ändring, så länge den är öppen och registerraden inte är verifierad.
  UNION SELECT 'routes' WHERE 'routes'=ANY(made) AND EXISTS(
   SELECT FROM jsonb_array_elements(latest->'routes') now_open(item)
   JOIN public.ediel_route_profiles r ON r.id::text=now_open.item->>'id' AND r.company_id=p_company_id AND r.environment='production'
   JOIN public.platform_actor_routes p ON p.id::text=r.metadata->>'platform_actor_route_id'
   WHERE now_open.item->'is_active'='true' AND now_open.item->'is_enabled'='true' AND (p.is_verified AND p.status='active') IS NOT TRUE
    AND EXISTS(SELECT FROM (
      SELECT x.own_changes,(route.item->'is_active'='true' AND route.item->'is_enabled'='true') AS open,
       lag(route.item->'is_active'='true' AND route.item->'is_enabled'='true') OVER (ORDER BY x.snapshot_version) AS was_open
      FROM public.ediel_configuration_snapshots x CROSS JOIN LATERAL jsonb_array_elements(x.payload->'routes') route(item)
      WHERE x.company_id=p_company_id AND x.snapshot_version>=approved.snapshot_version AND x.payload ? 'active_rule_packs' AND route.item->>'id'=r.id::text
     ) history WHERE history.open AND NOT history.was_open AND 'routes'=ANY(history.own_changes)))
  ORDER BY 1);
END $$;
COMMIT;
