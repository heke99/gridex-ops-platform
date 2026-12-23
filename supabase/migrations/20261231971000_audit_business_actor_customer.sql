-- Ändringshistoriken för bolagsanvändare (/admin/audit) ska svara på "vem gjorde det"
-- och "vilken kund gällde det". Vyn läses bara av service_role och filtreras på
-- company_id i appen. De sju befintliga kolumnerna behålls oförändrade och i samma
-- ordning; fyra kolumner läggs till sist.
--
-- actor_label:
--   * ingen aktör eller känt systemkonto (lib/auth/systemAccounts.ts) -> 'Systemet'
--   * aktören har ett medlemskap (oavsett status) i händelsens bolag -> namn eller e-post
--   * aktiv plattformsadministratör (canonical_actor_is_platform_admin) -> 'Gridex'
--   * annars -> 'Extern användare'
--   Namn eller e-post visas aldrig för någon som saknar medlemskap i händelsens bolag.
--
-- customer_*: bara när entity_id är ett UUID. Kunden, ärendet, avtalet och anläggningen
-- måste höra till händelsens bolag; annars blir kunden tom. metadata->>'customer_id'
-- används som reserv när den berörda uppgiften inte pekar ut någon kund.
CREATE OR REPLACE VIEW public.gridex_audit_business_v WITH (security_invoker=true) AS
SELECT a.id,a.company_id,a.created_at,
  action.key AS action_filter,entity.key AS entity_filter,
  COALESCE(action.label,'Händelse registrerad') AS action_label,
  COALESCE(entity.label,'Verksamhetsuppgift') AS entity_label,
  CASE
    WHEN a.actor_user_id IS NULL
      OR a.actor_user_id IN (
        '7e5e0000-0000-4000-8000-00000000d0a1'::uuid,
        '7e5e0000-0000-4000-8000-00000000c71a'::uuid
      ) THEN 'Systemet'
    WHEN member.user_id IS NOT NULL THEN COALESCE(member.display_name,'Användare i bolaget')
    WHEN public.canonical_actor_is_platform_admin(a.actor_user_id) IS TRUE THEN 'Gridex'
    ELSE 'Extern användare'
  END AS actor_label,
  c.id AS customer_id,
  c.customer_number AS customer_number,
  CASE WHEN c.id IS NOT NULL THEN COALESCE(
    NULLIF(btrim(c.full_name),''),
    NULLIF(btrim(c.company_name),''),
    NULLIF(btrim(concat_ws(' ',c.first_name,c.last_name)),''),
    NULLIF(btrim(c.name),''),
    'Namnlös kund'
  ) END AS customer_label
FROM public.audit_logs a
LEFT JOIN (VALUES
  ('customer_created_from_import','Kund registrerad från import'),
  ('customer_case_registered','Kundärende registrerat'),
  ('withdrawal_registered','Ånger registrerad'),
  ('customer.created','Kund registrerad'),
  ('customer.updated','Kunduppgifter uppdaterade'),
  ('customer.archived','Kund arkiverad'),
  ('customer_case.created','Kundärende registrerat'),
  ('customer_contract.created','Kundavtal skapat'),
  ('power_of_attorney.created','Fullmakt registrerad')
) AS action(key,label) ON action.key=a.action
LEFT JOIN (VALUES
  ('customer','Kund'),
  ('customer_case','Kundärende'),
  ('customer_contract','Kundavtal'),
  ('customer_site','Anläggning'),
  ('site','Anläggning'),
  ('metering_point','Mätpunkt'),
  ('powers_of_attorney','Fullmakt'),
  ('power_of_attorney','Fullmakt'),
  ('supplier_switch_request','Leveransärende'),
  ('billing_underlay','Faktureringsunderlag'),
  ('customer_invoice','Faktura'),
  ('customer_info_request','Uppgiftsbegäran')
) AS entity(key,label) ON entity.key=a.entity_type
LEFT JOIN LATERAL (
  SELECT m.user_id,
    COALESCE(NULLIF(btrim(p.full_name),''),NULLIF(btrim(p.email),'')) AS display_name
  FROM public.company_memberships m
  LEFT JOIN public.user_profiles p ON p.id=m.user_id
  WHERE m.company_id=a.company_id AND m.user_id=a.actor_user_id
  ORDER BY m.created_at DESC
  LIMIT 1
) AS member ON true
-- CASE skyddar typomvandlingen: ett entity_id som inte är ett UUID ger NULL, inget fel.
CROSS JOIN LATERAL (
  SELECT
    CASE WHEN a.entity_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN a.entity_id::uuid END AS entity_uuid,
    CASE WHEN (a.metadata->>'customer_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN (a.metadata->>'customer_id')::uuid END AS metadata_customer_uuid
) AS ref
LEFT JOIN public.customer_cases cc
  ON a.entity_type='customer_case' AND cc.id=ref.entity_uuid AND cc.company_id=a.company_id
LEFT JOIN public.customer_contracts ct
  ON a.entity_type='customer_contract' AND ct.id=ref.entity_uuid AND ct.company_id=a.company_id
LEFT JOIN public.customer_sites cs
  ON a.entity_type='customer_site' AND cs.id=ref.entity_uuid AND cs.company_id=a.company_id
LEFT JOIN public.customers c
  ON c.company_id=a.company_id
  AND c.id=COALESCE(
    CASE WHEN a.entity_type='customer' THEN ref.entity_uuid END,
    cc.customer_id,ct.customer_id,cs.customer_id,
    ref.metadata_customer_uuid
  )
WHERE a.company_id IS NOT NULL;

REVOKE ALL ON TABLE public.gridex_audit_business_v FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.gridex_audit_business_v TO service_role;
