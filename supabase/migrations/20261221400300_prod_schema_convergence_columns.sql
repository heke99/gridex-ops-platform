-- Prod-konvergens mot main (kolumners NOT NULL och DEFAULT (typbyten ingår inte)).
--
-- Produktion (Gridex Ops Dev) har glidit från main; staging och en ren replay har redan
-- mains definitioner. Varje objekt nedan klassificeras först:
--   * katalogen är redan main (eller dokumenterat mål)        -> no-op
--   * katalogen är exakt den förväntade prodavvikelsen         -> åtgärdas
--     (jämförs mot den read-only-avläsning av prod som gjordes 2026-12-21; för
--      definitioner längre än 200 tecken jämförs de första 200 tecknen)
--   * något annat                                             -> hela migreringen stoppas
-- Ny eller skärpt constraint kräver att befintliga rader redan uppfyller den (räknas,
-- annars stopp). Ingen data ändras. Efter åtgärd verifieras varje objekt mot main.
-- Objekt per typ: col-exact=200

CREATE OR REPLACE FUNCTION pg_temp.gridex_prod_conv_repr(p_kind text, p_sch text, p_rel text, p_obj text, p_canon boolean)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO public, extensions
AS $repr$
DECLARE
  v_rel oid;
  v_out text;
BEGIN
  IF p_kind = 'fgr' THEN
    SELECT coalesce(string_agg(g, ',' ORDER BY g COLLATE "C"), '') INTO v_out
      FROM (SELECT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END) || ':' || a.privilege_type AS g
              FROM pg_catalog.pg_proc p,
                   LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
             WHERE p.oid = pg_catalog.to_regprocedure(p_rel)
               AND a.grantee <> p.proowner
               AND (a.grantee = 0 OR pg_catalog.pg_get_userbyid(a.grantee) NOT IN ('postgres', 'supabase_admin'))) z
     WHERE pg_catalog.to_regprocedure(p_rel) IS NOT NULL;
    IF pg_catalog.to_regprocedure(p_rel) IS NULL THEN RETURN NULL; END IF;
    RETURN v_out;
  END IF;

  IF p_kind = 'fn' THEN
    IF pg_catalog.to_regprocedure(p_rel) IS NULL THEN RETURN NULL; END IF;
    RETURN md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(p_rel)));
  END IF;

  SELECT c.oid INTO v_rel FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = p_sch AND c.relname = p_rel;
  IF v_rel IS NULL THEN RETURN NULL; END IF;

  IF p_kind = 'col' THEN
    SELECT concat_ws('|', pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull,
                     coalesce(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid, true), ''), a.attidentity, a.attgenerated)
      INTO v_out
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
     WHERE a.attrelid = v_rel AND a.attname = p_obj AND a.attnum > 0 AND NOT a.attisdropped;
  ELSIF p_kind = 'con' THEN
    SELECT concat_ws('|', con.contype, pg_catalog.pg_get_constraintdef(con.oid, true), con.convalidated) INTO v_out
      FROM pg_catalog.pg_constraint con WHERE con.conrelid = v_rel AND con.conname = p_obj;
  ELSIF p_kind = 'idx' THEN
    SELECT pg_catalog.pg_get_indexdef(i.indexrelid) INTO v_out
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
     WHERE i.indrelid = v_rel AND ic.relname = p_obj;
  ELSIF p_kind = 'trg' THEN
    SELECT pg_catalog.pg_get_triggerdef(t.oid, true) || '|' || t.tgenabled::text INTO v_out
      FROM pg_catalog.pg_trigger t WHERE t.tgrelid = v_rel AND t.tgname = p_obj AND NOT t.tgisinternal;
  ELSIF p_kind IN ('pol', 'polw') THEN
    SELECT concat_ws('|', p.polcmd, p.polpermissive,
                     coalesce(pg_catalog.pg_get_expr(p.polqual, p.polrelid, true), ''),
                     coalesce(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid, true), ''),
                     CASE WHEN p_canon THEN
                       (SELECT string_agg(rn, ',' ORDER BY rn COLLATE "C") FROM
                          (SELECT CASE WHEN x = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x) END AS rn
                             FROM unnest(p.polroles) x) rr)
                     ELSE
                       (SELECT string_agg(CASE WHEN x = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x) END, ',' ORDER BY 1)
                          FROM unnest(p.polroles) x)
                     END)
      INTO v_out
      FROM pg_catalog.pg_policy p WHERE p.polrelid = v_rel AND p.polname = p_obj;
  ELSIF p_kind = 'rgr' THEN
    SELECT CASE WHEN p_canon THEN
             coalesce((SELECT string_agg(g, ',' ORDER BY g COLLATE "C") FROM
               (SELECT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END) || ':' || a.privilege_type AS g
                  FROM pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
                 WHERE a.grantee <> c.relowner AND pg_catalog.pg_get_userbyid(a.grantee) NOT IN ('postgres', 'supabase_admin')) z), '')
           ELSE
             coalesce((SELECT string_agg(g, ',' ORDER BY g) FROM
               (SELECT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END) || ':' || a.privilege_type AS g
                  FROM pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
                 WHERE a.grantee <> c.relowner AND pg_catalog.pg_get_userbyid(a.grantee) NOT IN ('postgres', 'supabase_admin')) z), '')
           END INTO v_out
      FROM pg_catalog.pg_class c WHERE c.oid = v_rel;
  ELSE
    RAISE EXCEPTION 'prod_schema_convergence_unknown_kind: %', p_kind;
  END IF;
  RETURN v_out;
END
$repr$;

