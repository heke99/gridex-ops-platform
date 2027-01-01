-- Före migrering 20270120680672. Alla rader ska visa ok. Endast läsning. Raderna om 680670 och 680671 kräver att de är inlagda.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('680670 är inlagd och oförändrad', (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_work_v1(text)'))='b4bf2f11df397fa6136013b831bf1fb557453b110d189e16a5ababf1fd20de96'
    AND (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_registry_import.registry_owner_inputs_v1()'))='c881ba8a953fd125706494296445ac9db0ec4193a9809edca32a2b3a8a41c3af'),
  ('680671 är inlagd', to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)') IS NOT NULL),
  ('nya funktionerna finns inte', to_regprocedure('public.ediel_registry_certificate_candidates_v1()') IS NULL AND to_regprocedure('gridex_registry_import.grid_owner_match_key_v1(text)') IS NULL),
  ('53100 och 53200 saknar giltigt certifikat', (SELECT count(*) FROM public.platform_actor_identifiers i WHERE i.identifier_type='EdielId' AND i.identifier_value IN ('53100','53200')
    AND NOT EXISTS(SELECT FROM public.platform_actor_certificates c WHERE c.actor_id=i.actor_id AND c.environment='production' AND c.purpose='encryption' AND c.status IN ('valid','expires_soon') AND c.valid_to>now()))=2),
  ('inget certifikat är känt som spärrat', NOT EXISTS(SELECT FROM gridex_certificate_trust.recipient_revocations))
) AS prov(villkor,stammer) ORDER BY villkor;

-- De 30 granskade nätområdena. Förväntat: omraden 278, listade 30, namn_stammer 30, mal_finns 30, utan_natagare 30 och olistade 0.
WITH lista(kod,namn,ediel_id) AS (VALUES
  ('KKA','Affärsverken Elnät AB','24200'),
  ('LED','Ale Elförening ek för','16600'),
  ('BMA','Bromölla Energi & Vatten AB','18800'),
  ('CBR','Carlfors Bruk AB','45800'),
  ('SBV','Eskilstuna Energi och Miljö AB','19800'),
  ('ESK','Eskilstuna Energi och Miljö Elnät AB','19800'),
  ('KKB','Götene Elförening','20600'),
  ('HLJ','Herrljunga Elektriska AB','21600'),
  ('JUJ','Jukkasjärvi Sockens Belysningsförening','23300'),
  ('KST','Karlstads El- och Stadsnät','24300'),
  ('SNM','Mellerst Skånes Kraft, ek för','27600'),
  ('OSD','Olseröds Elektriska Distributionsförening u.p.a.','30300'),
  ('OLN','Österlens Kraft AB','32200'),
  ('SIH','Österlens Kraft AB','32200'),
  ('DAP','Östra Kinds Elkraft','45500'),
  ('OXD','Oxelö Energi AB','30600'),
  ('PIB','Pite Energi AB','30800'),
  ('RBY','Ronneby Miljö o Teknik AB','31100'),
  ('SHT','Sandhult-Sandareds Elektr Ek För','31800'),
  ('LHM','Södra Hallands Kraft ekonomisk förening','34600'),
  ('SOT','Sollentuna Energi AB','33500'),
  ('SBG','Sölvesborgs Energi & Vatten AB','34700'),
  ('THM','Tidaholms Elnät AB','66200'),
  ('TNS','Tranås Energi AB','35320'),
  ('TBG','Trelleborg Elnät AB','35400'),
  ('BJL','Upplands Energi','17800'),
  ('VBN','Varbergsortens Elkraft ek för','36900'),
  ('HOF','Hofors Elverk AB','20400'),
  ('TOR','Hofors Elverk AB','20400'),
  ('AMS','Almnäs Elnät AB','21700')
), fil AS (SELECT b.source_sha256 FROM gridex_registry_import.batches b WHERE b.source_kind='companies_xml' ORDER BY b.created_at DESC LIMIT 1
), natagare AS (SELECT g.id,g.ediel_id FROM fil JOIN gridex_registry_import.market_current c ON c.market='EL' AND c.source_sha256=fil.source_sha256
  JOIN gridex_registry_import.market_records m ON m.actor_id=c.actor_id AND m.market=c.market AND m.source_sha256=c.source_sha256
  JOIN public.grid_owners g ON g.company_id IS NULL AND g.is_active AND g.ediel_id=m.record->>'edielId' WHERE m.record->'roles' ? 'grid_owner'
), omraden AS (SELECT a.grid_area_code kod,btrim(p.name,E' \t\r\n') namn,EXISTS(SELECT FROM natagare n WHERE n.id=p.ops_grid_owner_id) ok
  FROM public.platform_grid_areas a LEFT JOIN public.platform_grid_owners p ON p.id=a.grid_owner_id WHERE a.is_active)
SELECT (SELECT count(*) FROM omraden) omraden,(SELECT count(*) FROM lista) listade,(SELECT count(*) FROM lista JOIN omraden USING(kod,namn)) namn_stammer,
 (SELECT count(*) FROM lista l WHERE (SELECT count(*) FROM natagare n JOIN public.platform_grid_owners p ON p.ops_grid_owner_id=n.id WHERE n.ediel_id=l.ediel_id)=1) mal_finns,
 (SELECT count(*) FROM omraden WHERE NOT ok) utan_natagare,(SELECT count(*) FROM omraden o WHERE NOT ok AND NOT EXISTS(SELECT FROM lista l WHERE l.kod=o.kod)) olistade;
