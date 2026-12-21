-- Radering av ett bolags hela priskatalog, prisplaner inräknade (ägarbeslut 2026-12-19
-- "radera alla prisplaner så vi börjar på nytt"). Framåtmigration; 20261219360000 (v1) är
-- redan körd i ops-dev och ändras inte.
--
-- public.gridex_purge_unused_company_catalog_v2(p_company_id, p_reason, p_confirm)
--  - endast service_role (revoke från public, anon, authenticated);
--  - samma kontroller som v1: p_confirm = 'RADERA KATALOG ' || p_company_id, icke-tom orsak,
--    rådgivande lås (samma nyckel som v1), FOR UPDATE på alla rader i urvalet, och vägran
--    (inget raderas) vid användningsbevis: kundavtal, avtalsaccepter, webboffertar,
--    webbansökningar, externa intag, avtalsprissnapshots, faktureringsunderlag/-rader,
--    fakturor/fakturarader, portföljavräkningar på bolagets prisversioner, testpristillägg,
--    osignerade prisrevisioner, onboardingens juridiska snapshots och förbrukade/avsedda
--    engångsreservationer. Användningskontrollerna omfattar nu även bolagets avtalsprodukter,
--    produktversioner och juridiska paketversioner;
--  - vägrar om en rad utanför urvalet (t.ex. ett annat bolag eller en global produkt) pekar in
--    i det, i stället för att låta en kaskad eller SET NULL ändra den raden;
--  - raderar hela grafen i en transaktion: allt som v1 raderar, och dessutom alla bolagets
--    prisplaner och prisversioner (med priskomponenter och baskomponenter),
--    prismigreringsgranskningar på versionerna, portföljmånadspriser (historiken följer med
--    via kaskad) och portföljprisestimat på planerna, bolagets avtalsprodukter och
--    produktversioner, deras juridiska paketversioner med dokument, bolagets
--    avtalstilldelningar med kanaler och publiceringar, samt alla bolagets
--    priskomponentregler;
--  - skriver en audit_logs-rad ('contract_catalog.purged', metadata.version = 2) och
--    returnerar antal per tabell, kvarvarande antal och audit_log_id.
--
-- Spärrar: triggrar stängs aldrig av och session_replication_role används inte.
--  - gridex.pricing_version_write, gridex.public_offer_write och gridex.version_transition
--    sätts transaktionslokalt under anropet och återställs före retur (samma som v1).
--  - gridex_lock_commercial_child och gridex_protect_closed_contract_delete har redan v1:s block.
--  - gridex_prevent_locked_portfolio_price_mutation och gridex_guard_portfolio_estimate_history
--    saknar förbikoppling för DELETE, och gridex_capture_portfolio_monthly_price_history skriver
--    en historikrad efter DELETE som pekar på den raderade raden (FK-fel). De ersätts med
--    kanonisk kropp plus ett enda markerat block som släpper igenom en DELETE endast när
--    gridex_catalog_purge.delete_authorized_v1(radens company_id) är sann, dvs. flaggan
--    gridex.catalog_purge är radens bolag OCH transaktionen har en aktiv körning i
--    gridex_catalog_purge.active_runs (skrivs bara av reningsfunktionernas ägare).
--
-- Tabeller som kanske saknas i en miljö läses med to_regclass + dynamisk SQL:
-- gridex_unsigned_contract_revision.price_revisions (20261029105939 saknas i ops-dev) och
-- public.customer_onboarding_legal_snapshots.
BEGIN;

COMMENT ON TABLE gridex_catalog_purge.active_runs IS
  'Aktiv katalogrensning per transaktion. Skrivs och töms endast av public.gridex_purge_unused_company_catalog_v1 (20261219360000) och _v2 (20261219400000).';

