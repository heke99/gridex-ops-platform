-- Före migrering 20270120680671 och efter 20270120680670. Alla rader ska visa ok. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('nätägarens verifiering är oförändrad', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.ediel_verify_registry_grid_owner_v1(uuid,uuid)'))='e8ed85f3da032e4d1d91848a6569a6d2'),
  ('680670 är inlagd', to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)') IS NOT NULL),
  ('nya funktionen finns inte', to_regprocedure('public.ediel_recheck_registry_grid_owners_v1(uuid)') IS NULL),
  ('de fem har väntat skäl i senaste kvittot', (SELECT count(*) FROM public.audit_logs l CROSS JOIN LATERAL jsonb_array_elements(l.metadata->'decisions') d
    WHERE l.id=(SELECT id FROM public.audit_logs WHERE action='imported_grid_owners_verified' ORDER BY created_at DESC LIMIT 1)
     AND (d->>'edielId' IN ('53100','53200') AND d->>'reason'='certificate' OR d->>'edielId' IN ('44300','44600','52300') AND d->>'reason'='manual_review'))=5),
  ('bara de gamla granskningarna är öppna på de tre', NOT EXISTS(SELECT FROM public.platform_actor_identifiers i JOIN public.grid_owner_verification_reviews v ON v.platform_market_actor_id=i.actor_id
     OR v.grid_owner_id IN (SELECT id FROM public.grid_owners WHERE company_id IS NULL AND platform_market_actor_id=i.actor_id)
    WHERE i.identifier_type='EdielId' AND i.identifier_value IN ('44300','44600','52300') AND v.severity='blocking' AND v.status IN ('open','acknowledged')
     AND (v.issue_type NOT IN ('missing_prodat_route','needs_route') OR v.metadata->'verification_reasons' IS DISTINCT FROM '["missing_prodat_route"]'::jsonb)))
) AS prov(villkor,stammer) ORDER BY villkor;