DO $conv$
DECLARE
  v_items text[] := ARRAY[
    ARRAY[$q$col$q$, $q$public$q$, $q$auth_email_events$q$, $q$event_type$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$exact$q$, $q$text|f|||$q$, $q$ALTER TABLE public.auth_email_events ALTER COLUMN event_type SET NOT NULL$q$, $q$SELECT count(*) FROM public.auth_email_events WHERE event_type IS NULL$q$, $q$col:public.auth_email_events.event_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$auth_email_events$q$, $q$source$q$, $q$b92daf4726b1a472726f966248447faf$q$, $q$b92daf4726b1a472726f966248447faf$q$, $q$exact$q$, $q$text|f|'app'::text||$q$, $q$ALTER TABLE public.auth_email_events ALTER COLUMN source SET NOT NULL
;;
ALTER TABLE public.auth_email_events ALTER COLUMN source SET DEFAULT 'application'::text$q$, $q$SELECT count(*) FROM public.auth_email_events WHERE source IS NULL$q$, $q$col:public.auth_email_events.source$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$auth_email_events$q$, $q$status$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$exact$q$, $q$text|t|'sent'::text||$q$, $q$ALTER TABLE public.auth_email_events ALTER COLUMN status DROP DEFAULT$q$, NULL, $q$col:public.auth_email_events.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$billing_export_run_items$q$, $q$billing_level$q$, $q$ca06f05030e175ef29808aedecf18d34$q$, $q$ca06f05030e175ef29808aedecf18d34$q$, $q$exact$q$, $q$text|f|||$q$, $q$ALTER TABLE public.billing_export_run_items ALTER COLUMN billing_level SET NOT NULL
;;
ALTER TABLE public.billing_export_run_items ALTER COLUMN billing_level SET DEFAULT 'customer'::text$q$, $q$SELECT count(*) FROM public.billing_export_run_items WHERE billing_level IS NULL$q$, $q$col:public.billing_export_run_items.billing_level$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$billing_export_run_items$q$, $q$pricing_line_items$q$, $q$d128466e1521315f55ea541343035b7c$q$, $q$d128466e1521315f55ea541343035b7c$q$, $q$exact$q$, $q$jsonb|f|'[]'::jsonb||$q$, $q$ALTER TABLE public.billing_export_run_items ALTER COLUMN pricing_line_items SET NOT NULL$q$, $q$SELECT count(*) FROM public.billing_export_run_items WHERE pricing_line_items IS NULL$q$, $q$col:public.billing_export_run_items.pricing_line_items$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$billing_provider_webhook_events$q$, $q$environment$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$exact$q$, $q$text|f|||$q$, $q$ALTER TABLE public.billing_provider_webhook_events ALTER COLUMN environment SET NOT NULL$q$, $q$SELECT count(*) FROM public.billing_provider_webhook_events WHERE environment IS NULL$q$, $q$col:public.billing_provider_webhook_events.environment$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$billing_underlays$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.billing_underlays ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.billing_underlays.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$billing_underlays$q$, $q$pricing_snapshot$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.billing_underlays ALTER COLUMN pricing_snapshot SET NOT NULL$q$, $q$SELECT count(*) FROM public.billing_underlays WHERE pricing_snapshot IS NULL$q$, $q$col:public.billing_underlays.pricing_snapshot$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$billing_underlays$q$, $q$readiness_status$q$, $q$e142689ac36cf782c0934e390c5d590a$q$, $q$e142689ac36cf782c0934e390c5d590a$q$, $q$exact$q$, $q$text|t|'not_checked'::text||$q$, $q$ALTER TABLE public.billing_underlays ALTER COLUMN readiness_status DROP NOT NULL$q$, NULL, $q$col:public.billing_underlays.readiness_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$billing_underlays$q$, $q$source_system$q$, $q$fed091e813bea8c57da1d20bd8df58e2$q$, $q$fed091e813bea8c57da1d20bd8df58e2$q$, $q$exact$q$, $q$text|t|'grid_owner'::text||$q$, $q$ALTER TABLE public.billing_underlays ALTER COLUMN source_system SET DEFAULT 'manual'::text$q$, NULL, $q$col:public.billing_underlays.source_system$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$communication_log_events$q$, $q$id$q$, $q$d4d97ecf059d58c0f231d05601cdd891$q$, $q$d4d97ecf059d58c0f231d05601cdd891$q$, $q$exact$q$, $q$uuid|t|extensions.gen_random_uuid()||$q$, $q$ALTER TABLE public.communication_log_events ALTER COLUMN id SET DEFAULT gen_random_uuid()$q$, NULL, $q$col:public.communication_log_events.id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$communication_routes$q$, $q$route_scope$q$, $q$22f2d5383542e3e9430d4c95006f780c$q$, $q$22f2d5383542e3e9430d4c95006f780c$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.communication_routes ALTER COLUMN route_scope SET DEFAULT 'supplier_switch'::text$q$, NULL, $q$col:public.communication_routes.route_scope$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$communication_routes$q$, $q$route_type$q$, $q$345ce34e4d301bf694f4b896751dfc13$q$, $q$345ce34e4d301bf694f4b896751dfc13$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.communication_routes ALTER COLUMN route_type SET DEFAULT 'ediel_partner'::text$q$, NULL, $q$col:public.communication_routes.route_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$communication_routes$q$, $q$target_system$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.communication_routes ALTER COLUMN target_system DROP NOT NULL$q$, NULL, $q$col:public.communication_routes.target_system$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$companies$q$, $q$default_environment$q$, $q$480a467aaca615257e206b29502ccae7$q$, $q$480a467aaca615257e206b29502ccae7$q$, $q$exact$q$, $q$text|f|'test'::text||$q$, $q$ALTER TABLE public.companies ALTER COLUMN default_environment SET NOT NULL$q$, $q$SELECT count(*) FROM public.companies WHERE default_environment IS NULL$q$, $q$col:public.companies.default_environment$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$companies$q$, $q$is_active$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$exact$q$, $q$boolean|f|true||$q$, $q$ALTER TABLE public.companies ALTER COLUMN is_active SET NOT NULL$q$, $q$SELECT count(*) FROM public.companies WHERE is_active IS NULL$q$, $q$col:public.companies.is_active$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$companies$q$, $q$is_paused$q$, $q$903c26643c3a2cfb463dc8611dab1f57$q$, $q$903c26643c3a2cfb463dc8611dab1f57$q$, $q$exact$q$, $q$boolean|f|false||$q$, $q$ALTER TABLE public.companies ALTER COLUMN is_paused SET NOT NULL$q$, $q$SELECT count(*) FROM public.companies WHERE is_paused IS NULL$q$, $q$col:public.companies.is_paused$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_invitations$q$, $q$membership_role$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'member'::text||$q$, $q$ALTER TABLE public.company_invitations ALTER COLUMN membership_role DROP NOT NULL
;;
ALTER TABLE public.company_invitations ALTER COLUMN membership_role DROP DEFAULT$q$, NULL, $q$col:public.company_invitations.membership_role$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_invitations$q$, $q$token$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|gen_random_uuid()||$q$, $q$ALTER TABLE public.company_invitations ALTER COLUMN token DROP NOT NULL
;;
ALTER TABLE public.company_invitations ALTER COLUMN token DROP DEFAULT$q$, NULL, $q$col:public.company_invitations.token$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_invitations$q$, $q$updated_at$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$exact$q$, $q$timestamp with time zone|f|now()||$q$, $q$ALTER TABLE public.company_invitations ALTER COLUMN updated_at SET NOT NULL$q$, $q$SELECT count(*) FROM public.company_invitations WHERE updated_at IS NULL$q$, $q$col:public.company_invitations.updated_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_memberships$q$, $q$created_at$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$exact$q$, $q$timestamp with time zone|f|now()||$q$, $q$ALTER TABLE public.company_memberships ALTER COLUMN created_at SET NOT NULL$q$, $q$SELECT count(*) FROM public.company_memberships WHERE created_at IS NULL$q$, $q$col:public.company_memberships.created_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_memberships$q$, $q$invited_at$q$, $q$d2d37513e8675002ba63713004be9612$q$, $q$d2d37513e8675002ba63713004be9612$q$, $q$exact$q$, $q$timestamp with time zone|t|now()||$q$, $q$ALTER TABLE public.company_memberships ALTER COLUMN invited_at DROP NOT NULL
;;
ALTER TABLE public.company_memberships ALTER COLUMN invited_at DROP DEFAULT$q$, NULL, $q$col:public.company_memberships.invited_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_memberships$q$, $q$is_active$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$exact$q$, $q$boolean|f|true||$q$, $q$ALTER TABLE public.company_memberships ALTER COLUMN is_active SET NOT NULL$q$, $q$SELECT count(*) FROM public.company_memberships WHERE is_active IS NULL$q$, $q$col:public.company_memberships.is_active$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_memberships$q$, $q$membership_role$q$, $q$f1d5bcdfb6aa3a123d3a9d449f280211$q$, $q$f1d5bcdfb6aa3a123d3a9d449f280211$q$, $q$exact$q$, $q$text|t|'member'::text||$q$, $q$ALTER TABLE public.company_memberships ALTER COLUMN membership_role DROP NOT NULL$q$, NULL, $q$col:public.company_memberships.membership_role$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_memberships$q$, $q$metadata$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$exact$q$, $q$jsonb|t|'{}'::jsonb||$q$, $q$ALTER TABLE public.company_memberships ALTER COLUMN metadata DROP NOT NULL$q$, NULL, $q$col:public.company_memberships.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_memberships$q$, $q$updated_at$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$exact$q$, $q$timestamp with time zone|f|now()||$q$, $q$ALTER TABLE public.company_memberships ALTER COLUMN updated_at SET NOT NULL$q$, $q$SELECT count(*) FROM public.company_memberships WHERE updated_at IS NULL$q$, $q$col:public.company_memberships.updated_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$company_onboarding_tasks$q$, $q$id$q$, $q$d4d97ecf059d58c0f231d05601cdd891$q$, $q$d4d97ecf059d58c0f231d05601cdd891$q$, $q$exact$q$, $q$uuid|t|extensions.gen_random_uuid()||$q$, $q$ALTER TABLE public.company_onboarding_tasks ALTER COLUMN id SET DEFAULT gen_random_uuid()$q$, NULL, $q$col:public.company_onboarding_tasks.id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offer_versions$q$, $q$company_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.contract_offer_versions ALTER COLUMN company_id DROP NOT NULL$q$, NULL, $q$col:public.contract_offer_versions.company_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offer_versions$q$, $q$version_number$q$, $q$0ff26b94af3e270d31050d6db6c927a4$q$, $q$0ff26b94af3e270d31050d6db6c927a4$q$, $q$exact$q$, $q$integer|t|||$q$, $q$ALTER TABLE public.contract_offer_versions ALTER COLUMN version_number SET DEFAULT 1$q$, NULL, $q$col:public.contract_offer_versions.version_number$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offers$q$, $q$campaign_version$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'v1'::text||$q$, $q$ALTER TABLE public.contract_offers ALTER COLUMN campaign_version DROP DEFAULT$q$, NULL, $q$col:public.contract_offers.campaign_version$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offers$q$, $q$contract_type$q$, $q$09c167305dcbc11548815d59926f48b2$q$, $q$09c167305dcbc11548815d59926f48b2$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.contract_offers ALTER COLUMN contract_type SET DEFAULT 'variable_monthly'::text$q$, NULL, $q$col:public.contract_offers.contract_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offers$q$, $q$is_active$q$, $q$903c26643c3a2cfb463dc8611dab1f57$q$, $q$903c26643c3a2cfb463dc8611dab1f57$q$, $q$exact$q$, $q$boolean|t|true||$q$, $q$ALTER TABLE public.contract_offers ALTER COLUMN is_active SET DEFAULT false$q$, NULL, $q$col:public.contract_offers.is_active$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offers$q$, $q$offer_version$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'v1'::text||$q$, $q$ALTER TABLE public.contract_offers ALTER COLUMN offer_version DROP NOT NULL
;;
ALTER TABLE public.contract_offers ALTER COLUMN offer_version DROP DEFAULT$q$, NULL, $q$col:public.contract_offers.offer_version$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offers$q$, $q$price_version$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'v1'::text||$q$, $q$ALTER TABLE public.contract_offers ALTER COLUMN price_version DROP DEFAULT$q$, NULL, $q$col:public.contract_offers.price_version$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offers$q$, $q$slug$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.contract_offers ALTER COLUMN slug DROP NOT NULL$q$, NULL, $q$col:public.contract_offers.slug$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offers$q$, $q$terms_version$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'v1'::text||$q$, $q$ALTER TABLE public.contract_offers ALTER COLUMN terms_version DROP DEFAULT$q$, NULL, $q$col:public.contract_offers.terms_version$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offers$q$, $q$vat_rate$q$, $q$be52555749816ae19ad85c04a618595a$q$, $q$be52555749816ae19ad85c04a618595a$q$, $q$exact$q$, $q$numeric|f|0.25||$q$, $q$ALTER TABLE public.contract_offers ALTER COLUMN vat_rate SET DEFAULT 25$q$, NULL, $q$col:public.contract_offers.vat_rate$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$contract_offers$q$, $q$version_snapshot$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$exact$q$, $q$jsonb|t|'{}'::jsonb||$q$, $q$ALTER TABLE public.contract_offers ALTER COLUMN version_snapshot DROP NOT NULL$q$, NULL, $q$col:public.contract_offers.version_snapshot$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_addresses$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_addresses ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_addresses.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_addresses$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.customer_addresses ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.customer_addresses WHERE metadata IS NULL$q$, $q$col:public.customer_addresses.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_addresses$q$, $q$street_1$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_addresses ALTER COLUMN street_1 DROP NOT NULL$q$, NULL, $q$col:public.customer_addresses.street_1$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_addresses$q$, $q$type$q$, $q$ac88472ae37253a7db8abe7ca27c9661$q$, $q$ac88472ae37253a7db8abe7ca27c9661$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_addresses ALTER COLUMN type SET DEFAULT 'registered'::text$q$, NULL, $q$col:public.customer_addresses.type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_addresses$q$, $q$updated_at$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$exact$q$, $q$timestamp with time zone|f|now()||$q$, $q$ALTER TABLE public.customer_addresses ALTER COLUMN updated_at SET NOT NULL$q$, $q$SELECT count(*) FROM public.customer_addresses WHERE updated_at IS NULL$q$, $q$col:public.customer_addresses.updated_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_authorization_documents$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_authorization_documents ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_authorization_documents.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_authorization_documents$q$, $q$document_type$q$, $q$57ce9bf5f2e1c611e24223f1b86c2410$q$, $q$57ce9bf5f2e1c611e24223f1b86c2410$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_authorization_documents ALTER COLUMN document_type SET DEFAULT 'power_of_attorney'::text$q$, NULL, $q$col:public.customer_authorization_documents.document_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_authorization_documents$q$, $q$file_path$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_authorization_documents ALTER COLUMN file_path DROP NOT NULL$q$, NULL, $q$col:public.customer_authorization_documents.file_path$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_authorization_documents$q$, $q$storage_bucket$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'customer-documents'::text||$q$, $q$ALTER TABLE public.customer_authorization_documents ALTER COLUMN storage_bucket DROP DEFAULT$q$, NULL, $q$col:public.customer_authorization_documents.storage_bucket$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contacts$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_contacts ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_contacts.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contacts$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.customer_contacts ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.customer_contacts WHERE metadata IS NULL$q$, $q$col:public.customer_contacts.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contacts$q$, $q$type$q$, $q$41c2f83eb91790e1dfc845b7931087f3$q$, $q$41c2f83eb91790e1dfc845b7931087f3$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_contacts ALTER COLUMN type SET DEFAULT 'primary'::text$q$, NULL, $q$col:public.customer_contacts.type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contacts$q$, $q$updated_at$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$exact$q$, $q$timestamp with time zone|f|now()||$q$, $q$ALTER TABLE public.customer_contacts ALTER COLUMN updated_at SET NOT NULL$q$, $q$SELECT count(*) FROM public.customer_contacts WHERE updated_at IS NULL$q$, $q$col:public.customer_contacts.updated_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contract_events$q$, $q$customer_contract_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_contract_events ALTER COLUMN customer_contract_id DROP NOT NULL$q$, NULL, $q$col:public.customer_contract_events.customer_contract_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contract_events$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_contract_events ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_contract_events.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contract_events$q$, $q$metadata$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$exact$q$, $q$jsonb|f|||$q$, $q$ALTER TABLE public.customer_contract_events ALTER COLUMN metadata SET DEFAULT '{}'::jsonb$q$, NULL, $q$col:public.customer_contract_events.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$billing_address_same_as_site$q$, $q$d6c982b1b5f09f57c27701520dd155c4$q$, $q$d6c982b1b5f09f57c27701520dd155c4$q$, $q$exact$q$, $q$boolean|t|false||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN billing_address_same_as_site DROP NOT NULL
;;
ALTER TABLE public.customer_contracts ALTER COLUMN billing_address_same_as_site SET DEFAULT true$q$, NULL, $q$col:public.customer_contracts.billing_address_same_as_site$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$billing_country$q$, $q$f3bb2181574f120eebeab873d2bae5fd$q$, $q$f3bb2181574f120eebeab873d2bae5fd$q$, $q$exact$q$, $q$text|t|'SE'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN billing_country DROP NOT NULL$q$, NULL, $q$col:public.customer_contracts.billing_country$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$billing_level$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'customer'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN billing_level DROP NOT NULL
;;
ALTER TABLE public.customer_contracts ALTER COLUMN billing_level DROP DEFAULT$q$, NULL, $q$col:public.customer_contracts.billing_level$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$billing_ready_status$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'not_checked'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN billing_ready_status DROP DEFAULT$q$, NULL, $q$col:public.customer_contracts.billing_ready_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$campaign_version$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'v1'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN campaign_version DROP DEFAULT$q$, NULL, $q$col:public.customer_contracts.campaign_version$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$consolidated_invoice$q$, $q$72da0dbeceea4d99f6d914fdcdbb32a6$q$, $q$72da0dbeceea4d99f6d914fdcdbb32a6$q$, $q$exact$q$, $q$boolean|t|false||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN consolidated_invoice DROP NOT NULL$q$, NULL, $q$col:public.customer_contracts.consolidated_invoice$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$contract_name$q$, $q$59675c01206369df18b101c2952824a8$q$, $q$59675c01206369df18b101c2952824a8$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN contract_name SET DEFAULT 'Elavtal'::text$q$, NULL, $q$col:public.customer_contracts.contract_name$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$contract_type$q$, $q$09c167305dcbc11548815d59926f48b2$q$, $q$09c167305dcbc11548815d59926f48b2$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN contract_type SET DEFAULT 'variable_monthly'::text$q$, NULL, $q$col:public.customer_contracts.contract_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$contract_version$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'v1'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN contract_version DROP NOT NULL
;;
ALTER TABLE public.customer_contracts ALTER COLUMN contract_version DROP DEFAULT$q$, NULL, $q$col:public.customer_contracts.contract_version$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_contracts.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$green_fee_mode$q$, $q$5d2981b6216a78caf166e78bcf6f8571$q$, $q$5d2981b6216a78caf166e78bcf6f8571$q$, $q$exact$q$, $q$text|t|'none'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN green_fee_mode DROP NOT NULL$q$, NULL, $q$col:public.customer_contracts.green_fee_mode$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$optional_fee_lines$q$, $q$60813d92fb3d88ea6dbd15bcf419704b$q$, $q$60813d92fb3d88ea6dbd15bcf419704b$q$, $q$exact$q$, $q$jsonb|t|'[]'::jsonb||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN optional_fee_lines DROP NOT NULL$q$, NULL, $q$col:public.customer_contracts.optional_fee_lines$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$price_version$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'v1'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN price_version DROP DEFAULT$q$, NULL, $q$col:public.customer_contracts.price_version$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$source_type$q$, $q$eb6a00c36fae6611af93f75535369596$q$, $q$eb6a00c36fae6611af93f75535369596$q$, $q$exact$q$, $q$text|t|'catalog'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN source_type SET DEFAULT 'manual_override'::text$q$, NULL, $q$col:public.customer_contracts.source_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$start_status$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'start_date_missing'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN start_status DROP NOT NULL
;;
ALTER TABLE public.customer_contracts ALTER COLUMN start_status DROP DEFAULT$q$, NULL, $q$col:public.customer_contracts.start_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$terms_version$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'v1'::text||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN terms_version DROP DEFAULT$q$, NULL, $q$col:public.customer_contracts.terms_version$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_contracts$q$, $q$version_snapshot$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$exact$q$, $q$jsonb|t|'{}'::jsonb||$q$, $q$ALTER TABLE public.customer_contracts ALTER COLUMN version_snapshot DROP NOT NULL$q$, NULL, $q$col:public.customer_contracts.version_snapshot$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_documents$q$, $q$status$q$, $q$98081b0cdffea5171de2810ecee2d709$q$, $q$98081b0cdffea5171de2810ecee2d709$q$, $q$exact$q$, $q$text|t|'uploaded'::text||$q$, $q$ALTER TABLE public.customer_documents ALTER COLUMN status SET DEFAULT 'available'::text$q$, NULL, $q$col:public.customer_documents.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_internal_notes$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_internal_notes ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_internal_notes.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_internal_notes$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.customer_internal_notes ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.customer_internal_notes WHERE metadata IS NULL$q$, $q$col:public.customer_internal_notes.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_invoice_documents$q$, $q$invoice_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_invoice_documents ALTER COLUMN invoice_id DROP NOT NULL$q$, NULL, $q$col:public.customer_invoice_documents.invoice_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_invoice_lines$q$, $q$description$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_invoice_lines ALTER COLUMN description DROP NOT NULL$q$, NULL, $q$col:public.customer_invoice_lines.description$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_invoice_lines$q$, $q$invoice_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_invoice_lines ALTER COLUMN invoice_id DROP NOT NULL$q$, NULL, $q$col:public.customer_invoice_lines.invoice_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_invoice_lines$q$, $q$sort_order$q$, $q$d4401326f5bc87b4470ea65933493534$q$, $q$d4401326f5bc87b4470ea65933493534$q$, $q$exact$q$, $q$integer|t|100||$q$, $q$ALTER TABLE public.customer_invoice_lines ALTER COLUMN sort_order SET DEFAULT 0$q$, NULL, $q$col:public.customer_invoice_lines.sort_order$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_invoices$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_invoices ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_invoices.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_invoices$q$, $q$partner_invoice_reference$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_invoices ALTER COLUMN partner_invoice_reference DROP NOT NULL$q$, NULL, $q$col:public.customer_invoices.partner_invoice_reference$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_invoices$q$, $q$source_system$q$, $q$fed091e813bea8c57da1d20bd8df58e2$q$, $q$fed091e813bea8c57da1d20bd8df58e2$q$, $q$exact$q$, $q$text|t|'partner'::text||$q$, $q$ALTER TABLE public.customer_invoices ALTER COLUMN source_system SET DEFAULT 'manual'::text$q$, NULL, $q$col:public.customer_invoices.source_system$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_invoices$q$, $q$status$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$exact$q$, $q$text|t|'issued'::text||$q$, $q$ALTER TABLE public.customer_invoices ALTER COLUMN status SET DEFAULT 'draft'::text$q$, NULL, $q$col:public.customer_invoices.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_operation_tasks$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_operation_tasks ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_operation_tasks.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_operation_tasks$q$, $q$priority$q$, $q$82be9f138ffbf41f937e6640a92b9df1$q$, $q$82be9f138ffbf41f937e6640a92b9df1$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_operation_tasks ALTER COLUMN priority SET DEFAULT 'normal'::text$q$, NULL, $q$col:public.customer_operation_tasks.priority$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_operation_tasks$q$, $q$status$q$, $q$6009a9c83a865e57ccb14eb503c095c2$q$, $q$6009a9c83a865e57ccb14eb503c095c2$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_operation_tasks ALTER COLUMN status SET DEFAULT 'open'::text$q$, NULL, $q$col:public.customer_operation_tasks.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_portal_accounts$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_portal_accounts ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_portal_accounts.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_portal_accounts$q$, $q$match_method$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'manual_admin'::text||$q$, $q$ALTER TABLE public.customer_portal_accounts ALTER COLUMN match_method DROP NOT NULL
;;
ALTER TABLE public.customer_portal_accounts ALTER COLUMN match_method DROP DEFAULT$q$, NULL, $q$col:public.customer_portal_accounts.match_method$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_portal_accounts$q$, $q$status$q$, $q$1f53ee933cf88898967535856f156eff$q$, $q$1f53ee933cf88898967535856f156eff$q$, $q$exact$q$, $q$text|f|'active'::text||$q$, $q$ALTER TABLE public.customer_portal_accounts ALTER COLUMN status SET NOT NULL$q$, $q$SELECT count(*) FROM public.customer_portal_accounts WHERE status IS NULL$q$, $q$col:public.customer_portal_accounts.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_portal_claims$q$, $q$claim_type$q$, $q$235d47637a8775348eb09722fb575364$q$, $q$235d47637a8775348eb09722fb575364$q$, $q$exact$q$, $q$text|f|'customer_access'::text||$q$, $q$ALTER TABLE public.customer_portal_claims ALTER COLUMN claim_type SET NOT NULL$q$, $q$SELECT count(*) FROM public.customer_portal_claims WHERE claim_type IS NULL$q$, $q$col:public.customer_portal_claims.claim_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_portal_claims$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.customer_portal_claims ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.customer_portal_claims WHERE metadata IS NULL$q$, $q$col:public.customer_portal_claims.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_portal_claims$q$, $q$user_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_portal_claims ALTER COLUMN user_id DROP NOT NULL$q$, NULL, $q$col:public.customer_portal_claims.user_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_portal_events$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_portal_events ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_portal_events.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_portal_events$q$, $q$metadata$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$exact$q$, $q$jsonb|t|'{}'::jsonb||$q$, $q$ALTER TABLE public.customer_portal_events ALTER COLUMN metadata DROP NOT NULL$q$, NULL, $q$col:public.customer_portal_events.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_portal_identities$q$, $q$match_strength$q$, $q$a0de111e416b408b3ddf79faf45fb542$q$, $q$a0de111e416b408b3ddf79faf45fb542$q$, $q$exact$q$, $q$text|t|'manual'::text||$q$, $q$ALTER TABLE public.customer_portal_identities ALTER COLUMN match_strength SET DEFAULT 'weak'::text$q$, NULL, $q$col:public.customer_portal_identities.match_strength$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_sites$q$, $q$country$q$, $q$505dfabd677d6b6326edabd11567365a$q$, $q$505dfabd677d6b6326edabd11567365a$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_sites ALTER COLUMN country SET DEFAULT 'SE'::text$q$, NULL, $q$col:public.customer_sites.country$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_sites$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.customer_sites ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.customer_sites.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_sites$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.customer_sites ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.customer_sites WHERE metadata IS NULL$q$, $q$col:public.customer_sites.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_sites$q$, $q$site_name$q$, $q$4d58383b2c8f082180b59a6e94e402bf$q$, $q$4d58383b2c8f082180b59a6e94e402bf$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_sites ALTER COLUMN site_name SET DEFAULT 'Anläggning'::text$q$, NULL, $q$col:public.customer_sites.site_name$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_sites$q$, $q$site_type$q$, $q$2aaa5840cf8e2f5273caf7edf1bf793e$q$, $q$2aaa5840cf8e2f5273caf7edf1bf793e$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_sites ALTER COLUMN site_type SET DEFAULT 'consumption'::text$q$, NULL, $q$col:public.customer_sites.site_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customer_sites$q$, $q$status$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customer_sites ALTER COLUMN status SET DEFAULT 'draft'::text$q$, NULL, $q$col:public.customer_sites.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customers$q$, $q$customer_number$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|gridex_generate_customer_number()||$q$, $q$ALTER TABLE public.customers ALTER COLUMN customer_number DROP DEFAULT$q$, NULL, $q$col:public.customers.customer_number$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customers$q$, $q$customer_type$q$, $q$20a2da42e7ba1b1e6a62ef0575dcf9a0$q$, $q$20a2da42e7ba1b1e6a62ef0575dcf9a0$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.customers ALTER COLUMN customer_type SET DEFAULT 'private'::text$q$, NULL, $q$col:public.customers.customer_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customers$q$, $q$duplicate_review_status$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'clear'::text||$q$, $q$ALTER TABLE public.customers ALTER COLUMN duplicate_review_status DROP NOT NULL
;;
ALTER TABLE public.customers ALTER COLUMN duplicate_review_status DROP DEFAULT$q$, NULL, $q$col:public.customers.duplicate_review_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customers$q$, $q$intake_status$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'draft'::text||$q$, $q$ALTER TABLE public.customers ALTER COLUMN intake_status DROP NOT NULL
;;
ALTER TABLE public.customers ALTER COLUMN intake_status DROP DEFAULT$q$, NULL, $q$col:public.customers.intake_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customers$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.customers ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.customers WHERE metadata IS NULL$q$, $q$col:public.customers.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$customers$q$, $q$possible_duplicate$q$, $q$72da0dbeceea4d99f6d914fdcdbb32a6$q$, $q$72da0dbeceea4d99f6d914fdcdbb32a6$q$, $q$exact$q$, $q$boolean|t|false||$q$, $q$ALTER TABLE public.customers ALTER COLUMN possible_duplicate DROP NOT NULL$q$, NULL, $q$col:public.customers.possible_duplicate$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$domain_events$q$, $q$public_event_id$q$, $q$62191df13133e0cca919e0dca79eddce$q$, $q$62191df13133e0cca919e0dca79eddce$q$, $q$exact$q$, $q$text|f|'event_'::text || encode(gen_random_bytes(16), 'hex'::text)||$q$, $q$ALTER TABLE public.domain_events ALTER COLUMN public_event_id SET DEFAULT ('event_'::text || encode(extensions.gen_random_bytes(16), 'hex'::text))$q$, NULL, $q$col:public.domain_events.public_event_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_ack_rules$q$, $q$is_active$q$, $q$d6c982b1b5f09f57c27701520dd155c4$q$, $q$d6c982b1b5f09f57c27701520dd155c4$q$, $q$exact$q$, $q$boolean|t|true||$q$, $q$ALTER TABLE public.ediel_ack_rules ALTER COLUMN is_active DROP NOT NULL$q$, NULL, $q$col:public.ediel_ack_rules.is_active$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_ack_rules$q$, $q$metadata$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$05664a9287ecac10e1d3b2acb9e1f249$q$, $q$exact$q$, $q$jsonb|t|'{}'::jsonb||$q$, $q$ALTER TABLE public.ediel_ack_rules ALTER COLUMN metadata DROP NOT NULL$q$, NULL, $q$col:public.ediel_ack_rules.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_actor_settings$q$, $q$brp_status$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'missing'::text||$q$, $q$ALTER TABLE public.ediel_actor_settings ALTER COLUMN brp_status DROP DEFAULT$q$, NULL, $q$col:public.ediel_actor_settings.brp_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_actor_settings$q$, $q$default_charset$q$, $q$6e753ea8e11beca73d44f5ae6a8102b7$q$, $q$6e753ea8e11beca73d44f5ae6a8102b7$q$, $q$exact$q$, $q$text|t|'UNOC'::text||$q$, $q$ALTER TABLE public.ediel_actor_settings ALTER COLUMN default_charset SET DEFAULT 'UNOC:3'::text$q$, NULL, $q$col:public.ediel_actor_settings.default_charset$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_actor_settings$q$, $q$esett_status$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|f|'missing'::text||$q$, $q$ALTER TABLE public.ediel_actor_settings ALTER COLUMN esett_status DROP DEFAULT$q$, NULL, $q$col:public.ediel_actor_settings.esett_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_actor_settings$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.ediel_actor_settings ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_actor_settings WHERE metadata IS NULL$q$, $q$col:public.ediel_actor_settings.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_aperak_error_details$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.ediel_aperak_error_details ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_aperak_error_details WHERE metadata IS NULL$q$, $q$col:public.ediel_aperak_error_details.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_aperak_error_rules$q$, $q$error_key$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$exact$q$, $q$text|f|||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ALTER COLUMN error_key SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_aperak_error_rules WHERE error_key IS NULL$q$, $q$col:public.ediel_aperak_error_rules.error_key$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_aperak_error_rules$q$, $q$message_code$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'*'::text||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ALTER COLUMN message_code DROP NOT NULL
;;
ALTER TABLE public.ediel_aperak_error_rules ALTER COLUMN message_code DROP DEFAULT$q$, NULL, $q$col:public.ediel_aperak_error_rules.message_code$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_aperak_error_rules$q$, $q$message_family$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ALTER COLUMN message_family DROP NOT NULL$q$, NULL, $q$col:public.ediel_aperak_error_rules.message_family$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_aperak_error_rules$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.ediel_aperak_error_rules ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_aperak_error_rules WHERE metadata IS NULL$q$, $q$col:public.ediel_aperak_error_rules.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_business_expectations$q$, $q$due_at$q$, $q$d2d37513e8675002ba63713004be9612$q$, $q$d2d37513e8675002ba63713004be9612$q$, $q$exact$q$, $q$timestamp with time zone|t|||$q$, $q$ALTER TABLE public.ediel_business_expectations ALTER COLUMN due_at DROP NOT NULL$q$, NULL, $q$col:public.ediel_business_expectations.due_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_inbound_cases$q$, $q$case_type$q$, $q$537dacc6916d96eeaf3ee80a15969c80$q$, $q$537dacc6916d96eeaf3ee80a15969c80$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.ediel_inbound_cases ALTER COLUMN case_type SET DEFAULT 'unresolved'::text$q$, NULL, $q$col:public.ediel_inbound_cases.case_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_inbound_cases$q$, $q$ediel_message_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.ediel_inbound_cases ALTER COLUMN ediel_message_id DROP NOT NULL$q$, NULL, $q$col:public.ediel_inbound_cases.ediel_message_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_inbound_cases$q$, $q$message_code$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.ediel_inbound_cases ALTER COLUMN message_code DROP NOT NULL$q$, NULL, $q$col:public.ediel_inbound_cases.message_code$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_inbound_cases$q$, $q$message_family$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.ediel_inbound_cases ALTER COLUMN message_family DROP NOT NULL$q$, NULL, $q$col:public.ediel_inbound_cases.message_family$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_inbound_cases$q$, $q$status$q$, $q$6009a9c83a865e57ccb14eb503c095c2$q$, $q$6009a9c83a865e57ccb14eb503c095c2$q$, $q$exact$q$, $q$text|t|'pending_review'::text||$q$, $q$ALTER TABLE public.ediel_inbound_cases ALTER COLUMN status SET DEFAULT 'open'::text$q$, NULL, $q$col:public.ediel_inbound_cases.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_mailboxes$q$, $q$imap_port$q$, $q$a8553d0f7db90376ad6f67024e1a5fb0$q$, $q$a8553d0f7db90376ad6f67024e1a5fb0$q$, $q$exact$q$, $q$integer|f|993||$q$, $q$ALTER TABLE public.ediel_mailboxes ALTER COLUMN imap_port SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_mailboxes WHERE imap_port IS NULL$q$, $q$col:public.ediel_mailboxes.imap_port$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_mailboxes$q$, $q$mailbox_type$q$, $q$d06322e0ba3cfdf5053f6c9f84d8cd45$q$, $q$d06322e0ba3cfdf5053f6c9f84d8cd45$q$, $q$exact$q$, $q$text|f|||$q$, $q$ALTER TABLE public.ediel_mailboxes ALTER COLUMN mailbox_type SET NOT NULL
;;
ALTER TABLE public.ediel_mailboxes ALTER COLUMN mailbox_type SET DEFAULT 'shared'::text$q$, $q$SELECT count(*) FROM public.ediel_mailboxes WHERE mailbox_type IS NULL$q$, $q$col:public.ediel_mailboxes.mailbox_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_mailboxes$q$, $q$smtp_port$q$, $q$b1fb5e1ac4dccaa051dcf718e220c900$q$, $q$b1fb5e1ac4dccaa051dcf718e220c900$q$, $q$exact$q$, $q$integer|f|587||$q$, $q$ALTER TABLE public.ediel_mailboxes ALTER COLUMN smtp_port DROP DEFAULT$q$, NULL, $q$col:public.ediel_mailboxes.smtp_port$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_message_events$q$, $q$ediel_message_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.ediel_message_events ALTER COLUMN ediel_message_id DROP NOT NULL$q$, NULL, $q$col:public.ediel_message_events.ediel_message_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_message_rules$q$, $q$direction$q$, $q$5dbdb2fa76db7737ec03f71dc1e36a5a$q$, $q$5dbdb2fa76db7737ec03f71dc1e36a5a$q$, $q$exact$q$, $q$text|t|'outbound'::text||$q$, $q$ALTER TABLE public.ediel_message_rules ALTER COLUMN direction SET DEFAULT 'both'::text$q$, NULL, $q$col:public.ediel_message_rules.direction$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_message_rules$q$, $q$message_standard$q$, $q$22556fb71e2e948db76b462db918a0ac$q$, $q$22556fb71e2e948db76b462db918a0ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.ediel_message_rules ALTER COLUMN message_standard SET DEFAULT 'edifact'::text$q$, NULL, $q$col:public.ediel_message_rules.message_standard$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_message_rules$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.ediel_message_rules ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_message_rules WHERE metadata IS NULL$q$, $q$col:public.ediel_message_rules.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_message_rules$q$, $q$requires_contrl$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$exact$q$, $q$boolean|t|false||$q$, $q$ALTER TABLE public.ediel_message_rules ALTER COLUMN requires_contrl SET DEFAULT true$q$, NULL, $q$col:public.ediel_message_rules.requires_contrl$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_message_rules$q$, $q$supports_negative_response$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$exact$q$, $q$boolean|t|false||$q$, $q$ALTER TABLE public.ediel_message_rules ALTER COLUMN supports_negative_response SET DEFAULT true$q$, NULL, $q$col:public.ediel_message_rules.supports_negative_response$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_message_validation_issues$q$, $q$created_at$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$exact$q$, $q$timestamp with time zone|f|now()||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ALTER COLUMN created_at SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_message_validation_issues WHERE created_at IS NULL$q$, $q$col:public.ediel_message_validation_issues.created_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_message_validation_issues$q$, $q$payload$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ALTER COLUMN payload SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_message_validation_issues WHERE payload IS NULL$q$, $q$col:public.ediel_message_validation_issues.payload$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_message_validation_issues$q$, $q$severity$q$, $q$bda9e3e35ff224fbe87606240ced0b45$q$, $q$bda9e3e35ff224fbe87606240ced0b45$q$, $q$exact$q$, $q$text|t|'error'::text||$q$, $q$ALTER TABLE public.ediel_message_validation_issues ALTER COLUMN severity SET DEFAULT 'warning'::text$q$, NULL, $q$col:public.ediel_message_validation_issues.severity$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_messages$q$, $q$message_code$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.ediel_messages ALTER COLUMN message_code DROP NOT NULL$q$, NULL, $q$col:public.ediel_messages.message_code$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_messages$q$, $q$status$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$exact$q$, $q$text|t|'received'::text||$q$, $q$ALTER TABLE public.ediel_messages ALTER COLUMN status SET DEFAULT 'draft'::text$q$, NULL, $q$col:public.ediel_messages.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_route_profiles$q$, $q$communication_route_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.ediel_route_profiles ALTER COLUMN communication_route_id DROP NOT NULL$q$, NULL, $q$col:public.ediel_route_profiles.communication_route_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_route_profiles$q$, $q$encryption_mode$q$, $q$5d2981b6216a78caf166e78bcf6f8571$q$, $q$5d2981b6216a78caf166e78bcf6f8571$q$, $q$exact$q$, $q$text|f|||$q$, $q$ALTER TABLE public.ediel_route_profiles ALTER COLUMN encryption_mode SET DEFAULT 'none'::text$q$, NULL, $q$col:public.ediel_route_profiles.encryption_mode$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_route_profiles$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.ediel_route_profiles ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_route_profiles WHERE metadata IS NULL$q$, $q$col:public.ediel_route_profiles.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_send_locks$q$, $q$lock_key$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$exact$q$, $q$text|f|||$q$, $q$ALTER TABLE public.ediel_send_locks ALTER COLUMN lock_key SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_send_locks WHERE lock_key IS NULL$q$, $q$col:public.ediel_send_locks.lock_key$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_test_runs$q$, $q$company_id$q$, $q$fa70cd9535912afbda6f8c3bcea5b953$q$, $q$fa70cd9535912afbda6f8c3bcea5b953$q$, $q$exact$q$, $q$uuid|f|||$q$, $q$ALTER TABLE public.ediel_test_runs ALTER COLUMN company_id SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_test_runs WHERE company_id IS NULL$q$, $q$col:public.ediel_test_runs.company_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_tgt_test_data$q$, $q$data_key$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$exact$q$, $q$text|f|'portal_payload'::text||$q$, $q$ALTER TABLE public.ediel_tgt_test_data ALTER COLUMN data_key SET NOT NULL
;;
ALTER TABLE public.ediel_tgt_test_data ALTER COLUMN data_key DROP DEFAULT$q$, $q$SELECT count(*) FROM public.ediel_tgt_test_data WHERE data_key IS NULL$q$, $q$col:public.ediel_tgt_test_data.data_key$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_tgt_test_data$q$, $q$is_active$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$exact$q$, $q$boolean|f|true||$q$, $q$ALTER TABLE public.ediel_tgt_test_data ALTER COLUMN is_active SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_tgt_test_data WHERE is_active IS NULL$q$, $q$col:public.ediel_tgt_test_data.is_active$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_tgt_test_data$q$, $q$payload$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.ediel_tgt_test_data ALTER COLUMN payload SET NOT NULL$q$, $q$SELECT count(*) FROM public.ediel_tgt_test_data WHERE payload IS NULL$q$, $q$col:public.ediel_tgt_test_data.payload$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$ediel_tgt_test_data$q$, $q$role_code$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.ediel_tgt_test_data ALTER COLUMN role_code DROP NOT NULL$q$, NULL, $q$col:public.ediel_tgt_test_data.role_code$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$grid_owner_data_requests$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.grid_owner_data_requests ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.grid_owner_data_requests.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$grid_owner_data_requests$q$, $q$request_scope$q$, $q$c1e9773b7cf1f3b01ffb7435b670ddee$q$, $q$c1e9773b7cf1f3b01ffb7435b670ddee$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.grid_owner_data_requests ALTER COLUMN request_scope SET DEFAULT 'customer_masterdata'::text$q$, NULL, $q$col:public.grid_owner_data_requests.request_scope$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$grid_owners$q$, $q$owner_code$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.grid_owners ALTER COLUMN owner_code DROP NOT NULL$q$, NULL, $q$col:public.grid_owners.owner_code$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$grid_owners$q$, $q$updated_at$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$exact$q$, $q$timestamp with time zone|f|now()||$q$, $q$ALTER TABLE public.grid_owners ALTER COLUMN updated_at SET NOT NULL$q$, $q$SELECT count(*) FROM public.grid_owners WHERE updated_at IS NULL$q$, $q$col:public.grid_owners.updated_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$integration_api_requests$q$, $q$method$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.integration_api_requests ALTER COLUMN method DROP NOT NULL$q$, NULL, $q$col:public.integration_api_requests.method$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$integration_api_requests$q$, $q$route$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.integration_api_requests ALTER COLUMN route DROP NOT NULL$q$, NULL, $q$col:public.integration_api_requests.route$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$invoice_provider_events$q$, $q$environment$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$74fc932a55facda022f34fe17bc781f7$q$, $q$exact$q$, $q$text|f|||$q$, $q$ALTER TABLE public.invoice_provider_events ALTER COLUMN environment SET NOT NULL$q$, $q$SELECT count(*) FROM public.invoice_provider_events WHERE environment IS NULL$q$, $q$col:public.invoice_provider_events.environment$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$market_process_policies$q$, $q$policy$q$, $q$3f3f6da20dffa6eabcfe4489d3a46e3b$q$, $q$3f3f6da20dffa6eabcfe4489d3a46e3b$q$, $q$exact$q$, $q$jsonb|t|'{}'::jsonb||$q$, $q$ALTER TABLE public.market_process_policies ALTER COLUMN policy DROP DEFAULT$q$, NULL, $q$col:public.market_process_policies.policy$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$metering_points$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.metering_points ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.metering_points WHERE metadata IS NULL$q$, $q$col:public.metering_points.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$metering_points$q$, $q$metering_point_id$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.metering_points ALTER COLUMN metering_point_id DROP NOT NULL$q$, NULL, $q$col:public.metering_points.metering_point_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$metering_points$q$, $q$site_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.metering_points ALTER COLUMN site_id DROP NOT NULL$q$, NULL, $q$col:public.metering_points.site_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$metering_values$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.metering_values ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.metering_values.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$metering_values$q$, $q$metering_point_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.metering_values ALTER COLUMN metering_point_id DROP NOT NULL$q$, NULL, $q$col:public.metering_values.metering_point_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$metering_values$q$, $q$read_at$q$, $q$d2d37513e8675002ba63713004be9612$q$, $q$d2d37513e8675002ba63713004be9612$q$, $q$exact$q$, $q$timestamp with time zone|t|||$q$, $q$ALTER TABLE public.metering_values ALTER COLUMN read_at DROP NOT NULL$q$, NULL, $q$col:public.metering_values.read_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$metering_values$q$, $q$source_system$q$, $q$fed091e813bea8c57da1d20bd8df58e2$q$, $q$fed091e813bea8c57da1d20bd8df58e2$q$, $q$exact$q$, $q$text|t|'grid_owner'::text||$q$, $q$ALTER TABLE public.metering_values ALTER COLUMN source_system SET DEFAULT 'manual'::text$q$, NULL, $q$col:public.metering_values.source_system$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$metering_values$q$, $q$value_status$q$, $q$5b8534519e1c9785831911f00a0a7ba7$q$, $q$5b8534519e1c9785831911f00a0a7ba7$q$, $q$exact$q$, $q$text|t|'current'::text||$q$, $q$ALTER TABLE public.metering_values ALTER COLUMN value_status DROP NOT NULL$q$, NULL, $q$col:public.metering_values.value_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$outbound_dispatch_events$q$, $q$event_status$q$, $q$6d369f25fdec1c5acf5907b4a59e98d0$q$, $q$6d369f25fdec1c5acf5907b4a59e98d0$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.outbound_dispatch_events ALTER COLUMN event_status SET DEFAULT 'info'::text$q$, NULL, $q$col:public.outbound_dispatch_events.event_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$outbound_dispatch_events$q$, $q$outbound_request_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.outbound_dispatch_events ALTER COLUMN outbound_request_id DROP NOT NULL$q$, NULL, $q$col:public.outbound_dispatch_events.outbound_request_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$outbound_requests$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.outbound_requests ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.outbound_requests.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$partner_exports$q$, $q$adapter_key$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'gridex_billing_partner_v1'::text||$q$, $q$ALTER TABLE public.partner_exports ALTER COLUMN adapter_key DROP NOT NULL
;;
ALTER TABLE public.partner_exports ALTER COLUMN adapter_key DROP DEFAULT$q$, NULL, $q$col:public.partner_exports.adapter_key$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$partner_exports$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.partner_exports ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.partner_exports.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$partner_exports$q$, $q$export_kind$q$, $q$d73a3410c0573b901ed6230b301bb8b3$q$, $q$d73a3410c0573b901ed6230b301bb8b3$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.partner_exports ALTER COLUMN export_kind SET DEFAULT 'billing_underlay'::text$q$, NULL, $q$col:public.partner_exports.export_kind$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$partner_exports$q$, $q$payload_version$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'partner_export_v1'::text||$q$, $q$ALTER TABLE public.partner_exports ALTER COLUMN payload_version DROP NOT NULL
;;
ALTER TABLE public.partner_exports ALTER COLUMN payload_version DROP DEFAULT$q$, NULL, $q$col:public.partner_exports.payload_version$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$permissions$q$, $q$is_active$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$exact$q$, $q$boolean|f|true||$q$, $q$ALTER TABLE public.permissions ALTER COLUMN is_active SET NOT NULL$q$, $q$SELECT count(*) FROM public.permissions WHERE is_active IS NULL$q$, $q$col:public.permissions.is_active$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$permissions$q$, $q$key$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.permissions ALTER COLUMN key DROP NOT NULL$q$, NULL, $q$col:public.permissions.key$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$company_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.power_of_attorney_scopes ALTER COLUMN company_id DROP NOT NULL$q$, NULL, $q$col:public.power_of_attorney_scopes.company_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$is_active$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$exact$q$, $q$boolean|f|true||$q$, $q$ALTER TABLE public.power_of_attorney_scopes ALTER COLUMN is_active SET NOT NULL$q$, $q$SELECT count(*) FROM public.power_of_attorney_scopes WHERE is_active IS NULL$q$, $q$col:public.power_of_attorney_scopes.is_active$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.power_of_attorney_scopes ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.power_of_attorney_scopes WHERE metadata IS NULL$q$, $q$col:public.power_of_attorney_scopes.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$power_of_attorney_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.power_of_attorney_scopes ALTER COLUMN power_of_attorney_id DROP NOT NULL$q$, NULL, $q$col:public.power_of_attorney_scopes.power_of_attorney_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$scope_type$q$, $q$22f2d5383542e3e9430d4c95006f780c$q$, $q$22f2d5383542e3e9430d4c95006f780c$q$, $q$exact$q$, $q$text|t|'customer'::text||$q$, $q$ALTER TABLE public.power_of_attorney_scopes ALTER COLUMN scope_type SET DEFAULT 'supplier_switch'::text$q$, NULL, $q$col:public.power_of_attorney_scopes.scope_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$power_of_attorney_scopes$q$, $q$status$q$, $q$9d1b2a844aafefebbd7d2619c4bd4197$q$, $q$9d1b2a844aafefebbd7d2619c4bd4197$q$, $q$exact$q$, $q$text|t|'active'::text||$q$, $q$ALTER TABLE public.power_of_attorney_scopes ALTER COLUMN status DROP NOT NULL$q$, NULL, $q$col:public.power_of_attorney_scopes.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$powers_of_attorney$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.powers_of_attorney ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.powers_of_attorney.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$powers_of_attorney$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.powers_of_attorney ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.powers_of_attorney WHERE metadata IS NULL$q$, $q$col:public.powers_of_attorney.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$powers_of_attorney$q$, $q$scope$q$, $q$22f2d5383542e3e9430d4c95006f780c$q$, $q$22f2d5383542e3e9430d4c95006f780c$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.powers_of_attorney ALTER COLUMN scope SET DEFAULT 'supplier_switch'::text$q$, NULL, $q$col:public.powers_of_attorney.scope$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$powers_of_attorney$q$, $q$status$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.powers_of_attorney ALTER COLUMN status SET DEFAULT 'draft'::text$q$, NULL, $q$col:public.powers_of_attorney.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$price_area_localities$q$, $q$price_area_code$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.price_area_localities ALTER COLUMN price_area_code DROP NOT NULL$q$, NULL, $q$col:public.price_area_localities.price_area_code$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$role_permissions$q$, $q$effect$q$, $q$be1cc236084df995966d7df6b3fb6bda$q$, $q$be1cc236084df995966d7df6b3fb6bda$q$, $q$exact$q$, $q$text|f|'allow'::text||$q$, $q$ALTER TABLE public.role_permissions ALTER COLUMN effect SET NOT NULL$q$, $q$SELECT count(*) FROM public.role_permissions WHERE effect IS NULL$q$, $q$col:public.role_permissions.effect$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$role_permissions$q$, $q$permission_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.role_permissions ALTER COLUMN permission_id DROP NOT NULL$q$, NULL, $q$col:public.role_permissions.permission_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$role_permissions$q$, $q$role_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.role_permissions ALTER COLUMN role_id DROP NOT NULL$q$, NULL, $q$col:public.role_permissions.role_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$roles$q$, $q$is_active$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$5ffdf206f837f04d890e8339fe8cf393$q$, $q$exact$q$, $q$boolean|f|true||$q$, $q$ALTER TABLE public.roles ALTER COLUMN is_active SET NOT NULL$q$, $q$SELECT count(*) FROM public.roles WHERE is_active IS NULL$q$, $q$col:public.roles.is_active$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$roles$q$, $q$key$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.roles ALTER COLUMN key DROP NOT NULL$q$, NULL, $q$col:public.roles.key$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$roles$q$, $q$scope$q$, $q$51db94c60956259ddfa85ba31f402374$q$, $q$51db94c60956259ddfa85ba31f402374$q$, $q$exact$q$, $q$text|f|'company'::text||$q$, $q$ALTER TABLE public.roles ALTER COLUMN scope SET NOT NULL$q$, $q$SELECT count(*) FROM public.roles WHERE scope IS NULL$q$, $q$col:public.roles.scope$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$supplier_switch_events$q$, $q$event_status$q$, $q$6d369f25fdec1c5acf5907b4a59e98d0$q$, $q$6d369f25fdec1c5acf5907b4a59e98d0$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.supplier_switch_events ALTER COLUMN event_status SET DEFAULT 'info'::text$q$, NULL, $q$col:public.supplier_switch_events.event_status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$supplier_switch_events$q$, $q$switch_request_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.supplier_switch_events ALTER COLUMN switch_request_id DROP NOT NULL$q$, NULL, $q$col:public.supplier_switch_events.switch_request_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$supplier_switch_requests$q$, $q$customer_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.supplier_switch_requests ALTER COLUMN customer_id DROP NOT NULL$q$, NULL, $q$col:public.supplier_switch_requests.customer_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$supplier_switch_requests$q$, $q$incoming_supplier_name$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$89d591b48e33ae9733e756210a0828ac$q$, $q$exact$q$, $q$text|t|'Gridex'::text||$q$, $q$ALTER TABLE public.supplier_switch_requests ALTER COLUMN incoming_supplier_name DROP NOT NULL
;;
ALTER TABLE public.supplier_switch_requests ALTER COLUMN incoming_supplier_name DROP DEFAULT$q$, NULL, $q$col:public.supplier_switch_requests.incoming_supplier_name$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$supplier_switch_requests$q$, $q$metadata$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$90c56b8785a0d496059d03129ceeb7e6$q$, $q$exact$q$, $q$jsonb|f|'{}'::jsonb||$q$, $q$ALTER TABLE public.supplier_switch_requests ALTER COLUMN metadata SET NOT NULL$q$, $q$SELECT count(*) FROM public.supplier_switch_requests WHERE metadata IS NULL$q$, $q$col:public.supplier_switch_requests.metadata$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$supplier_switch_requests$q$, $q$metering_point_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.supplier_switch_requests ALTER COLUMN metering_point_id DROP NOT NULL$q$, NULL, $q$col:public.supplier_switch_requests.metering_point_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$supplier_switch_requests$q$, $q$request_type$q$, $q$e90cd040571b12551b1949e2ce49f986$q$, $q$e90cd040571b12551b1949e2ce49f986$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.supplier_switch_requests ALTER COLUMN request_type SET DEFAULT 'switch'::text$q$, NULL, $q$col:public.supplier_switch_requests.request_type$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$supplier_switch_requests$q$, $q$site_id$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$a1a0e6559a09910bc833a1066c8e0167$q$, $q$exact$q$, $q$uuid|t|||$q$, $q$ALTER TABLE public.supplier_switch_requests ALTER COLUMN site_id DROP NOT NULL$q$, NULL, $q$col:public.supplier_switch_requests.site_id$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$supplier_switch_requests$q$, $q$status$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$7928647dd3f6fc3267df89b5272d4a55$q$, $q$exact$q$, $q$text|t|||$q$, $q$ALTER TABLE public.supplier_switch_requests ALTER COLUMN status SET DEFAULT 'draft'::text$q$, NULL, $q$col:public.supplier_switch_requests.status$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$user_roles$q$, $q$created_at$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$exact$q$, $q$timestamp with time zone|f|now()||$q$, $q$ALTER TABLE public.user_roles ALTER COLUMN created_at SET NOT NULL$q$, $q$SELECT count(*) FROM public.user_roles WHERE created_at IS NULL$q$, $q$col:public.user_roles.created_at$q$]::text[],
    ARRAY[$q$col$q$, $q$public$q$, $q$user_roles$q$, $q$updated_at$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$e3f8ea95220dbe1ec707f835f734115e$q$, $q$exact$q$, $q$timestamp with time zone|f|now()||$q$, $q$ALTER TABLE public.user_roles ALTER COLUMN updated_at SET NOT NULL$q$, $q$SELECT count(*) FROM public.user_roles WHERE updated_at IS NULL$q$, $q$col:public.user_roles.updated_at$q$]::text[]
  ];
  v_n integer := array_length(v_items, 1);
  v_cur text;
  v_canon text;
  v_hash text;
  v_match boolean;
  v_apply integer[] := '{}';
  v_bad text[] := '{}';
  v_viol text[] := '{}';
  v_cnt bigint;
  v_stmt text;
  v_g text;
  v_have text[];
  v_want text[];
  v_obj text;
  i integer;
