-- R44.3 rad 302 (R25) och J13: vilken nominell löptid ett eget systemcertifikat för PRODAT har.
--
-- Utfärdandet styr, och det framgår inte av certifikatet: notBefore, uppslagstid och spärrlista
-- bevisar inte när det utfärdades. Funktionen väljer därför bara bolagets egna certifikat vars
-- löptid inte är prövad. reviewSystemCertificate avgör när en person har registrerat det
-- styrkta utfärdandet. Bara id lämnas ut; nyckel, P12 och hemlighetsreferens läses inte.
-- Plattformsgemensamma certifikat (company_id NULL) hör inte till något bolag och ingår inte.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE FUNCTION public.gridex_system_certificate_candidates_v1(p_limit integer)
    RETURNS TABLE(company_id uuid, certificate_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT c.company_id, c.id
    FROM public.ediel_certificates c
   WHERE c.company_id IS NOT NULL AND c.usage IN ('inbound_private', 'sender_signing') AND c.status IN ('active', 'renewal_available', 'expiring', 'critical')
     AND c.public_certificate_pem IS NOT NULL AND c.environment IN ('test', 'production')
     AND NOT EXISTS (SELECT FROM public.ediel_rule_reviews r WHERE r.company_id = c.company_id AND r.rule_id = 'J13'
       AND r.subject_type = 'system_certificate' AND split_part(r.subject_key, ':', 1) = c.id::text
       -- Ett nytt certifikat på samma rad prövas för sig.
       AND r.last_reviewed_at >= c.updated_at)
   ORDER BY c.created_at, c.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
$$;
REVOKE ALL ON FUNCTION public.gridex_system_certificate_candidates_v1(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_system_certificate_candidates_v1(integer) TO service_role;
