-- Kontrollerad radering av ett bolags oanvända avtalskatalog (ägarbeslut 2026-12-19
-- "radera alla prisböcker så vi börjar på nytt"; avtalsplanen punkt 8 "funktion radera
-- oanvänt avtal, kontrollerad, i en transaktion").
--
-- public.gridex_purge_unused_company_catalog_v1(p_company_id, p_reason, p_confirm)
--  - endast service_role (revoke från public, anon, authenticated);
--  - kräver p_confirm = 'RADERA KATALOG ' || p_company_id och en icke-tom orsak;
--  - låser bolagets katalograder och vägrar (inget raderas) om något användningsbevis finns:
--    kundavtal, avtalsaccepter, webboffertar, webbansökningar, externa intag,
--    avtalsprissnapshots, faktureringsunderlag/-rader (bolagets rader eller rader som pekar
--    på katalogen), fakturor/fakturarader och portföljavräkningar på bolagets
--    prisversioner, testpristillägg, osignerade prisrevisioner och förbrukade/avsedda
--    engångsreservationer;
--  - vägrar också om en rad utanför bolagets katalog (t.ex. ett annat bolag) pekar in i den;
--  - raderar sedan bolagets hela kataloggraf: områdespriser, prisalternativ, publika
--    erbjudanden, publiceringsversioner, avtalserbjudanden (alla livscykelstatusar),
--    erbjudandeversioner, priskomponentregler bundna till erbjudanden, livscykelärenden,
--    engångsreservationer/-behörigheter, prisboksrader och prisböcker. Prisplaner och deras
--    versioner (med priskomponenter) raderas per plan endast om planen inte längre används
--    av något som finns kvar (avtalsproduktversioner, portföljmånadspriser,
--    portföljprisestimat, prismigreringsgranskningar eller katalograder utanför urvalet);
--    annars behålls hela planen och räknas i "retained";
--  - de cirkulära RESTRICT-referenserna (publiceringsversion <-> publikt erbjudande,
--    publikt erbjudande -> ersatt/källa, avtalserbjudande -> kopia/ersatt) bryts genom att
--    alla tre tabellerna raderas i en och samma sats (FK-kontrollen sker vid satsens slut);
--  - skriver en audit_logs-rad med orsak och antal per tabell och returnerar antalen.
--
-- Spärrar: triggrar stängs aldrig av och session_replication_role används inte.
--  - gridex.pricing_version_write, gridex.public_offer_write och gridex.version_transition
--    sätts transaktionslokalt endast under anropet och återställs före retur.
--  - gridex_lock_commercial_child och gridex_protect_closed_contract_delete saknar
--    förbikoppling. De ersätts (framåt) med en enda tillagd gren: en DELETE släpps igenom
--    endast när gridex.catalog_purge är radens company_id OCH den pågående transaktionen
--    har en aktiv körning registrerad av reningsfunktionen själv
--    (gridex_catalog_purge.active_runs, txid; tabellen kan bara skrivas av funktionens
--    ägare). Allt annat beteende i spärrarna är oförändrat.
BEGIN;

CREATE SCHEMA IF NOT EXISTS gridex_catalog_purge;
REVOKE ALL ON SCHEMA gridex_catalog_purge FROM PUBLIC;
GRANT USAGE ON SCHEMA gridex_catalog_purge TO anon, authenticated, service_role;

CREATE TABLE gridex_catalog_purge.active_runs (
  txid bigint PRIMARY KEY,
  company_id uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE gridex_catalog_purge.active_runs FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE gridex_catalog_purge.active_runs IS
  'Aktiv katalogrensning per transaktion. Skrivs och töms endast av public.gridex_purge_unused_company_catalog_v1 (20261219360000).';

-- True endast inne i reningsfunktionen för exakt detta bolag och denna transaktion.
CREATE FUNCTION gridex_catalog_purge.delete_authorized_v1(p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $fn$
  SELECT p_company_id IS NOT NULL
    AND coalesce(current_setting('gridex.catalog_purge', true), '') = p_company_id::text
    AND EXISTS (
      SELECT 1 FROM gridex_catalog_purge.active_runs r
      WHERE r.txid = txid_current() AND r.company_id = p_company_id)
$fn$;
REVOKE ALL ON FUNCTION gridex_catalog_purge.delete_authorized_v1(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gridex_catalog_purge.delete_authorized_v1(uuid) TO anon, authenticated, service_role;

-- Kanonisk kropp oförändrad utom blocket "catalog purge (20261219360000)".
CREATE OR REPLACE FUNCTION public.gridex_lock_commercial_child() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_price_plan_version_id uuid:=old.price_plan_version_id;
  v_old_projection jsonb;
  v_new_projection jsonb;
  v_repair boolean:=coalesce(
    current_setting('gridex.publication_graph_repair',true),'')='on';
begin
  -- catalog purge (20261219360000) begin
  if tg_op='DELETE' and old.company_id is not null
     and coalesce(current_setting('gridex.catalog_purge',true),'')=old.company_id::text then
    if gridex_catalog_purge.delete_authorized_v1(old.company_id) then
      return old;
    end if;
  end if;
  -- catalog purge (20261219360000) end
  if not exists(
    select 1 from public.price_plan_versions version_row
    where version_row.id=v_price_plan_version_id
      and version_row.locked_at is not null
  ) then
    return case when tg_op='DELETE' then old else new end;
  end if;

  if tg_op='DELETE' or tg_table_name<>'contract_price_options' then
    raise exception using errcode='55000',
      message='locked_commercial_pricing_is_immutable';
  end if;

  v_old_projection:=to_jsonb(old)-array[
    'contract_publication_version_id','customer_type',
    'is_default','selection_required'
  ]::text[];
  v_new_projection:=to_jsonb(new)-array[
    'contract_publication_version_id','customer_type',
    'is_default','selection_required'
  ]::text[];

  if v_old_projection is distinct from v_new_projection then
    raise exception using errcode='55000',
      message='locked_commercial_pricing_is_immutable';
  end if;
  if not (
    old.contract_publication_version_id is not distinct from
      new.contract_publication_version_id
    or (
      v_repair
      and old.contract_publication_version_id is null
      and new.contract_publication_version_id is not null
      and (
        current_user in ('postgres','supabase_admin','service_role')
        or pg_has_role(current_user,'service_role','member')
      )
    )
  ) then
    raise exception using errcode='55000',
      message='locked_commercial_pricing_is_immutable';
  end if;
  if not (
    old.customer_type is not distinct from new.customer_type
    or (old.customer_type is null and new.customer_type is not null)
  ) or not (
    old.is_default is not distinct from new.is_default
    or (old.is_default is null and new.is_default is not null)
  ) or not (
    old.selection_required is not distinct from new.selection_required
    or (old.selection_required is null and new.selection_required is not null)
  ) then
    raise exception using errcode='55000',
      message='locked_commercial_pricing_is_immutable';
  end if;
  return new;
end $$;

-- Kanonisk kropp oförändrad utom blocket "catalog purge (20261219360000)".
CREATE OR REPLACE FUNCTION public.gridex_protect_closed_contract_delete() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  -- catalog purge (20261219360000) begin
  if old.company_id is not null
     and coalesce(current_setting('gridex.catalog_purge',true),'')=old.company_id::text then
    if gridex_catalog_purge.delete_authorized_v1(old.company_id) then
      return old;
    end if;
  end if;
  -- catalog purge (20261219360000) end
  if old.lifecycle_status='closed' then
    raise exception using errcode='55000',message='contract_closed_terminal';
  end if;
  return old;
end $$;

CREATE FUNCTION public.gridex_purge_unused_company_catalog_v1(p_company_id uuid, p_reason text, p_confirm text)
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
  v_purge_plans uuid[];
  v_purge_versions uuid[];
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

  PERFORM pg_advisory_xact_lock(hashtextextended('gridex_catalog_purge:' || p_company_id::text, 0));

  -- Scope and row locks (FOR UPDATE blocks concurrent FK inserts that would reference the rows).
  v_offers := ARRAY(SELECT o.id FROM public.contract_offers o WHERE o.company_id = p_company_id ORDER BY o.id FOR UPDATE);
  v_pco := ARRAY(SELECT o.id FROM public.public_contract_offers o WHERE o.company_id = p_company_id ORDER BY o.id FOR UPDATE);
  v_cpv := ARRAY(
    SELECT v.id FROM public.contract_publication_versions v
    WHERE v.contract_publication_id IN (
      SELECT p.id FROM public.contract_publications p
      JOIN public.tenant_contract_assignments a ON a.id = p.assignment_id
      WHERE a.company_id = p_company_id)
    ORDER BY v.id FOR UPDATE);
  v_options := ARRAY(SELECT o.id FROM public.contract_price_options o WHERE o.company_id = p_company_id ORDER BY o.id FOR UPDATE);
  v_books := ARRAY(SELECT b.id FROM public.price_books b WHERE b.company_id = p_company_id ORDER BY b.id FOR UPDATE);
  v_lines := ARRAY(SELECT l.id FROM public.price_book_lines l WHERE l.price_book_id = ANY (v_books) ORDER BY l.id FOR UPDATE);
  v_plans := ARRAY(SELECT p.id FROM public.price_plans p WHERE p.company_id = p_company_id ORDER BY p.id FOR UPDATE);
  v_versions := ARRAY(SELECT v.id FROM public.price_plan_versions v WHERE v.company_id = p_company_id ORDER BY v.id FOR UPDATE);

  -- Usage evidence: any row refuses the whole purge.
  SELECT count(*) INTO v_count FROM public.customer_contracts t
  WHERE t.company_id = p_company_id OR t.contract_offer_id = ANY (v_offers) OR t.public_contract_offer_id = ANY (v_pco)
     OR t.contract_publication_version_id = ANY (v_cpv) OR t.price_book_id = ANY (v_books)
     OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('customer_contracts', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.customer_contract_acceptances t
  WHERE t.company_id = p_company_id OR t.contract_publication_version_id = ANY (v_cpv);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('customer_contract_acceptances', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.website_contract_quotes t
  WHERE t.company_id = p_company_id OR t.contract_publication_version_id = ANY (v_cpv) OR t.price_book_id = ANY (v_books)
     OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('website_contract_quotes', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.website_customer_applications t
  WHERE t.company_id = p_company_id OR t.contract_publication_version_id = ANY (v_cpv) OR t.public_contract_offer_id = ANY (v_pco)
     OR t.price_book_id = ANY (v_books) OR t.price_plan_id = ANY (v_plans) OR t.price_plan_version_id = ANY (v_versions);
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

  SELECT count(*) INTO v_count FROM gridex_one_off_offer_binding.reservations t
  WHERE t.offer_id = ANY (v_offers) AND (t.intended_contract_id IS NOT NULL OR t.consumed_contract_id IS NOT NULL);
  IF v_count > 0 THEN v_usage := v_usage || jsonb_build_object('one_off_offer_reservations', v_count); END IF;

  IF v_usage <> '{}'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'CATALOG_PURGE_USAGE_EVIDENCE', DETAIL = v_usage::text;
  END IF;

  -- Catalog rows outside the company's purge set that point into it.
  SELECT count(*) INTO v_count FROM public.contract_offers t
  WHERE NOT (t.id = ANY (v_offers))
    AND (t.copied_from_contract_offer_id = ANY (v_offers) OR t.supersedes_offer_id = ANY (v_offers));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('contract_offers', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.public_contract_offers t
  WHERE NOT (t.id = ANY (v_pco))
    AND (t.source_contract_offer_id = ANY (v_offers) OR t.supersedes_offer_id = ANY (v_pco)
      OR t.contract_publication_version_id = ANY (v_cpv) OR t.price_book_id = ANY (v_books));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('public_contract_offers', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.contract_publication_versions t
  WHERE NOT (t.id = ANY (v_cpv))
    AND (t.legacy_public_contract_offer_id = ANY (v_pco) OR t.price_book_id = ANY (v_books));
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('contract_publication_versions', v_count); END IF;

  SELECT count(*) INTO v_count FROM public.contract_price_options t
  WHERE NOT (t.id = ANY (v_options)) AND t.contract_publication_version_id = ANY (v_cpv);
  IF v_count > 0 THEN v_foreign := v_foreign || jsonb_build_object('contract_price_options', v_count); END IF;

  IF v_foreign <> '{}'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'CATALOG_PURGE_FOREIGN_REFERENCE', DETAIL = v_foreign::text;
  END IF;

  -- Price plans are purged per plan, only when nothing that stays behind still uses the plan or its versions.
  v_purge_plans := ARRAY(
    SELECT p.id FROM public.price_plans p
    WHERE p.id = ANY (v_plans)
      AND NOT EXISTS (SELECT 1 FROM public.contract_product_versions t
        WHERE t.price_plan_id = p.id
           OR t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id))
      AND NOT EXISTS (SELECT 1 FROM public.portfolio_monthly_prices t
        WHERE t.price_plan_id = p.id
           OR t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id))
      AND NOT EXISTS (SELECT 1 FROM public.portfolio_price_estimates t
        WHERE t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id))
      AND NOT EXISTS (SELECT 1 FROM public.contract_pricing_migration_reviews t
        WHERE t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id))
      AND NOT EXISTS (SELECT 1 FROM public.contract_publication_versions t
        WHERE NOT (t.id = ANY (v_cpv)) AND (t.price_plan_id = p.id
           OR t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id)))
      AND NOT EXISTS (SELECT 1 FROM public.public_contract_offers t
        WHERE NOT (t.id = ANY (v_pco)) AND (t.price_plan_id = p.id
           OR t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id)))
      AND NOT EXISTS (SELECT 1 FROM public.contract_offers t
        WHERE NOT (t.id = ANY (v_offers)) AND (t.price_plan_id = p.id
           OR t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id)))
      AND NOT EXISTS (SELECT 1 FROM public.price_books t
        WHERE NOT (t.id = ANY (v_books)) AND (t.price_plan_id = p.id
           OR t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id)))
      AND NOT EXISTS (SELECT 1 FROM public.contract_price_options t
        WHERE NOT (t.id = ANY (v_options))
          AND t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id))
      AND NOT EXISTS (SELECT 1 FROM public.contract_price_option_area_prices t
        WHERE t.company_id <> p_company_id
          AND t.price_plan_version_id IN (SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = p.id))
    ORDER BY p.id);
  v_purge_versions := ARRAY(
    SELECT v.id FROM public.price_plan_versions v WHERE v.price_plan_id = ANY (v_purge_plans) ORDER BY v.id);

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

  DELETE FROM public.pricing_component_rules t WHERE t.contract_offer_id = ANY (v_offers);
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

  DELETE FROM public.price_components t WHERE t.price_plan_version_id = ANY (v_purge_versions);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('price_components', v_count);

  DELETE FROM public.base_price_components t WHERE t.price_plan_version_id = ANY (v_purge_versions);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('base_price_components', v_count);

  DELETE FROM public.price_plan_versions t WHERE t.id = ANY (v_purge_versions);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('price_plan_versions', v_count);

  DELETE FROM public.price_plans t WHERE t.id = ANY (v_purge_plans);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_deleted := v_deleted || jsonb_build_object('price_plans', v_count);

  v_retained := jsonb_build_object(
    'price_plans', (SELECT count(*) FROM public.price_plans p WHERE p.company_id = p_company_id),
    'price_plan_versions', (SELECT count(*) FROM public.price_plan_versions v WHERE v.company_id = p_company_id),
    'contract_publications', (SELECT count(*) FROM public.contract_publications p
      JOIN public.tenant_contract_assignments a ON a.id = p.assignment_id WHERE a.company_id = p_company_id),
    'pricing_component_rules_without_offer', (SELECT count(*) FROM public.pricing_component_rules r
      WHERE r.company_id = p_company_id AND r.contract_offer_id IS NULL));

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
    jsonb_build_object('reason', v_reason, 'deleted', v_deleted, 'retained', v_retained,
      'source', 'gridex_purge_unused_company_catalog_v1'),
    gen_random_uuid()::text, 'catalog-purge:' || p_company_id::text,
    'company_contract_catalog', p_company_id::text, NULL, 'purged')
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object('company_id', p_company_id, 'deleted', v_deleted, 'retained', v_retained,
    'audit_log_id', v_audit_id);
END
$fn$;

REVOKE ALL ON FUNCTION public.gridex_purge_unused_company_catalog_v1(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_unused_company_catalog_v1(uuid, text, text) TO service_role;
COMMENT ON FUNCTION public.gridex_purge_unused_company_catalog_v1(uuid, text, text) IS
  'Raderar ett bolags oanvända avtalskatalog i en transaktion; vägrar vid användningsbevis. Endast service_role (20261219360000).';

COMMIT;