BEGIN
  -- 1. Klassificera varje objekt: redan main/mål (no-op), exakt förväntad prodavvikelse (åtgärda) eller okänt (stopp).
  FOR i IN 1 .. v_n LOOP
    v_cur := pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], false);
    v_canon := pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], true);
    v_hash := md5(coalesce(v_canon, '<absent>'));
    CONTINUE WHEN v_hash = v_items[i][5] OR v_hash = v_items[i][6];
    v_cur := translate(v_cur, E'\n\r\t', '   ');
    v_match := CASE v_items[i][7]
      WHEN 'absent' THEN v_cur IS NULL
      WHEN 'exact' THEN v_cur = v_items[i][8]
      WHEN 'prefix' THEN left(v_cur, 200) = v_items[i][8]
      WHEN 'any' THEN true
      ELSE false END;
    IF NOT coalesce(v_match, false) THEN
      v_bad := v_bad || format('%s => %s', v_items[i][11], coalesce(left(v_cur, 240), '<absent>'));
      CONTINUE;
    END IF;
    IF v_items[i][1] = 'polw' THEN
      -- Prod-only-policy: tas bara bort om den gäller någon annan roll än service_role (BYPASSRLS).
      CONTINUE WHEN NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_policy p
         WHERE p.polrelid = format('%I.%I', v_items[i][2], v_items[i][3])::regclass
           AND p.polname = v_items[i][4]
           AND (0 = ANY (p.polroles) OR EXISTS (SELECT 1 FROM unnest(p.polroles) r
                                                 WHERE pg_catalog.pg_get_userbyid(r) <> 'service_role')));
    END IF;
    v_apply := v_apply || i;
  END LOOP;
  IF cardinality(v_bad) > 0 THEN
    RAISE EXCEPTION 'prod_schema_convergence_unexpected_definition (% objekt): %', cardinality(v_bad), array_to_string(v_bad, E'\n');
  END IF;

  -- 2. Åtgärda i ordning. Före varje ny eller skärpt constraint räknas rader som bryter mot
  --    den; sådana objekt hoppas över och hela migreringen avbryts efter loopen med full lista
  --    (transaktionen rullas tillbaka; ingen data ändras).
  FOREACH i IN ARRAY v_apply LOOP
    IF v_items[i][10] IS NOT NULL THEN
      EXECUTE v_items[i][10] INTO v_cnt;
      IF v_cnt <> 0 THEN
        v_viol := v_viol || format('%s: %s rader', v_items[i][11], v_cnt);
        CONTINUE;
      END IF;
    END IF;
    IF v_items[i][1] IN ('rgr', 'fgr') THEN
      v_obj := CASE WHEN v_items[i][1] = 'rgr' THEN format('TABLE %I.%I', v_items[i][2], v_items[i][3])
                    ELSE format('FUNCTION %s', pg_catalog.to_regprocedure(v_items[i][3])::text) END;
      v_have := string_to_array(nullif(pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], true), ''), ',');
      v_want := string_to_array(nullif(v_items[i][9], ''), ',');
      FOREACH v_g IN ARRAY coalesce(v_have, '{}') LOOP
        CONTINUE WHEN v_g = ANY (coalesce(v_want, '{}'));
        EXECUTE format('REVOKE %s ON %s FROM %s', split_part(v_g, ':', 2), v_obj,
                       CASE WHEN split_part(v_g, ':', 1) = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(split_part(v_g, ':', 1)) END);
      END LOOP;
      FOREACH v_g IN ARRAY coalesce(v_want, '{}') LOOP
        CONTINUE WHEN v_g = ANY (coalesce(v_have, '{}'));
        EXECUTE format('GRANT %s ON %s TO %s', split_part(v_g, ':', 2), v_obj,
                       CASE WHEN split_part(v_g, ':', 1) = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(split_part(v_g, ':', 1)) END);
      END LOOP;
    ELSE
      FOREACH v_stmt IN ARRAY string_to_array(v_items[i][9], E'\n;;\n') LOOP
        EXECUTE v_stmt;
      END LOOP;
    END IF;
  END LOOP;

  IF cardinality(v_viol) > 0 THEN
    RAISE EXCEPTION 'prod_schema_convergence_data_violates_constraint: %', array_to_string(v_viol, E'\n');
  END IF;

  -- 3. Efterkontroll: varje åtgärdat objekt ska nu vara exakt main (eller dokumenterat mål).
  FOREACH i IN ARRAY v_apply LOOP
    v_hash := md5(coalesce(pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], true), '<absent>'));
    IF v_hash <> v_items[i][6] THEN
      RAISE EXCEPTION 'prod_schema_convergence_postcondition_failed: %', v_items[i][11];
    END IF;
  END LOOP;
  RAISE NOTICE 'prod_schema_convergence %: % av % objekt åtgärdade', 'column', cardinality(v_apply), v_n;
END
$conv$;

DROP FUNCTION pg_temp.gridex_prod_conv_repr(text, text, text, text, boolean);
