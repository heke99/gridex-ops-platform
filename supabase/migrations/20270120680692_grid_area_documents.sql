-- A manual grid-area file is one version of the shared register. Its source
-- time, not the upload clock, determines precedence. The geodata provider
-- and the separately approved Ediel recipient register remain independent.
BEGIN;
CREATE SCHEMA gridex_area_register;
REVOKE ALL ON SCHEMA gridex_area_register FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE gridex_area_register.documents (
  generated_at timestamptz PRIMARY KEY,
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_user_id uuid NOT NULL,
  source_rows jsonb NOT NULL,
  prior_areas jsonb NOT NULL,
  result jsonb NOT NULL,
  CHECK (isfinite(generated_at) AND generated_at <= imported_at)
);
ALTER TABLE gridex_area_register.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_area_register.documents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_area_register.documents FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_import_grid_area_document_v1(
  p_actor_user_id uuid, p_generated_at timestamptz, p_rows jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
DECLARE
  latest gridex_area_register.documents%ROWTYPE;
  item jsonb;
  area_id uuid;
  previous jsonb;
  receipt jsonb := '[]'::jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'area_register_admin_required' USING ERRCODE='42501';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'area_register_fresh_snapshot_required' USING ERRCODE='40001';
  END IF;
  IF p_generated_at IS NULL OR NOT isfinite(p_generated_at) OR p_generated_at > clock_timestamp()
     OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'area_register_document_invalid' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(p_rows) r
    WHERE jsonb_typeof(r) <> 'object'
       OR r - ARRAY['code','area','owner','zone'] <> '{}'::jsonb
       OR jsonb_typeof(r->'code') IS DISTINCT FROM 'string' OR btrim(r->>'code')='' OR r->>'code' <> upper(btrim(r->>'code'))
       OR jsonb_typeof(r->'owner') IS DISTINCT FROM 'string' OR btrim(r->>'owner')=''
       OR jsonb_typeof(r->'area') NOT IN ('string','null')
       OR (r->>'zone' IS NOT NULL AND r->>'zone' NOT IN ('SE1','SE2','SE3','SE4'))
  ) OR EXISTS (
    SELECT FROM jsonb_array_elements(p_rows) r GROUP BY r->>'code' HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'area_register_rows_invalid' USING ERRCODE='22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('gridex:manual-grid-area-document',0));
  SELECT * INTO latest FROM gridex_area_register.documents ORDER BY generated_at DESC LIMIT 1;
  IF p_generated_at=latest.generated_at AND p_rows=latest.source_rows THEN
    RETURN latest.result;
  END IF;
  IF p_generated_at<=latest.generated_at THEN
    RAISE EXCEPTION 'area_register_stale_or_conflicting' USING ERRCODE='22000';
  END IF;

  -- Keep the previous values even for areas predating the first document.
  PERFORM 1 FROM public.platform_grid_areas
    WHERE grid_area_code IN (SELECT r->>'code' FROM jsonb_array_elements(p_rows) r)
    ORDER BY grid_area_code FOR UPDATE;
  SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.grid_area_code),'[]'::jsonb) INTO previous
    FROM (SELECT id,grid_area_code,grid_area_name,grid_owner_id,grid_owner_name,price_area,source,source_version
      FROM public.platform_grid_areas
      WHERE grid_area_code IN (SELECT r->>'code' FROM jsonb_array_elements(p_rows) r)) a;

  FOR item IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    area_id := public.gridex_import_grid_area_master_row(
      item->>'owner',item->>'area',item->>'code',item->>'zone','manual_platform_import',
      jsonb_build_object('generated_at',p_generated_at));
    IF area_id IS NULL THEN RAISE EXCEPTION 'area_register_missing_receipt'; END IF;
    receipt := receipt || jsonb_build_array(jsonb_build_object(
      'gridAreaCode',item->>'code','id',area_id,'ok',true));
  END LOOP;
  INSERT INTO gridex_area_register.documents(generated_at,actor_user_id,source_rows,prior_areas,result)
    VALUES(p_generated_at,p_actor_user_id,p_rows,previous,receipt);
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_import_grid_area_document_v1(uuid,timestamptz,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_import_grid_area_document_v1(uuid,timestamptz,jsonb) TO service_role;
COMMIT;
