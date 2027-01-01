-- Före migreringen. Alla rader ska visa ok. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('nätägarens verifiering är oförändrad', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.ediel_verify_registry_grid_owner_v1(uuid,uuid)'))='e8ed85f3da032e4d1d91848a6569a6d2'),
  ('namnnyckeln är oförändrad', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.gridex_grid_owner_name_key(text)'))='5f153f65d46dad9aa6b61d21ad558cae'),
  ('nya funktionen finns inte', to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)') IS NULL),
  ('de sexton är fortfarande stoppade i senaste kvittot', (SELECT count(*) FROM public.audit_logs l CROSS JOIN LATERAL jsonb_array_elements(l.metadata->'decisions') d
    WHERE l.id=(SELECT id FROM public.audit_logs WHERE action='imported_grid_owners_verified' ORDER BY created_at DESC LIMIT 1)
     AND d->>'reason' IN ('ambiguous','contact') AND d->>'edielId' IN ('14900','17700','18100','18400','25500','35800','39100','41800','16900','25800','30800','32800','33400','39600','40400','51700'))=16)
) AS prov(villkor,stammer) ORDER BY villkor;
