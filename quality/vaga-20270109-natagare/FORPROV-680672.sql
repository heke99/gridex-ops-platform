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
