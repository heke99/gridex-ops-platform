-- NY.61. A received Z02 selects a metering point by the point's own id. ediel_reference on a fed-in point can
-- hold the consumption facility's id, so such a point is another facility: it is neither the point the answer is
-- about nor a duplicate of it. The rule is the same as in lib/ediel/prodat/productDirection.ts (pointsWithOwnId).
SET lock_timeout='5s';

CREATE FUNCTION gridex_received_sources.point_reference_is_own_v1(point public.metering_points, id text) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(point.product_direction,point.measurement_type) IS DISTINCT FROM 'production'
  AND NOT (id ~ '^[0-9]{18}$' AND EXISTS(SELECT FROM unnest(ARRAY[point.ediel_metering_point_id,point.meter_point_id,point.metering_point_id,point.normalized_metering_point_id,point.site_facility_id]) own WHERE btrim(own) ~ '^[0-9]{18}$' AND btrim(own)<>id))
$$;
REVOKE ALL ON FUNCTION gridex_received_sources.point_reference_is_own_v1(public.metering_points, text) FROM PUBLIC, anon, authenticated, service_role;

DO $r4456_z02$
DECLARE target oid:=to_regprocedure('gridex_received_sources.gridex_apply_exact_z02_core_before_current_source_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid)');before_metadata jsonb;after_metadata jsonb;source text;definition text;edit record;
BEGIN
 SELECT to_jsonb(p)-'prosrc',p.prosrc,pg_get_functiondef(p.oid) INTO before_metadata,source,definition FROM pg_catalog.pg_proc p WHERE p.oid=target;
 IF encode(sha256(convert_to(source,'UTF8')),'hex') IS DISTINCT FROM '5164d2ff9373ed288b31e19bdb988ad3decd2295d84c4ba119ddcfa1eb94ab68' THEN RAISE EXCEPTION 'r4456_z02_unknown_predecessor';END IF;
 FOR edit IN SELECT * FROM (VALUES
  (1,$old1$      or m.ediel_reference = v_meter_external
$old1$,$new1$      or m.ediel_reference = v_meter_external and gridex_received_sources.point_reference_is_own_v1(m, v_meter_external)
$new1$),
  (2,$old2$m.ediel_reference=v_meter_external OR m.ediel_metering_point_id=v_meter_external))
   ORDER BY$old2$,$new2$m.ediel_reference=v_meter_external AND gridex_received_sources.point_reference_is_own_v1(m,v_meter_external) OR m.ediel_metering_point_id=v_meter_external))
   ORDER BY$new2$),
  (3,$old3$m.ediel_reference=v_meter_external OR m.ediel_metering_point_id=v_meter_external));$old3$,$new3$m.ediel_reference=v_meter_external AND gridex_received_sources.point_reference_is_own_v1(m,v_meter_external) OR m.ediel_metering_point_id=v_meter_external));$new3$),
  (4,$old4$ediel_reference = coalesce(ediel_reference, v_meter_external)$old4$,$new4$-- The reference is unique in the company, and a fed-in point may already hold it.
        ediel_reference = coalesce(ediel_reference, CASE WHEN NOT EXISTS(SELECT FROM public.metering_points other WHERE other.company_id=p_company_id AND other.ediel_reference=v_meter_external AND other.id<>v_meter.id) THEN v_meter_external END)$new4$)
 ) v(position,old_text,new_text) ORDER BY position LOOP
  IF (length(source)-length(replace(source,edit.old_text,'')))/length(edit.old_text)<>1 THEN RAISE EXCEPTION 'r4456_z02_unique_anchor_required:%',edit.position;END IF;
  definition:=replace(definition,edit.old_text,edit.new_text);source:=replace(source,edit.old_text,edit.new_text);
 END LOOP;
 EXECUTE definition;
 SELECT to_jsonb(p)-'prosrc' INTO after_metadata FROM pg_catalog.pg_proc p WHERE p.oid=target AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='3f0ae4bde12ca35633afe5dad83342d724e9209108dd3a0f1f1808c640c6a3ee';
 IF after_metadata IS NULL OR after_metadata IS DISTINCT FROM before_metadata THEN RAISE EXCEPTION 'r4456_z02_exact_postimage_required';END IF;
END
$r4456_z02$;
