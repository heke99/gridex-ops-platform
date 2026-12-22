-- NY.61 / PM.14: fed-in energy is its own facility with its own id. Field 319 only
-- points at the consumption facility, and field 242 decides the direction.
-- Existing rows are not corrected here: they can carry meter values and invoices.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

ALTER TABLE public.metering_points
 ADD COLUMN consumption_point_reference text,
 ADD COLUMN consumption_metering_point_id uuid;
COMMENT ON COLUMN public.metering_points.consumption_point_reference IS 'PRODAT field 319 exactly as received: the consumption facility a production point belongs to. Never an identity of this row.';
COMMENT ON COLUMN public.metering_points.consumption_metering_point_id IS 'The same company''s consumption point named by consumption_point_reference, when it is registered.';
ALTER TABLE public.metering_points
 ADD CONSTRAINT metering_points_company_consumption_point_fk FOREIGN KEY (company_id, consumption_metering_point_id)
  REFERENCES public.metering_points(company_id, id) ON DELETE SET NULL (consumption_metering_point_id),
 ADD CONSTRAINT metering_points_consumption_point_check CHECK (consumption_metering_point_id IS NULL
  OR (company_id IS NOT NULL AND consumption_metering_point_id <> id AND consumption_point_reference IS NOT NULL));
CREATE INDEX metering_points_company_consumption_point_idx ON public.metering_points USING btree (company_id, consumption_metering_point_id)
 WHERE (consumption_metering_point_id IS NOT NULL);
CREATE INDEX metering_points_company_consumption_reference_idx ON public.metering_points
 USING btree (company_id, public.gridex_normalize_metering_point_id(consumption_point_reference)) WHERE (consumption_point_reference IS NOT NULL);

-- The two facilities arrive in any order, also in the same message. The link is
-- therefore resolved where the rows are written, always inside one company.
CREATE FUNCTION public.gridex_link_production_point_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE wanted text;
BEGIN
 wanted:=CASE WHEN TG_WHEN='BEFORE' THEN public.gridex_normalize_metering_point_id(NEW.consumption_point_reference) ELSE NEW.normalized_metering_point_id END;
 -- Two transactions that write one facility each would otherwise not see each other.
 IF NEW.company_id IS NOT NULL AND wanted IS NOT NULL THEN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('gridex_link_production_point_v1:'||NEW.company_id::text||':'||wanted,0));
 END IF;
 IF TG_WHEN='BEFORE' THEN
  -- Always resolved from the reference, never taken from the writer.
  NEW.consumption_metering_point_id:=(SELECT p.id FROM public.metering_points p WHERE p.company_id=NEW.company_id AND p.id<>NEW.id
   AND p.normalized_metering_point_id=wanted AND coalesce(p.product_direction,p.measurement_type)<>'production');
  RETURN NEW;
 END IF;
 -- Rows whose link this write makes wrong or possible are resolved again.
 UPDATE public.metering_points p SET consumption_metering_point_id=NULL WHERE p.company_id=NEW.company_id AND p.id<>NEW.id
  AND p.consumption_point_reference IS NOT NULL
  AND (p.consumption_metering_point_id=NEW.id OR public.gridex_normalize_metering_point_id(p.consumption_point_reference)=wanted)
  AND (p.consumption_metering_point_id IS NOT DISTINCT FROM NEW.id) IS DISTINCT FROM (coalesce(NEW.product_direction,NEW.measurement_type)<>'production'
   AND public.gridex_normalize_metering_point_id(p.consumption_point_reference) IS NOT DISTINCT FROM wanted);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_link_production_point_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER metering_points_link_production_before_trg BEFORE INSERT OR UPDATE OF consumption_point_reference, consumption_metering_point_id ON public.metering_points
 FOR EACH ROW EXECUTE FUNCTION public.gridex_link_production_point_v1();
CREATE TRIGGER metering_points_link_production_after_trg AFTER INSERT OR UPDATE OF meter_point_id, metering_point_id, product_direction, measurement_type ON public.metering_points
 FOR EACH ROW EXECUTE FUNCTION public.gridex_link_production_point_v1();

-- The object batch compares every command with the original. Only the direction
-- and the new keys change; every other check in the function stays as it was.
DO $r4456_direction$
DECLARE
 target_oid oid;before_metadata jsonb;after_metadata jsonb;before_source text;after_source text;definition text;before_hash text;edit record;
 predecessor CONSTANT text:='4c9dd19aaa1c28efccd3faa17b04d68272891879859e3212b3746fa71b0ba43a';
 successor CONSTANT text:='a1db0fa58fdd0998e9f50b0b12d872f97be21724579ce1a22cb0a12d756eed1a';
