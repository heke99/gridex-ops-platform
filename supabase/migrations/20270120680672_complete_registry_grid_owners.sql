-- De sista nätägarna i registret blir klara på samma sätt som de andra. Gäller alla nätägare och kommande filer.
-- 1. Certifikat: en ny nätägare fick aldrig sin certifikatsökning, eftersom den dagliga sökningen kräver en färdig väg och
--    vägen kräver ett certifikat. Delar nätägaren exakt publicerad adress med andra nätägare som har ETT giltigt certifikat
--    söks det nu även för den, med den vanliga sökningen. Flera giltiga, spärrat eller fel adress ger ingen sökning.
-- 2. Namn: dubbletter utan Ediel-id känns igen även när bolagsform, "och" eller ett radslut skiljer. Fortfarande bara när
--    exakt en nätägare i hela filen passar. Resten av 680670 är oförändrat.
-- Ingen sändrätt ges. Installationen ändrar inga uppgifter.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'))
   IS DISTINCT FROM 'a79d4b4902afb38ba7f6efaa4c455d63'
  OR (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'))
   IS DISTINCT FROM 'ae63de4d24f99c5fd90eccfeee751158' THEN RAISE EXCEPTION 'registry_settlement_predecessor_required'; END IF;
 IF to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)') IS NULL THEN RAISE EXCEPTION 'registry_recheck_predecessor_required'; END IF;
END $guard$;

-- Nätägare som ska få sin certifikatsökning nu, högst två åt gången. Bara läsning och inga lås.
-- Sökningarna loggas redan i ediel_certificate_refresh_jobs. Den loggen avgör när det är dags igen.
CREATE FUNCTION public.ediel_registry_certificate_candidates_v1()
RETURNS TABLE(actor_id uuid,ediel_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH usable AS MATERIALIZED (
  -- Samma krav på certifikatet som i verifieringen.
  SELECT c.actor_id,lower(c.fingerprint_sha256) print,lower(c.metadata->>'lookupEmail') found_at FROM public.platform_actor_certificates c
  WHERE c.environment='production' AND c.purpose='encryption' AND c.status IN ('valid','expires_soon')
   AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL
   AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp()) AND c.valid_to>clock_timestamp()
 ), owners AS MATERIALIZED (
  -- Filens svenska nätägare för el.
  SELECT a.id,i.identifier_value legal,c.source_sha256 source
  FROM gridex_registry_import.governing_registry_file_v1() f JOIN gridex_registry_import.market_current c ON c.market='EL' AND c.source_sha256=f.source_sha256
  JOIN gridex_registry_import.market_records m ON m.actor_id=c.actor_id AND m.market=c.market AND m.source_sha256=c.source_sha256
  JOIN public.platform_market_actors a ON a.id=c.actor_id
  JOIN public.platform_actor_identifiers i ON i.actor_id=a.id AND i.identifier_type='EdielId' AND i.is_verified AND i.identifier_value=m.record->>'edielId'
  WHERE m.record->>'countryCode'='SE' AND m.record->'roles' ? 'grid_owner' AND a.status='active' AND a.match_status<>'needs_review'
   AND a.country_code='SE' AND NOT a.not_seen_in_latest_import AND i.identifier_value NOT IN ('91100','91109')
 ), missing AS MATERIALIZED (
  -- Oftast tom eller bara några få. En sökning per dygn, eller per timme när den senaste inte gick att genomföra.
  SELECT o.* FROM owners o WHERE NOT EXISTS(SELECT FROM usable u WHERE u.actor_id=o.id)
   AND NOT EXISTS(SELECT FROM public.ediel_certificate_refresh_jobs j WHERE j.platform_market_actor_id=o.id
    AND j.created_at>clock_timestamp()-CASE WHEN j.status IN ('failed','queued','running') THEN interval '1 hour' ELSE interval '20 hours' END)
 ), routes AS MATERIALIZED (
  -- Filens egen PRODAT-väg per nätägare, oförändrad sedan inläsningen. Flera vägar ger ingen sökning.
  SELECT o.id,o.legal,x.address,x.sub FROM owners o CROSS JOIN LATERAL (
   SELECT min(lower(r.communication_address)) address,min(coalesce(btrim(r.subaddress),'')) sub FROM public.platform_actor_routes r
   JOIN gridex_registry_import.route_market_current rc ON rc.route_id=r.id AND rc.source_sha256=o.source
   JOIN gridex_registry_import.route_market_sources z ON z.route_id=r.id AND z.source_sha256=rc.source_sha256 AND z.actor_id=o.id
    AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r)
   WHERE r.actor_id=o.id AND r.environment='production' AND r.registry_market='EL' AND r.message_family='PRODAT' AND r.status NOT IN ('blocked','inactive')
    AND r.party_id=o.legal AND r.interchange_party_id=o.legal AND lower(r.communication_type)='smtp'
    AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$' AND NOT r.metadata @> '{"sourceTargetConflict":true}'
   HAVING count(*)=1) x
  WHERE EXISTS(SELECT FROM missing)
 ), todo AS MATERIALIZED (SELECT r.* FROM missing w JOIN routes r ON r.id=w.id
 ), stopped AS MATERIALIZED (
  -- Certifikat som någon har sett spärrade eller som inte godtas.
  SELECT x.fingerprint_sha256 print FROM gridex_certificate_trust.recipient_revocations x WHERE EXISTS(SELECT FROM todo)
  UNION SELECT lower(x.fingerprint_sha256) FROM public.platform_actor_certificates x
   WHERE x.status IN ('invalid','mismatch') AND x.fingerprint_sha256 IS NOT NULL AND EXISTS(SELECT FROM todo)
 )
 SELECT r.id,r.legal FROM todo r
 WHERE NOT gridex_unattributed_intake.own_party_v1(r.legal)
  -- Exakt ett giltigt certifikat på samma adress och underadress. Det ska vara hittat på just den adressen och inte spärrat.
  AND (SELECT count(DISTINCT u.print)=1 AND bool_or(u.found_at=r.address) AND NOT bool_or(u.print IN (SELECT s.print FROM stopped s))
    FROM routes o JOIN usable u ON u.actor_id=o.id AND coalesce(u.found_at,r.address)=r.address
    WHERE o.id<>r.id AND o.address=r.address AND o.sub=r.sub) IS TRUE
 ORDER BY r.legal LIMIT 2
