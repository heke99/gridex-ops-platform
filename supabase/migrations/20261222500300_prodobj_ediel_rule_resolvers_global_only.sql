-- r443: prod-objekt. Härdning av Ediels regelupplösare (framåtdefinition).
--
-- Fynd vid granskning av prodkroppen: funktionerna är SECURITY DEFINER och läser
-- public.ediel_message_rules utan bolagsfilter. RLS på tabellen tillåter att en bolagsanvändare
-- med skrivrätt lägger in en egen regel (company_id = eget bolag, gridex_db1_ediel_message_rules_insert).
-- Prodkroppen skulle då välja den bolagsegna regeln som versionsval för ALLA bolag (service_role-
-- anropen i lib/ediel/core/versionRegistry.ts saknar bolag). Registret som koden förutsätter är
-- globalt: adminens regelskrivare (app/admin/ediel/settings/actions.ts) skriver utan company_id
-- och prod har 36 globala och 0 bolagsegna regler (read-only-räkning 2026-12-21), så härdningen
-- ändrar inget utfall i prod i dag.
--
-- Ändring: endast globala regler (r.company_id IS NULL) och search_path 'public', 'pg_temp'
-- (pg_temp sist för SECURITY DEFINER). Signatur, returtyp, STABLE, ägare och ACL
-- (EXECUTE bara service_role) behålls. Exakt prodkropp -> ersätts; redan härdad -> no-op;
-- annat -> RAISE.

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
    RAISE EXCEPTION 'r443_prodobj_resolver_missing: %', v_sig;
  END IF;
    SELECT md5(p.prosrc), p.prosecdef, p.provolatile, coalesce(array_to_string(p.proconfig, ','), ''), l.lanname,
           pg_catalog.pg_get_function_result(p.oid)
      INTO v_src, v_def, v_vol, v_cfg, v_lang, v_ret
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang WHERE p.oid = v_oid;
  IF v_lang = 'sql' AND v_def AND v_vol = 's' AND v_ret = 'TABLE(id uuid, message_family text, message_code text, message_standard text, version_code text, direction text, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean, is_active boolean, valid_from date, valid_to date, notes text)' AND v_src = 'f2f378911c0f7ad9424f8f5ca84014f4' AND v_cfg = 'search_path=public, auth, extensions' THEN
    EXECUTE $ddl$CREATE OR REPLACE FUNCTION public.ediel_resolve_message_rule(p_message_family text, p_message_code text, p_message_standard text DEFAULT 'edifact'::text, p_direction text DEFAULT 'outbound'::text, p_reference_date date DEFAULT CURRENT_DATE)
 RETURNS TABLE(id uuid, message_family text, message_code text, message_standard text, version_code text, direction text, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean, is_active boolean, valid_from date, valid_to date, notes text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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
  where r.company_id is null
    and lower(r.message_family) = lower(p_message_family)
    and (p_message_code is null or p_message_code = '' or lower(r.message_code) = lower(p_message_code))
    and lower(coalesce(r.message_standard, 'edifact')) = lower(coalesce(p_message_standard, 'edifact'))
    and coalesce(r.is_active, true) = true
    and (r.direction = p_direction or r.direction = 'both')
    and (r.valid_from is null or r.valid_from <= p_reference_date)
    and (r.valid_to is null or r.valid_to >= p_reference_date)
  order by r.valid_from desc nulls last, r.valid_to asc nulls last, r.created_at desc nulls last
  limit 1;
$function$$ddl$;
  ELSIF NOT (v_lang = 'sql' AND v_def AND v_vol = 's' AND v_ret = 'TABLE(id uuid, message_family text, message_code text, message_standard text, version_code text, direction text, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean, is_active boolean, valid_from date, valid_to date, notes text)' AND v_src = '0fb44ff3b689c225de5d316854b81d63' AND v_cfg = 'search_path=public, pg_temp') THEN
    RAISE EXCEPTION 'r443_prodobj_resolver_unexpected_definition: % (md5 %, config %)', v_sig, v_src, v_cfg;
  END IF;
  SELECT md5(p.prosrc), coalesce(array_to_string(p.proconfig, ','), '') INTO v_src, v_cfg FROM pg_catalog.pg_proc p WHERE p.oid = v_oid;
  IF v_src <> '0fb44ff3b689c225de5d316854b81d63' OR v_cfg <> 'search_path=public, pg_temp' THEN
    RAISE EXCEPTION 'r443_prodobj_resolver_postcondition_failed: %', v_sig;
  END IF;
    IF pg_catalog.has_function_privilege('anon', v_oid, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'r443_prodobj_resolver_unexpected_acl: %', v_sig;
    END IF;

  v_sig := 'public.ediel_resolve_inbound_message_rules(text,text,text,date)';
  v_oid := pg_catalog.to_regprocedure(v_sig);
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'r443_prodobj_resolver_missing: %', v_sig;
  END IF;
    SELECT md5(p.prosrc), p.prosecdef, p.provolatile, coalesce(array_to_string(p.proconfig, ','), ''), l.lanname,
           pg_catalog.pg_get_function_result(p.oid)
      INTO v_src, v_def, v_vol, v_cfg, v_lang, v_ret
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang WHERE p.oid = v_oid;
  IF v_lang = 'sql' AND v_def AND v_vol = 's' AND v_ret = 'TABLE(id uuid, version_code text, valid_from date, valid_to date, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean)' AND v_src = '5e09f25180dd28032afe334633e28b01' AND v_cfg = 'search_path=public, auth, extensions' THEN
    EXECUTE $ddl$CREATE OR REPLACE FUNCTION public.ediel_resolve_inbound_message_rules(p_message_family text, p_message_code text, p_message_standard text DEFAULT 'edifact'::text, p_reference_date date DEFAULT CURRENT_DATE)
 RETURNS TABLE(id uuid, version_code text, valid_from date, valid_to date, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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
  where r.company_id is null
    and lower(r.message_family) = lower(p_message_family)
    and (p_message_code is null or p_message_code = '' or lower(r.message_code) = lower(p_message_code))
    and lower(coalesce(r.message_standard, 'edifact')) = lower(coalesce(p_message_standard, 'edifact'))
    and coalesce(r.is_active, true) = true
    and (r.direction = 'inbound' or r.direction = 'both')
    and (r.valid_from is null or r.valid_from <= p_reference_date)
  order by r.valid_from desc nulls last, r.valid_to asc nulls last, r.created_at desc nulls last;
$function$$ddl$;
  ELSIF NOT (v_lang = 'sql' AND v_def AND v_vol = 's' AND v_ret = 'TABLE(id uuid, version_code text, valid_from date, valid_to date, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean)' AND v_src = 'f755dfe96e7683ba35baa447b74bb20d' AND v_cfg = 'search_path=public, pg_temp') THEN
    RAISE EXCEPTION 'r443_prodobj_resolver_unexpected_definition: % (md5 %, config %)', v_sig, v_src, v_cfg;
  END IF;
  SELECT md5(p.prosrc), coalesce(array_to_string(p.proconfig, ','), '') INTO v_src, v_cfg FROM pg_catalog.pg_proc p WHERE p.oid = v_oid;
  IF v_src <> 'f755dfe96e7683ba35baa447b74bb20d' OR v_cfg <> 'search_path=public, pg_temp' THEN
    RAISE EXCEPTION 'r443_prodobj_resolver_postcondition_failed: %', v_sig;
  END IF;
    IF pg_catalog.has_function_privilege('anon', v_oid, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'r443_prodobj_resolver_unexpected_acl: %', v_sig;
    END IF;

END
$r443$;

RESET lock_timeout;
