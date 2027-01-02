-- Före migrering 20270120680780. Alla fyra raderna ska visa ok. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('schemat finns inte redan', to_regnamespace('gridex_grid_owner_address') IS NULL),
  ('uppslagningen har väntat innehåll', md5(pg_get_viewdef('public.grid_owner_manual_contact_candidates_v1'::regclass))='c7a2578ffca1749c8b64f7695a941fd1'),
  ('ägarlarmet har väntat innehåll', (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.gridex_ops_alarm_mail_queue_v1()'::regprocedure)='60f9f0eaee84956da1f6259c50d4f150'),
  ('mejladresserna går att läsa', (SELECT count(*)>0 FROM public.grid_owner_manual_contact_candidates_v1))
) kontroll(villkor,stammer) ORDER BY resultat,villkor;
