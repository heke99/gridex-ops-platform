-- NY.68, R5.18: listan över bolag som spärren stoppar innehåller varje bolag som spärren faktiskt stoppar.
--
-- Listan tog bara med aktiva bolag med en gällande produktionsroll eller profil. Ett bolag utan roll stoppades ändå, utan att
-- administratören hade bekräftat det. Nu avgör samma två funktioner listan och spärren: company_is_test_v1 (har en superadmin markerat
-- bolaget som testbolag, och saknas spår av produktion?) och company_new_business_decision_v1 (är rollen godkänd?). Bolagets status
-- räknas inte, för spärren frågar inte efter den.
--
-- Rollerna: elhandlare frågas för varje bolag, eftersom spärren på elavtal alltid gör det. Energitjänst frågas när bolaget har, eller
-- har haft, den rollen i produktion eller en portalstatus för den. Då prövar spärren dess meddelanden för den rollen.
-- Spärren slås varken på eller av här. Signatur, ägare, rättigheter och search_path är de samma.
SET lock_timeout = '10s';

CREATE OR REPLACE FUNCTION gridex_ediel_readiness.new_business_companies_v1() RETURNS TABLE(company_id uuid, company_name text, actor_role text, decision jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT c.id,c.name,x.role,public.company_new_business_decision_v1(c.id,x.role,'contract_sign') FROM public.companies c
 CROSS JOIN LATERAL (SELECT 'supplier' AS role UNION SELECT gridex_ediel_readiness.new_business_role_v1(t.role_code) FROM public.tenant_actor_roles t WHERE t.company_id=c.id AND t.environment='production'
  UNION SELECT gridex_ediel_readiness.new_business_role_v1(coalesce(nullif(btrim(a.role),''),a.actor_role)) FROM public.ediel_actor_settings a WHERE a.company_id=c.id AND a.environment='production'
  UNION SELECT gridex_ediel_readiness.new_business_role_v1(r.actor_role) FROM public.ediel_agt_readiness r WHERE r.company_id=c.id AND r.portal_status IS NOT NULL) x
 WHERE NOT gridex_ediel_readiness.company_is_test_v1(c.id) AND x.role IS NOT NULL
$$;
