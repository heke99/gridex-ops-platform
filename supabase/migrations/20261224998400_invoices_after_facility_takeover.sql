-- Fakturor för en tidigare kund på en mätpunkt som har fått en ny kund (efter 20261224990100), och avtal utan egen mätpunkt.
--
--   * Samlingsfakturan godtar den anläggning som mätpunkten hörde till för just den kunden.
--   * Vid attest fryses inte den nya kundens årsförbrukning på den tidigare kundens faktura.
--   * Underlaget på uppskattad förbrukning godtar avtal utan mätpunkt med samma regel som andra underlag (20261224995300).
--
-- Funktionerna ändras i den kropp som gäller när migreringen körs. Varje ankare måste finnas exakt en gång, annars avbryts
-- migreringen.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local check_function_bodies = on;

create function pg_temp.gridex_patch_v1(p_signature text, p_anchors text[], p_replacements text[]) returns void
language plpgsql as $patch$
declare
  v_oid oid := to_regprocedure(p_signature);
  v_body text;
  v_new text;
  v_definition text;
begin
  if v_oid is null then
    raise exception 'patch_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid) into strict v_body, v_definition from pg_catalog.pg_proc p where p.oid = v_oid;
  v_new := v_body;
  for i in 1 .. cardinality(p_anchors) loop
    if (length(v_new) - length(replace(v_new, p_anchors[i], ''))) <> length(p_anchors[i]) then
      raise exception 'patch_anchor_count:%:%', p_signature, i using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[i], p_replacements[i]);
  end loop;
  if (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'patch_body_count:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
end;
$patch$;

select pg_temp.gridex_patch_v1('public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)',
  array[$r$m.company_id=p_company_id AND m.customer_id=p_customer_id
      AND m.id=underlay.metering_point_id AND coalesce(m.customer_site_id,m.site_id)=site.id FOR SHARE;
    IF NOT FOUND OR (point.site_id IS NOT NULL AND point.site_id<>site.id) OR$r$],
  array[$r$m.company_id=p_company_id AND m.customer_id IS NOT NULL
      AND m.id=underlay.metering_point_id FOR SHARE;
    -- Mätpunkten kan ha fått en ny kund. Då gäller anläggningen den hade för den här kunden.
    IF NOT FOUND OR gridex_private.metering_point_site_for_customer_v1(p_company_id,point.id,p_customer_id) IS DISTINCT FROM site.id OR
      (point.customer_id=p_customer_id AND point.site_id IS NOT NULL AND point.site_id<>site.id) OR$r$]);

select pg_temp.gridex_patch_v1('public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)',
  array[$r$      (SELECT to_jsonb(r) FROM public.metering_points r WHERE$r$],
  array[$r$      -- Årsförbrukningen på mätpunkten är den nuvarande kundens uppgift.
      (SELECT to_jsonb(r) - CASE WHEN r.customer_id=v_item.customer_id THEN '' ELSE 'estimated_annual_consumption_kwh' END
        FROM public.metering_points r WHERE$r$]);

select pg_temp.gridex_patch_v1('public.gridex_store_estimated_billing_underlay_v1(uuid,uuid,jsonb,jsonb,uuid)',
  array[$r$sp.metering_point_id IS DISTINCT FROM ct.metering_point_id$r$],
  array[$r$NOT gridex_billing_source.contract_covers_point_v1(ct,sp.metering_point_id)$r$]);

drop function pg_temp.gridex_patch_v1(text, text[], text[]);
commit;
