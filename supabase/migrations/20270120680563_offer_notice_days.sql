-- AVT-015. Bevara hela kalenderdagar genom prisversion, publicering och kundens val.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION pg_temp.notice_days_patch(target regprocedure, original text, replacement text)
RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE prior text; updated text; attrs jsonb;
BEGIN
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=target;
  IF cardinality(string_to_array(prior,original))<>2 THEN RAISE EXCEPTION 'notice_days_predecessor_changed %',target; END IF;
  updated:=replace(prior,original,replacement);
  EXECUTE replace(pg_get_functiondef(target),prior,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs)
  THEN RAISE EXCEPTION 'notice_days_attributes_changed %',target; END IF;
END $patch$;

ALTER TABLE public.contract_offers
  ADD COLUMN default_notice_days integer,
  ADD CONSTRAINT contract_offers_notice_days_valid
    CHECK (default_notice_days IS NULL OR (default_notice_days BETWEEN 1 AND 365 AND coalesce(default_notice_months,0)=0));

ALTER TABLE public.contract_product_versions
  ADD COLUMN notice_days integer,
  ADD CONSTRAINT contract_product_versions_notice_days_valid
    CHECK (notice_days IS NULL OR (notice_days BETWEEN 1 AND 365 AND coalesce(notice_months,0)=0));

ALTER TABLE public.public_contract_offers
  ADD COLUMN notice_days integer,
  ADD CONSTRAINT public_contract_offers_notice_days_valid
    CHECK (notice_days IS NULL OR (notice_days BETWEEN 1 AND 365 AND coalesce(notice_months,0)=0));

ALTER TABLE public.contract_price_options
  ADD COLUMN notice_days integer,
  ADD CONSTRAINT contract_price_options_notice_days_valid
    CHECK (notice_days IS NULL OR (notice_days BETWEEN 1 AND 365 AND coalesce(notice_months,0)=0));

