-- De sista nätägarna i registret blir klara på samma sätt som de andra. Gäller alla nätägare och kommande filer.
-- 1. Certifikat: en ny nätägare fick aldrig sin certifikatsökning, eftersom den dagliga sökningen kräver en färdig väg och
--    vägen kräver ett certifikat. Nu söks den med den vanliga sökningen. Har andra nätägare på samma publicerade adress
--    flera giltiga certifikat, ett spärrat eller ett från fel adress blir det ingen sökning.
-- 2. Namn: dubbletter utan Ediel-id känns igen även när bolagsform, "och" eller ett radslut skiljer. Fortfarande bara när
--    exakt en nätägare i hela filen passar. Resten av 680670 är oförändrat.
-- 3. Nätområden: en granskad lista säger vilken nätägare i registret som har de områden vars ägare på kartan är tom,
--    ersatt eller elhandlare. Jobbet flyttar området när allt fortfarande stämmer. Den gamla raden pensioneras enligt 680670.
-- Ingen sändrätt ges. Installationen ändrar inga uppgifter utöver att listan läggs in.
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
  -- Har andra på samma adress och underadress certifikat ska det vara exakt ett giltigt, hittat på just den adressen och inte spärrat.
  -- Är nätägaren ensam om adressen söks den som vanligt. Sökningen ger ingen sändrätt.
  AND (SELECT count(*)=0 OR (count(DISTINCT u.print) FILTER (WHERE coalesce(u.found_at,r.address)=r.address)=1 AND bool_or(u.found_at=r.address)
     AND NOT bool_or(coalesce(u.found_at,r.address)=r.address AND u.print IN (SELECT s.print FROM stopped s)))
    FROM routes o JOIN usable u ON u.actor_id=o.id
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

-- Den granskade listan. Gäller bara så länge kartans ägare har just det väntade namnet. Nya avvikelser gissas aldrig.
CREATE TABLE gridex_registry_import.reviewed_grid_areas (
 area_code text PRIMARY KEY CHECK(area_code ~ '^[A-ZÅÄÖ0-9]{2,5}$'),
 expected_owner text NOT NULL CHECK(btrim(expected_owner)<>''),
 ediel_id text NOT NULL CHECK(ediel_id ~ '^[0-9]{5}$'),
 reason text NOT NULL CHECK(btrim(reason)<>''),
 old_owner_id uuid REFERENCES public.grid_owners(id) ON DELETE SET NULL,
 moved_at timestamptz
);
CREATE INDEX reviewed_grid_areas_old_owner_idx ON gridex_registry_import.reviewed_grid_areas(old_owner_id) WHERE old_owner_id IS NOT NULL;
ALTER TABLE gridex_registry_import.reviewed_grid_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.reviewed_grid_areas FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_registry_import.reviewed_grid_areas FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES('gridex_registry_import.reviewed_grid_areas','system','Granskad lista över vilken nätägare i registret som har ett nätområde. Innehåller inga kunduppgifter.',NULL,'migration:20270120680672');
INSERT INTO gridex_registry_import.reviewed_grid_areas(area_code,expected_owner,ediel_id,reason) VALUES
  ('KKA','Affärsverken Elnät AB','24200','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('LED','Ale Elförening ek för','16600','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('BMA','Bromölla Energi & Vatten AB','18800','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('CBR','Carlfors Bruk AB','45800','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('SBV','Eskilstuna Energi och Miljö AB','19800','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('ESK','Eskilstuna Energi och Miljö Elnät AB','19800','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('KKB','Götene Elförening','20600','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('HLJ','Herrljunga Elektriska AB','21600','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('JUJ','Jukkasjärvi Sockens Belysningsförening','23300','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('KST','Karlstads El- och Stadsnät','24300','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('SNM','Mellerst Skånes Kraft, ek för','27600','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('OSD','Olseröds Elektriska Distributionsförening u.p.a.','30300','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('OLN','Österlens Kraft AB','32200','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('SIH','Österlens Kraft AB','32200','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('DAP','Östra Kinds Elkraft','45500','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('OXD','Oxelö Energi AB','30600','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('PIB','Pite Energi AB','30800','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('RBY','Ronneby Miljö o Teknik AB','31100','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('SHT','Sandhult-Sandareds Elektr Ek För','31800','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('LHM','Södra Hallands Kraft ekonomisk förening','34600','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('SOT','Sollentuna Energi AB','33500','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('SBG','Sölvesborgs Energi & Vatten AB','34700','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('THM','Tidaholms Elnät AB','66200','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('TNS','Tranås Energi AB','35320','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('TBG','Trelleborg Elnät AB','35400','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('BJL','Upplands Energi','17800','Nätägaren i senaste elfilen saknade nätområde och är den enda som svarar mot det gamla namnet på kartan. Granskat 2027-01-01.'),
  ('VBN','Varbergsortens Elkraft ek för','36900','Området Norra. Varbergsortens Elnät AB har redan VBS och är den enda nätägaren med namnet i registret.'),
  ('HOF','Hofors Elverk AB','20400','Hofors Elverk fusionerades in i Gävle Energi Elnät AB i maj 2025. Källa: gavleenergi.se/hofors.'),
  ('TOR','Hofors Elverk AB','20400','Hofors Elverk fusionerades in i Gävle Energi Elnät AB i maj 2025. Källa: gavleenergi.se/hofors.'),
  ('AMS','Almnäs Elnät AB','21700','Hjo Elnät AB tog över Almnäs Elnät den 1 juli 2026. Källa: Hjo kommunfullmäktige 2026-06-17. 16800 saknas i den nya elfilen.');

-- Aktiva delade nätägare som är elnätägare i den publicerade fil som gäller. Bara läsning.
CREATE FUNCTION gridex_registry_import.registry_electricity_owners_v1()
RETURNS TABLE(owner_id uuid,legal text,source_sha256 text,actor_user_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT g.id,g.ediel_id,f.source_sha256,f.actor_user_id FROM gridex_registry_import.governing_registry_file_v1() f
 JOIN gridex_registry_import.market_current c ON c.market='EL' AND c.source_sha256=f.source_sha256
 JOIN gridex_registry_import.market_records m ON m.actor_id=c.actor_id AND m.market=c.market AND m.source_sha256=c.source_sha256
 JOIN public.platform_market_actors a ON a.id=c.actor_id
 JOIN public.grid_owners g ON g.company_id IS NULL AND g.environment='production' AND g.ediel_id=m.record->>'edielId'
 WHERE m.record->>'countryCode'='SE' AND m.record->'roles' ? 'grid_owner' AND a.status='active' AND NOT a.not_seen_in_latest_import
  AND g.is_active AND g.lifecycle_status='active' AND NOT g.excluded_from_electricity_scope
  AND g.actor_registry_status NOT IN ('blocked','excluded_from_electricity_scope')
  AND (g.platform_market_actor_id IS NULL OR g.platform_market_actor_id=a.id)
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.registry_electricity_owners_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Områden i den granskade listan som kan flyttas nu. Bara läsning.
CREATE FUNCTION gridex_registry_import.reviewed_grid_area_work_v1()
RETURNS TABLE(area_code text,ediel_id text,reason text,area_id uuid,old_map uuid,old_name text,old_owner uuid,old_legal text,target uuid,new_map uuid,source_sha256 text)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH owners AS MATERIALIZED (SELECT * FROM gridex_registry_import.registry_electricity_owners_v1())
 SELECT v.area_code,v.ediel_id,v.reason,a.id area_id,p.id old_map,p.name old_name,g.id old_owner,g.ediel_id old_legal,t.owner_id target,n.id new_map,t.source_sha256
 FROM gridex_registry_import.reviewed_grid_areas v
 JOIN public.platform_grid_areas a ON a.grid_area_code=v.area_code AND a.is_active
 JOIN public.platform_grid_owners p ON p.id=a.grid_owner_id AND btrim(p.name,E' \t\r\n')=v.expected_owner
 LEFT JOIN public.grid_owners g ON g.id=p.ops_grid_owner_id
 JOIN owners t ON t.legal=v.ediel_id AND (SELECT count(*) FROM owners o WHERE o.legal=v.ediel_id)=1
 JOIN public.platform_grid_owners n ON n.ops_grid_owner_id=t.owner_id AND n.is_active
 WHERE NOT EXISTS(SELECT FROM owners o WHERE o.owner_id=g.id) AND n.id<>p.id
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.reviewed_grid_area_work_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Flyttar nätområden enligt den granskade listan. Kunder, anläggningar och ärenden flyttas bara när raden sedan
-- pensioneras enligt 680670. En elhandlare behåller sin rad och blir bara av med området.
CREATE FUNCTION public.ediel_settle_registry_grid_areas_v1(p_person uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE file record; source_actor uuid; moved integer; stamp timestamptz;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'ediel_registry_service_required' USING ERRCODE='42501';
 END IF;
 IF p_person IS NOT NULL AND public.canonical_actor_is_platform_admin(p_person) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_platform_actor_required' USING ERRCODE='42501';
 END IF;
 -- Har kartans ägare redan rätt Ediel-id är allt klart. Det kontrolleras utan lås.
 IF NOT EXISTS(SELECT FROM gridex_registry_import.reviewed_grid_areas v JOIN public.platform_grid_areas a ON a.grid_area_code=v.area_code AND a.is_active
   JOIN public.platform_grid_owners p ON p.id=a.grid_owner_id LEFT JOIN public.grid_owners g ON g.id=p.ops_grid_owner_id
   WHERE g.ediel_id IS DISTINCT FROM v.ediel_id)
  OR NOT EXISTS(SELECT FROM gridex_registry_import.reviewed_grid_area_work_v1()) THEN
  RETURN jsonb_build_object('status','idle');
 END IF;
 SELECT * INTO file FROM gridex_registry_import.governing_registry_file_v1();
 IF file.source_sha256 IS NULL THEN RETURN jsonb_build_object('status','no_file'); END IF;
 source_actor:=coalesce(p_person,
  CASE WHEN public.canonical_actor_is_platform_admin(file.actor_user_id) THEN file.actor_user_id END,
  gridex_certificate_trust.automatic_reviewer_v1());
 IF source_actor IS NULL OR public.canonical_actor_is_platform_admin(source_actor) IS NOT TRUE THEN
  RETURN jsonb_build_object('status','no_reviewer');
 END IF;
 -- Samma låsordning som vid inläsning. Läget läses först under låsen.
 PERFORM gridex_registry_import.lock_import_graph_v1();
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_registry_atomic_apply_v1',0));
 stamp:=clock_timestamp();
 WITH work AS MATERIALIZED (SELECT * FROM gridex_registry_import.reviewed_grid_area_work_v1()
 ), areas AS (
  UPDATE public.platform_grid_areas a SET grid_owner_id=w.new_map,updated_at=stamp FROM work w WHERE a.id=w.area_id AND a.grid_owner_id=w.old_map RETURNING w.*
 ), noted AS (
  UPDATE gridex_registry_import.reviewed_grid_areas v SET moved_at=stamp,
   -- En rad som finns i filen i en annan roll, till exempel elhandlare, ska aldrig pensioneras.
   old_owner_id=CASE WHEN NOT EXISTS(SELECT FROM gridex_registry_import.market_current c JOIN gridex_registry_import.market_records m
     ON m.actor_id=c.actor_id AND m.market=c.market AND m.source_sha256=c.source_sha256
     WHERE c.source_sha256=w.source_sha256 AND m.record->>'edielId'=w.old_legal) THEN w.old_owner END
   FROM areas w WHERE v.area_code=w.area_code RETURNING v.area_code
 ), logged AS (
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
  SELECT NULL,source_actor,'platform_grid_areas',w.area_id::text,'registry_grid_area_moved',
   jsonb_build_object('mapOwnerId',w.old_map,'mapOwnerName',w.old_name,'gridOwnerId',w.old_owner,'edielId',w.old_legal),
   jsonb_build_object('mapOwnerId',w.new_map,'gridOwnerId',w.target,'edielId',w.ediel_id),
   jsonb_build_object('automatic',p_person IS NULL,'areaCode',w.area_code,'reason',w.reason,'sourceSha256',w.source_sha256,'changedAt',stamp)
  FROM areas w RETURNING 1
 ) SELECT count(*) INTO moved FROM noted,LATERAL (SELECT count(*) FROM logged) l;
 RETURN jsonb_build_object('status','done','moved',moved);
END $$;
REVOKE ALL ON FUNCTION public.ediel_settle_registry_grid_areas_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_settle_registry_grid_areas_v1(uuid) TO service_role;

-- Aktiva nätområden som inte leder till en elnätägare i filen. NULL när ingen publicerad fil gäller.
CREATE FUNCTION public.ediel_grid_areas_without_owner_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH owners AS MATERIALIZED (SELECT owner_id FROM gridex_registry_import.registry_electricity_owners_v1())
 SELECT CASE WHEN EXISTS(SELECT FROM owners) THEN coalesce((SELECT jsonb_agg(jsonb_build_object('area',a.grid_area_code,'name',btrim(p.name,E' \t\r\n')) ORDER BY a.grid_area_code)
  FROM public.platform_grid_areas a LEFT JOIN public.platform_grid_owners p ON p.id=a.grid_owner_id AND p.is_active
  WHERE a.is_active AND NOT EXISTS(SELECT FROM owners o WHERE o.owner_id=p.ops_grid_owner_id)),'[]') END
$$;
REVOKE ALL ON FUNCTION public.ediel_grid_areas_without_owner_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_grid_areas_without_owner_v1() TO service_role;

-- Som i 680670. Det första ordet gör att den senaste kontrollen räknas om en gång med de nya namnen.
CREATE OR REPLACE FUNCTION gridex_registry_import.registry_owner_inputs_v1()
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT concat_ws(' ','namn2',
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.grid_owners WHERE company_id IS NULL),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_grid_owners),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM gridex_registry_import.reviewed_grid_areas),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_market_actors),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_actor_identifiers),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_actor_routes),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM gridex_registry_import.market_current),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM gridex_registry_import.route_market_current))
$$;

-- Som i 680670, med den nya namnjämförelsen och rader som har lämnat sitt nätområde enligt listan.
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
 ), reviewed AS MATERIALIZED (
  -- Rader som har lämnat sitt nätområde enligt den granskade listan. Finns Ediel-id:t kvar i filen rörs raden inte.
  SELECT v.old_owner_id id,min(v.ediel_id) legal FROM gridex_registry_import.reviewed_grid_areas v
  JOIN shared d ON d.id=v.old_owner_id AND NOT EXISTS(SELECT FROM gridex_registry_import.market_current c
   JOIN gridex_registry_import.market_records m ON m.actor_id=c.actor_id AND m.market=c.market AND m.source_sha256=c.source_sha256
   WHERE c.source_sha256=p_source AND m.record->>'edielId'=d.legal)
  WHERE NOT EXISTS(SELECT FROM public.platform_grid_areas a JOIN public.platform_grid_owners p ON p.id=a.grid_owner_id WHERE p.ops_grid_owner_id=d.id)
  GROUP BY v.old_owner_id HAVING count(DISTINCT v.ediel_id)=1
 ), candidates AS MATERIALIZED (
  SELECT d.id,e.legal reviewed,d.name_key,d.orgs,nullif(btrim(p.ediel_id),'') map_legal,translate(nullif(btrim(p.org_number),''),' -','') map_org
  FROM shared d LEFT JOIN public.platform_grid_owners p ON p.id=d.platform_grid_owner_id LEFT JOIN reviewed e ON e.id=d.id
  WHERE (e.id IS NOT NULL OR d.legal IS NULL AND d.platform_market_actor_id IS NULL) AND d.open AND NOT d.own_verification AND nullif(d.name_key,'') IS NOT NULL
 ), in_file AS (
  -- Entydigt betyder exakt en rad i filen med samma namn eller organisationsnummer.
  SELECT d.id,d.reviewed legal FROM candidates d WHERE d.reviewed IS NOT NULL
  UNION ALL SELECT h.id,min(h.legal) legal FROM (
   SELECT d.id,f.n,f.legal FROM candidates d JOIN declared f ON f.name_key=d.name_key
   UNION SELECT d.id,f.n,f.legal FROM candidates d CROSS JOIN LATERAL unnest(d.orgs) o JOIN declared f ON f.org=o) h
  WHERE NOT EXISTS(SELECT FROM candidates d WHERE d.id=h.id AND d.reviewed IS NOT NULL) GROUP BY h.id HAVING count(*)=1
 ), registered AS (
  SELECT h.id,array_agg(h.other) AS others FROM (
   SELECT d.id,x.id other FROM candidates d JOIN shared x ON x.name_key=d.name_key WHERE x.legal IS NOT NULL
   UNION SELECT d.id,x.id FROM candidates d CROSS JOIN LATERAL unnest(d.orgs) o
    JOIN (SELECT s.id,unnest(s.orgs) org FROM shared s WHERE s.legal IS NOT NULL) x ON x.org=o) h
  GROUP BY h.id
 ), pairs AS (
  SELECT t.id,array_agg(d.id ORDER BY d.id) AS duplicates
  FROM candidates d JOIN in_file f ON f.id=d.id JOIN targets t ON t.legal=f.legal LEFT JOIN registered r ON r.id=d.id
  WHERE d.id<>t.id AND (d.reviewed IS NOT NULL OR d.orgs <@ ARRAY[t.org] AND (d.name_key=t.name_key OR t.org=ANY(d.orgs))
   AND coalesce(d.map_legal,t.legal)=t.legal AND coalesce(d.map_org,t.org)=t.org AND coalesce(r.others,ARRAY[t.id]) <@ ARRAY[t.id])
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