$$;
REVOKE ALL ON FUNCTION public.ediel_registry_certificate_candidates_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_certificate_candidates_v1() TO service_role;

-- Namnet utan bolagsform, mellanslag, skiljetecken och radslut. "&" och "och" är samma ord.
-- En kort förkortning sist efter ett komma räknas inte. Används bara för att känna igen dubbletter mot filen.
CREATE FUNCTION gridex_registry_import.grid_owner_match_key_v1(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $$
 SELECT regexp_replace(regexp_replace(regexp_replace(
   ' '||btrim(regexp_replace(replace(lower(regexp_replace(btrim(coalesce(p_name,''),E' \t\r\n'),',\s*[A-ZÅÄÖ]{2,5}$','')),'&',' och '),'[^a-z0-9åäö]+',' ','g'))||' ',
   ' (ekonomisk förening|ek för|u p a|upa)(?= )','','g'),
   '( (ab|aktiebolag|kb|hb|publ))+ $',' '),' ','','g')
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.grid_owner_match_key_v1(text) FROM PUBLIC,anon,authenticated,service_role;

-- Som i 680670. Det första ordet gör att den senaste kontrollen räknas om en gång med de nya namnen.
CREATE OR REPLACE FUNCTION gridex_registry_import.registry_owner_inputs_v1()
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT concat_ws(' ','namn2',
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.grid_owners WHERE company_id IS NULL),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_grid_owners),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_market_actors),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_actor_identifiers),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_actor_routes),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM gridex_registry_import.market_current),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM gridex_registry_import.route_market_current))
$$;

