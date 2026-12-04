-- P9 (ägarbeslut 2026-12-03): dra in klientrollernas direkta tabellåtkomst.
--
-- Produktionens effektiva rättigheter (läst skrivskyddat 2026-12-04):
--   * anon, authenticated och service_role hade samtliga sju tabellrättigheter
--     (SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER) på
--     objekten nedan. PUBLIC saknar rättigheter, inga kolumnrättigheter finns,
--     anon/authenticated ärver inga andra roller och inga vyer bygger på
--     tabellerna. Vyn canonical_tenant_effective_legal_sources_v är
--     security_invoker.
--   * Alla app-/jobbvägar läser och skriver dessa objekt via service_role
--     (lib/supabase/service.ts) efter egna behörighetskontroller; ingen
--     webbläsar- eller användar-JWT-klient använder dem.
--
-- Rättningen:
--   1. authenticated (och anon, PUBLIC) förlorar all direkt åtkomst till de 14
--      interna tabellerna, även inom eget bolag.
--   2. anon (och PUBLIC) förlorar all åtkomst till company_capabilities,
--      contract_publication_revisions, customer_application_workflows,
--      customer_application_workflow_events och vyn
--      canonical_tenant_effective_legal_sources_v. authenticated behåller
--      RLS-styrd DML men förlorar TRUNCATE/REFERENCES/TRIGGER, som RLS inte täcker.
--   3. service_role behåller sina befintliga SELECT/INSERT/UPDATE/DELETE (det
--      serverkoden använder) men förlorar TRUNCATE/REFERENCES/TRIGGER på samtliga
--      objekt. Migrationen ger inga nya rättigheter (vyn förblir SELECT-only där
--      den redan är det).
--
-- Idempotent och skyddad: saknade objekt hoppas över, och REVOKE av en
-- rättighet som inte finns är en no-op.

do $p9$
declare
  v_internal constant text[] := array[
    'ediel_agt_readiness', 'ediel_engine_runs', 'ediel_test_run_locks',
    'ediel_unlinked_test_messages', 'inbound_ediel_match_attempts',
    'inbound_ediel_parse_results', 'inbound_email_attachments',
    'meter_reading_series', 'meter_reading_values', 'metering_requirements',
    'grid_owner_access_agreements', 'tenant_email_domains',
    'customer_case_events', 'customer_lifecycle_events'
  ];
  v_anon_only constant text[] := array[
    'company_capabilities', 'contract_publication_revisions',
    'customer_application_workflows', 'customer_application_workflow_events',
    'canonical_tenant_effective_legal_sources_v'
  ];
  v_name text;
  v_rel regclass;
  v_has_service boolean := exists (select 1 from pg_roles where rolname = 'service_role');
  v_has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  v_has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
begin
  foreach v_name in array v_internal || v_anon_only loop
    v_rel := to_regclass('public.' || quote_ident(v_name));
    if v_rel is null then
      raise notice 'P9: public.% saknas, hoppar över', v_name;
      continue;
    end if;

    execute format('revoke all on table %s from public', v_rel);
    if v_has_anon then
      execute format('revoke all on table %s from anon', v_rel);
    end if;

    if v_has_auth then
      if v_name = any (v_internal) then
        execute format('revoke all on table %s from authenticated', v_rel);
      else
        execute format('revoke truncate, references, trigger on table %s from authenticated', v_rel);
      end if;
    end if;

    if v_has_service then
      execute format('revoke truncate, references, trigger on table %s from service_role', v_rel);
    end if;
  end loop;
end
$p9$;