-- Kanonisk kropp oförändrad utom blocket "catalog purge (20261219400000)".
CREATE OR REPLACE FUNCTION public.gridex_prevent_locked_portfolio_price_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  -- catalog purge (20261219400000) begin
  if tg_op='DELETE' and old.company_id is not null
     and coalesce(current_setting('gridex.catalog_purge',true),'')=old.company_id::text then
    if gridex_catalog_purge.delete_authorized_v1(old.company_id) then
      return old;
    end if;
  end if;
  -- catalog purge (20261219400000) end
  if old.price_plan_version_id is not null and old.locked_at is not null then
    raise exception 'locked_portfolio_monthly_price_immutable';
  end if;
  return case when tg_op='DELETE' then old else new end;
end $$;

-- Kanonisk kropp oförändrad utom blocket "catalog purge (20261219400000)".
CREATE OR REPLACE FUNCTION public.gridex_guard_portfolio_estimate_history() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  -- catalog purge (20261219400000) begin
  if tg_op='DELETE' and old.company_id is not null
     and coalesce(current_setting('gridex.catalog_purge',true),'')=old.company_id::text then
    if gridex_catalog_purge.delete_authorized_v1(old.company_id) then
      return old;
    end if;
  end if;
  -- catalog purge (20261219400000) end
  if tg_op='DELETE' or old.is_current=false or new.is_current<>false
     or (to_jsonb(new)-'is_current')<>(to_jsonb(old)-'is_current') then
    raise exception using errcode='55000',message='portfolio_estimate_append_only';
  end if;
  return new;
end $$;

-- Kanonisk kropp oförändrad utom blocket "catalog purge (20261219400000)".
CREATE OR REPLACE FUNCTION public.gridex_capture_portfolio_monthly_price_history() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  row_id uuid;
  row_company_id uuid;
  row_version integer;
  row_changed_by uuid;
  row_old jsonb;
  row_new jsonb;
begin
  -- catalog purge (20261219400000) begin
  if tg_op='DELETE' and old.company_id is not null
     and coalesce(current_setting('gridex.catalog_purge',true),'')=old.company_id::text then
    if gridex_catalog_purge.delete_authorized_v1(old.company_id) then
      return old;
    end if;
  end if;
  -- catalog purge (20261219400000) end
  if tg_op = 'DELETE' then
    row_id := old.id;
    row_company_id := old.company_id;
    row_version := coalesce(old.version_number, 1);
    row_changed_by := coalesce(old.updated_by, old.created_by);
    row_old := to_jsonb(old);
    row_new := null;
  elsif tg_op = 'INSERT' then
    row_id := new.id;
    row_company_id := new.company_id;
    row_version := coalesce(new.version_number, 1);
    row_changed_by := coalesce(new.updated_by, new.created_by);
    row_old := null;
    row_new := to_jsonb(new);
  else
    row_id := new.id;
    row_company_id := new.company_id;
    row_version := coalesce(new.version_number, old.version_number, 1);
    row_changed_by := coalesce(new.updated_by, new.created_by, old.updated_by, old.created_by);
    row_old := to_jsonb(old);
    row_new := to_jsonb(new);
  end if;

  insert into public.portfolio_monthly_price_history(
    portfolio_price_id,
    company_id,
    version_number,
    action,
    old_values,
    new_values,
    changed_by
  ) values (
    row_id,
    row_company_id,
    row_version,
    lower(tg_op),
    row_old,
    row_new,
    row_changed_by
  );

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

