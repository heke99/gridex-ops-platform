-- NY.68, R5.18: listan över bolag som spärren stoppar innehåller varje bolag som spärren faktiskt stoppar.
--
-- Listan tog bara med aktiva bolag med en gällande produktionsroll eller profil. Ett bolag med utgången roll eller profil, med skarp
-- miljö utan roll, eller ett pausat bolag stoppades ändå, utan att administratören hade bekräftat det. Nu avgör samma två
-- funktioner listan och spärren: company_has_production_v1 (är bolaget testmiljö?) och company_new_business_decision_v1 (är rollen godkänd?).
-- Bolagets status räknas inte, för spärren frågar inte efter den.
--
-- Rollerna: elhandlare frågas för varje bolag, eftersom spärren på avtal alltid gör det. Energitjänst frågas när bolaget har, eller
-- har haft, den rollen i produktion. Då prövar spärren dess meddelanden för den rollen.
-- Spärren slås varken på eller av här. Signatur, ägare, rättigheter och search_path är de samma.
SET lock_timeout = '10s';

CREATE OR REPLACE FUNCTION gridex_ediel_readiness.new_business_companies_v1() RETURNS TABLE(company_id uuid, company_name text, actor_role text, decision jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT c.id,c.name,x.role,public.company_new_business_decision_v1(c.id,x.role,'contract_sign') FROM public.companies c
 CROSS JOIN LATERAL (SELECT 'supplier' AS role UNION SELECT gridex_ediel_readiness.new_business_role_v1(t.role_code) FROM public.tenant_actor_roles t WHERE t.company_id=c.id AND t.environment='production') x
 WHERE gridex_ediel_readiness.company_has_production_v1(c.id) AND x.role IS NOT NULL
$$;
