BEGIN;

-- Missing consumption cannot contribute an inferred zero to the correction.
CREATE OR REPLACE FUNCTION gridex_production_settings.self_billing_delta_v1(p_before jsonb,p_after jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $$
 WITH entries AS (
  SELECT x.kind,v.pos,v.item||jsonb_build_object('amountSekExVat',-(v.item->>'amountSekExVat')::numeric,
    'vatSek',-(v.item->>'vatSek')::numeric)||
    CASE WHEN x.kind='lines' THEN jsonb_build_object('kwh',trim_scale(-(v.item->>'kwh')::numeric)::text) ELSE '{}'::jsonb END||
    CASE WHEN x.kind='lines' AND v.item?'sharedKwh' THEN jsonb_strip_nulls(jsonb_build_object(
     'totalKwh',trim_scale(-(v.item->>'totalKwh')::numeric)::text,
     'sharedKwh',trim_scale(-(v.item->>'sharedKwh')::numeric)::text,
     'unusedSharedKwh',trim_scale(-(v.item->>'unusedSharedKwh')::numeric)::text)) ELSE '{}'::jsonb END item
   FROM (VALUES ('lines'),('fees'),('groups')) x(kind)
   CROSS JOIN LATERAL jsonb_array_elements(p_before->x.kind) WITH ORDINALITY v(item,pos)
 ), parts AS (
  SELECT x.kind,coalesce((SELECT jsonb_agg(e.item ORDER BY e.pos) FROM entries e WHERE e.kind=x.kind),'[]')||
   coalesce(p_after->x.kind,'[]') items FROM (VALUES ('lines'),('fees'),('groups')) x(kind)
 ), sums AS (
  SELECT kind,items,(SELECT sum((l->>'kwh')::numeric) FROM jsonb_array_elements(items) l) kwh,
   (SELECT coalesce(sum((l->>'amountSekExVat')::numeric*100),0)::bigint FROM jsonb_array_elements(items) l) net,
   (SELECT coalesce(sum((l->>'vatSek')::numeric*100),0)::bigint FROM jsonb_array_elements(items) l) vat
  FROM parts
 )
 SELECT jsonb_build_object('lines',energy.items,'fees',fee.items,'groups',g.items,
   'kwh',trim_scale(energy.kwh)::text,'amountOre',energy.net::text,'vatOre',energy.vat::text,
   'totalOre',(energy.net+energy.vat)::text,'feeOre',fee.net::text,'feeVatOre',fee.vat::text)
 || CASE WHEN EXISTS (SELECT FROM jsonb_array_elements(energy.items) e WHERE e?'sharedKwh')
    THEN (SELECT jsonb_strip_nulls(jsonb_build_object(
      'totalKwh',trim_scale(sum(coalesce(e->>'totalKwh',e->>'kwh')::numeric))::text,
      'sharedKwh',trim_scale(sum((e->>'sharedKwh')::numeric))::text,
      'unusedSharedKwh',CASE WHEN bool_and(NOT (e?'sharedKwh') OR e->>'unusedSharedKwh' IS NOT NULL)
        THEN trim_scale(sum((e->>'unusedSharedKwh')::numeric))::text END))
     FROM jsonb_array_elements(energy.items) e) ELSE '{}'::jsonb END
 FROM sums energy,sums fee,sums g WHERE energy.kind='lines' AND fee.kind='fees' AND g.kind='groups'
$$;

COMMIT;
