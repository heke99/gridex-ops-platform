-- r4456 NY.55, C07: vilka bolag som berörs när ett eget Edielcertifikat går ut. Ett bolagseget
-- certifikat berör bolaget. Ett plattformsgemensamt berör varje aktivt bolag med Ediel-id i samma
-- miljö som saknar en egen aktiv brevlåda och därför använder den gemensamma adressen (samma urval
-- som lib/ediel/transport/smtpFromMailbox.ts). Ansvarig är bolagets driftansvariga, null när ingen
-- entydig finns. Bara servern kör funktionen. Inga nycklar eller hemliga referenser lämnas ut.
CREATE FUNCTION public.gridex_certificate_affected_companies_v1(p_certificate_id uuid)
RETURNS TABLE(company_id uuid,company_name text,environment text,responsible_user_id uuid,responsible_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT c.id,c.name,x.environment,r.user_id,coalesce(nullif(btrim(p.full_name),''),p.email)
 FROM public.ediel_certificates x
 JOIN public.companies c ON CASE
  WHEN x.company_id IS NOT NULL THEN c.id=x.company_id
  ELSE x.scope='platform_shared' AND c.status='active' AND c.is_active
   AND EXISTS(SELECT FROM public.tenant_actor_identifiers i WHERE i.company_id=c.id AND i.environment=x.environment
    AND i.identifier_type='EdielId' AND i.valid_from<=now() AND (i.valid_to IS NULL OR i.valid_to>now()))
   AND NOT EXISTS(SELECT FROM public.ediel_mailboxes m WHERE m.company_id=c.id AND m.environment=x.environment
    AND m.is_active AND btrim(m.email_address) ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+$') END
 CROSS JOIN LATERAL (SELECT public.gridex_company_operations_contact_user_v1(c.id,x.environment) user_id) r
 LEFT JOIN public.user_profiles p ON p.id=r.user_id
 WHERE x.id=p_certificate_id AND x.usage IN ('inbound_private','sender_signing')
 ORDER BY c.name,c.id
$$;
REVOKE ALL ON FUNCTION public.gridex_certificate_affected_companies_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_certificate_affected_companies_v1(uuid) TO service_role;