-- Som i 680670, med den nya namnjämförelsen på alla tre ställena.
CREATE OR REPLACE FUNCTION gridex_registry_import.registry_owner_work_v1(p_source text)
RETURNS TABLE(owner_id uuid,actor_id uuid,legal text,org text,duplicates uuid[],new_contact jsonb,verify boolean)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH declared AS MATERIALIZED (
  -- Hela filen räknas, även rader som inte kunde läsas in. Två möjliga nätägare är aldrig entydigt.
  SELECT row_number() OVER () AS n,r.legal,r.org,r.name_key,count(*) OVER (PARTITION BY r.legal) AS same_legal FROM (
   SELECT x->>'edielId' legal,translate(x->>'orgNumber',' -','') org,gridex_registry_import.grid_owner_match_key_v1(x->>'name') name_key
   FROM gridex_registry_import.normalized_batches b CROSS JOIN LATERAL jsonb_array_elements(b.records) x
   WHERE b.source_sha256=p_source AND x->>'market'='EL' AND x->'roles' ? 'grid_owner') r
 ), shared AS MATERIALIZED (
  SELECT g.id,nullif(btrim(g.ediel_id),'') legal,gridex_registry_import.grid_owner_match_key_v1(g.name) name_key,
   ARRAY(SELECT DISTINCT translate(o,' -','') FROM unnest(ARRAY[g.org_number,g.organization_number]) o WHERE nullif(btrim(o),'') IS NOT NULL) orgs,
   g.platform_market_actor_id,g.platform_grid_owner_id,g.verification_metadata->'registry_settlement' AS earlier,
   count(*) OVER (PARTITION BY nullif(btrim(g.ediel_id),'')) AS same_legal,
   g.is_active AND g.lifecycle_status='active' AND NOT g.excluded_from_electricity_scope
    AND g.actor_registry_status NOT IN ('blocked','excluded_from_electricity_scope') AS open,
   g.verified_for_customer_flow OR g.supplier_switch_ready OR g.prodat_ready_for_customer_flow OR g.utilts_ready_for_metering_flow
    OR g.actor_registry_status='verified' OR g.verification_status='verified' OR g.verified_at IS NOT NULL OR g.source_verified_at IS NOT NULL AS own_verification
  FROM public.grid_owners g WHERE g.company_id IS NULL AND g.environment='production'
 ), targets AS MATERIALIZED (
  SELECT g.id,a.id actor_id,g.legal,translate(a.org_number,' -','') org,gridex_registry_import.grid_owner_match_key_v1(a.name) name_key,g.earlier
  FROM gridex_registry_import.market_current c
  JOIN gridex_registry_import.market_records m ON m.actor_id=c.actor_id AND m.market=c.market AND m.source_sha256=c.source_sha256
  JOIN public.platform_market_actors a ON a.id=c.actor_id
  JOIN shared g ON g.legal=m.record->>'edielId' AND g.same_legal=1
  JOIN declared f ON f.legal=g.legal AND f.same_legal=1
  WHERE c.market='EL' AND c.source_sha256=p_source AND m.record->>'countryCode'='SE' AND m.record->'roles' ? 'grid_owner'
   AND g.legal ~ '^[0-9]{5}$' AND g.legal NOT IN ('91100','91109')
   AND a.status='active' AND a.match_status<>'needs_review' AND a.country_code='SE' AND NOT a.not_seen_in_latest_import
   AND translate(a.org_number,' -','') ~ '^[0-9]{10}$' AND translate(m.record->>'orgNumber',' -','')=translate(a.org_number,' -','')
   AND g.open AND (g.platform_market_actor_id IS NULL OR g.platform_market_actor_id=a.id)
   AND g.orgs <@ ARRAY[translate(a.org_number,' -','')]
   AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=a.id AND i.identifier_type='EdielId'
     AND i.identifier_value=g.legal AND i.is_verified)
 ), candidates AS MATERIALIZED (
  SELECT d.id,d.name_key,d.orgs,nullif(btrim(p.ediel_id),'') map_legal,translate(nullif(btrim(p.org_number),''),' -','') map_org
  FROM shared d LEFT JOIN public.platform_grid_owners p ON p.id=d.platform_grid_owner_id
  WHERE d.legal IS NULL AND d.platform_market_actor_id IS NULL AND d.open AND NOT d.own_verification AND nullif(d.name_key,'') IS NOT NULL
 ), in_file AS (
  -- Entydigt betyder exakt en rad i filen med samma namn eller organisationsnummer.
  SELECT h.id,min(h.legal) legal FROM (
   SELECT d.id,f.n,f.legal FROM candidates d JOIN declared f ON f.name_key=d.name_key
   UNION SELECT d.id,f.n,f.legal FROM candidates d CROSS JOIN LATERAL unnest(d.orgs) o JOIN declared f ON f.org=o) h
  GROUP BY h.id HAVING count(*)=1
 ), registered AS (
  SELECT h.id,array_agg(h.other) AS others FROM (
   SELECT d.id,x.id other FROM candidates d JOIN shared x ON x.name_key=d.name_key WHERE x.legal IS NOT NULL
   UNION SELECT d.id,x.id FROM candidates d CROSS JOIN LATERAL unnest(d.orgs) o
    JOIN (SELECT s.id,unnest(s.orgs) org FROM shared s WHERE s.legal IS NOT NULL) x ON x.org=o) h
  GROUP BY h.id
 ), pairs AS (
  SELECT t.id,array_agg(d.id ORDER BY d.id) AS duplicates
  FROM candidates d JOIN in_file f ON f.id=d.id JOIN targets t ON t.legal=f.legal LEFT JOIN registered r ON r.id=d.id
  WHERE d.orgs <@ ARRAY[t.org] AND (d.name_key=t.name_key OR t.org=ANY(d.orgs))
   AND coalesce(d.map_legal,t.legal)=t.legal AND coalesce(d.map_org,t.org)=t.org AND coalesce(r.others,ARRAY[t.id]) <@ ARRAY[t.id]
   -- En dubblett med ett öppet ärende som inte kunde flyttas prövas igen när väntetiden är slut.
   AND NOT coalesce(t.earlier->>'source'=p_source AND (t.earlier->>'retryAt')::timestamptz>clock_timestamp()
    AND t.earlier->'waiting' ? d.id::text,false)
  GROUP BY t.id
 ), routes AS (
  -- Filens egen väg, oförändrad sedan inläsningen. Flera vägar eller en ogiltig adress ger ingen uppgift.
  SELECT t.id,r.message_family,count(*) n,min(r.communication_address) address,min(nullif(btrim(r.subaddress),'')) sub
  FROM targets t JOIN public.platform_actor_routes r ON r.actor_id=t.actor_id AND r.environment='production' AND r.registry_market='EL'
   AND r.message_family IN ('PRODAT','UTILTS') AND r.status NOT IN ('blocked','inactive')
  JOIN gridex_registry_import.route_market_current c ON c.route_id=r.id AND c.source_sha256=p_source
  JOIN gridex_registry_import.route_market_sources z ON z.route_id=r.id AND z.source_sha256=c.source_sha256 AND z.actor_id=t.actor_id
   AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r)
  WHERE r.party_id=t.legal AND r.interchange_party_id=t.legal AND lower(r.communication_type)='smtp'
   AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
   AND NOT r.metadata @> '{"sourceTargetConflict":true}'
  GROUP BY t.id,r.message_family
 ), contacts AS (
  -- Adress och underadress hör ihop. Saknar filen vägen behålls det sparade värdet och posten stoppas som förut.
  SELECT g.id,jsonb_strip_nulls(jsonb_build_object(
   'prodat',CASE WHEN p.n=1 AND (lower(nullif(btrim(g.communication_email),''))<>lower(p.address)
      OR (nullif(btrim(g.default_prodat_subaddress),'') IS NOT NULL AND btrim(g.default_prodat_subaddress) IS DISTINCT FROM p.sub))
     THEN jsonb_build_object('address',p.address,'subaddress',coalesce(p.sub,'')) END,
   'utilts',CASE WHEN u.n=1 AND nullif(btrim(g.default_utilts_subaddress),'') IS NOT NULL AND btrim(g.default_utilts_subaddress) IS DISTINCT FROM u.sub
     THEN jsonb_build_object('subaddress',coalesce(u.sub,'')) END)) AS item
  FROM public.grid_owners g JOIN targets t ON t.id=g.id
  LEFT JOIN routes p ON p.id=t.id AND p.message_family='PRODAT' LEFT JOIN routes u ON u.id=t.id AND u.message_family='UTILTS'
 ), work AS (
  SELECT t.*,coalesce(p.duplicates,'{}'::uuid[]) AS duplicates,nullif(k.item,'{}') AS new_contact,
   -- Ett tidigare försök för samma fil prövas igen efter en tid, till exempel när certifikatet har kommit.
   -- När en människa har spärrat posten prövas den inte om.
   coalesce(t.earlier->>'source'=p_source AND nullif(t.earlier->>'retryAt','')::timestamptz<=clock_timestamp(),false) AS retry
  FROM targets t JOIN contacts k ON k.id=t.id LEFT JOIN pairs p ON p.id=t.id
 )
 SELECT w.id,w.actor_id,w.legal,w.org,w.duplicates,w.new_contact,w.retry
 FROM work w WHERE cardinality(w.duplicates)>0 OR w.new_contact IS NOT NULL OR w.retry
 ORDER BY w.legal
$$;
COMMIT;
