-- G2-TLS-KLARTEXT (ägarbeslut 2026-12-10; T 24.A r7 Bil. A.3.2.1): ett
-- PRODAT-affärsmeddelande sänds i klartext över verifierad TLS, med larm, när
-- motparten saknar mottagarcertifikat.
--
-- gridex_transport_exception.stage_v1 (20261208580000) släpper i dag bara
-- kvittenser utan S/MIME i produktion. Denna framåtmigrering lägger till ETT
-- undantag och ändrar inget annat i funktionen. PRODAT släpps i klartext ENDAST
-- när allt detta gäller för meddelandet:
--   * produktion, utgående, bolagets eget meddelande,
--   * routen har minst en profil i bolaget, och varje sådan profil kräver TLS
--     och behöver inte verifieras (verifierad TLS-route),
--   * ingen profil pekar ut ett certifikat (receiver_certificate_id, certificate_id),
--   * mottagaren är känd (profilens receiver_ediel_id, annars meddelandets),
--   * inget mottagarcertifikat finns för mottagaren, varken bolagets eller
--     plattformens delade, oavsett miljö och giltighet (arkiverade och raderade
--     räknas inte),
--   * klartextlarmet är skrivet för just detta meddelande och denna mottagare
--     (gridex_certificate_trust.plaintext_no_certificate_alarms).
-- Okänd mottagare ger aldrig klartext. Finns ett certifikat som inte duger
-- gäller S/MIME-stoppet som förut. UTILTS och övriga affärsmeddelanden behåller
-- S/MIME. Kvittensundantaget är orört.
--
-- Skyddad kropp: funktionen ersätts genom exakt förbild -> exakt efterbild
-- (prosrc-sha256). Ägare, SECURITY DEFINER, search_path, volatilitet, språk,
-- returtyp och ACL kontrolleras oförändrade. Inga data ändras.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION gridex_transport_exception.prodat_plaintext_without_certificate_v1(c uuid, m public.ediel_messages) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT coalesce(
  c IS NOT NULL AND m.id IS NOT NULL AND m.company_id = c
  AND m.direction = 'outbound' AND m.environment = 'production'
  AND upper(btrim(m.message_family, E' \t\r\n\x0B\f')) = 'PRODAT'
  AND m.communication_route_id IS NOT NULL
  AND EXISTS (SELECT FROM public.ediel_route_profiles p WHERE p.company_id = c AND p.communication_route_id = m.communication_route_id)
  AND NOT EXISTS (
   SELECT FROM public.ediel_route_profiles p
    WHERE p.company_id = c AND p.communication_route_id = m.communication_route_id
      AND (p.tls_required IS NOT TRUE
        OR lower(coalesce(btrim(p.transport_security_mode, E' \t\r\n\x0B\f'), '')) = 'needs_verification'
        OR p.receiver_certificate_id IS NOT NULL OR p.certificate_id IS NOT NULL
        OR nullif(btrim(coalesce(p.receiver_ediel_id, m.receiver_ediel_id)), '') IS NULL
        OR EXISTS (SELECT FROM public.ediel_certificates x
             WHERE (x.company_id = c OR (x.company_id IS NULL AND x.scope = 'platform_shared'))
               AND x.usage = 'outbound_recipient'
               AND x.owner_ediel_id = coalesce(p.receiver_ediel_id, m.receiver_ediel_id)
               AND x.purpose IN ('encryption', 'both')
               AND x.status NOT IN ('archived', 'deleted'))
        OR NOT EXISTS (SELECT FROM gridex_certificate_trust.plaintext_no_certificate_alarms a
             WHERE a.company_id = c AND a.message_id = m.id AND a.environment = 'production'
               AND a.receiver_ediel_id = coalesce(p.receiver_ediel_id, m.receiver_ediel_id)
               AND a.message_family = 'PRODAT' AND a.mandatory_tls))
  ), false)
$$;
REVOKE ALL ON FUNCTION gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid, public.ediel_messages) FROM PUBLIC, anon, authenticated, service_role;

-- Exakt förbild -> exakt efterbild. Attributen bevaras genom att
-- pg_get_functiondef körs om; de kontrolleras dessutom efteråt.
CREATE FUNCTION pg_temp.replace_stage_fragment(target regprocedure, pre text, post text, fragment text, replacement text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE body text; def text; acl_before aclitem[]; owner_before oid; sec_before boolean; cfg_before text[]; vol_before "char"; lang_before oid; ret_before oid;
BEGIN
 SELECT prosrc, proacl, proowner, prosecdef, proconfig, provolatile, prolang, prorettype
   INTO body, acl_before, owner_before, sec_before, cfg_before, vol_before, lang_before, ret_before FROM pg_proc WHERE oid = target;
 IF encode(sha256(convert_to(body, 'UTF8')), 'hex') IS DISTINCT FROM pre THEN RAISE EXCEPTION 'prodat_plaintext_stage_unknown_preimage:%', target; END IF;
 IF (length(body) - length(replace(body, fragment, ''))) / length(fragment) <> 1 THEN RAISE EXCEPTION 'prodat_plaintext_stage_unique_fragment_required:%', target; END IF;
 def := pg_get_functiondef(target);
 IF (length(def) - length(replace(def, body, ''))) / length(body) <> 1 THEN RAISE EXCEPTION 'prodat_plaintext_stage_unique_body_required:%', target; END IF;
 EXECUTE replace(def, body, replace(body, fragment, replacement));
 IF NOT EXISTS (SELECT FROM pg_proc WHERE oid = target AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') = post
   AND proacl IS NOT DISTINCT FROM acl_before AND proowner = owner_before AND prosecdef = sec_before
   AND proconfig IS NOT DISTINCT FROM cfg_before AND provolatile = vol_before AND prolang = lang_before AND prorettype = ret_before)
 THEN RAISE EXCEPTION 'prodat_plaintext_stage_unexpected_postimage:%', target; END IF;
END $$;

SELECT pg_temp.replace_stage_fragment(
 'gridex_transport_exception.stage_v1(jsonb,jsonb)'::regprocedure,
 '1b9b070b94b37fb1ca1ba2e951a5dda431f4de38f59f69375f562df8f0cba3f7',
 '0ec5d9a3e219112c90a8e1c3167398c1a86fd251154f7df8326441ee274e8e24',
 $f$    AND NOT (upper(btrim(m.message_family,E' \t\r\n\x0B\f')) IN ('CONTRL','APERAK','UTILTS_ERR')$f$,
 $f$    AND NOT gridex_transport_exception.prodat_plaintext_without_certificate_v1(c,m)
    AND NOT (upper(btrim(m.message_family,E' \t\r\n\x0B\f')) IN ('CONTRL','APERAK','UTILTS_ERR')$f$);
DROP FUNCTION pg_temp.replace_stage_fragment(regprocedure, text, text, text, text);
COMMIT;
