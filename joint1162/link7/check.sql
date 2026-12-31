CREATE SCHEMA gridex_ediel_readiness;
CREATE FUNCTION gridex_ediel_readiness.new_business_role_v1(p_role text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT CASE lower(btrim(p_role)) WHEN 'supplier' THEN 'supplier' WHEN 'electricity_supplier' THEN 'supplier' WHEN 'ddq' THEN 'supplier'
  WHEN 'esco' THEN 'esco' WHEN 'energy_service_company' THEN 'esco' WHEN 'dgi' THEN 'esco' END
$$;