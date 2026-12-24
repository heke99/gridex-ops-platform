-- R19, F12. Bevara den tecknade handlingens kundkort och dess ägarkedja.
-- Utgå från 20261226600000, med dess behörighetskontroller, lås och loggning.
SET lock_timeout = '5s';

DO $migration$
DECLARE
  merger regprocedure := 'public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)'::regprocedure;
  definition text := pg_catalog.pg_get_functiondef(merger);
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc WHERE oid=merger)
       IS DISTINCT FROM '592e43709c09ea29b3887c66e9f021f20fb0a5cfe350570e7973e36c84617037'
     OR has_function_privilege('anon',merger,'EXECUTE') OR has_function_privilege('authenticated',merger,'EXECUTE') THEN
    RAISE EXCEPTION 'customer_merge_signed_predecessor_required';
  END IF;
  definition := replace(definition,'v_protected boolean;', 'v_protected boolean; v_keep jsonb; v_filter text;');
  definition := replace(definition,'    v_moved := ''{}''::jsonb;', $anchors$
    v_moved := '{}'::jsonb;
    -- Lås även utkast så att en signering inte ändrar urvalet mitt i flytten.
    PERFORM 1 FROM public.customer_contracts c WHERE c.company_id=p_company_id AND c.customer_id=v_source_id
      ORDER BY c.id FOR UPDATE;
    -- Samma låsta tillstånd som customer_contracts_lock_signed. De sammansatta
    -- främmande nycklarna kräver samma kund på avtal, mätpunkt och anläggning.
    WITH RECURSIVE
    contracts AS MATERIALIZED (
      SELECT c.id,c.site_id,c.customer_site_id,c.metering_point_id,
        c.status IN ('signed','active','terminated','cancelled','expired') OR c.signed_at IS NOT NULL OR c.locked_at IS NOT NULL AS fixed
      FROM public.customer_contracts c WHERE c.company_id=p_company_id AND c.customer_id=v_source_id
    ), links AS (
      SELECT 'contract:'||c.id AS item, unnest(ARRAY['site:'||c.site_id,'site:'||c.customer_site_id,'point:'||c.metering_point_id]) AS parent
        FROM contracts c
      UNION ALL
      SELECT 'point:'||m.id,unnest(ARRAY['site:'||m.site_id,'site:'||m.customer_site_id])
        FROM public.metering_points m WHERE m.company_id=p_company_id AND m.customer_id=v_source_id
    ), edges AS (
      SELECT item,parent FROM links WHERE parent IS NOT NULL
      UNION ALL SELECT parent,item FROM links WHERE parent IS NOT NULL
    ), kept(key) AS (
      SELECT 'contract:'||id FROM contracts WHERE fixed
      UNION
      SELECT e.parent FROM kept k JOIN edges e ON e.item=k.key
    )
    SELECT coalesce(jsonb_object_agg(key,true),'{}') INTO v_keep FROM kept;

    -- Låt även underlag och händelser stanna med sin förälder.
    IF v_keep<>'{}' THEN
      SELECT v_keep || coalesce(jsonb_object_agg(item,true),'{}') INTO v_keep FROM (
        SELECT 'poa:'||p.id AS item FROM public.powers_of_attorney p
          WHERE p.company_id=p_company_id AND p.customer_id=v_source_id
            AND v_keep ?| ARRAY['contract:'||p.contract_id,'contract:'||p.customer_contract_id,
              'site:'||p.site_id,'site:'||p.customer_site_id,'point:'||p.metering_point_id]
        UNION ALL
        SELECT 'case:'||c.id FROM public.customer_cases c
          WHERE c.company_id=p_company_id AND c.customer_id=v_source_id
            AND v_keep ?| ARRAY['contract:'||c.customer_contract_id,'site:'||c.site_id,'point:'||c.metering_point_id]
      ) anchors;
    END IF;
$anchors$);
  definition := replace(definition,'where d.company_id = p_company_id and d.customer_id = v_source_id',
    $filter$where d.company_id = p_company_id and d.customer_id = v_source_id AND NOT (v_keep ? ('poa:'||poa.id))$filter$);

  definition := replace(definition,$before$      execute format(
        'update public.%I set customer_id = $1%s where customer_id = $2 and company_id = $3',
        v_table, case when v_has_updated_by then ', updated_by = $4' else '' end
      ) using p_primary_customer_id, v_source_id, p_company_id, p_actor_user_id;$before$,
  $after$      v_filter := NULL;
      IF v_keep<>'{}' THEN
        -- Använd bara kolumner som finns på den aktuella tabellen.
        SELECT string_agg(format('%L || %I',link.kind,a.attname),',') INTO v_filter
        FROM pg_catalog.pg_attribute a
        JOIN (VALUES
          ('id',CASE v_table WHEN 'customer_sites' THEN 'site:' WHEN 'metering_points' THEN 'point:'
            WHEN 'customer_contracts' THEN 'contract:' WHEN 'powers_of_attorney' THEN 'poa:' WHEN 'customer_cases' THEN 'case:' END),
          ('site_id','site:'),('customer_site_id','site:'),('metering_point_id','point:'),
          ('contract_id','contract:'),('customer_contract_id','contract:'),('customer_case_id','case:'),
          ('power_of_attorney_id','poa:'),('poa_id','poa:')
        ) link(col,kind) ON link.col=a.attname AND link.kind IS NOT NULL
        WHERE a.attrelid=to_regclass('public.'||v_table) AND NOT a.attisdropped AND a.atttypid='uuid'::regtype;
      END IF;
      execute format(
        'update public.%I set customer_id = $1%s where customer_id = $2 and company_id = $3%s',
        v_table, case when v_has_updated_by then ', updated_by = $4' else '' end,
        coalesce(' AND NOT ($5 ?| ARRAY['||v_filter||'])','')
      ) using p_primary_customer_id, v_source_id, p_company_id, p_actor_user_id, v_keep;$after$);
  IF position('INTO v_keep FROM kept' IN definition)=0 OR position('AND NOT ($5 ?| ARRAY[' IN definition)=0 THEN
    RAISE EXCEPTION 'customer_merge_signed_patch_incomplete';
  END IF;
  EXECUTE definition;
END $migration$;
