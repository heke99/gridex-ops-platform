-- r443: prod-objekt. Ediels regelupplösare (grupp om 32, U17/U18) till main med exakt prod-definition.
--
-- lib/ediel/core/versionRegistry.ts:141 och :163 anropar ediel_resolve_message_rule och
-- ediel_resolve_inbound_message_rules via service_role för alla familjer som inte är kanoniska
-- EDIFACT (t.ex. nbs_xml/xml och ai_list, som finns i prods ediel_message_rules), samt i
-- adminsidorna för Ediel-runtime och -inställningar. Main saknar båda funktionerna, så anropen
-- ger PGRST202.
--
-- Prod (läst read-only 2026-12-21): LANGUAGE sql STABLE SECURITY DEFINER,
-- search_path=public, auth, extensions, ägare postgres, EXECUTE endast service_role.
-- md5(prosrc) f2f378911c0f7ad9424f8f5ca84014f4 / 5e09f25180dd28032afe334633e28b01.
--
-- Utfall per funktion:
--   * saknas                                   -> skapas exakt som prod, EXECUTE bara service_role
--   * exakt prod eller den härdade 20261222500300-formen -> no-op
--   * annat                                    -> RAISE r443_prodobj_resolver_unexpected_definition
-- Härdningen (endast globala regler, company_id IS NULL, search_path med pg_temp sist) görs separat
-- i 20261222500300 så att denna fil är en ren no-op i prod.

SET lock_timeout = '5s';

DO $r443$
DECLARE
  v_oid oid;
  v_sig text;
  v_src text;
  v_def boolean;
  v_vol "char";
  v_cfg text;
  v_lang text;
  v_ret text;
BEGIN
  v_sig := 'public.ediel_resolve_message_rule(text,text,text,text,date)';
  v_oid := pg_catalog.to_regprocedure(v_sig);
  IF v_oid IS NULL THEN
    EXECUTE $ddl$CREATE OR REPLACE FUNCTION public.ediel_resolve_message_rule(p_message_family text, p_message_code text, p_message_standard text DEFAULT 'edifact'::text, p_direction text DEFAULT 'outbound'::text, p_reference_date date DEFAULT CURRENT_DATE)
 RETURNS TABLE(id uuid, message_family text, message_code text, message_standard text, version_code text, direction text, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean, is_active boolean, valid_from date, valid_to date, notes text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions'
AS $function$
  select
    r.id,
    r.message_family,
    r.message_code,
    r.message_standard,
    r.version_code,
    r.direction,
    r.requires_contrl,
    r.requires_aperak,
    r.supports_negative_response,
    r.is_active,
    r.valid_from,
    r.valid_to,
    r.notes
  from public.ediel_message_rules r
  where lower(r.message_family) = lower(p_message_family)
    and (p_message_code is null or p_message_code = '' or lower(r.message_code) = lower(p_message_code))
    and lower(coalesce(r.message_standard, 'edifact')) = lower(coalesce(p_message_standard, 'edifact'))
    and coalesce(r.is_active, true) = true
    and (r.direction = p_direction or r.direction = 'both')
    and (r.valid_from is null or r.valid_from <= p_reference_date)
    and (r.valid_to is null or r.valid_to >= p_reference_date)
  order by r.valid_from desc nulls last, r.valid_to asc nulls last, r.created_at desc nulls last
  limit 1;
$function$$ddl$;
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_sig);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
    v_oid := pg_catalog.to_regprocedure(v_sig);
  END IF;
    SELECT md5(p.prosrc), p.prosecdef, p.provolatile, coalesce(array_to_string(p.proconfig, ','), ''), l.lanname,
           pg_catalog.pg_get_function_result(p.oid)
      INTO v_src, v_def, v_vol, v_cfg, v_lang, v_ret
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang WHERE p.oid = v_oid;
  IF NOT (v_lang = 'sql' AND v_def AND v_vol = 's' AND v_ret = 'TABLE(id uuid, message_family text, message_code text, message_standard text, version_code text, direction text, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean, is_active boolean, valid_from date, valid_to date, notes text)'
          AND ((v_src = 'f2f378911c0f7ad9424f8f5ca84014f4' AND v_cfg = 'search_path=public, auth, extensions')
               OR (v_src = '0fb44ff3b689c225de5d316854b81d63' AND v_cfg = 'search_path=public, pg_temp'))) THEN
    RAISE EXCEPTION 'r443_prodobj_resolver_unexpected_definition: % (md5 %, config %)', v_sig, v_src, v_cfg;
  END IF;
    IF pg_catalog.has_function_privilege('anon', v_oid, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'r443_prodobj_resolver_unexpected_acl: %', v_sig;
    END IF;

  v_sig := 'public.ediel_resolve_inbound_message_rules(text,text,text,date)';
  v_oid := pg_catalog.to_regprocedure(v_sig);
  IF v_oid IS NULL THEN
    EXECUTE $ddl$CREATE OR REPLACE FUNCTION public.ediel_resolve_inbound_message_rules(p_message_family text, p_message_code text, p_message_standard text DEFAULT 'edifact'::text, p_reference_date date DEFAULT CURRENT_DATE)
 RETURNS TABLE(id uuid, version_code text, valid_from date, valid_to date, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions'
AS $function$
  select
    r.id,
    r.version_code,
    r.valid_from,
    r.valid_to,
    r.requires_contrl,
    r.requires_aperak,
    r.supports_negative_response
  from public.ediel_message_rules r
  where lower(r.message_family) = lower(p_message_family)
    and (p_message_code is null or p_message_code = '' or lower(r.message_code) = lower(p_message_code))
    and lower(coalesce(r.message_standard, 'edifact')) = lower(coalesce(p_message_standard, 'edifact'))
    and coalesce(r.is_active, true) = true
    and (r.direction = 'inbound' or r.direction = 'both')
    and (r.valid_from is null or r.valid_from <= p_reference_date)
  order by r.valid_from desc nulls last, r.valid_to asc nulls last, r.created_at desc nulls last;
$function$$ddl$;
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_sig);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
    v_oid := pg_catalog.to_regprocedure(v_sig);
  END IF;
    SELECT md5(p.prosrc), p.prosecdef, p.provolatile, coalesce(array_to_string(p.proconfig, ','), ''), l.lanname,
           pg_catalog.pg_get_function_result(p.oid)
      INTO v_src, v_def, v_vol, v_cfg, v_lang, v_ret
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang WHERE p.oid = v_oid;
  IF NOT (v_lang = 'sql' AND v_def AND v_vol = 's' AND v_ret = 'TABLE(id uuid, version_code text, valid_from date, valid_to date, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean)'
          AND ((v_src = '5e09f25180dd28032afe334633e28b01' AND v_cfg = 'search_path=public, auth, extensions')
               OR (v_src = 'f755dfe96e7683ba35baa447b74bb20d' AND v_cfg = 'search_path=public, pg_temp'))) THEN
    RAISE EXCEPTION 'r443_prodobj_resolver_unexpected_definition: % (md5 %, config %)', v_sig, v_src, v_cfg;
  END IF;
    IF pg_catalog.has_function_privilege('anon', v_oid, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'r443_prodobj_resolver_unexpected_acl: %', v_sig;
    END IF;

END
$r443$;

RESET lock_timeout;
