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

CREATE OR REPLACE FUNCTION public.gridex_import_grid_area_master_row(p_grid_owner_name text, p_grid_area_name text, p_grid_area_code text, p_price_area text, p_source text DEFAULT 'svk_esett'::text, p_metadata jsonb DEFAULT '{}'::jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO pg_catalog, pg_temp
    SET lock_timeout TO '5s'
    AS $$
declare
  v_owner_id uuid;
  v_area_id uuid;
  v_code text := upper(nullif(trim(p_grid_area_code), ''));
  v_price_area text := upper(nullif(trim(p_price_area), ''));
  v_owner_key text := public.gridex_grid_owner_name_key(p_grid_owner_name);
  v_canonical_count integer := 0;
begin
  if v_code is null then
    raise exception 'grid_area_code is required';
  end if;
  if v_price_area not in ('SE1','SE2','SE3','SE4') then
    v_price_area := null;
  end if;

  -- All writers, including the geometry importer, take the registry locks
  -- before the area. A filename or an old alias cannot replace a live mapping.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'area_register_fresh_snapshot_required' using errcode='40001';
  end if;
  perform gridex_registry_import.lock_import_graph_v1();
  perform pg_advisory_xact_lock(hashtextextended('ediel_registry_atomic_apply_v1',0));
  update public.platform_grid_areas a set
    grid_area_name = coalesce(nullif(trim(p_grid_area_name), ''), a.grid_area_name),
    grid_owner_name = p.name,
    price_area = coalesce(v_price_area, a.price_area),
    source = p_source, metadata = a.metadata || p_metadata, updated_at = now()
  from public.platform_grid_owners p
  where a.grid_area_code = v_code and a.grid_owner_id = p.id
    and exists (select from gridex_registry_import.registry_electricity_owners_v1() r
                where r.owner_id = p.ops_grid_owner_id)
  returning a.id into v_area_id;
  if found then return v_area_id; end if;

  select min(pgo.id::text)::uuid, count(*)::integer
    into v_owner_id, v_canonical_count
    from public.platform_grid_owners pgo
   where coalesce(pgo.is_active, true) = true
     and public.gridex_grid_owner_name_key(pgo.name) = v_owner_key
     and nullif(btrim(pgo.ediel_id), '') is not null
     and pgo.ops_grid_owner_id is not null;

  if v_canonical_count <> 1 then
    v_owner_id := null;
  end if;

  if v_owner_id is null then
    insert into public.platform_grid_owners(name, source, metadata, updated_at)
    values (
      nullif(trim(coalesce(p_grid_owner_name, 'Okänd nätägare')), ''),
      p_source,
      p_metadata,
      now()
    )
    on conflict (lower(name)) do update
      set updated_at = now(),
          metadata = public.platform_grid_owners.metadata || excluded.metadata
    returning id into v_owner_id;
  end if;

  insert into public.platform_grid_areas(
    grid_area_code,
    grid_area_name,
    grid_owner_id,
    grid_owner_name,
    price_area,
    source,
    metadata,
    updated_at
  )
  values (
    v_code,
    nullif(trim(p_grid_area_name), ''),
    v_owner_id,
    nullif(trim(p_grid_owner_name), ''),
    v_price_area,
    p_source,
    p_metadata,
    now()
  )
  on conflict (grid_area_code) do update set
    grid_area_name = coalesce(excluded.grid_area_name, public.platform_grid_areas.grid_area_name),
    grid_owner_id = coalesce(excluded.grid_owner_id, public.platform_grid_areas.grid_owner_id),
    grid_owner_name = coalesce(excluded.grid_owner_name, public.platform_grid_areas.grid_owner_name),
    price_area = coalesce(excluded.price_area, public.platform_grid_areas.price_area),
    source = excluded.source,
    metadata = public.platform_grid_areas.metadata || excluded.metadata,
    updated_at = now()
  returning id into v_area_id;

  return v_area_id;
end;
$$;
REVOKE ALL ON FUNCTION public.gridex_import_grid_area_master_row(text,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_import_grid_area_master_row(text,text,text,text,text,jsonb) TO service_role;

CREATE FUNCTION public.gridex_import_grid_area_document_v1(
  p_actor_user_id uuid, p_generated_at timestamptz, p_rows jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
SET lock_timeout TO '5s'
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

  PERFORM gridex_registry_import.lock_import_graph_v1();
  PERFORM pg_advisory_xact_lock(hashtextextended('ediel_registry_atomic_apply_v1',0));
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'area_register_admin_required' USING ERRCODE='42501';
  END IF;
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
  END LOOP;

  -- Resolve all receipts inside the same transaction, in file order.
  WITH owners AS MATERIALIZED (SELECT owner_id FROM gridex_registry_import.registry_electricity_owners_v1()),
  registered AS (
    SELECT p.id,p.name FROM public.platform_grid_owners p WHERE EXISTS (
      SELECT FROM owners r WHERE r.owner_id=p.ops_grid_owner_id
    )
  )
  SELECT jsonb_agg(jsonb_build_object(
    'gridAreaCode',a.grid_area_code,'id',a.id,'ok',true,
    'submittedOwnerName',i.row_data->>'owner','registryOwnerName',r.name,
    'ownerMismatch',r.id IS NOT NULL AND lower(btrim(r.name)) IS DISTINCT FROM lower(btrim(i.row_data->>'owner'))
  ) ORDER BY i.pos) INTO receipt
  FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS i(row_data,pos)
  JOIN public.platform_grid_areas a ON a.grid_area_code=i.row_data->>'code'
  LEFT JOIN registered r ON r.id=a.grid_owner_id;
  IF jsonb_array_length(receipt) IS DISTINCT FROM jsonb_array_length(p_rows) THEN
    RAISE EXCEPTION 'area_register_incomplete_receipt';
  END IF;
  INSERT INTO gridex_area_register.documents(generated_at,actor_user_id,source_rows,prior_areas,result)
    VALUES(p_generated_at,p_actor_user_id,p_rows,previous,receipt);
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_import_grid_area_document_v1(uuid,timestamptz,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_import_grid_area_document_v1(uuid,timestamptz,jsonb) TO service_role;
COMMIT;