SELECT pg_temp.notice_days_patch('public.gridex_upsert_internal_contract_offer(uuid, uuid, jsonb, jsonb, uuid)',
  $old$default_notice_months,optional_fee_lines,$old$,
  $new$default_notice_months,default_notice_days,optional_fee_lines,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_upsert_internal_contract_offer(uuid, uuid, jsonb, jsonb, uuid)',
  $old$nullif(p_payload->>'default_notice_months','')::integer,$old$,
  $new$nullif(p_payload->>'default_notice_months','')::integer,nullif(p_payload->>'default_notice_days','')::integer,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_upsert_internal_contract_offer(uuid, uuid, jsonb, jsonb, uuid)',
  $old$default_notice_months=excluded.default_notice_months,$old$,
  $new$default_notice_months=excluded.default_notice_months,default_notice_days=excluded.default_notice_days,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_upsert_internal_contract_offer_v3(uuid, uuid, jsonb, jsonb, uuid)',
  $old$notice_months,$old$,
  $new$notice_months,notice_days,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_upsert_internal_contract_offer_v3(uuid, uuid, jsonb, jsonb, uuid)',
  $old$(v_option->>'notice_months')::integer,$old$,
  $new$(v_option->>'notice_months')::integer,(v_option->>'notice_days')::integer,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_sync_internal_offer_to_canonical(uuid)',
  $old$'schema','gridex_contract_product_version_v5',$old$,
  $new$'schema','gridex_contract_product_version_v5','notice_days',o.default_notice_days,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_sync_internal_offer_to_canonical(uuid)',
  $old$binding_months,notice_months,price_areas,$old$,
  $new$binding_months,notice_months,notice_days,price_areas,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_sync_internal_offer_to_canonical(uuid)',
  $old$o.default_notice_months,$old$,
  $new$o.default_notice_months,o.default_notice_days,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_sync_public_offer_to_canonical(uuid)',
  $old$v_hash:=encode(digest(v_commercial::text$old$,
  $new$if o.notice_days is not null then
    v_commercial:=v_commercial||jsonb_build_object('notice_days',o.notice_days);
  end if;
  v_hash:=encode(digest(v_commercial::text$new$);
SELECT pg_temp.notice_days_patch('public.gridex_sync_public_offer_to_canonical(uuid)',
  $old$binding_months,notice_months,price_areas,$old$,
  $new$binding_months,notice_months,notice_days,price_areas,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_sync_public_offer_to_canonical(uuid)',
  $old$o.notice_months,o.price_areas$old$,
  $new$o.notice_months,o.notice_days,o.price_areas$new$);

SELECT pg_temp.notice_days_patch('public.gridex_upsert_public_contract_offer(uuid, uuid, text, jsonb, jsonb, uuid)',
  $old$notice_months=nullif(p_payload->>'notice_months','')::integer,$old$,
  $new$notice_months=nullif(p_payload->>'notice_months','')::integer,notice_days=nullif(p_payload->>'notice_days','')::integer,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_upsert_public_contract_offer(uuid, uuid, text, jsonb, jsonb, uuid)',
  $old$binding_months,notice_months,automatic_renewal$old$,
  $new$binding_months,notice_months,notice_days,automatic_renewal$new$);
SELECT pg_temp.notice_days_patch('public.gridex_upsert_public_contract_offer(uuid, uuid, text, jsonb, jsonb, uuid)',
  $old$nullif(p_payload->>'notice_months','')::integer,coalesce$old$,
  $new$nullif(p_payload->>'notice_months','')::integer,nullif(p_payload->>'notice_days','')::integer,coalesce$new$);

SELECT pg_temp.notice_days_patch('public.gridex_publish_contract_channel(uuid, uuid, text, uuid)',
  $old$binding_months,notice_months,$old$,
  $new$binding_months,notice_months,notice_days,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_publish_contract_channel(uuid, uuid, text, uuid)',
  $old$o.default_binding_months,o.default_notice_months,$old$,
  $new$o.default_binding_months,o.default_notice_months,o.default_notice_days,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_publish_contract_channel(uuid, uuid, text, uuid)',
  $old$notice_months=o.default_notice_months,$old$,
  $new$notice_months=o.default_notice_months,notice_days=o.default_notice_days,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_materialize_publication_price_options_v1(uuid, uuid)',
  $old$notice_months,auto_renew_enabled$old$,
  $new$notice_months,notice_days,auto_renew_enabled$new$);
SELECT pg_temp.notice_days_patch('public.gridex_materialize_publication_price_options_v1(uuid, uuid)',
  $old$source.notice_months,$old$,
  $new$source.notice_months,source.notice_days,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_materialize_publication_price_options_v1(uuid, uuid)',
  $old$
   and source.notice_months is not distinct from target.notice_months$old$,
  $new$
   and source.notice_months is not distinct from target.notice_months
   and source.notice_days is not distinct from target.notice_days$new$);

SELECT pg_temp.notice_days_patch('public.gridex_apply_public_contract_backfill_v1(uuid, uuid, uuid, text, uuid)',
  $old$notice_months,auto_renew_enabled$old$,
  $new$notice_months,notice_days,auto_renew_enabled$new$);
SELECT pg_temp.notice_days_patch('public.gridex_apply_public_contract_backfill_v1(uuid, uuid, uuid, text, uuid)',
  $old$source.notice_months,$old$,
  $new$source.notice_months,source.notice_days,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_publication_price_options_json_v1(uuid)',
  $old$'notice_months',o.notice_months,$old$,
  $new$'notice_months',o.notice_months,'notice_days',o.notice_days,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_seed_publication_price_option_template_v2(uuid, uuid)',
  $old$    notice_months,
$old$,
  $new$    notice_months,
    notice_days,
$new$);
SELECT pg_temp.notice_days_patch('public.gridex_seed_publication_price_option_template_v2(uuid, uuid)',
  $old$coalesce(v_product_version.notice_months,
      v_offer.default_notice_months, 0),$old$,
  $new$case when v_product_version.notice_days is not null then 0
      else coalesce(v_product_version.notice_months,v_offer.default_notice_months,0) end,
    case when v_product_version.notice_months is null then coalesce(v_product_version.notice_days,v_offer.default_notice_days)
      else v_product_version.notice_days end,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_legacy_internal_offer_pricing_snapshot(uuid)',
  $old$'notice_months',o.default_notice_months,$old$,
  $new$'notice_months',o.default_notice_months,'notice_days',o.default_notice_days,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_create_internal_customer_contract_v1(uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, uuid)',
  $old$binding_months,notice_months,$old$,
  $new$binding_months,notice_months,notice_days,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_internal_customer_contract_v1(uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, uuid)',
  $old$v_option.notice_months,$old$,
  $new$case when v_option.notice_days is null then v_option.notice_months end,v_option.notice_days,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_create_website_customer_contract(uuid, jsonb, text)',
  $old$  v_notice_months integer;
$old$,
  $new$  v_notice_months integer;
  v_notice_days integer;
$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_website_customer_contract(uuid, jsonb, text)',
  $old$o.notice_months into v_binding_months,v_notice_months$old$,
  $new$o.notice_months,o.notice_days into v_binding_months,v_notice_months,v_notice_days$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_website_customer_contract(uuid, jsonb, text)',
  $old$ v_notice_months:=v_offer.notice_months;$old$,
  $new$ v_notice_months:=v_offer.notice_months; v_notice_days:=v_offer.notice_days;$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_website_customer_contract(uuid, jsonb, text)',
  $old$coalesce(v_notice_months,0)) then$old$,
  $new$coalesce(v_notice_months,0))
     or (nullif(p_contract_payload->>'notice_days','') is not null
      and (p_contract_payload->>'notice_days')::integer is distinct from v_notice_days) then$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_website_customer_contract(uuid, jsonb, text)',
  $old$binding_months,notice_months,$old$,
  $new$binding_months,notice_months,notice_days,$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_website_customer_contract(uuid, jsonb, text)',
  $old$v_binding_months,v_notice_months,
$old$,
  $new$v_binding_months,case when v_notice_days is null then v_notice_months end,v_notice_days,
$new$);

SELECT pg_temp.notice_days_patch('public.gridex_create_partner_contract_v1(uuid, uuid, jsonb)',
  $old$  v_notice_months integer;
$old$,
  $new$  v_notice_months integer;
  v_notice_days integer;
$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_partner_contract_v1(uuid, uuid, jsonb)',
  $old$cpv.notice_months, $old$,
  $new$case when cpv.notice_days is null then cpv.notice_months end, cpv.notice_days, $new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_partner_contract_v1(uuid, uuid, jsonb)',
  $old$v_notice_months, v_auto_renew$old$,
  $new$v_notice_months, v_notice_days, v_auto_renew$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_partner_contract_v1(uuid, uuid, jsonb)',
  $old$    notice_months,
$old$,
  $new$    notice_months,
    notice_days,
$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_partner_contract_v1(uuid, uuid, jsonb)',
  $old$    v_notice_months,
$old$,
  $new$    v_notice_months,
    v_notice_days,
$new$);
SELECT pg_temp.notice_days_patch('public.gridex_create_partner_contract_v1(uuid, uuid, jsonb)',
  $old$
      and cc.notice_months is not distinct from v_notice_months$old$,
  $new$
      and cc.notice_months is not distinct from v_notice_months
      and cc.notice_days is not distinct from v_notice_days$new$);

SELECT pg_temp.notice_days_patch('public.gridex_last_resort_read_v1(uuid, uuid, uuid, text)',
  $old$'noticeMonths', o.notice_months,$old$,
  $new$'noticeMonths', o.notice_months, 'noticeDays', o.notice_days,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_edit_unsigned_customer_contract_v1(uuid, uuid, uuid, uuid, uuid, timestamp with time zone, jsonb, boolean)',
  $old$'default_notice_months',n.notice_months,$old$,
  $new$'default_notice_months',n.notice_months,'default_notice_days',n.notice_days,$new$);

SELECT pg_temp.notice_days_patch('public.gridex_prepare_manual_contract_binding(uuid, jsonb, jsonb, uuid)',
  $old$  if p_payload->'default_notice_months' is null and p_payload ? 'notice_months' then
    p_payload := p_payload || jsonb_build_object('default_notice_months',p_payload->'notice_months');
  end if;
$old$,
  $new$  if p_payload->'default_notice_months' is null and p_payload ? 'notice_months' then
    p_payload := p_payload || jsonb_build_object('default_notice_months',p_payload->'notice_months');
  end if;
  if p_payload->'default_notice_days' is null and p_payload ? 'notice_days' then
    p_payload := p_payload || jsonb_build_object('default_notice_days',p_payload->'notice_days');
  end if;
$new$);

-- Även en kundspecifik mall som byggs när signeringen förbereds får exakt samma tid.
SELECT pg_temp.notice_days_patch('public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)',
  $old$'notice_months',v_contract.notice_months,
          'valid_from'$old$,
  $new$'notice_months',v_contract.notice_months,'notice_days',v_contract.notice_days,
          'valid_from'$new$);
SELECT pg_temp.notice_days_patch('public.gridex_finalize_admin_imported_signed_agreement_v1()',
  $old$'notice_months', v_contract.notice_months,
          'valid_from'$old$,
  $new$'notice_months', v_contract.notice_months,'notice_days', v_contract.notice_days,
          'valid_from'$new$);

-- Lägg bara till kolumnen sist. Återanvänd vyernas befintliga synlighetsvillkor.
DO $views$
DECLARE definition text; item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('canonical_internal_contract_offers_v', 'contract_offers', 'default_notice_days'),
    ('canonical_public_contract_offers_v', 'public_contract_offers', 'notice_days'),
    ('canonical_visible_public_contracts_v', 'public_contract_offers', 'notice_days'),
    ('gridex_public_contract_offer_admin_v', 'public_contract_offers', 'notice_days')
  ) AS source(view_name,table_name,field_name)
  LOOP
    definition := rtrim(pg_get_viewdef(format('public.%I',item.view_name)::regclass), E' ;\n');
    EXECUTE format('CREATE OR REPLACE VIEW public.%I WITH (security_invoker=true) AS
      SELECT feed.*, offer.%I FROM (%s) feed
      LEFT JOIN public.%I offer ON offer.company_id=feed.company_id AND offer.id=feed.id',
      item.view_name,item.field_name,definition,item.table_name);
  END LOOP;
  definition := rtrim(pg_get_viewdef('public.tenant_contract_catalog_v'::regclass), E' ;\n');
  EXECUTE format('CREATE OR REPLACE VIEW public.tenant_contract_catalog_v WITH (security_invoker=true) AS
    SELECT feed.*, version.notice_days FROM (%s) feed
    LEFT JOIN public.contract_product_versions version ON version.id=feed.contract_product_version_id', definition);
END $views$;

DROP FUNCTION pg_temp.notice_days_patch(regprocedure,text,text);
COMMIT;
