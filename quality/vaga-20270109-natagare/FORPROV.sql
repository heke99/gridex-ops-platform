-- Före migreringen. Alla rader ska visa ok. Endast läsning.
SELECT villkor, CASE WHEN stammer THEN 'ok' ELSE 'avviker' END AS resultat FROM (VALUES
  ('nätägarens verifiering är oförändrad', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.ediel_verify_registry_grid_owner_v1(uuid,uuid)'))='e8ed85f3da032e4d1d91848a6569a6d2'),
  ('namnnyckeln är oförändrad', (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.gridex_grid_owner_name_key(text)'))='5f153f65d46dad9aa6b61d21ad558cae'),
  ('nya funktionen finns inte', to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)') IS NULL),
  ('de sexton är fortfarande stoppade i senaste kvittot', (SELECT count(*) FROM public.audit_logs l CROSS JOIN LATERAL jsonb_array_elements(l.metadata->'decisions') d
    WHERE l.id=(SELECT id FROM public.audit_logs WHERE action='imported_grid_owners_verified' ORDER BY created_at DESC LIMIT 1)
     AND d->>'reason' IN ('ambiguous','contact') AND d->>'edielId' IN ('14900','17700','18100','18400','25500','35800','39100','41800','16900','25800','30800','32800','33400','39600','40400','51700'))=16)
) AS prov(villkor,stammer)
UNION ALL
-- Antalet flyttas eller väntar. Noll betyder att inget kundärende berörs.
SELECT 'öppna ärenden, anläggningar och mätpunkter på dubbletterna: '||n, CASE WHEN n=0 THEN 'ok' ELSE 'avviker' END FROM (SELECT (WITH d AS MATERIALIZED (SELECT x.id FROM public.grid_owners x JOIN public.grid_owners g ON g.company_id IS NULL AND g.ediel_id IN ('14900','17700','18100','18400','25500','35800','39100','41800')
      AND public.gridex_grid_owner_name_key(g.name)=public.gridex_grid_owner_name_key(x.name) WHERE x.company_id IS NULL AND x.is_active AND nullif(btrim(x.ediel_id),'') IS NULL)
    SELECT (SELECT count(*) FROM public.supplier_switch_requests WHERE grid_owner_id IN (SELECT id FROM d) AND status NOT IN ('completed','rejected','cancelled_before_start'))
     +(SELECT count(*) FROM public.outbound_requests WHERE grid_owner_id IN (SELECT id FROM d) AND status NOT IN ('cancelled','confirmed','business_response_received','syntax_rejected','application_rejected','functional_rejected'))
     +(SELECT count(*) FROM public.customer_info_requests WHERE grid_owner_id IN (SELECT id FROM d) AND status NOT IN ('completed','cancelled','rejected'))
     +(SELECT count(*) FROM public.grid_owner_information_requests WHERE grid_owner_id IN (SELECT id FROM d) AND status NOT IN ('completed','cancelled'))
     +(SELECT count(*) FROM public.grid_owner_data_requests WHERE grid_owner_id IN (SELECT id FROM d) AND status NOT IN ('received','cancelled'))
     +(SELECT count(*) FROM public.metering_request_cases WHERE grid_owner_id IN (SELECT id FROM d) AND status<>'lost')
     +(SELECT count(*) FROM public.metering_permissions WHERE grid_owner_id IN (SELECT id FROM d) AND status NOT IN ('ended','cancelled','rejected_active','rejected_passive_timeout'))
     +(SELECT count(*) FROM public.website_customer_applications WHERE grid_owner_id IN (SELECT id FROM d) AND status NOT IN ('completed','rejected','cancelled'))
     +(SELECT count(*) FROM public.facility_data_quality_issues WHERE grid_owner_id IN (SELECT id FROM d) AND status NOT IN ('resolved','ignored'))
     +(SELECT count(*) FROM public.communication_routes WHERE grid_owner_id IN (SELECT id FROM d) AND is_active)
     +(SELECT count(*) FROM public.ediel_messages WHERE grid_owner_id IN (SELECT id FROM d) AND status NOT IN ('failed','cancelled','validation_failed','acknowledged','validated'))
     +(SELECT count(*) FROM public.customer_sites WHERE grid_owner_id IN (SELECT id FROM d) AND true)
     +(SELECT count(*) FROM public.metering_points WHERE grid_owner_id IN (SELECT id FROM d) AND true)) AS n) AS oppna
ORDER BY villkor;