BEGIN
 target_oid:=to_regprocedure('gridex_prodat_object_batch.require_wire_projection_v1(text,jsonb,jsonb,text,uuid)');
 IF target_oid IS NULL THEN RAISE EXCEPTION 'r4456_direction_existing_function_required';END IF;
 SELECT to_jsonb(p)-'prosrc',p.prosrc,pg_get_functiondef(p.oid) INTO before_metadata,before_source,definition FROM pg_catalog.pg_proc p WHERE p.oid=target_oid;
 before_hash:=encode(sha256(convert_to(before_source,'UTF8')),'hex');
 IF before_hash IS DISTINCT FROM successor THEN
  IF before_hash IS DISTINCT FROM predecessor THEN RAISE EXCEPTION 'r4456_direction_unknown_predecessor';END IF;
  after_source:=before_source;
  FOR edit IN SELECT * FROM (VALUES
   (1,$old1$customer_ref text;li_count int;customer_count int;refs jsonb;own_fields text[]:=ARRAY[]::text[];$old1$,$new1$customer_ref text;li_count int;customer_count int;refs jsonb;own_fields text[]:=ARRAY[]::text[];
 reason text;sender text;direction text;creates_site bool;creates_point bool;meter jsonb;$new1$),
   (2,$old2$  ELSIF t->>'tag'='CAV' AND characteristic='Z14' THEN product:=e#>>'{1,3}';END IF;
$old2$,$new2$  ELSIF t->>'tag'='CAV' AND characteristic='Z13' THEN reason:=coalesce(reason,nullif(btrim(e#>>'{1,0}'),''));
  ELSIF t->>'tag'='CAV' AND characteristic='Z14' THEN product:=coalesce(product,nullif(btrim(e#>>'{1,3}'),''));END IF;
$new2$),
   (3,$old3$ IF '319'=ANY(own_fields) THEN reference:=NULL;END IF;
$old3$,$new3$ IF '319'=ANY(own_fields) THEN reference:=NULL;END IF;
 -- NY.61/PM.14: the same answer as resolveProdatDirection. Z70 with a consumption
 -- code, an unknown code and a missing code without Z70 have no direction.
 direction:=CASE WHEN product IN('L633Q','L634Q','L635Q','L636Q','L637Q','L638Q','L641Q','L642Q','L651Q','L652Q') THEN 'production'
  WHEN product IN('L639Q','L640Q','L653Q','L654Q','L917') AND reason IS DISTINCT FROM 'Z70' THEN 'consumption'
  WHEN product IS NULL AND reason='Z70' THEN 'production' END;
 SELECT nullif(btrim(x#>>'{elements,2,0}'),'') INTO sender FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'='FR'
  AND (x->>'index')::int<(SELECT min((l->>'index')::int) FROM jsonb_array_elements(tokens)l WHERE l->>'tag'='LIN') ORDER BY(x->>'index')::int LIMIT 1;
 creates_site:=command->>'existing_site_id' IS NULL;creates_point:=command->>'existing_metering_point_id' IS NULL;meter:=command->'metering_point';
 IF direction IS NULL AND (creates_site OR creates_point) THEN RAISE EXCEPTION 'prodat_object_batch_direction_unknown';END IF;
 IF direction='production' AND public.gridex_normalize_metering_point_id(reference)=public.gridex_normalize_metering_point_id(own->>'objectId') THEN RAISE EXCEPTION 'prodat_object_batch_production_own_id_required';END IF;
 -- A plan locked in the old shape states no direction for an update; the row
 -- would then get the column default, which is consumption.
 IF creates_site AND coalesce(command#>>'{site,site_type}','consumption') IS DISTINCT FROM direction
  OR creates_point AND coalesce(meter->>'measurement_type','consumption') IS DISTINCT FROM direction THEN RAISE EXCEPTION 'prodat_object_batch_plan_direction_obsolete';END IF;
 IF NOT creates_site AND command->'site' ? 'site_type'
  OR NOT creates_point AND meter ?| ARRAY['product_direction','metering_type','measurement_type','ediel_metering_point_id','grid_area_code','grid_owner_ediel_id','consumption_point_reference','consumption_metering_point_id'] THEN RAISE EXCEPTION 'prodat_object_batch_existing_direction_immutable';END IF;
 IF meter ? 'product_direction' AND (NOT meter ?& ARRAY['measurement_type','metering_type'] OR meter ? 'ediel_reference'
  OR direction='production' AND reference IS NOT NULL AND NOT meter ? 'consumption_point_reference') THEN RAISE EXCEPTION 'prodat_object_batch_wire_meter_required';END IF;
 IF creates_site AND EXISTS(SELECT FROM public.customer_sites x WHERE x.company_id=source_company AND x.normalized_facility_id=public.gridex_normalize_facility_id(own->>'objectId') AND x.site_type IS DISTINCT FROM direction)
  OR creates_point AND EXISTS(SELECT FROM public.metering_points x WHERE x.company_id=source_company AND x.normalized_metering_point_id=public.gridex_normalize_metering_point_id(own->>'objectId') AND coalesce(x.product_direction,x.measurement_type) IS DISTINCT FROM direction)
  OR EXISTS(SELECT FROM public.customer_sites x WHERE x.company_id=source_company AND x.id::text=command->>'existing_site_id' AND x.site_type IN('consumption','production') AND x.site_type<>direction)
  OR EXISTS(SELECT FROM public.metering_points x WHERE x.company_id=source_company AND x.id::text=command->>'existing_metering_point_id' AND coalesce(x.product_direction,x.measurement_type) IN('consumption','production') AND coalesce(x.product_direction,x.measurement_type)<>direction)
  THEN RAISE EXCEPTION 'prodat_object_batch_existing_direction_conflict';END IF;
$new3$),
   (4,$old4$'site_type',CASE WHEN product='L641Q' THEN 'production' ELSE 'consumption' END,$old4$,$new4$'site_type',direction,$new4$),
   (5,$old5$  'measurement_type',CASE WHEN product='L641Q' THEN 'production' ELSE 'consumption' END,$old5$,$new5$  'measurement_type',direction,'metering_type',direction,'product_direction',direction,'ediel_metering_point_id',own->>'objectId',
  'grid_area_code',CASE WHEN NOT('260'=ANY(own_fields)) THEN nullif(btrim(area),'') END,'grid_owner_ediel_id',sender,'consumption_point_reference',CASE WHEN direction='production' THEN reference END,$new5$)
  ) v(position,old_text,new_text) ORDER BY position LOOP
   IF (length(after_source)-length(replace(after_source,edit.old_text,'')))/length(edit.old_text)<>1 THEN RAISE EXCEPTION 'r4456_direction_unique_anchor_required:%',edit.position;END IF;
   after_source:=replace(after_source,edit.old_text,edit.new_text);
  END LOOP;
  IF encode(sha256(convert_to(after_source,'UTF8')),'hex') IS DISTINCT FROM successor THEN RAISE EXCEPTION 'r4456_direction_exact_postimage_required';END IF;
  -- CREATE OR REPLACE keeps signature, owner, OID, settings and grants.
  EXECUTE replace(definition,before_source,after_source);
 END IF;
 SELECT to_jsonb(p)-'prosrc' INTO after_metadata FROM pg_catalog.pg_proc p WHERE p.oid=target_oid
  AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=successor;
 IF after_metadata IS NULL OR after_metadata IS DISTINCT FROM before_metadata THEN RAISE EXCEPTION 'r4456_direction_catalog_preservation_failed';END IF;
END
$r4456_direction$;

-- An approved supply ground is current only while its scope is unchanged, and the
-- scope hashes the whole metering point. The two new columns stay outside the hash,
-- so every ground approved before this migration keeps the exact same scope.
DO $r4456_scope$
DECLARE
 target_oid oid;before_metadata jsonb;before_source text;after_source text;definition text;
 scope_before CONSTANT text:='266e6226676fa3471f131f1880be410aaa9d9d86c1ee5859867b3c4743f29dc4';
 scope_after CONSTANT text:='394c3f58e06d7b6a66509f11161a3f90598b8afa44a67dbac7c7d15aba29c52d';
 old_text CONSTANT text:=$scope_old$convert_to(to_jsonb(point)::text,'UTF8')$scope_old$;
 new_text CONSTANT text:=$scope_new$convert_to((to_jsonb(point)-ARRAY['consumption_point_reference','consumption_metering_point_id'])::text,'UTF8')$scope_new$;
BEGIN
 target_oid:=to_regprocedure('gridex_regulated_supply.scope_v1(uuid,jsonb)');
 IF target_oid IS NULL THEN RAISE EXCEPTION 'r4456_scope_existing_function_required';END IF;
 SELECT to_jsonb(p)-'prosrc',p.prosrc,pg_get_functiondef(p.oid) INTO before_metadata,before_source,definition FROM pg_catalog.pg_proc p WHERE p.oid=target_oid;
 IF encode(sha256(convert_to(before_source,'UTF8')),'hex')=scope_after THEN RETURN;END IF;
 IF encode(sha256(convert_to(before_source,'UTF8')),'hex') IS DISTINCT FROM scope_before THEN RAISE EXCEPTION 'r4456_scope_unknown_predecessor';END IF;
 after_source:=replace(before_source,old_text,new_text);
 EXECUTE replace(definition,before_source,after_source);
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target_oid AND to_jsonb(p)-'prosrc'=before_metadata AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=scope_after)
  THEN RAISE EXCEPTION 'r4456_scope_catalog_preservation_failed';END IF;
END
$r4456_scope$;