CREATE FUNCTION public.gridex_purge_unused_company_catalog_v2(p_company_id uuid, p_reason text, p_confirm text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_offers uuid[];
  v_pco uuid[];
  v_cpv uuid[];
  v_options uuid[];
  v_books uuid[];
  v_lines uuid[];
  v_plans uuid[];
  v_versions uuid[];
  v_products uuid[];
  v_product_versions uuid[];
  v_assignments uuid[];
  v_publications uuid[];
  v_legal uuid[];
  v_portfolio_prices uuid[];
  v_estimates uuid[];
  v_reviews uuid[];
  v_rules uuid[];
  v_usage jsonb := '{}'::jsonb;
  v_foreign jsonb := '{}'::jsonb;
  v_deleted jsonb := '{}'::jsonb;
  v_retained jsonb;
  v_count bigint;
  v_n_pco bigint;
  v_n_cpv bigint;
  v_n_offers bigint;
  v_prev_pricing text := coalesce(current_setting('gridex.pricing_version_write', true), '');
  v_prev_offer text := coalesce(current_setting('gridex.public_offer_write', true), '');
  v_prev_transition text := coalesce(current_setting('gridex.version_transition', true), '');
  v_audit_id uuid;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CATALOG_PURGE_COMPANY_REQUIRED';
  END IF;
  IF p_confirm IS DISTINCT FROM ('RADERA KATALOG ' || p_company_id::text) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CATALOG_PURGE_CONFIRMATION_MISMATCH';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CATALOG_PURGE_REASON_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'CATALOG_PURGE_COMPANY_NOT_FOUND';
  END IF;
  IF coalesce(current_setting('gridex.catalog_purge', true), '') <> ''
     OR EXISTS (SELECT 1 FROM gridex_catalog_purge.active_runs r WHERE r.txid = txid_current()) THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'CATALOG_PURGE_ALREADY_ACTIVE';
  END IF;

  -- Same key as v1: v1 and v2 runs for one company serialise.
  PERFORM pg_advisory_xact_lock(hashtextextended('gridex_catalog_purge:' || p_company_id::text, 0));

  -- Scope and row locks (FOR UPDATE blocks concurrent FK inserts that would reference the rows).
  v_offers := ARRAY(SELECT o.id FROM public.contract_offers o WHERE o.company_id = p_company_id ORDER BY o.id FOR UPDATE);
  v_pco := ARRAY(SELECT o.id FROM public.public_contract_offers o WHERE o.company_id = p_company_id ORDER BY o.id FOR UPDATE);
  v_assignments := ARRAY(SELECT a.id FROM public.tenant_contract_assignments a WHERE a.company_id = p_company_id ORDER BY a.id FOR UPDATE);
  v_publications := ARRAY(SELECT p.id FROM public.contract_publications p WHERE p.assignment_id = ANY (v_assignments) ORDER BY p.id FOR UPDATE);
  v_cpv := ARRAY(SELECT v.id FROM public.contract_publication_versions v
    WHERE v.contract_publication_id = ANY (v_publications) ORDER BY v.id FOR UPDATE);
  v_options := ARRAY(SELECT o.id FROM public.contract_price_options o WHERE o.company_id = p_company_id ORDER BY o.id FOR UPDATE);
  v_books := ARRAY(SELECT b.id FROM public.price_books b WHERE b.company_id = p_company_id ORDER BY b.id FOR UPDATE);
  v_lines := ARRAY(SELECT l.id FROM public.price_book_lines l WHERE l.price_book_id = ANY (v_books) ORDER BY l.id FOR UPDATE);
  v_plans := ARRAY(SELECT p.id FROM public.price_plans p WHERE p.company_id = p_company_id ORDER BY p.id FOR UPDATE);
  v_versions := ARRAY(SELECT v.id FROM public.price_plan_versions v WHERE v.company_id = p_company_id ORDER BY v.id FOR UPDATE);
  v_products := ARRAY(SELECT p.id FROM public.contract_products p WHERE p.company_id = p_company_id ORDER BY p.id FOR UPDATE);
  v_product_versions := ARRAY(SELECT v.id FROM public.contract_product_versions v
    WHERE v.contract_product_id = ANY (v_products) ORDER BY v.id FOR UPDATE);
  v_legal := ARRAY(SELECT l.id FROM public.legal_bundle_versions l
    WHERE l.company_id = p_company_id AND l.contract_product_version_id = ANY (v_product_versions) ORDER BY l.id FOR UPDATE);
  v_portfolio_prices := ARRAY(SELECT t.id FROM public.portfolio_monthly_prices t
    WHERE t.company_id = p_company_id AND (t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions))
    ORDER BY t.id FOR UPDATE);
  v_estimates := ARRAY(SELECT t.id FROM public.portfolio_price_estimates t
    WHERE t.company_id = p_company_id AND t.price_plan_version_id = ANY (v_versions) ORDER BY t.id FOR UPDATE);
  v_reviews := ARRAY(SELECT t.id FROM public.contract_pricing_migration_reviews t
    WHERE t.company_id = p_company_id AND t.price_plan_version_id = ANY (v_versions) ORDER BY t.id FOR UPDATE);
  v_rules := ARRAY(SELECT t.id FROM public.pricing_component_rules t WHERE t.company_id = p_company_id ORDER BY t.id FOR UPDATE);

  -- Usage evidence: any row refuses the whole purge.
  SELECT count(*) INTO v_count FROM public.customer_contracts t
  WHERE t.company_id = p_company_id OR t.contract_offer_id = ANY (v_offers) OR t.public_contract_offer_id = ANY (v_pco)
     OR t.contract_publication_version_id = ANY (v_cpv) OR t.price_book_id = ANY (v_books)
     OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions)
     OR t.contract_product_id = ANY (v_products) OR t.contract_product_version_id = ANY (v_product_versions)
     OR t.legal_bundle_version_id = ANY (v_legal);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('customer_contracts', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.customer_contract_acceptances t
  WHERE t.company_id = p_company_id OR t.contract_publication_version_id = ANY (v_cpv);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('customer_contract_acceptances', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.website_contract_quotes t
  WHERE t.company_id = p_company_id OR t.contract_publication_version_id = ANY (v_cpv) OR t.price_book_id = ANY (v_books)
     OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions)
     OR t.contract_product_id = ANY (v_products) OR t.contract_product_version_id = ANY (v_product_versions)
     OR t.legal_bundle_version_id = ANY (v_legal);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('website_contract_quotes', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.website_customer_applications t
  WHERE t.company_id = p_company_id OR t.contract_publication_version_id = ANY (v_cpv) OR t.public_contract_offer_id = ANY (v_pco)
     OR t.price_book_id = ANY (v_books) OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions)
     OR t.contract_product_id = ANY (v_products) OR t.contract_product_version_id = ANY (v_product_versions)
     OR t.legal_bundle_version_id = ANY (v_legal);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('website_customer_applications', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.external_contract_intakes t
  WHERE t.company_id = p_company_id OR t.contract_offer_id = ANY (v_offers) OR t.public_contract_offer_id = ANY (v_pco)
     OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('external_contract_intakes', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.contract_price_snapshots t
  WHERE t.company_id = p_company_id OR t.public_contract_offer_id = ANY (v_pco) OR t.price_book_id = ANY (v_books)
     OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('contract_price_snapshots', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.billing_underlays t
  WHERE t.company_id = p_company_id OR t.price_book_id = ANY (v_books)
     OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('billing_underlays', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.billing_underlay_items t
  WHERE t.company_id = p_company_id OR t.price_book_id = ANY (v_books) OR t.price_book_line_id = ANY (v_lines)
     OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('billing_underlay_items', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.customer_invoices t WHERE t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('customer_invoices', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.customer_invoice_lines t WHERE t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('customer_invoice_lines', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.portfolio_monthly_settlements t WHERE t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('portfolio_monthly_settlements', v_count); END IF;

  SELECT count(*) INTO v_count FROM gridex_billing_source.test_price_addendum_applications t
  WHERE t.company_id = p_company_id OR t.price_book_id = ANY (v_books)
     OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('test_price_addendum_applications', v_count); END IF;

  -- Tabellen kan saknas i miljöer där 20261029105939 inte körts; då finns inga rader att räkna.
  v_count := 0;
  IF to_regclass('gridex_unsigned_contract_revision.price_revisions') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM gridex_unsigned_contract_revision.price_revisions t
      WHERE t.company_id = $1 OR t.price_plan_version_id = ANY ($2)'
      INTO v_count USING p_company_id, v_versions;
  END IF;
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('unsigned_contract_price_revisions', v_count); END IF;

  -- Kan saknas i en miljö som inte har onboardingtransaktionen; då finns inga rader att räkna.
  v_count := 0;
  IF to_regclass('public.customer_onboarding_legal_snapshots') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.customer_onboarding_legal_snapshots t
      WHERE t.legal_bundle_version_id = ANY ($1)'
      INTO v_count USING v_legal;
  END IF;
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('customer_onboarding_legal_snapshots', v_count); END IF;

  SELECT count(*) INTO v_count FROM gridex_one_off_offer_binding.reservations t
  WHERE t.offer_id = ANY (v_offers) AND (t.intended_contract_id IS NOT NULL OR t.consumed_contract_id IS NOT NULL);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('one_off_offer_reservations', v_count); END IF;

  IF v_usage <> '{}'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'CATALOG_PURGE_USAGE_EVIDENCE', DETAIL = v_usage::text;
  END IF;

  -- Rows outside the company's purge set that point into it (a cascade or SET NULL would change them).
  SELECT count(*) INTO v_count FROM public.contract_offers t
  WHERE NOT (t.id = ANY (v_offers))
    AND (t.copied_from_contract_offer_id = ANY (v_offers) OR t.supersedes_offer_id = ANY (v_offers)
      OR t.price_book_id = ANY (v_books) OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions)
      OR t.contract_product_id = ANY (v_products) OR t.contract_product_version_id = ANY (v_product_versions)
      OR t.legal_bundle_version_id = ANY (v_legal));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('contract_offers', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.public_contract_offers t
  WHERE NOT (t.id = ANY (v_pco))
    AND (t.source_contract_offer_id = ANY (v_offers) OR t.supersedes_offer_id = ANY (v_pco)
      OR t.contract_publication_version_id = ANY (v_cpv) OR t.price_book_id = ANY (v_books)
      OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions)
      OR t.contract_product_id = ANY (v_products) OR t.contract_product_version_id = ANY (v_product_versions)
      OR t.legal_bundle_version_id = ANY (v_legal));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('public_contract_offers', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.contract_publication_versions t
  WHERE NOT (t.id = ANY (v_cpv))
    AND (t.legacy_public_contract_offer_id = ANY (v_pco) OR t.price_book_id = ANY (v_books)
      OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions)
      OR t.contract_product_version_id = ANY (v_product_versions) OR t.legal_bundle_version_id = ANY (v_legal));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('contract_publication_versions', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.contract_price_options t
  WHERE NOT (t.id = ANY (v_options))
    AND (t.contract_publication_version_id = ANY (v_cpv) OR t.price_plan_version_id = ANY (v_versions)
      OR t.contract_product_version_id = ANY (v_product_versions));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('contract_price_options', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.contract_price_option_area_prices t
  WHERE t.company_id <> p_company_id
    AND (t.price_plan_version_id = ANY (v_versions) OR t.contract_price_option_id = ANY (v_options));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('contract_price_option_area_prices', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.price_books t
  WHERE NOT (t.id = ANY (v_books)) AND (t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('price_books', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.contract_product_versions t
  WHERE NOT (t.id = ANY (v_product_versions))
    AND (t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions)
      OR t.supersedes_contract_product_version_id = ANY (v_product_versions));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('contract_product_versions', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.tenant_contract_assignments t
  WHERE NOT (t.id = ANY (v_assignments)) AND t.contract_product_version_id = ANY (v_product_versions);
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('tenant_contract_assignments', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.legal_bundle_versions t
  WHERE NOT (t.id = ANY (v_legal)) AND t.contract_product_version_id = ANY (v_product_versions);
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('legal_bundle_versions', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.portfolio_monthly_prices t
  WHERE NOT (t.id = ANY (v_portfolio_prices))
    AND (t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions)
      OR t.supersedes_id = ANY (v_portfolio_prices));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('portfolio_monthly_prices', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.portfolio_price_estimates t
  WHERE NOT (t.id = ANY (v_estimates)) AND t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('portfolio_price_estimates', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.contract_pricing_migration_reviews t
  WHERE NOT (t.id = ANY (v_reviews)) AND t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('contract_pricing_migration_reviews', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.pricing_component_rules t
  WHERE NOT (t.id = ANY (v_rules)) AND t.contract_offer_id = ANY (v_offers);
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('pricing_component_rules', v_count); END IF;

  IF v_foreign <> '{}'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'CATALOG_PURGE_FOREIGN_REFERENCE', DETAIL = v_foreign::text;
  END IF;

  -- Authorise the guarded deletes for this company and this transaction only.
  INSERT INTO gridex_catalog_purge.active_runs(txid, company_id) VALUES (txid_current(), p_company_id);
  PERFORM set_config('gridex.catalog_purge', p_company_id::text, true);
  PERFORM set_config('gridex.pricing_version_write', 'on', true);
  PERFORM set_config('gridex.public_offer_write', 'on', true);
  PERFORM set_config('gridex.version_transition', 'on', true);

  DELETE FROM public.contract_offer_versions t WHERE t.contract_offer_id = ANY (v_offers);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('contract_offer_versions', v_count);

  DELETE FROM public.contract_lifecycle_backfill_issues t
  WHERE t.contract_offer_id = ANY (v_offers) OR t.public_contract_offer_id = ANY (v_pco);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('contract_lifecycle_backfill_issues', v_count);

  DELETE FROM public.pricing_component_rules t WHERE t.id = ANY (v_rules);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('pricing_component_rules', v_count);

  DELETE FROM gridex_one_off_offer_binding.reservations t WHERE t.offer_id = ANY (v_offers);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('one_off_offer_reservations', v_count);

  DELETE FROM gridex_one_off_offer_binding.publish_authorizations t WHERE t.offer_id = ANY (v_offers);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('one_off_offer_publish_authorizations', v_count);

  DELETE FROM public.contract_price_option_area_prices t WHERE t.company_id = p_company_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('contract_price_option_area_prices', v_count);

  DELETE FROM public.contract_price_options t WHERE t.id = ANY (v_options);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('contract_price_options', v_count);

  -- One statement: the circular RESTRICT references are checked when the statement ends.
  WITH d_pco AS (
    DELETE FROM public.public_contract_offers t WHERE t.id = ANY (v_pco) RETURNING 1
  ), d_cpv AS (
    DELETE FROM public.contract_publication_versions t WHERE t.id = ANY (v_cpv) RETURNING 1
  ), d_offers AS (
    DELETE FROM public.contract_offers t WHERE t.id = ANY (v_offers) RETURNING 1
  )
  SELECT (SELECT count(*) FROM d_pco), (SELECT count(*) FROM d_cpv), (SELECT count(*) FROM d_offers)
  INTO v_n_pco, v_n_cpv, v_n_offers;
  v_deleted := v_deleted || jsonb_build_object('public_contract_offers', v_n_pco,
    'contract_publication_versions', v_n_cpv, 'contract_offers', v_n_offers);

  DELETE FROM public.price_book_lines t WHERE t.id = ANY (v_lines);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('price_book_lines', v_count);

  DELETE FROM public.price_books t WHERE t.id = ANY (v_books);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('price_books', v_count);

  DELETE FROM public.contract_pricing_migration_reviews t WHERE t.id = ANY (v_reviews);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('contract_pricing_migration_reviews', v_count);

  DELETE FROM public.portfolio_price_estimates t WHERE t.id = ANY (v_estimates);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('portfolio_price_estimates', v_count);

  -- One statement: supersedes_id stays inside the set; the price history follows by cascade.
  DELETE FROM public.portfolio_monthly_prices t WHERE t.id = ANY (v_portfolio_prices);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('portfolio_monthly_prices', v_count);

  DELETE FROM public.legal_bundle_version_documents t WHERE t.legal_bundle_version_id = ANY (v_legal);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('legal_bundle_version_documents', v_count);

  DELETE FROM public.legal_bundle_versions t WHERE t.id = ANY (v_legal);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('legal_bundle_versions', v_count);

  DELETE FROM public.tenant_contract_channels t WHERE t.assignment_id = ANY (v_assignments);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('tenant_contract_channels', v_count);

  DELETE FROM public.contract_publications t WHERE t.id = ANY (v_publications);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('contract_publications', v_count);

  DELETE FROM public.tenant_contract_assignments t WHERE t.id = ANY (v_assignments);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('tenant_contract_assignments', v_count);

  -- One statement: supersedes_contract_product_version_id stays inside the set.
  DELETE FROM public.contract_product_versions t WHERE t.id = ANY (v_product_versions);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('contract_product_versions', v_count);

  DELETE FROM public.contract_products t WHERE t.id = ANY (v_products);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('contract_products', v_count);

  DELETE FROM public.price_components t WHERE t.price_plan_version_id = ANY (v_versions);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('price_components', v_count);

  DELETE FROM public.base_price_components t WHERE t.price_plan_version_id = ANY (v_versions);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('base_price_components', v_count);

  DELETE FROM public.price_plan_versions t WHERE t.id = ANY (v_versions);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('price_plan_versions', v_count);

  DELETE FROM public.price_plans t WHERE t.id = ANY (v_plans);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('price_plans', v_count);

  v_retained := jsonb_build_object(
    'price_plans', (SELECT count(*) FROM public.price_plans p WHERE p.company_id = p_company_id),
    'price_plan_versions', (SELECT count(*) FROM public.price_plan_versions v WHERE v.company_id = p_company_id),
    'contract_products', (SELECT count(*) FROM public.contract_products p WHERE p.company_id = p_company_id),
    'tenant_contract_assignments', (SELECT count(*) FROM public.tenant_contract_assignments a WHERE a.company_id = p_company_id),
    'pricing_component_rules', (SELECT count(*) FROM public.pricing_component_rules r WHERE r.company_id = p_company_id),
    'legal_bundle_versions', (SELECT count(*) FROM public.legal_bundle_versions l WHERE l.company_id = p_company_id),
    'portfolio_monthly_prices', (SELECT count(*) FROM public.portfolio_monthly_prices t WHERE t.company_id = p_company_id),
    'contract_pricing_migration_reviews', (SELECT count(*) FROM public.contract_pricing_migration_reviews t
      WHERE t.company_id = p_company_id));

  -- Close the authorisation before anything else in the caller's transaction can run.
  DELETE FROM gridex_catalog_purge.active_runs r WHERE r.txid = txid_current();
  PERFORM set_config('gridex.catalog_purge', '', true);
  PERFORM set_config('gridex.pricing_version_write', v_prev_pricing, true);
  PERFORM set_config('gridex.public_offer_write', v_prev_offer, true);
  PERFORM set_config('gridex.version_transition', v_prev_transition, true);

  INSERT INTO public.audit_logs(company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  VALUES (p_company_id, NULL, 'system', 'catalog_purge', 'company_contract_catalog', p_company_id::text,
    'contract_catalog.purged', NULL, NULL,
    jsonb_build_object('reason', v_reason, 'deleted', v_deleted, 'retained', v_retained, 'version', 2,
      'source', 'gridex_purge_unused_company_catalog_v2'),
    gen_random_uuid()::text, 'catalog-purge:' || p_company_id::text,
    'company_contract_catalog', p_company_id::text, NULL, 'purged')
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object('company_id', p_company_id, 'version', 2, 'deleted', v_deleted, 'retained', v_retained,
    'audit_log_id', v_audit_id);
END
$fn$;

REVOKE ALL ON FUNCTION public.gridex_purge_unused_company_catalog_v2(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_unused_company_catalog_v2(uuid, text, text) TO service_role;
COMMENT ON FUNCTION public.gridex_purge_unused_company_catalog_v2(uuid, text, text) IS
  'Raderar ett bolags hela avtals- och priskatalog inklusive prisplaner, avtalsprodukter och publiceringar i en transaktion; vägrar vid användningsbevis eller främmande referens. Endast service_role (20261219400000).';

COMMIT;
